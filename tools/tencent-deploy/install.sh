#!/usr/bin/env bash
# Install manually from a reviewed checkout. The pull service never updates its own code.
set -Eeuo pipefail
umask 077
src=$(cd -- "$(dirname -- "$0")" && pwd)
base=/opt/services/qq-farm-classic
units=/etc/systemd/system
[[ $(id -u) == 0 && -f "$base/deployed-commit" && -x "$base/update.sh" && -f "$base/compose.yaml" ]]
[[ ${1:-} =~ ^https://[a-zA-Z0-9.-]+:[0-9]+$ ]] || { echo 'Pass the public HTTPS origin including port, without a path.' >&2; exit 2; }
for command in python3 curl tar git docker systemctl flock; do command -v "$command" >/dev/null; done
docker compose -f "$base/compose.yaml" config --quiet
exec 9>"$base/.update.lock"
flock -n 9 || { echo 'An update is running.' >&2; exit 1; }
[[ ! -f "$base/ci-pending.json" ]] || { echo 'Recover the interrupted release first.' >&2; exit 1; }
backup=$(mktemp -d "$base/backups/ci-install-$(date +%Y%m%d-%H%M%S)-XXXXXXXX")
for file in "$base/update.sh" "$base/deploy-origin" "$base/ci-pull" "$units/"qq-farm-release.{service,timer,path}; do
    if [[ -e "$file" ]]; then cp -a "$file" "$backup/"; fi
done
install -d -m 700 "$base/ci-pull"
install -d -m 755 /var/lib/qq-farm-release
for file in release_config.py release_status.py download_progress.py deploy.py mirror_pool.py github_release.py package_release.py; do
    install -m 600 "$src/$file" "$base/ci-pull/$file"
done
if [[ ! -f /var/lib/qq-farm-release/status.json ]]; then
    (cd "$base/ci-pull" && python3 -EsB -c 'import release_status as s, deploy; s.marker = deploy.BASE / "deployed-commit"; s.report("paused" if (deploy.BASE / "ci-paused").exists() else "live", s.marker.read_text().strip())')
fi
printf '%s\n' "$1" > "$base/deploy-origin"
cat > "$base/.update-next" <<'EOF'
#!/bin/sh
exec /usr/bin/python3 -EsBu /opt/services/qq-farm-classic/ci-pull/deploy.py "$@"
EOF
chmod 700 "$base/.update-next"
"$base/.update-next" --help >/dev/null
mv "$base/.update-next" "$base/update.sh"
install -m 644 "$src/"qq-farm-release.{service,timer,path} "$units/"
systemctl daemon-reload
echo "Installed the release puller. Previous configuration: $backup"
echo 'Verify with update.sh --verify before enabling qq-farm-release.timer.'
