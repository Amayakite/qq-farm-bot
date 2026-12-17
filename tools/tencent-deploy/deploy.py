"""Pull and activate a verified GitHub build on the existing Tencent Docker installation."""
import argparse
import fcntl
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

import github_release as gh
import release_status as status
from github_release import require
from package_release import backend_key

APP = "qq-farm-classic"
HOST = "qq-farm-session-host"
OWNER = "qq-farm-classic/update.sh"
BASE = Path("/opt/services/qq-farm-classic")
VOLUMES = Path("/var/lib/docker/volumes")
RUNTIME = VOLUMES / "qq-farm-classic-session-runtime/_data"
DATA = VOLUMES / "qq-farm-classic_farm_data/_data"
LOGS = VOLUMES / "qq-farm-classic_farm_logs/_data"
RELEASE_ID = re.compile(r"ci-[0-9a-f]{40}-[0-9]+")
COMPOSE = ("docker", "compose", "-f", str(BASE / "compose.yaml"))
IMAGE_RE = r"(?m)^    image: local/qq-farm-classic:[0-9a-f]{12,40} *$"
NOTIFICATION = Path("/run/qq-farm-hook/commit")


def run(*cmd, timeout=90):
    # Keep potentially sensitive Compose output and transient URLs out of the service log.
    result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f"{cmd[0]} {cmd[1]} failed (exit {result.returncode})")
    return result.stdout.decode().strip()


def atomic(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(content)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)
    directory = os.open(path.parent, os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def write_json(path, data):
    atomic(path, (json.dumps(data, sort_keys=True) + "\n").encode())


def read_json(path):
    return json.loads(path.read_bytes()) if path.exists() else {}


def public(path):
    origin = (BASE / "deploy-origin").read_text().strip()
    url = urlsplit(origin)
    require(url.scheme == "https" and url.hostname and not url.path and url.port, "Bad panel origin")
    return run("curl", "--disable", "--noproxy", "*", "-fsS", "--max-time", "6", "--resolve",
               f"{url.hostname}:{url.port}:127.0.0.1", origin + path, timeout=10)


def health(build, seconds=55):
    deadline = time.monotonic() + seconds
    while True:
        try:
            status = run("docker", "inspect", "-f", "{{.State.Health.Status}}", APP)
            if status == "healthy" and json.loads(public("/version.json"))["buildId"] == build:
                require(json.loads(public("/api/public-config"))["ok"] is True, "Panel API failed")
                entry = re.search(r'<script\b[^>]+src=["\'](/assets/[\w.-]+\.m?js)["\']', public("/game-mall"))
                require(entry, "Missing panel entry")
                script = public(entry[1])
                require(script and not script.startswith("<"), "Missing panel JavaScript")
                return
        except (RuntimeError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired):
            pass
        if time.monotonic() >= deadline:
            raise RuntimeError("Application health or web version check failed")
        time.sleep(2)


def check_mounts():
    mounts = json.loads(run("docker", "inspect", "-f", "{{json .Mounts}}", APP))
    actual = {m["Destination"]: m["Source"] for m in mounts if m["Type"] == "volume"}
    for dest, source in [("/app/runtime", RUNTIME), ("/app/core/data", DATA), ("/app/core/data/logs", LOGS)]:
        require(source.is_dir() and actual.get(dest) == str(source), f"Unexpected {dest} mount")


def prepare_image(archive, meta):
    image = f"local/qq-farm-classic:{meta['commit']}"
    run("docker", "image", "load", "-i", str(archive), timeout=360)
    fmt = '{{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}'
    identity = run("docker", "image", "inspect", "-f", fmt, image)
    require(identity == "linux/amd64 " + meta["commit"], "Wrong image identity")
    script = ('const c=require("@qq-farm-bot/session-contract");'
              'console.log(JSON.stringify([c.SESSION_IPC_VERSION,require("../web/dist/version.json").buildId]))')
    result = run("docker", "run", "--rm", "--network", "none", "--cap-drop=ALL", "--memory=192m",
                 "--security-opt=no-new-privileges", "--pull=never", "--entrypoint", "node", image, "-e", script)
    ipc, build = json.loads(result)
    require(build == meta["buildId"], "Image and web versions differ")
    script = ('require("./dist/session/ipc").SessionClient.open("control").then(async c=>{'
              'console.log((await c.call("status")).ipcVersion);c.close()}).catch(()=>process.exit(1))')
    running = run("docker", "exec", HOST, "node", "-e", script, timeout=15)
    require(running == str(ipc), "Session IPC mismatch. Keep the live session host and review manually.")
    print("Verified Linux image, bundled web version and live session IPC", flush=True)
    return image


def compose_for(image):
    source = (BASE / "compose.yaml").read_text()
    text, count = re.subn(IMAGE_RE, "    image: " + image, source)
    require(count == 1, "Unexpected Compose image declaration")
    return text.encode()


def start_app():
    run(*COMPOSE, "up", "-d", "--no-deps", "--pull", "never", "--no-build", APP, timeout=120)


def auth_idle():
    js = ('fetch("http://127.0.0.1:8787/api/health",{signal:AbortSignal.timeout(4000)})'
          '.then(r=>r.json()).then(h=>console.log(!!h.ok&&!h.workflowBusy&&!h.logoutRecoveryRequired))'
          '.catch(()=>process.exit(1))')
    return run("docker", "exec", "qq-farm-qq-auth", "node", "-e", js, timeout=10) == "true"


def current_backend(old):
    state = read_json(BASE / "ci-current.json")
    if state.get("commit") == old:
        return state["backend"]
    # The first upgrade can reuse the previously deployed Docker backend.
    return backend_key(BASE / "source-multitenant", old)


def release_dir(name):
    require(RELEASE_ID.fullmatch(name), "Invalid local release ID")
    return BASE / "backups" / name


def restore(backup, file, dest):
    if (backup / file).exists():
        atomic(dest, (backup / file).read_bytes())
    else:
        dest.unlink(missing_ok=True)


def recover():
    pending = BASE / "ci-pending.json"
    if not pending.exists():
        return
    txn = read_json(pending)
    backup = release_dir(txn["release"])
    marker = BASE / "deployed-commit"
    if marker.read_text().strip() == txn["target"]:
        pending.unlink()  # Marker committed only after all checks passed.
        status.report("live", txn["target"])
        return
    require(marker.read_bytes() == (backup / "deployed-commit").read_bytes(), "Deployment marker changed")
    print("Restoring previous deployment", flush=True)
    status.report("rollback", txn["target"])
    restore(backup, "active-web.json", RUNTIME / "active-web.json")
    restore(backup, "ci-current.json", BASE / "ci-current.json")
    if txn["kind"] == "image":
        atomic(BASE / "compose.yaml", (backup / "compose.yaml").read_bytes())
        start_app()
    health(txn["previousBuild"])
    # Never replay a failed switch every few minutes, and never replace live account data.
    write_json(BASE / "ci-failed.json", txn)
    pending.unlink()
    status.report("reverted", txn["target"])
    print("Previous deployment healthy. A newer commit or --retry can resume.", flush=True)


def retain_web_releases(web):
    # Only touch this puller's own inactive static files. Leave legacy releases and all backups intact.
    root = RUNTIME / "web-releases"
    protected = {Path(p).name for p in [web["webRoot"], *web["fallbackRoots"]]}
    owned = [p for p in root.iterdir() if RELEASE_ID.fullmatch(p.name) and not p.is_symlink() and p.is_dir()]
    for path in sorted(owned, key=lambda p: int(p.name.rsplit("-", 1)[1]), reverse=True)[5:]:
        if path.name in protected:
            continue
        txn = read_json(release_dir(path.name) / "transaction.json")
        if txn.get("kind") == "web" and txn.get("release") == path.name:
            shutil.rmtree(path)


def activate(meta, old, kind, payload):
    check_mounts()
    marker = BASE / "deployed-commit"
    pointer = RUNTIME / "active-web.json"
    previous = read_json(pointer)
    require(not previous or previous.get("managedBy") == OWNER, "Unmanaged web pointer")
    current = json.loads(public("/version.json"))["buildId"]
    require(marker.read_text().strip() == old, "Concurrent deployment")
    sha = meta["commit"]
    if kind == "image":
        candidate = compose_for(payload)
        if not auth_idle():
            status.report("busy", sha)
            raise gh.InvalidRelease("QR login in progress, deferring update")
    status.report("backup", sha, kind=kind)
    name = f"ci-{sha}-{time.time_ns()}"
    backup = release_dir(name)
    backup.mkdir(mode=0o700)
    for path in [marker, BASE / "ci-current.json", pointer, BASE / "compose.yaml"]:
        if path.exists():
            atomic(backup / path.name, path.read_bytes())
    if kind == "web":
        root = RUNTIME / "web-releases" / name
        require(not root.parent.is_symlink(), "Unexpected release directory")
        root.parent.mkdir(exist_ok=True, mode=0o700)
        shutil.copytree(payload, root)
        web = {"releaseId": name, "webRoot": "/app/runtime/web-releases/" + name,
               "fallbackRoots": [previous["webRoot"]] if previous else [],
               "managedBy": OWNER, "commit": sha, "updatedAt": int(time.time() * 1000)}
    txn = {"release": name, "target": sha, "kind": kind, "previousBuild": current}
    write_json(backup / "transaction.json", txn)
    pending = BASE / "ci-pending.json"
    write_json(pending, txn)
    try:
        if kind == "web":
            status.report("switch", sha)
            write_json(pointer, web)
        else:
            run(*COMPOSE, "stop", "-t", "55", APP)
            for directory, filename in [(DATA, "data.tar.gz"), (LOGS, "logs.tar.gz")]:
                run("tar", "-C", str(directory), "-czf", str(backup / filename), ".", timeout=240)
            status.report("switch", sha)
            atomic(BASE / "compose.yaml", candidate)
            run(*COMPOSE, "config", "--quiet")
            pointer.unlink(missing_ok=True)
            start_app()
        status.report("health", sha)
        health(meta["buildId"], 15 if kind == "web" else 90)
        write_json(BASE / "ci-current.json", {**meta, "kind": kind, "release": name})
        atomic(marker, (sha + "\n").encode())
    except BaseException:
        recover()
        raise
    pending.unlink()
    (BASE / "ci-failed.json").unlink(missing_ok=True)
    status.report("live", sha)
    print(f"Deployed {sha} ({kind}), web {meta['buildId']}, backup {backup}", flush=True)
    if kind == "web":
        try:
            retain_web_releases(web)
        except (OSError, ValueError):
            print("Could not clean up inactive web releases. Review storage manually.")


def update(verify=False, retry=False, notified=None):
    if verify:
        require(not (BASE / "ci-pending.json").exists(), "An interrupted deployment needs recovery")
    else:
        recover()
        if (BASE / "ci-paused").exists():
            status.report("paused")
            print("Deployment paused")
            return
    old = (BASE / "deployed-commit").read_text().strip()
    require(gh.SHA.fullmatch(old), "Invalid deployed commit")
    # On push, GitHub can still serve the old branch and an empty runs list.
    # The completion event supplies the exact run to check. The timer always
    # has an independent lookup once the notification has aged out.
    if notified and not (verify or retry):
        sha, run_id = notified
        if run_id is None:
            status.report("build" if sha != old else "live", sha)
            print("Tracking master push, waiting for workflow completion:", sha)
            return
    else:
        sha, run_id = gh.head(), None
    if sha == old and not verify:
        status.report("live", old)
        print("Already up to date:", old)
        return
    failed = read_json(BASE / "ci-failed.json")
    if not verify and not retry and failed.get("target") == sha:
        status.report("reverted", sha)
        print("Previous switch failed. Waiting for a new commit or --retry:", sha)
        return
    status.report("check", sha, run_id)
    if not gh.workflow_passed(sha, run_id):
        require(not verify, "No successful workflow for master")
        return
    if run_id and gh.head() != sha:
        status.report("skipped", sha)
        print("Notification does not match current master. Skipping", sha)
        return
    assets = gh.assets_for(sha)
    if assets is None:
        status.report("retry", sha)
        print("Waiting for Actions to publish", sha)
        require(not verify, "Release is not published yet")
        return
    if old != sha:
        gh.check_forward(old, sha)
    require(shutil.disk_usage(BASE).free > 2 * (1 << 30), "Less than 2 GiB of disk space available")
    # systemd cleans its private temporary directory even on a killed download.
    # Only resumable, digest-bound downloads persist across executions.
    with tempfile.TemporaryDirectory(prefix="qq-farm-release-") as stage:
        folder = Path(stage)
        cache = BASE / "ci-cache"
        meta = gh.metadata(assets, sha, cache)
        kind = "web" if current_backend(old) == meta["backend"] else "image"
        print(f"Preparing {kind} update for {sha}", flush=True)
        if kind == "image" and not verify and not auth_idle():
            status.report("busy", sha)
            print("QQ login busy, waiting for the next check")
            return
        status.report("download", sha, kind=kind)
        if kind == "web" or verify:
            archive = gh.download(assets["web.tar.gz"], cache)
            art = gh.download(assets["activity-assets.tar.gz"], cache) if meta.get("schema") == 2 else None
            status.report("unpack", sha)
            payload = gh.extract_web(archive, folder, meta, art)
        if kind == "image" or verify:
            image = gh.download(assets["linux-amd64.tar.gz"], cache)
            status.report("import", sha)
            payload = prepare_image(image, meta)
        if verify:
            print(f"Release {sha} verified, planned path: {kind}. No switch requested.")
            return
        # Avoid replacing a working deployment with an intermediate build.
        if gh.head() != sha or (BASE / "ci-paused").exists():
            status.report("paused" if (BASE / "ci-paused").exists() else "skipped", sha)
            print("Release no longer eligible. Skipping", sha)
            return
        if not gh.workflow_passed(sha):
            return
        activate(meta, old, kind, payload)


def notification():
    # The receiver runs as a separate user. Never follow links or block on a
    # pipe, and let the periodic timer resolve master independently of old events.
    try:
        fd = os.open(NOTIFICATION, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
        try:
            info = os.fstat(fd)
            generation = (info.st_ino, info.st_mtime_ns)
            if not stat.S_ISREG(info.st_mode) or not 0 <= time.time() - info.st_mtime < 90:
                return generation, None
            match = re.fullmatch(rb"([a-f0-9]{40})(?: ([1-9][0-9]{0,18}))?\n", os.read(fd, 64))
            if match:
                return generation, (match[1].decode("ascii"), int(match[2]) if match[2] else None)
            return generation, None
        finally:
            os.close(fd)
    except OSError:
        return None, None


def check_notifications(verify=False, retry=False):
    # systemd may merge multiple notifications while this oneshot is busy.
    before, hint = notification()
    update(verify, retry, hint)
    after, hint = notification()
    if not verify and after != before:
        print("Another event arrived during the update, checking master again", flush=True)
        update(False, False, hint)


def main():
    p = argparse.ArgumentParser()
    group = p.add_mutually_exclusive_group()
    group.add_argument("--verify", action="store_true", help="Check both artifacts and import the image without switching")
    group.add_argument("--retry", action="store_true", help="Allow retry of the previously rolled-back master")
    args = p.parse_args()
    require(os.geteuid() == 0, "Root required to access the existing private deployment")
    os.umask(0o077)
    os.chdir(BASE)
    with (BASE / ".update.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            if args.verify or args.retry:
                raise RuntimeError("An update is already running. Try again after it finishes.")
            print("An update is already running")
            return
        if not args.verify:
            status.marker = BASE / "deployed-commit"
        try:
            check_notifications(args.verify, args.retry)
        except Exception:
            if not args.verify and status.snapshot().get("phase") not in ("reverted", "busy"):
                status.report("recovery" if (BASE / "ci-pending.json").exists() else "retry")
            raise


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Release pull failed: {type(exc).__name__}: {str(exc)[:240]}", file=sys.stderr)
        sys.exit(1)
