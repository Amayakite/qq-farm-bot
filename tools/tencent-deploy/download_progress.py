"""Per-file byte counters. Workers only add bytes, the coordinator publishes snapshots."""
import threading
import time
from collections import Counter, deque

import release_status as status
from release_config import FILES, PUBLIC_HOSTS

WINDOW = 6


class DownloadProgress:
    def __init__(self, asset, resumed=0):
        self.name, self.size = asset["name"], asset["size"]
        self.enabled = status.marker is not None and self.name in FILES
        self.resumed = resumed
        self.started = time.monotonic()
        self.lock = threading.Lock()
        self.received = Counter()
        self.samples = deque()
        self.state = None
        self.last = None

    def add(self, host, count):
        if self.enabled and host in PUBLIC_HOSTS:
            with self.lock:
                self.received[host] += count

    def publish(self, state, hosts=(), parts=None):
        if not self.enabled:
            return
        now = time.monotonic()
        if state == self.state and now - self.last < 1:
            return
        self.state, self.last = state, now
        with self.lock:
            totals = self.received.copy()
        active = Counter(host for host in hosts if host in PUBLIC_HOSTS)
        rates = {}
        if state == "receiving":
            # Do not count resumed bytes, probes, or the time spent choosing mirrors.
            if not self.samples:
                self.samples.append((now, Counter()))
            else:
                self.samples.append((now, totals))
                while len(self.samples) > 1 and self.samples[1][0] <= now - WINDOW:
                    self.samples.popleft()
                then, previous = self.samples[0]
                elapsed = now - then
                if elapsed >= 1:
                    rates = {host: int((n - previous[host]) / elapsed) for host, n in totals.items()}
        nodes = [{"host": host, "active": active[host], "bytes": totals[host], "rate": rates.get(host, 0)}
                 for host in sorted(totals.keys() | active.keys())]
        transfer = dict(name=self.name, state=state, size=self.size, resumed=self.resumed,
                        elapsed_ms=round((now - self.started) * 1000), nodes=nodes)
        status.report("download", parts=parts, transfer=transfer)
