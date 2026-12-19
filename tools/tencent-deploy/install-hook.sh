#!/usr/bin/env bash
# Optional fast notifications on the existing HTTPS site. No public listener or Docker access.
set -Eeuo pipefail
umask 077
src=$(cd -- "$(dirname -- "$0")" && pwd)
base=/opt/services/qq-farm-classic
https=/opt/services/https
config="$https/Caddyfile"
app=/usr/local/lib/qq-farm-hook
units=/etc/systemd/system
[[ $(id -u) == 0 && -f "$config" && -f "$base/github-webhook.key" ]]
[[ $(stat -c '%a:%u' "$base/github-webhook.key") == 600:0 ]]
[[ $(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/config"}}{{.Source}}{{end}}{{end}}' caddy) == /var/lib/docker/volumes/https_caddy_config/_data ]]
backup=$(mktemp -d "$https/backups/farm-hook-$(date +%Y%m%d-%H%M%S)-XXXXXXXX")
cp -p "$config" "$backup/"
for file in "$app" "$units/qq-farm-hook.socket" "$units/qq-farm-hook.service"; do
    if [[ -e "$file" ]]; then cp -a "$file" "$backup/"; fi
done
echo "Previous HTTPS configuration: $backup"
python3 - "$config" "$backup/candidate" <<'PY'
from pathlib import Path
import sys
src = Path(sys.argv[1]).read_text()
route = '    reverse_proxy /_farm/github unix//config/qq-farm-hook.sock'
upstream = '    reverse_proxy qq-farm-classic:3007'
if src.count(upstream) != 1 or ('/_farm/github' in src and route not in src):
    raise SystemExit('Review existing farm route before installing')
if route not in src:
    src = src.replace(upstream, '    request_body /_farm/github {\n        max_size 4MB\n    }\n' + route + '\n' + upstream)
for path in ("/deploy", "/deploy/"):
    status = f"    reverse_proxy {path} unix//config/qq-farm-hook.sock"
    if status not in src:
        if f" {path} " in src:
            raise SystemExit("Review the existing status route before installing")
        src = src.replace(upstream, status + "\n" + upstream)
Path(sys.argv[2]).write_text(src)
PY
docker exec -i caddy caddy validate --config - --adapter caddyfile < "$backup/candidate" > "$backup/validate.log" 2>&1
install -d -m 755 "$app"
install -m 644 "$src/"{webhook,release_config,release_status}.py "$src/release_status.html" "$app/"
install -m 644 "$src/"qq-farm-hook.{service,socket} "$units/"
systemctl daemon-reload
systemctl enable --now qq-farm-hook.socket
systemctl restart qq-farm-hook.service
systemctl is-active --quiet qq-farm-hook.service
# The file is a single-file bind mount. Keep its inode on both deployment and rollback.
if ! cmp -s "$backup/candidate" "$config"; then
    cmp -s "$config" "$backup/Caddyfile"
    cat "$backup/candidate" > "$config"
    if ! docker exec caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >"$backup/reload.log" 2>&1; then
        cat "$backup/Caddyfile" > "$config"
        docker exec caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
        exit 1
    fi
fi
