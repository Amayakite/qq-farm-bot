"""Offline checks for the release mirror catalog, transport and failover."""
import concurrent.futures
import hashlib
import io
import json
import os
import tempfile
import time
import unittest
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import Mock, patch

import github_release as gh
import mirror_pool as mirrors


def response(body, status=200, **headers):
    stream = io.BytesIO(body)
    stream.status, stream.headers = status, headers
    return stream


def node(host):
    return dict(domain=host, url="https://" + host, url_template="{node_url}/{github_url}",
                capabilities=["release"])


def feed(nodes, age=0):
    updated = datetime.fromtimestamp(time.time() - age, timezone.utc)
    return dict(schema_version="1", source="MirrorHub", source_url=mirrors.PROVIDER,
                updated_at=updated.isoformat().replace("+00:00", "Z"), nodes=nodes)


class Catalog(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)

    def test_allow_only_reviewed_release_domains_and_exact_prefixes(self):
        valid = node(mirrors.REVIEWED[2])
        other = node(mirrors.REVIEWED[3])
        nodes = [None, valid, valid, node("127.0.0.1"), node("attacker.invalid"),
                 dict(other, url="https://user@localhost"), dict(other, url_template="{github_url}"),
                 dict(other, capabilities="release"), dict(other, capabilities=["raw"])]
        result = mirrors.parse_catalog(feed(nodes), time.time())
        self.assertEqual(result["hosts"], [valid["domain"]])

    def test_rejected_or_unavailable_catalog_keeps_builtin_routes(self):
        valid = feed([node(mirrors.REVIEWED[2])])
        for payload in [[], dict(valid, source_url="https://untrusted.invalid"), dict(valid, updated_at=0),
                        dict(valid, schema_version="2"), feed(valid["nodes"], mirrors.MAX_AGE + 10),
                        feed(valid["nodes"], -600), feed([node("localhost")])]:
            with self.assertRaises(ValueError):
                mirrors.parse_catalog(payload, time.time())
        for body in [b"{", b" " * mirrors.MAX_BYTES + json.dumps(valid).encode()]:
            opener = Mock()
            opener.return_value.open.return_value = response(body)
            self.assertEqual(mirrors.candidates(self.folder, opener), [*mirrors.PREFERRED, *mirrors.LEGACY])
            self.assertFalse((self.folder / "mirror-pool.json").exists())

    def test_cache_is_filtered_again_and_expires_even_when_offline(self):
        host = mirrors.REVIEWED[2]
        opener = Mock()
        opener.return_value.open.side_effect = [
            response(json.dumps(feed([node(host)])).encode()), TimeoutError(), TimeoutError()]
        self.assertEqual(mirrors.candidates(self.folder, opener), [host])
        opener.assert_called_once_with()
        request = opener.return_value.open.call_args.args[0]
        self.assertEqual(request.full_url, mirrors.CATALOG)
        cache = self.folder / "mirror-pool.json"
        saved = json.loads(cache.read_text())
        saved["hosts"].extend(["127.0.0.1", "unknown.invalid"])
        cache.write_text(json.dumps(saved))
        self.assertEqual(mirrors.candidates(self.folder, opener), [host])
        self.assertEqual(opener.call_count, 1)
        os.utime(cache, (0, 0))
        self.assertEqual(mirrors.candidates(self.folder, opener), [host])
        cache.write_text(json.dumps(dict(saved, updated=0)))
        self.assertEqual(mirrors.candidates(self.folder, opener), [*mirrors.PREFERRED, *mirrors.LEGACY])
        self.assertEqual(opener.call_count, 3)

    def test_no_catalog_redirect_or_redirect_to_another_mirror(self):
        host, other = mirrors.PREFERRED
        request = urllib.request.Request("https://" + host)
        for allowed, target in [((), "https://github.com"), (gh.allowed_hosts(host), "https://" + other),
                                (gh.allowed_hosts(host), "http://" + host),
                                (gh.allowed_hosts(host), "https://localhost")]:
            with self.assertRaises(gh.InvalidRelease):
                gh.Redirects(allowed).redirect_request(request, None, 302, "Found", {}, target)


class Routing(unittest.TestCase):
    def test_three_fastest_share_work_and_failed_node_yields_to_reserve(self):
        routes = [mirrors.Route(str(rate), "", speed=rate) for rate in [30, 60, 120, 10]]
        for _ in range(gh.WORKERS):
            mirrors.choose(routes).busy += 1
        self.assertEqual([r.busy for r in routes], [1, 1, 3, 0])
        routes[2].failed()
        self.assertIs(mirrors.choose(routes), routes[3])
        routes[2].success(500)  # An older request finishing must not undo the cooldown.
        self.assertNotIn(routes[2], mirrors.active(routes))
        routes[2].cooldown = 0
        self.assertIn(routes[2], mirrors.active(routes))

    def test_probe_uses_real_range_without_retaining_bytes(self):
        route = mirrors.Route("example.invalid", "https://example.invalid/public")
        n = gh.PROBE_BYTES
        headers = {"Content-Range": f"bytes 5-{4 + n}/{5 + n}"}
        with patch.object(gh, "opener") as opener:
            client = opener.return_value
            client.open.return_value = response(b"x" * n, 206, **headers)
            self.assertGreater(gh.read_range(route, 5, 4 + n, 5 + n, time.monotonic() + 10), 0)
            req = client.open.call_args.args[0]
            self.assertEqual(req.get_header("Range"), f"bytes=5-{4 + n}")
            self.assertEqual(req.get_header("Accept-encoding"), "identity")
            self.assertEqual(req.full_url, route.url)
            for extra in [{"Content-Encoding": "gzip"}, {"Content-Length": "1"}, {}]:
                client.open.return_value = response(b"short", 206, **headers, **extra)
                with self.assertRaises(gh.InvalidRelease):
                    gh.read_range(route, 5, 4 + n, 5 + n, time.monotonic() + 10)

    def test_slow_trickle_keeps_bytes_for_next_source(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(gh, "opener") as opener:
            dest = Path(tmp) / "0"
            route = mirrors.Route("example.invalid", "https://example.invalid/public")
            opener.return_value.open.return_value = response(b"go", 206, **{"Content-Range": "bytes 0-3/4"})
            with patch.object(gh.time, "monotonic", side_effect=[0, 6]), self.assertRaises(TimeoutError):
                gh.read_range(route, 0, 3, 4, 60, dest)
            self.assertEqual(dest.read_bytes(), b"go")

    def test_interrupted_block_continues_at_exact_offset_on_second_host(self):
        routes = [(h, "https://" + h + "/public") for h in ("one.invalid", "two.invalid")]
        asset = dict(name="web.tar.gz", size=4, digest="sha256:" + hashlib.sha256(b"good").hexdigest())
        with tempfile.TemporaryDirectory() as tmp, patch.object(gh, "opener") as opener, patch.object(gh, "measure"):
            dest = Path(tmp) / "web.tar.gz.part"
            client = opener.return_value
            client.open.side_effect = [
                response(b"go", 206, **{"Content-Range": "bytes 0-3/4"}),
                response(b"od", 206, **{"Content-Range": "bytes 2-3/4"})]
            gh.ranged_download(routes, asset, dest)
            self.assertEqual([(c.args[0].host, c.args[0].get_header("Range")) for c in client.open.call_args_list],
                             [("one.invalid", "bytes=0-3"), ("two.invalid", "bytes=2-3")])
            self.assertEqual(dest.read_bytes(), b"good")

    def test_completed_blocks_do_not_need_network_after_restart(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(gh, "opener") as opener:
            dest = Path(tmp) / "web.tar.gz.part"
            parts = dest.with_suffix(".ranges")
            parts.mkdir()
            asset = dict(name="web.tar.gz", size=4, digest="sha256:" + hashlib.sha256(b"good").hexdigest())
            (parts / "digest").write_text(asset["digest"])
            (parts / "0").write_bytes(b"good")
            gh.ranged_download([], asset, dest)
            opener.assert_not_called()
            self.assertEqual(dest.read_bytes(), b"good")

    def test_catalog_cannot_override_public_asset_urls_or_drop_direct_origin(self):
        url = "https://github.com/Amayakite/qq-farm-bot/releases/download/farm-example/web.tar.gz"
        asset = {"browser_download_url": url}
        with patch.object(mirrors, "candidates", return_value=list(mirrors.REVIEWED)):
            routes = gh.range_sources(asset, None)
        self.assertEqual(routes[0], ("github.com", url))
        self.assertEqual(len(routes), len(set(routes)))
        for host, path in routes[1:]:
            self.assertIn(host, mirrors.REVIEWED)
            self.assertEqual(path, f"https://{host}/{url}")

    def test_probe_misses_are_excluded_when_three_healthy_sources_answer(self):
        routes = [mirrors.Route(str(n), "") for n in range(7)]

        def probe(route, *args):
            if route.host == "1":
                raise TimeoutError()
            if route.host in ("0", "4"):
                return None
            return int(route.host) * 1024

        with patch.object(gh, "read_range", side_effect=probe), \
                concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            gh.measure(pool, routes, 0, 1048576)
        self.assertEqual([r.host for r in mirrors.active(routes)], ["5", "3", "2"])
        self.assertTrue(routes[0].whole_only)
        self.assertGreater(routes[1].cooldown, time.monotonic())
        self.assertEqual(routes[6].speed, 0)
