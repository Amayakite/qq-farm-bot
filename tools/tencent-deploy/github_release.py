"""Read release identity from GitHub over TLS. Only public, verified bytes may use a mirror."""
import concurrent.futures
import hashlib
import http.client
import json
import re
import shutil
import tarfile
import time
import urllib.error
import urllib.request
from collections import deque
from contextlib import nullcontext
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit

import mirror_pool as mirrors
from package_release import file_hashes
from release_config import REPO, SHA, WORKFLOW
from download_progress import DownloadProgress
import release_status as status

API = f"https://api.github.com/repos/{REPO}"
HEX256 = re.compile("[0-9a-f]{64}")
LIMITS = {"release.json": 16384, "web.tar.gz": 160 << 20, "activity-assets.tar.gz": 256 << 20,
          "linux-amd64.tar.gz": 900 << 20}
MIRRORS = (*mirrors.PREFERRED, *mirrors.LEGACY)
HEADERS = {"User-Agent": "qq-farm-release-pull", "Accept": "application/vnd.github+json"}


class InvalidRelease(ValueError):
    pass


def require(ok, message):
    if not ok:
        raise InvalidRelease(message)


class Redirects(urllib.request.HTTPRedirectHandler):
    def __init__(self, hosts):
        self.hosts = set(hosts)

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        dest = urlsplit(newurl)
        require(dest.scheme == "https" and dest.netloc in self.hosts, "Untrusted redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def opener(hosts=()):
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), Redirects(hosts))


def api(path, missing=False):
    # Metadata never passes through a third party, including redirects.
    # GitHub's public response can be fresh in a cache for 60 seconds after
    # a push or workflow completion. Revalidate even the pre-switch checks.
    request = urllib.request.Request(API + path, headers={**HEADERS, "Cache-Control": "no-cache"})
    try:
        with opener().open(request, timeout=12) as r:
            return json.load(r)
    except urllib.error.HTTPError as exc:
        if missing and exc.code == 404:
            return None
        raise


def head():
    ref = api("/git/ref/heads/master")
    obj = ref["object"]
    require(ref["ref"] == "refs/heads/master" and obj["type"] == "commit"
            and SHA.fullmatch(obj["sha"]), "Invalid master reference")
    return obj["sha"]


def check_forward(old, new):
    require(SHA.fullmatch(old) and SHA.fullmatch(new), "Invalid commit")
    result = api(f"/compare/{old}...{new}?per_page=1")
    require(result["status"] == "ahead" and result["merge_base_commit"]["sha"] == old,
            "Non-fast-forward release: manual review required")


def workflow_passed(commit, run_id=None):
    if run_id is not None:
        require(type(run_id) is int and run_id > 0, "Invalid workflow run")
        run = api(f"/actions/runs/{run_id}")
        require(run["id"] == run_id, "Unexpected workflow run")
        candidates = [run]
    else:
        data = api(f"/actions/workflows/farm-release.yml/runs?branch=master&head_sha={commit}&per_page=10")
        candidates = data["workflow_runs"]
    runs = [r for r in candidates if r["head_sha"] == commit
            and r["head_branch"] == "master" and r["path"] == WORKFLOW
            and r["event"] in ("push", "workflow_dispatch")
            and (r.get("head_repository") or {}).get("full_name") == REPO]
    if not runs:
        status.report("build", commit)
        print("Waiting for workflow registration:", commit)
        return False
    latest = max(runs, key=lambda r: (r["run_number"], r["run_attempt"]))
    print("Workflow", latest["id"], commit, latest["status"], latest["conclusion"], flush=True)
    if latest["status"] != "completed":
        status.report("build", commit, latest["id"])
        return False
    if latest["conclusion"] != "success":
        status.report("cancelled" if latest["conclusion"] == "cancelled" else "failed", commit, latest["id"])
        return False
    status.report("check", commit, latest["id"])
    return True


def assets_for(commit):
    tag = "farm-" + commit
    data = api("/releases/tags/" + tag, missing=True)
    if data is None:
        return None
    require(data["tag_name"] == tag and data["target_commitish"] == commit
            and data["draft"] is False and data["prerelease"] is True
            and data["author"]["login"] == "github-actions[bot]",
            "Unexpected release identity")
    assets = {a["name"]: a for a in data["assets"]}
    require(len(assets) == len(data["assets"]) and set(assets) in (set(LIMITS), set(LIMITS) - {"activity-assets.tar.gz"}),
            "Unexpected release asset list")
    for name, asset in assets.items():
        url = f"https://github.com/{REPO}/releases/download/{tag}/{name}"
        require(asset["state"] == "uploaded" and asset["browser_download_url"] == url
                and (asset.get("uploader") or {}).get("login") == "github-actions[bot]"
                and type(asset["id"]) is int and asset["id"] > 0
                and 0 < asset["size"] <= LIMITS[name]
                and re.fullmatch(r"sha256:[0-9a-f]{64}", asset.get("digest") or ""),
                f"Missing or invalid GitHub digest for {name}")
    return assets


def copy_verified(incoming, dest, asset, progress, host):
    digest = hashlib.sha256()
    size = 0
    until = time.monotonic() + min(1200, 120 + asset["size"] / 65536)
    with dest.open("xb") as out:
        while True:
            chunk = incoming.read1(256 * 1024)
            if not chunk:
                break
            size += len(chunk)
            require(size <= asset["size"] and time.monotonic() < until, "Oversized or stalled asset")
            digest.update(chunk)
            out.write(chunk)
            progress.add(host, len(chunk))
            progress.publish("receiving", (host,))
    require(size == asset["size"] and "sha256:" + digest.hexdigest() == asset["digest"],
            "Size or SHA-256 mismatch")


def has_digest(path, asset):
    if not path.is_file() or path.stat().st_size != asset["size"]:
        return False
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(256 * 1024), b""):
            digest.update(chunk)
    return "sha256:" + digest.hexdigest() == asset["digest"]


TRANSFER_ERRORS = (OSError, http.client.HTTPException, ValueError)
PROBE_BYTES = 128 << 10
PROBE_SECONDS = 4
WORKERS = 5


def range_sources(asset, folder):
    url = asset["browser_download_url"]
    hosts = mirrors.candidates(folder, opener)
    print(f"节点由 MirrorHub 提供 ({mirrors.PROVIDER})，仅使用本机核准的公开下载线路", flush=True)
    # Reserve one probe slot for GitHub. Keep the original routes as fallbacks.
    selected = ["github.com", *hosts, *mirrors.LEGACY]
    return [(host, url if host == "github.com" else f"https://{host}/{url}")
            for host in dict.fromkeys(selected)]


def read_range(route, offset, end, size, deadline, part=None, progress=None):
    """Measure the complete response, including connection time. Probes never write data."""
    started = time.monotonic()
    probe = part is None
    timeout = PROBE_SECONDS if probe else 7
    headers = {**HEADERS, "Range": f"bytes={offset}-{end}", "Accept": "application/octet-stream",
               "Accept-Encoding": "identity"}
    request = urllib.request.Request(route.url, headers=headers)
    length = end + 1 - offset
    received = 0
    with opener(allowed_hosts(route.host)).open(request, timeout=timeout) as response:
        if response.status == 200:
            return None
        require(response.status == 206 and response.headers.get("Content-Range")
                == f"bytes {offset}-{end}/{size}", "Wrong download range")
        require(response.headers.get("Content-Length", str(length)) == str(length)
                and response.headers.get("Content-Encoding", "identity").lower() == "identity",
                "Unexpected range body")
        window_start = started
        window_bytes = 0
        with (nullcontext() if probe else part.open("ab")) as out:
            while received < length:
                chunk = response.read1(min(65536, length - received))
                now = time.monotonic()
                if now >= deadline:
                    raise TimeoutError("Range deadline expired")
                require(chunk and len(chunk) <= length - received, "Invalid range body")
                if not probe:
                    out.write(chunk)
                    if progress is not None:
                        progress.add(route.host, len(chunk))
                received += len(chunk)
                window_bytes += len(chunk)
                elapsed = now - window_start
                if not probe and elapsed >= 5 and received < length:
                    if window_bytes < (96 << 10) * elapsed:
                        raise TimeoutError("Slow range")
                    window_start, window_bytes = now, 0
    return length / max(0.001, time.monotonic() - started)


def measure(pool, routes, offset, size):
    if len(routes) == 1:
        return
    deadline = time.monotonic() + PROBE_SECONDS
    end = min(size, offset + PROBE_BYTES) - 1
    probes = {pool.submit(read_range, r, offset, end, size, deadline): r
              for r in routes[:mirrors.PROBE_COUNT]}
    pending = set(probes)
    while pending and sum(r.speed > 0 for r in routes) < mirrors.ACTIVE_COUNT:
        done, pending = concurrent.futures.wait(pending, timeout=max(0, deadline - time.monotonic()),
                                                return_when=concurrent.futures.FIRST_COMPLETED)
        if not done:
            break
        for future in done:
            route = probes[future]
            try:
                rate = future.result()
                if rate is None:
                    route.whole_only = True
                else:
                    route.speed = rate
            except TRANSFER_ERRORS:
                route.failed()
    for future in pending:
        future.cancel()
        probes[future].failed()
    chosen = mirrors.active(routes)
    if chosen:
        print("Range probes: " + ", ".join(
            f"{r.host} {r.speed / 1024:.0f} KiB/s" if r.speed else f"{r.host} (reserve)"
            for r in chosen), flush=True)


def ranged_download(sources, asset, tmp):
    """Schedule only live slots. A failed slot resumes on another host at the next byte."""
    size = asset["size"]
    block = max(2 << 20, (size + 127) // 128)
    parts = tmp.with_suffix(".ranges")
    identity = parts / "digest"
    if parts.exists() and (not identity.is_file() or identity.read_text() != asset["digest"]):
        shutil.rmtree(parts)
    parts.mkdir(mode=0o700, exist_ok=True)
    identity.write_text(asset["digest"])
    starts = range(0, size, block)
    pending = deque()
    resumed = 0
    for start in starts:
        part = parts / str(start)
        length = min(block, size - start)
        saved = part.stat().st_size if part.exists() else 0
        if saved > length:
            part.unlink()
            saved = 0
        resumed += saved
        if saved < length:
            pending.append(start)
    count = len(starts) - len(pending)
    progress = DownloadProgress(asset, resumed)
    if pending:
        progress.publish("probing", parts=(count, len(starts)))
        if sources is None:
            sources = range_sources(asset, tmp.parent)
    routes = [mirrors.Route(host, url) for host, url in sources or ()]
    deadline = time.monotonic() + 1200
    failures = 0
    running = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=mirrors.PROBE_COUNT) as pool:
        if pending:
            measure(pool, routes, pending[0], size)
        while pending or running:
            while pending and len(running) < WORKERS:
                if all(r.whole_only for r in routes):
                    raise InvalidRelease("No range-capable source")
                if time.monotonic() >= deadline:
                    raise TimeoutError("Range deadline expired, saved progress")
                start = pending.popleft()
                part = parts / str(start)
                offset = start + (part.stat().st_size if part.exists() else 0)
                end = min(size, start + block) - 1
                route = mirrors.choose(routes)
                route.busy += 1
                future = pool.submit(read_range, route, offset, end, size, deadline, part, progress)
                running[future] = (start, route)
            progress.publish("receiving", (r.host for _, r in running.values()), (count, len(starts)))
            done, _ = concurrent.futures.wait(running, timeout=1, return_when=concurrent.futures.FIRST_COMPLETED)
            for future in done:
                start, route = running.pop(future)
                route.busy -= 1
                try:
                    speed = future.result()
                except TRANSFER_ERRORS as exc:
                    if not route.failures:
                        print(f"{route.host}: {type(exc).__name__}, switching route", flush=True)
                    route.failed()
                    failures += 1
                    if failures >= 2 * len(routes):
                        if any(r.whole_only for r in routes):
                            raise InvalidRelease("Only whole-file sources available") from None
                        raise TimeoutError("Range download interrupted, saved progress") from None
                    pending.appendleft(start)
                    continue
                if speed is None:
                    route.whole_only = True
                    pending.appendleft(start)
                    continue
                route.success(speed)
                failures = 0
                count += 1
                if count % 10 == 0:
                    print(f"{asset['name']}: {count}/{len(starts)} ranges complete", flush=True)
    progress.publish("verifying", parts=(count, len(starts)))
    with tmp.open("xb") as target:
        for start in starts:
            with (parts / str(start)).open("rb") as src:
                shutil.copyfileobj(src, target)
    shutil.rmtree(parts)
    require(has_digest(tmp, asset), "Combined SHA-256 mismatch")
    progress.publish("verified", parts=(count, len(starts)))
    summary = ", ".join(f"{r.host}={r.completed}" for r in routes if r.completed)
    print(f"{asset['name']}: verified ranges by host: {summary or 'resumed from disk'}", flush=True)


def allowed_hosts(host):
    return (host, "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com")


def download(asset, folder):
    name = asset["name"]
    require(name in LIMITS, "Unsupported file")
    folder.mkdir(mode=0o700, exist_ok=True)
    dest = folder / name
    if has_digest(dest, asset):
        print(f"{name}: reused verified SHA-256", flush=True)
        return dest
    tmp = folder / (name + ".part")
    tmp.unlink(missing_ok=True)
    sources = [(host, f"https://{host}/{asset['browser_download_url']}") for host in MIRRORS]
    if asset["size"] > (8 << 20):
        started = time.monotonic()
        try:
            # Range retries and redirects never consume the GitHub REST rate limit.
            ranged_download(None, asset, tmp)
            tmp.replace(dest)
            print(f"{name}: verified {asset['size']} bytes in {time.monotonic() - started:.1f}s", flush=True)
            return dest
        except InvalidRelease:
            print(f"{name}: range verification unavailable, retrying whole file", flush=True)
            tmp.unlink(missing_ok=True)
    sources.append(("api.github.com", API + "/releases/assets/" + str(asset["id"])))
    for host, url in sources:
        try:
            progress = DownloadProgress(asset)
            progress.publish("receiving", (host,))
            request = urllib.request.Request(url, headers={**HEADERS, "Accept": "application/octet-stream"})
            timeout = 20 if host == "api.github.com" else 8
            with opener(allowed_hosts(host)).open(request, timeout=timeout) as response:
                require(response.status == 200, "Unexpected download response")
                copy_verified(response, tmp, asset, progress, host)
            tmp.replace(dest)
            progress.publish("verified")
            if tmp.with_suffix(".ranges").is_dir():
                shutil.rmtree(tmp.with_suffix(".ranges"))
            print(f"{name}: verified {asset['size']} bytes from {host}", flush=True)
            return dest
        except TRANSFER_ERRORS as exc:
            # Redirects can contain temporary download credentials. Don't log their URLs.
            print(f"{name}: {host} failed ({type(exc).__name__}), trying next source", flush=True)
        finally:
            tmp.unlink(missing_ok=True)
    raise RuntimeError("No verified source for " + name)


def metadata(assets, commit, folder):
    m = json.loads(download(assets["release.json"], folder).read_bytes())
    schema = 2 if "activity-assets.tar.gz" in assets else 1
    require(m.get("schema") == schema and m.get("commit") == commit and m.get("platform") == "linux/amd64"
            and HEX256.fullmatch(m.get("backend", "")) and re.fullmatch(r"[\w.-]{1,128}", m.get("buildId", "")),
            "Invalid release metadata")
    return m


def unpack(archive, folder, artwork=False):
    # Do not let tar create links, devices, ownership or unexpected paths on the host.
    remaining = 512 << 20
    with tarfile.open(archive, "r|gz") as tar:
        for n, member in enumerate(tar):
            path = PurePosixPath(member.name)
            require(n < 20000 and path.parts and ".." not in path.parts and not path.is_absolute()
                    and (path.parts[0] == "dist" or str(path) == "manifest.json"),
                    "Invalid web archive path")
            if artwork:
                require(path.parts[:2] == ("dist", "activity-assets"), "Unexpected artwork path")
            dest = folder / path
            if member.isdir():
                dest.mkdir(parents=True, exist_ok=True)
                continue
            require(member.isreg() and not member.issparse() and 0 <= member.size <= remaining,
                    "Invalid web archive entry")
            remaining -= member.size
            dest.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(member) as src, dest.open("xb") as out:
                shutil.copyfileobj(src, out)


def extract_web(archive, folder, meta, artwork=None):
    unpack(archive, folder)
    if artwork:
        unpack(artwork, folder, artwork=True)
    dist = folder / "dist"
    manifest = json.loads((folder / "manifest.json").read_bytes())
    version = json.loads((dist / "version.json").read_bytes())
    require(manifest["commit"] == meta["commit"] and version["buildId"] == meta["buildId"]
            and version == manifest["version"] and (dist / "index.html").is_file()
            and file_hashes(dist) == manifest["fileHashes"], "Web release validation failed")
    return dist
