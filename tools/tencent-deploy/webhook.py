"""Unprivileged notification receiver. A delivery can only wake the independent puller."""
import hashlib
import hmac
import http.server
import json
import os
import socket
import socketserver
import tempfile
from pathlib import Path

from github_release import REPO, SHA, WORKFLOW

MAX_BODY = 4 << 20
PATH = "/_farm/github"


def notification(key, signature, event, body):
    expected = "sha256=" + hmac.new(key, body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected.encode(), signature.encode()):
        raise PermissionError("Invalid signature")
    payload = json.loads(body)
    if payload.get("repository", {}).get("full_name") != REPO:
        return None
    if event == "push" and payload.get("ref") == "refs/heads/master" and not payload.get("deleted"):
        commit = payload.get("after")
    elif event == "workflow_run" and payload.get("action") == "completed":
        run = payload.get("workflow_run", {})
        if (run.get("path") != WORKFLOW or run.get("head_branch") != "master"
                or run.get("head_repository", {}).get("full_name") != REPO
                or run.get("event") not in ("push", "workflow_dispatch")):
            return None
        commit = run.get("head_sha")
    else:
        return None
    return commit if isinstance(commit, str) and SHA.fullmatch(commit) else None


class Handler(http.server.BaseHTTPRequestHandler):
    timeout = 6

    def log_message(self, *args):
        pass  # Never log request headers or commit messages.

    def do_POST(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if self.path != PATH or not 0 < size <= MAX_BODY or "Transfer-Encoding" in self.headers:
                return self.send_error(400)
            event = self.headers.get("X-GitHub-Event", "")
            signature = self.headers.get("X-Hub-Signature-256", "")
            body = self.rfile.read(size)
            if len(body) != size:
                return self.send_error(400)
            commit = notification(self.server.key, signature, event, body)
            if commit:
                with tempfile.NamedTemporaryFile(dir=self.server.directory, delete=False) as f:
                    f.write((commit + "\n").encode())
                os.replace(f.name, self.server.directory / "commit")
                print(f"Received {event} for master {commit}", flush=True)
            self.send_response(202 if commit else 204)
            self.end_headers()
        except PermissionError:
            self.send_error(403)
        except (ValueError, TypeError, AttributeError, RecursionError):
            self.send_error(400)


if __name__ == "__main__":
    key = (Path(os.environ["CREDENTIALS_DIRECTORY"]) / "webhook").read_bytes()
    if len(key) < 32 or int(os.environ["LISTEN_PID"]) != os.getpid() or os.environ["LISTEN_FDS"] != "1":
        raise RuntimeError("Missing webhook key or systemd socket")
    with socketserver.UnixStreamServer("", Handler, bind_and_activate=False) as server:
        server.socket.close()
        server.socket = socket.socket(fileno=3)
        server.directory = Path(os.environ["RUNTIME_DIRECTORY"])
        server.key = key
        server.serve_forever()
