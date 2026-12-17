"""Describe runtime inputs independently of the previous push (pushes may be skipped)."""
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path


def backend_key(repo, commit):
    # Include build inputs shared with the web app. Changes in dependencies require an image.
    inputs = [
        "core", "packages/session-contract", "package.json", "pnpm-lock.yaml",
        "pnpm-workspace.yaml", ".dockerignore", "tools/record-build.cjs",
    ]
    tree = subprocess.check_output(["git", "-C", str(repo), "ls-tree", "-rz", commit, "--", *inputs])
    if not tree or b"\tcore/Dockerfile\0" not in tree:
        raise ValueError("Backend inputs not found")
    return hashlib.sha256(tree).hexdigest()


def file_hashes(root):
    files = {}
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            raise ValueError("Web assets must not contain symlinks")
        if path.is_file():
            files[path.relative_to(root).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    return files


def describe(commit, web, output):
    dist = web / "dist"
    version = json.loads((dist / "version.json").read_bytes())
    if not re.fullmatch("[0-9a-f]{40}", commit) or not version.get("buildId") or not (dist / "index.html").is_file():
        raise ValueError("Missing release metadata")
    manifest = {"commit": commit, "version": version, "fileHashes": file_hashes(dist)}
    (web / "manifest.json").write_text(json.dumps(manifest, sort_keys=True))
    metadata = {
        "schema": 2, "commit": commit, "buildId": version["buildId"],
        "backend": backend_key(".", commit), "platform": "linux/amd64",
    }
    (output / "release.json").write_text(json.dumps(metadata, sort_keys=True))


if __name__ == "__main__":
    describe(sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]))
