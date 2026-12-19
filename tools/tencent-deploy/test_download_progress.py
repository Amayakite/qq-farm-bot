"""Offline end-to-end checks of public download statistics and page transitions."""
import hashlib
import io
import json
import re
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import github_release as gh
import release_status as status
import webhook
from download_progress import DownloadProgress
from release_config import PREFERRED, REPO

A, B = PREFERRED
OLD, NEW = "1" * 40, "2" * 40
MIB = 1 << 20
ASSET = {"name": "linux-amd64.tar.gz", "size": 32 * MIB}


class DownloadView(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        marker = self.folder / "marker"
        marker.write_text(OLD)
        paths = patch.multiple(status, FILE=self.folder / "status.json", marker=marker)
        paths.start()
        self.addCleanup(paths.stop)
        status.report("download", NEW, 500, "image")

    def page(self):
        return status.page(REPO, "testNonce").decode()

    def test_speed_and_eta_are_based_on_new_bytes_across_all_nodes(self):
        with patch("download_progress.time.monotonic", return_value=10) as clock:
            meter = DownloadProgress(ASSET, 8 * MIB)
            meter.publish("probing", parts=(3, 16))
            self.assertIn("正在测速", self.page())
            self.assertNotIn(A, self.page())
            clock.return_value = 14
            meter.publish("receiving", [A, A, B], (3, 16))
            meter.add(A, 3 * MIB)
            meter.add(B, MIB)
            clock.return_value = 16
            meter.publish("receiving", [A, B], (5, 16))
            html = self.page()
            for text in ("37%", "12.00 MiB / 32.00 MiB", "已复用 8.00 MiB", "2.00 MiB/s", "约 10 秒",
                         "5 / 16", A, B, "1.50 MiB/s", "512.00 KiB/s", "每 2 秒", "testNonce"):
                self.assertIn(text, html)
            self.assertEqual(html.count(A), 1)
            self.assertEqual(len(status.snapshot()["transfer"]["nodes"]), 2)
            clock.return_value = 17
            meter.publish("receiving", [B], (5, 16))
            self.assertIn("已用", self.page())
            # With no new data the previous throughput expires even if the file is not complete.
            clock.return_value = 23
            meter.publish("receiving", [B], (5, 16))
            self.assertIn("等待数据", self.page())
            self.assertNotIn("约 10 秒", self.page())
            self.assertIn("0 B/s", self.page())

    def test_stale_rate_and_aborted_release_are_never_reported_as_live(self):
        meter = DownloadProgress(ASSET)
        meter.publish("receiving", [A])
        event = status.snapshot()
        event["updated"] = int(time.time()) - 9
        event["transfer"]["nodes"][0].update(rate=MIB, bytes=MIB)
        status.FILE.write_text(json.dumps(event))
        self.assertIn("等待更新", self.page())
        self.assertNotIn("MiB/s", self.page())
        status.report("retry")
        self.assertNotIn("transfer", status.snapshot())
        self.assertNotIn(A, self.page())

    def test_only_verified_summary_survives_switch_and_idle_poll(self):
        meter = DownloadProgress(ASSET)
        meter.add(A, 16 * MIB)
        meter.add(B, 16 * MIB)
        meter.publish("verifying", parts=(16, 16))
        self.assertIn("正在校验", self.page())
        self.assertNotIn("已通过 SHA-256 校验", self.page())
        meter.publish("verified", parts=(16, 16))
        for phase in ("import", "check", "switch", "health", "live", "live"):
            status.report(phase, NEW)
            body = self.page()
            for text in (A, B, "平均速度", "已通过 SHA-256 校验"):
                self.assertIn(text, body)
            self.assertNotIn("本文件预计剩余", body)
            self.assertNotIn("传输中", body)
        status.report("build", "3" * 40)
        self.assertNotIn("transfer", status.snapshot())
        self.assertNotIn(A, self.page())

    def test_new_run_at_same_commit_drops_old_summary(self):
        meter = DownloadProgress(ASSET, ASSET["size"])
        meter.publish("verified")
        status.report("live", NEW)
        self.assertIn("本地复用", self.page())
        status.report("check", NEW, 501)
        self.assertNotIn("本地复用", self.page())

    def test_untrusted_fields_are_never_rendered(self):
        meter = DownloadProgress(ASSET)
        meter.add("evil.invalid/private?token=leak", 50)
        meter.publish("receiving", [A, "evil.invalid"])
        self.assertNotIn("evil.invalid", status.FILE.read_text())
        data = status.snapshot()
        transfer = data["transfer"]
        for bad in (None, "evil.invalid", dict(transfer, name=[]), dict(transfer, nodes=[None]),
                    dict(transfer, resumed=-1), dict(transfer, size=0),
                    dict(transfer, nodes=[dict(transfer["nodes"][0], host='evil.invalid<script>')]),
                    dict(transfer, nodes=[dict(transfer["nodes"][0], active=True)])):
            status.FILE.write_text(json.dumps(dict(data, transfer=bad)))
            page = self.page()
            self.assertNotIn("evil.invalid", page)
            self.assertNotIn('class="transfer ', page)

    def test_whole_file_fallback_resets_counters_and_reports_direct_origin(self):
        good = b"public"
        asset = dict(name="web.tar.gz", id=1, browser_download_url="https://github.com/test",
                     size=len(good), digest="sha256:" + hashlib.sha256(good).hexdigest())
        def stream(data):
            r = io.BytesIO(data)
            r.status = 200
            return r
        with patch.object(gh, "opener") as client:
            client.return_value.open.side_effect = [stream(b"broken") for _ in gh.MIRRORS] + [stream(good)]
            self.assertEqual(gh.download(asset, self.folder).read_bytes(), good)
        transfer = status.snapshot()["transfer"]
        self.assertEqual(transfer["nodes"], [dict(host="api.github.com", rate=0, active=0, bytes=len(good))])
        self.assertIn("GitHub 直连", self.page())
        self.assertNotIn("MirrorHub", self.page())

    def test_only_persisted_range_bytes_are_counted_across_failover(self):
        routes = [(h, "https://" + h + "/public") for h in (A, B)]
        content = b"good"
        asset = dict(name="web.tar.gz", size=4, digest="sha256:" + hashlib.sha256(content).hexdigest())
        dest = self.folder / "web.tar.gz.part"
        parts = dest.with_suffix(".ranges")
        parts.mkdir()
        (parts / "digest").write_text(asset["digest"])
        (parts / "0").write_bytes(b"g")
        one, two = io.BytesIO(b"o"), io.BytesIO(b"od")
        one.status = two.status = 206
        one.headers, two.headers = {"Content-Range": "bytes 1-3/4"}, {"Content-Range": "bytes 2-3/4"}
        with patch.object(gh, "measure"), patch.object(gh, "opener") as client:
            client.return_value.open.side_effect = [one, two]
            gh.ranged_download(routes, asset, dest)
        transfer = status.snapshot()["transfer"]
        self.assertEqual(transfer["resumed"], 1)
        self.assertEqual({n["host"]: n["bytes"] for n in transfer["nodes"]}, {A: 1, B: 2})
        self.assertEqual(transfer["state"], "verified")
        self.assertNotIn("传输中", self.page())

    def test_page_limits_script_to_the_response_nonce_and_disables_cache(self):
        previous = ""
        for _ in range(2):
            http = Mock(path="/deploy", command="GET", wfile=io.BytesIO())
            webhook.Handler.do_GET(http)
            html = http.wfile.getvalue().decode()
            nonce = re.search(r'<script nonce="([^"]+)">', html)[1]
            headers = dict(c.args for c in http.send_header.call_args_list)
            self.assertNotEqual(previous, nonce)
            previous = nonce
            self.assertEqual(headers["Cache-Control"], "no-store")
            self.assertIn("script-src 'nonce-" + nonce + "'", headers["Content-Security-Policy"])
            self.assertIn("connect-src 'self'", headers["Content-Security-Policy"])
            self.assertIn("frame-ancestors 'none'", headers["Content-Security-Policy"])
            self.assertIn('<noscript><meta http-equiv="refresh" content="2">', html)
            self.assertIn("fetch('/deploy'", html)
