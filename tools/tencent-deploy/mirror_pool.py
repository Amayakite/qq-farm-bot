"""Bounded GitHub release mirror discovery and per-file scheduling. No credentials."""
import http.client
import json
import time
import urllib.request
from dataclasses import dataclass
from datetime import datetime

# MirrorHub is a health signal, never an authority for URLs, redirects or file hashes.
CATALOG = "https://raw.githubusercontent.com/mihsian77/MirrorHub/main/mirrors.json"
PROVIDER = "https://github.com/mihsian77/MirrorHub"
PREFERRED = ("edgeone.gh-proxy.org", "axisnow.gh-proxy.org")
LEGACY = ("gh-proxy.com", "ghproxy.net")
REVIEWED = (*PREFERRED, "gh.monlor.com", "ghproxy.vip", "ghproxy.stevenzxs.cn",
            "gh-proxy.org", "cdn.gh-proxy.org", "v4.gh-proxy.org", *LEGACY)
REFRESH = 6 * 3600
MAX_AGE = 48 * 3600
MAX_BYTES = 256 << 10
PROBE_COUNT = 6
ACTIVE_COUNT = 3


def parse_catalog(data, now):
    if (not isinstance(data, dict) or data.get("schema_version") != "1"
            or data.get("source") != "MirrorHub" or data.get("source_url") != PROVIDER
            or not isinstance(data.get("updated_at"), str) or not isinstance(data.get("nodes"), list)):
        raise ValueError("Unexpected mirror catalog")
    updated = datetime.fromisoformat(data["updated_at"].replace("Z", "+00:00"))
    if updated.tzinfo is None or not -300 <= now - updated.timestamp() <= MAX_AGE:
        raise ValueError("Stale mirror catalog")
    eligible = set()
    for node in data["nodes"]:
        if not isinstance(node, dict):
            continue
        host = node.get("domain")
        if (host in REVIEWED and node.get("url") == "https://" + host
                and node.get("url_template") == "{node_url}/{github_url}"
                and isinstance(node.get("capabilities"), list) and "release" in node["capabilities"]):
            eligible.add(host)
    if not eligible:
        raise ValueError("No reviewed release proxies")
    return {"updated": updated.timestamp(), "hosts": [h for h in REVIEWED if h in eligible]}


def refresh(opener, now):
    request = urllib.request.Request(CATALOG, headers={"User-Agent": "qq-farm-release-pull"})
    deadline = time.monotonic() + 3
    body = bytearray()
    with opener().open(request, timeout=3) as response:
        if response.status != 200:
            raise ValueError("Unexpected catalog response")
        while True:
            chunk = response.read1(16384)
            if len(body) + len(chunk) > MAX_BYTES or time.monotonic() > deadline:
                raise ValueError("Oversized or slow mirror catalog")
            if not chunk:
                break
            body.extend(chunk)
    return parse_catalog(json.loads(body), now)


def candidates(folder, opener):
    """Use a short-lived, filtered local snapshot. Discovery must never block fallback."""
    cache = folder / "mirror-pool.json"
    now = time.time()
    hosts = []
    try:
        if cache.stat().st_size <= MAX_BYTES:
            saved = json.loads(cache.read_bytes())
            if (-300 <= now - saved["updated"] <= MAX_AGE and isinstance(saved["hosts"], list)):
                hosts = [h for h in REVIEWED if h in saved["hosts"]]
                if hosts and 0 <= now - cache.stat().st_mtime < REFRESH:
                    return hosts
    except (OSError, ValueError, TypeError, KeyError, RecursionError, OverflowError):
        pass
    try:
        data = refresh(opener, now)
    except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError, RecursionError, OverflowError):
        print("MirrorHub unavailable, using cached or built-in routes", flush=True)
        return hosts or [*PREFERRED, *LEGACY]
    try:
        tmp = cache.with_suffix(".tmp")
        tmp.write_text(json.dumps(data))
        tmp.replace(cache)
    except OSError:
        pass
    return data["hosts"]


@dataclass
class Route:
    host: str
    url: str
    speed: float = 0
    busy: int = 0
    failures: int = 0
    cooldown: float = 0
    whole_only: bool = False
    completed: int = 0

    def success(self, speed):
        self.completed += 1
        # A previous request may finish after a sibling stalled on this host.
        if self.cooldown <= time.monotonic():
            self.speed = (self.speed + speed) / 2 if self.speed else speed
            self.failures = 0

    def failed(self):
        self.failures += 1
        self.speed /= 2
        self.cooldown = time.monotonic() + min(60, 10 * self.failures)


def active(routes):
    """Prefer three measured routes. Keep reserves for failover, including GitHub."""
    now = time.monotonic()
    usable = [r for r in routes if not r.whole_only]
    ready = [r for r in usable if r.cooldown <= now]
    if not ready:
        # Spread bounded retries across different hosts if every route is cooling down.
        return sorted(usable, key=lambda r: (r.failures, r.cooldown))[:ACTIVE_COUNT]
    return sorted(ready, key=lambda r: -r.speed)[:ACTIVE_COUNT]


def choose(routes):
    # Give each selected host a first request, then weight slots by observed throughput.
    return min(active(routes), key=lambda r: (r.busy > 0, (r.busy + 1) / max(1, r.speed)))
