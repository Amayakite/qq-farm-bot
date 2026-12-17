"""Run with python3 -B -m unittest discover -s tools/tencent-deploy (no network or Docker)."""
import hashlib
import hmac
import io
import json
import os
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, call, patch

import deploy
import github_release as gh
import release_status as status
import webhook

OLD, NEW = "1" * 40, "2" * 40
META = {"commit": NEW, "buildId": "new", "backend": "b" * 64}
RUN = {"head_sha": NEW, "head_branch": "master", "path": gh.WORKFLOW, "event": "push",
       "head_repository": {"full_name": gh.REPO}, "run_number": 4, "run_attempt": 1,
       "id": 11, "status": "completed", "conclusion": "success"}


class Events(unittest.TestCase):
    def receive(self, event, data):
        key = b"test"
        body = json.dumps({"repository": {"full_name": gh.REPO}, **data}).encode()
        sig = "sha256=" + hmac.new(key, body, hashlib.sha256).hexdigest()
        return webhook.notification(key, sig, event, body)

    def test_signed_push_and_workflow(self):
        self.assertEqual(self.receive("push", {"ref": "refs/heads/master", "after": NEW}), NEW)
        self.assertEqual(self.receive("workflow_run", {"action": "completed", "workflow_run": RUN}), NEW + " 11")
        for invalid in [None, -2, True, "4?branch=dev"]:
            self.assertIsNone(self.receive("workflow_run", {"action": "completed", "workflow_run": {**RUN, "id": invalid}}))
        self.assertIsNone(self.receive("workflow_run", {"action": "in_progress", "workflow_run": RUN}))
        self.assertIsNone(self.receive("push", {"ref": "refs/heads/dev", "after": NEW}))
        self.assertIsNone(self.receive("push", {"ref": "refs/heads/master", "after": NEW,
                                                "repository": {"full_name": "other/farm"}}))
        with self.assertRaises(PermissionError):
            webhook.notification(b"test", "bad", "push", b"not even JSON")

    def test_exact_successful_workflow(self):
        with patch.object(gh, "api", return_value={"workflow_runs": [RUN]}):
            self.assertTrue(gh.workflow_passed(NEW))
            self.assertFalse(gh.workflow_passed(OLD))
        for change in [{"status": "in_progress"}, {"conclusion": "failure"}, {"event": "pull_request"},
                       {"head_branch": "dev"}, {"path": "other.yml"}, {"head_repository": None}]:
            with patch.object(gh, "api", return_value={"workflow_runs": [{**RUN, **change}]}):
                self.assertFalse(gh.workflow_passed(NEW))
        with patch.object(gh, "api", return_value={"workflow_runs": [
                RUN, {**RUN, "run_attempt": 2, "conclusion": "cancelled"}]}):
            self.assertFalse(gh.workflow_passed(NEW))

    def test_direct_run_must_match_notification_and_workflow(self):
        with patch.object(gh, "api", return_value=RUN) as api:
            self.assertTrue(gh.workflow_passed(NEW, 11))
            api.assert_called_once_with("/actions/runs/11")
            self.assertFalse(gh.workflow_passed(OLD, 11))
            with self.assertRaises(gh.InvalidRelease):
                gh.workflow_passed(NEW, 12)
        for change in [{"head_branch": "old"}, {"path": "other.yml"}, {"conclusion": "failure"}]:
            with patch.object(gh, "api", return_value={**RUN, **change}):
                self.assertFalse(gh.workflow_passed(NEW, 11))

    def test_no_rewind(self):
        with patch.object(gh, "api", return_value={"status": "diverged", "merge_base_commit": {"sha": OLD}}):
            with self.assertRaises(gh.InvalidRelease):
                gh.check_forward(OLD, NEW)

    def test_push_and_completion_revalidate_github_metadata(self):
        with patch.object(gh, "opener") as client:
            def github_response(obj):
                return io.BytesIO(json.dumps(obj).encode())
            client.return_value.open.side_effect = [
                github_response({"ref": "refs/heads/master", "object": {"type": "commit", "sha": NEW}}),
                github_response({"workflow_runs": [RUN]}),
            ]
            self.assertEqual(gh.head(), NEW)
            self.assertTrue(gh.workflow_passed(NEW))
            for call in client.return_value.open.call_args_list:
                request = call.args[0]
                self.assertTrue(request.full_url.startswith(gh.API + "/"))
                self.assertEqual(request.get_header("Cache-control"), "no-cache")


class Assets(unittest.TestCase):
    def setUp(self):
        sandbox = tempfile.TemporaryDirectory()
        self.addCleanup(sandbox.cleanup)
        self.root = Path(sandbox.name)
        self.asset = {"name": "web.tar.gz", "id": 1, "browser_download_url": "https://github.com/test",
                      "size": 4, "digest": "sha256:" + hashlib.sha256(b"good").hexdigest()}

    def test_corrupt_cache_and_proxy_cannot_install_bad_bytes(self):
        (self.root / "web.tar.gz").write_bytes(b"evil")
        def respond(data):
            stream = io.BytesIO(data)
            stream.status = 200
            return stream
        client = Mock()
        client.open.side_effect = [respond(b"bad!"), respond(b"good")]
        with patch.object(gh, "opener", return_value=client):
            self.assertEqual(gh.download(self.asset, self.root).read_bytes(), b"good")
            self.assertEqual(gh.download(self.asset, self.root).read_bytes(), b"good")
            self.assertEqual(client.open.call_count, 2)

    def test_range_validation_and_final_digest(self):
        def respond(data, header):
            stream = io.BytesIO(data)
            stream.status = 206
            stream.headers = {"Content-Range": header}
            return stream
        sources = [("example.invalid", "https://example.invalid/")]
        for data, header, error in [(b"evil", "bytes 0-3/4", gh.InvalidRelease),
                                    (b"good", "bytes 1-4/5", TimeoutError)]:
            with patch.object(gh, "opener") as client, self.assertRaises(error):
                client.return_value.open.side_effect = lambda *args, **kwargs: respond(data, header)
                gh.ranged_download(sources, self.asset, self.root / header[6:9])
        with patch.object(gh, "opener") as client:
            client.return_value.open.return_value = respond(b"good", "bytes 0-3/4")
            gh.ranged_download(sources, self.asset, self.root / "ok")
            self.assertEqual((self.root / "ok").read_bytes(), b"good")

    def test_range_resume_after_interruption(self):
        target = self.root / "file.part"
        sources = [("example.invalid", "https://example.invalid/")]
        first, last = io.BytesIO(b"go"), io.BytesIO(b"od")
        first.status = last.status = 206
        first.headers = {"Content-Range": "bytes 0-3/4"}
        last.headers = {"Content-Range": "bytes 2-3/4"}
        with patch.object(gh, "opener") as client:
            client.return_value.open.side_effect = [first, TimeoutError(), last]
            with self.assertRaises(TimeoutError):
                gh.ranged_download(sources, self.asset, target)
            self.assertFalse(target.exists())
            gh.ranged_download(sources, self.asset, target)
            self.assertEqual(client.return_value.open.call_args.args[0].get_header("Range"), "bytes=2-3")
            self.assertEqual(target.read_bytes(), b"good")

    def test_rangeless_sources_use_verified_whole_file(self):
        content = b"x" * (9 << 20)
        asset = {**self.asset, "size": len(content), "digest": "sha256:" + hashlib.sha256(content).hexdigest()}
        def whole(*args, **kwargs):
            stream = io.BytesIO(content)
            stream.status = 200
            return stream
        with patch.object(gh, "opener") as client:
            client.return_value.open.side_effect = whole
            self.assertTrue(gh.has_digest(gh.download(asset, self.root), asset))
            self.assertFalse((self.root / "web.tar.gz.ranges").exists())

    def test_publication_needs_github_digest_and_exact_identity(self):
        tag = "farm-" + NEW
        files = [{**self.asset, "name": name, "state": "uploaded", "uploader": {"login": "github-actions[bot]"},
                  "browser_download_url": f"https://github.com/{gh.REPO}/releases/download/{tag}/{name}"}
                 for name in gh.LIMITS]
        valid = {"tag_name": tag, "target_commitish": NEW, "draft": False, "prerelease": True, "assets": files,
                 "author": {"login": "github-actions[bot]"}}
        with patch.object(gh, "api", return_value=valid):
            self.assertEqual(set(gh.assets_for(NEW)), set(gh.LIMITS))
        for change in [{"draft": True}, {"prerelease": False}, {"target_commitish": OLD}, {"tag_name": "latest"},
                       {"author": {"login": "other"}}, {"assets": files + [files[0]]},
                       {"assets": [{**files[0], "uploader": {"login": "other"}}, *files[1:]]},
                       {"assets": [{**files[0], "digest": None}, *files[1:]]}]:
            with patch.object(gh, "api", return_value={**valid, **change}), self.assertRaises(gh.InvalidRelease):
                gh.assets_for(NEW)

    def test_split_bundle_requires_complete_matching_manifest(self):
        def pack(name, files):
            path = self.root / name
            with tarfile.open(path, "w:gz") as archive:
                for key, data in files.items():
                    info = tarfile.TarInfo(key)
                    info.size = len(data)
                    archive.addfile(info, io.BytesIO(data))
            return path
        version = {"buildId": META["buildId"]}
        web = {"dist/index.html": b"ok", "dist/version.json": json.dumps(version).encode()}
        art = {"dist/activity-assets/a.png": b"picture"}
        hashes = {k[5:]: hashlib.sha256(v).hexdigest() for k, v in {**web, **art}.items()}
        manifest = {"commit": NEW, "version": version, "fileHashes": hashes}
        archive = pack("web.tgz", {**web, "manifest.json": json.dumps(manifest).encode()})
        root = gh.extract_web(archive, self.root / "valid", META, pack("art.tgz", art))
        self.assertEqual(gh.file_hashes(root), hashes)
        for n, data in enumerate([{}, {"dist/activity-assets/a.png": b"bad"}, {"dist/wrong.js": b"bad"}]):
            with self.assertRaises(gh.InvalidRelease):
                gh.extract_web(archive, self.root / f"bad{n}", META, pack("art.tgz", data))

    def test_archive_cannot_escape_or_link(self):
        for name, kind in [("dist/../../escape", tarfile.REGTYPE), ("/etc/test", tarfile.REGTYPE),
                           ("dist/link", tarfile.SYMTYPE), ("dist/hardlink", tarfile.LNKTYPE)]:
            source = self.root / "bad.tar.gz"
            with tarfile.open(source, "w:gz") as archive:
                info = tarfile.TarInfo(name)
                info.type = kind
                info.linkname = "escape"
                archive.addfile(info)
            with self.assertRaises(gh.InvalidRelease):
                gh.extract_web(source, self.root / "out", META)
        self.assertFalse((self.root / "escape").exists())

    def test_image_ipc_mismatch_stops_before_replacement(self):
        with patch.object(deploy, "run", side_effect=["", f"linux/amd64 {NEW}", '[2,"new"]', "1"]) as cmd:
            with self.assertRaisesRegex(gh.InvalidRelease, "IPC"):
                deploy.prepare_image(self.root / "image", META)
            self.assertNotIn("stop", str(cmd.call_args_list))


class Deployment(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.runtime = self.root / "runtime"
        self.runtime.mkdir()
        (self.root / "backups").mkdir()
        self.old_compose = "services:\n  qq-farm-classic:\n    image: local/qq-farm-classic:" + OLD[:12] + "\n"
        self.marker = self.root / "deployed-commit"
        self.compose = self.root / "compose.yaml"
        self.compose.write_text(self.old_compose)
        self.marker.write_text(OLD + "\n")
        public_status = patch.multiple(status, marker=self.marker, FILE=self.root / "status.json")
        public_status.start()
        self.addCleanup(public_status.stop)
        self.pointer = self.runtime / "active-web.json"
        self.old_pointer = {"managedBy": deploy.OWNER, "webRoot": "/app/runtime/web-releases/before"}
        deploy.write_json(self.pointer, self.old_pointer)
        self.dist = self.root / "dist"
        self.dist.mkdir()
        (self.dist / "index.html").write_text("test")
        self.cmd = Mock(return_value="ok")
        self.health = Mock()
        replacements = patch.multiple(deploy, BASE=self.root, RUNTIME=self.runtime, DATA=self.root,
                                      LOGS=self.root, COMPOSE=("docker", "compose"), run=self.cmd,
                                      public=lambda path: '{"buildId":"old"}', check_mounts=Mock(),
                                      auth_idle=lambda: True, health=self.health)
        replacements.start()
        self.addCleanup(replacements.stop)

    def test_hot_switch_never_stops_app(self):
        deploy.activate(META, OLD, "web", self.dist)
        self.cmd.assert_not_called()
        self.assertEqual(self.marker.read_text().strip(), NEW)
        web = deploy.read_json(self.pointer)
        self.assertEqual(web["fallbackRoots"], [self.old_pointer["webRoot"]])
        self.assertEqual(deploy.current_backend(NEW), META["backend"])
        self.assertEqual(status.snapshot()["phase"], "live")
        self.assertEqual(status.snapshot()["live"], NEW)

    def test_public_page_build_download_and_failure(self):
        deploy.update(notified=(NEW, None))
        self.assertIn("正在发布", status.page(gh.REPO).decode())
        status.report("download", NEW, 123, "image", parts=(3, 7))
        body = status.page(gh.REPO).decode()
        for value in ("3 / 7", OLD[:9], NEW[:9], "actions/runs/123", "应用镜像和网页"):
            self.assertIn(value, body)
        self.assertNotIn(OLD, body)
        with patch.object(gh, "api", return_value={**RUN, "conclusion": "failure"}):
            deploy.update(notified=(NEW, 11))
        self.assertIn("构建失败", status.page(gh.REPO).decode())
        self.assertEqual(status.snapshot()["live"], OLD)

    def test_status_does_not_expose_raw_values_or_stay_active_forever(self):
        status.report("download", NEW, 11)
        data = {**status.snapshot(), "run": "<script>", "target": "sensitive", "error": "private details"}
        status.FILE.write_text(json.dumps(data))
        body = status.page(gh.REPO).decode()
        for text in ("<script>", "sensitive", "private details"):
            self.assertNotIn(text, body)
        status.FILE.write_text(json.dumps({**data, "updated": 1}))
        self.assertIn("状态暂未更新", status.page(gh.REPO).decode())
        status.FILE.write_text("invalid")
        self.assertIn("状态暂未更新", status.page(gh.REPO).decode())

    def test_missing_status_dir_does_not_block_deployment(self):
        with patch.object(status, "FILE", self.root / "missing" / "status.json"):
            deploy.activate(META, OLD, "web", self.dist)
        self.assertEqual(self.marker.read_text().strip(), NEW)

    def test_only_inactive_owned_web_directories_are_retired(self):
        root = self.runtime / "web-releases"
        root.mkdir()
        old = root / "before"
        old.mkdir()
        names = [f"ci-{NEW}-{i}" for i in range(9)]
        for name in names:
            (root / name).mkdir()
            backup = deploy.release_dir(name)
            backup.mkdir()
            deploy.write_json(backup / "transaction.json", {"kind": "web", "release": name})
        deploy.retain_web_releases({"webRoot": names[-1], "fallbackRoots": [names[0]]})
        self.assertEqual({p.name for p in root.iterdir()}, {old.name, names[0], *names[-5:]})
        self.assertEqual(len(list((self.root / "backups").iterdir())), len(names))

    def test_pause_before_check(self):
        (self.root / "ci-paused").touch()
        with patch.object(gh, "head") as check:
            deploy.update()
            check.assert_not_called()

    def test_notifications_during_update_trigger_one_more_check(self):
        event = self.root / "event"
        with patch.object(deploy, "NOTIFICATION", event), patch.object(deploy, "update") as update:
            update.side_effect = lambda *args: event.write_text("new signal")
            deploy.check_notifications()
            self.assertEqual(update.call_count, 2)
            update.reset_mock()
            deploy.check_notifications(verify=True)
            self.assertEqual(update.call_count, 1)

    def test_push_waits_for_exact_run_before_querying_branch(self):
        signal = self.root / "signal"
        signal.write_text(NEW + "\n")
        with patch.object(deploy, "NOTIFICATION", signal), patch.object(gh, "head", return_value=OLD) as head, \
             patch.object(gh, "workflow_passed", return_value=False) as passed, patch.object(gh, "assets_for") as assets:
            deploy.check_notifications()
            passed.assert_not_called()
            head.assert_not_called()
            signal.write_text(NEW + " 11\n")
            deploy.check_notifications()
            passed.assert_called_once_with(NEW, 11)
            head.assert_not_called()
            passed.return_value = True
            deploy.check_notifications()
            head.assert_called_once()
            assets.assert_not_called()

    def test_periodic_check_ignores_old_or_invalid_notifications(self):
        signal = self.root / "signal"
        with patch.object(deploy, "NOTIFICATION", signal):
            signal.write_text(NEW + "\n")
            os.utime(signal, (1, 1))
            self.assertIsNone(deploy.notification()[1])
            signal.write_text(NEW + "/other")
            self.assertIsNone(deploy.notification()[1])
            signal.unlink()
            signal.symlink_to(self.marker)
            self.assertIsNone(deploy.notification()[1])

    def test_completion_checks_run_id_then_latest_attempt_before_switch(self):
        deploy.write_json(self.root / "ci-current.json", {**META, "commit": OLD})
        event = self.root / "event"
        event.write_text(NEW + " 11\n")
        for latest_success in (True, False):
            with patch.object(deploy, "NOTIFICATION", event), patch.object(gh, "head", return_value=NEW) as head, \
                 patch.object(gh, "workflow_passed", side_effect=[True, latest_success]) as passed, \
                 patch.object(gh, "check_forward") as forward, patch.object(gh, "assets_for", return_value={"web.tar.gz": {}}), \
                 patch.object(gh, "metadata", return_value=META), patch.object(gh, "download"), \
                 patch.object(gh, "extract_web", return_value=self.dist), patch.object(deploy, "activate") as activate:
                deploy.check_notifications()
                self.assertEqual(passed.call_args_list, [call(NEW, 11), call(NEW)])
                forward.assert_called_once_with(OLD, NEW)
                self.assertEqual(head.call_count, 2)
                if latest_success:
                    activate.assert_called_once_with(META, OLD, "web", self.dist)
                else:
                    activate.assert_not_called()

    def test_image_switch_only_replaces_business_container(self):
        image = "local/qq-farm-classic:" + NEW
        deploy.activate(META, OLD, "image", image)
        self.assertIn(image, self.compose.read_text())
        self.assertFalse(self.pointer.exists())
        self.assertEqual(self.marker.read_text().strip(), NEW)
        self.assertNotIn(deploy.HOST, str(self.cmd.call_args_list))
        self.assertIn("--no-build", str(self.cmd.call_args_list))

    def test_health_failure_restores_old_web_and_blocks_restart_loop(self):
        self.health.side_effect = [RuntimeError("bad"), None]
        with self.assertRaises(RuntimeError):
            deploy.activate(META, OLD, "web", self.dist)
        self.assertEqual(deploy.read_json(self.pointer), self.old_pointer)
        self.assertEqual(self.marker.read_text().strip(), OLD)
        self.assertEqual(status.snapshot()["phase"], "reverted")
        with patch.object(gh, "head", return_value=NEW), patch.object(gh, "workflow_passed") as called:
            deploy.update()
            called.assert_not_called()

    def test_bad_image_restores_previous_compose_and_web(self):
        self.health.side_effect = [RuntimeError("bad"), None]
        with self.assertRaises(RuntimeError):
            deploy.activate(META, OLD, "image", "local/qq-farm-classic:" + NEW)
        self.assertEqual(self.compose.read_text(), self.old_compose)
        self.assertEqual(deploy.read_json(self.pointer), self.old_pointer)
        self.assertEqual(self.marker.read_text().strip(), OLD)
        self.assertEqual(self.health.call_args.args[0], "old")

    def test_interrupted_switch_recovers_before_next_check(self):
        self.health.side_effect = [RuntimeError("bad"), RuntimeError("still starting"), None]
        with self.assertRaises(RuntimeError):
            deploy.activate(META, OLD, "image", "local/qq-farm-classic:" + NEW)
        self.assertTrue((self.root / "ci-pending.json").exists())
        deploy.recover()
        self.assertFalse((self.root / "ci-pending.json").exists())
        self.assertEqual(deploy.read_json(self.pointer), self.old_pointer)

    def test_skips_incomplete_and_duplicate_releases(self):
        with patch.object(gh, "head", return_value=OLD), patch.object(gh, "workflow_passed") as run:
            deploy.update()
            run.assert_not_called()
        with patch.object(gh, "head", return_value=NEW), patch.object(gh, "workflow_passed", return_value=False), \
             patch.object(gh, "assets_for") as release:
            deploy.update()
            release.assert_not_called()

    def test_new_push_during_transfer_cancels_old_switch(self):
        deploy.write_json(self.root / "ci-current.json", {**META, "commit": OLD})
        with patch.object(gh, "head", side_effect=[NEW, "3"*40]), \
             patch.object(gh, "workflow_passed", return_value=True), \
             patch.object(gh, "check_forward"), patch.object(gh, "assets_for", return_value={"web.tar.gz": {}}), \
             patch.object(gh, "metadata", return_value=META), patch.object(gh, "download"), \
             patch.object(gh, "extract_web"), patch.object(deploy, "activate") as activate:
            deploy.update()
            activate.assert_not_called()

    def test_busy_login_defers_backend_without_blocking_future_attempts(self):
        with patch.object(deploy, "auth_idle", return_value=False), self.assertRaisesRegex(gh.InvalidRelease, "login"):
            deploy.activate(META, OLD, "image", "local/qq-farm-classic:" + NEW)
        self.cmd.assert_not_called()
        self.assertFalse((self.root / "ci-pending.json").exists())
        self.assertFalse((self.root / "ci-failed.json").exists())


if __name__ == "__main__":
    unittest.main()
