#!/usr/bin/env bash
# Only compiled runtime files leave the build job. Never ship a working tree or server data.
set -Eeuo pipefail
out=${1:?specify an empty output directory}
commit=${GITHUB_SHA:?missing GITHUB_SHA}
test "$(git rev-parse HEAD)" = "$commit"
image="local/qq-farm-classic:$commit"
tmp=$(mktemp -d)
container=
cleanup() {
    if [[ -n "$container" ]]; then docker rm -v "$container" >/dev/null; fi
    rm -rf -- "$tmp"
}
trap cleanup EXIT
mkdir "$out" "$tmp/context" "$tmp/web"

# In particular, don't send .git, root .env, captures or incidental workflow files to Docker.
git archive "$commit" .dockerignore package.json pnpm-lock.yaml pnpm-workspace.yaml \
    core web packages/session-contract tools/record-build.cjs | tar -x -C "$tmp/context"
docker build --platform linux/amd64 --label "org.opencontainers.image.revision=$commit" \
    -t "$image" -f "$tmp/context/core/Dockerfile" "$tmp/context"

# Export exactly what the image serves, without starting the application.
container=$(docker create --network none "$image")
docker cp "$container:/app/web/dist" "$tmp/web/dist"
docker run --rm --network none --entrypoint node "$image" -e '
  const fs = require("node:fs")
  for (const path of ["client.js", "dist/session/host.js", "../web/dist/index.html", "../web/dist/version.json"])
    fs.accessSync(path, fs.constants.R_OK)
  if (!require("@qq-farm-bot/session-contract").SESSION_IPC_VERSION) process.exit(1)
'
python3 tools/tencent-deploy/package_release.py "$commit" "$tmp/web" "$out"
tar -C "$tmp/web" --exclude=dist/activity-assets -czf "$out/web.tar.gz" dist manifest.json
# Stable metadata keeps unchanged event artwork reusable across deployments.
tar -C "$tmp/web" --sort=name --mtime=@0 --numeric-owner --owner=0 --group=0 --mode='a=rX,u+w' \
    -cf - dist/activity-assets | gzip -n > "$out/activity-assets.tar.gz"
docker image save "$image" | gzip -1 > "$out/linux-amd64.tar.gz"
sha256sum "$out"/*
