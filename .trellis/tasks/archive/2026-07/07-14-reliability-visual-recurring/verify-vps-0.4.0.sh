#!/usr/bin/env bash
set -euo pipefail

service_name="markdown-todolist-sync.service"
current_dir="/opt/markdown-todolist-sync"
backup_dir="/opt/markdown-todolist-sync.backup.20260715115704"
env_file="/etc/markdown-todolist-sync.env"

set -a
. "$env_file"
set +a
port="${TODO_PORT:-43158}"
base_url="http://127.0.0.1:${port}"

printf '%s\n' '--- service ---'
systemctl is-active "$service_name"
systemctl show "$service_name" -p MainPID -p ActiveEnterTimestamp -p SubState --no-pager

printf '%s\n' '--- release ---'
node -p "require('$current_dir/package.json').version"
curl -fsS --max-time 5 "$base_url/health"
printf '\n'
pwa_status=$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' "$base_url/")
test "$pwa_status" = "200"
printf 'local_pwa_http=%s\n' "$pwa_status"

printf '%s\n' '--- authenticated read-only APIs ---'
auth_header="Authorization: Bearer ${TODO_ACCESS_KEY}"
curl -fsS --max-time 5 -H "$auth_header" "$base_url/api/capabilities" | python3 -c 'import json, sys; value = json.load(sys.stdin); features = value.get("features", {}); assert value.get("protocolVersion") == 3; assert all(features.get(key) is True for key in ("nestedTodos", "backups", "recurringTodos")); print("capabilities=ok")'
curl -fsS --max-time 5 -H "$auth_header" "$base_url/api/snapshot" | python3 -c 'import json, sys; snapshot = json.load(sys.stdin); lists = snapshot.get("lists", []); print("snapshot_version=%s lists=%s todos=%s" % (snapshot.get("version", 0), len(lists), sum(len(item.get("todos", [])) for item in lists)))'
curl -fsS --max-time 5 -H "$auth_header" "$base_url/api/backups" | python3 -c 'import json, sys; items = json.load(sys.stdin); latest = items[0] if items else {}; print("backup_count=%s latest_reason=%s latest_version=%s" % (len(items), latest.get("reason", "none"), latest.get("snapshotVersion", "none")))'

printf '%s\n' '--- public proxy policy ---'
public_page_status=$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1/todo/)
public_api_status=$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' -H "$auth_header" http://127.0.0.1/todo-api/capabilities)
printf 'public_page=%s authenticated_sync_api=%s\n' "$public_page_status" "$public_api_status"
test "$public_page_status" = "404"
test "$public_api_status" = "200"

printf '%s\n' '--- rollback ---'
test -f "$backup_dir/out/server/server/index.js"
test -f "$backup_dir/data/sync-server.json"
test -f "$backup_dir/deployment-meta/markdown-todolist-sync.service"
test -f "$backup_dir/deployment-meta/markdown-todolist-sync.env"
test "$(stat -c '%a' "$backup_dir/deployment-meta/markdown-todolist-sync.env")" = "600"
backup_hash=$(sha256sum "$backup_dir/data/sync-server.json" | cut -d' ' -f1)
test "$backup_hash" = "1ecddfb0df9526194497a6edbd6898c2cac5e231b673e3d682bba5b45c1a6351"
printf 'rollback_ready=%s data_sha256=%s\n' "$backup_dir" "$backup_hash"

printf '%s\n' '--- current data and disk ---'
sha256sum "$current_dir/data/sync-server.json"
stat -c 'size=%s modified=%y' "$current_dir/data/sync-server.json"
df -h /opt

printf '%s\n' '--- proxy references ---'
grep -R -n --include='*.conf' --include='default' "${port}" /etc/nginx/sites-enabled /etc/nginx/conf.d 2>/dev/null || true
