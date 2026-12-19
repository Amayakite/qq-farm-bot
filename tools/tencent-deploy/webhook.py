"""Unprivileged notification receiver. A delivery can only wake the independent puller."""
import hashlib
import hmac
import http.server
import json
import os
import secrets
import socket
import socketserver
import tempfile
from pathlib import Path

from release_config import REPO, SHA, WORKFLOW
import release_status

MAX_BODY = 4 << 20
PATH = "/_farm/github"


def notification(key, signature, event, body):
    expected = "sha256=" + hmac.new(key, body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected.encode(), signature.encode()):
        raise PermissionError("Invalid signature")
    payload = json.loads(body)
    if payload.get("repository", {}).get("full_name") != REPO:
        return None
    run_id = None
    if event == "push" and payload.get("ref") == "refs/heads/master" and not payload.get("deleted"):
        commit = payload.get("after")
    elif event == "workflow_run" and payload.get("action") == "completed":
        run = payload.get("workflow_run", {})
        if (run.get("path") != WORKFLOW or run.get("head_branch") != "master"
                or run.get("head_repository", {}).get("full_name") != REPO
                or run.get("event") not in ("push", "workflow_dispatch")):
            return None
        commit = run.get("head_sha")
        run_id = run.get("id")
        if type(run_id) is not int or not 0 < run_id < 10**19:
            return None
    else:
        return None
    if not isinstance(commit, str) or not SHA.fullmatch(commit):
        return None
    return f"{commit} {run_id}" if run_id else commit


class Handler(http.server.BaseHTTPRequestHandler):
    timeout = 6

    def log_message(self, *args):
        pass  # Never log request headers or commit messages.

    def do_GET(self):
        if self.path.partition("?")[0] not in ("/deploy", "/deploy/"):
            return self.send_error(404)
        nonce = secrets.token_urlsafe(18)
        body = release_status.page(REPO, nonce)
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Robots-Tag", "noindex, nofollow")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy",
                         f"default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-{nonce}'; "
                         "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    do_HEAD = do_GET

    def do_POST(self):
        if self.path != PATH:
            return self.send_error(405)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= MAX_BODY or "Transfer-Encoding" in self.headers:
                return self.send_error(400)
            event = self.headers.get("X-GitHub-Event", "")
            signature = self.headers.get("X-Hub-Signature-256", "")
            body = self.rfile.read(size)
            if len(body) != size:
                return self.send_error(400)
            signal = notification(self.server.key, signature, event, body)
            if signal:
                with tempfile.NamedTemporaryFile(dir=self.server.directory, delete=False) as f:
                    f.write((signal + "\n").encode())
                os.replace(f.name, self.server.directory / "commit")
                print(f"Received {event} for master {signal}", flush=True)
            self.send_response(202 if signal else 204)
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
