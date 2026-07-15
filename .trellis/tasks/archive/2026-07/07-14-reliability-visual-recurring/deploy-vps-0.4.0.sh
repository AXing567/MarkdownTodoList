#!/usr/bin/env bash
set -euo pipefail

service_name="markdown-todolist-sync.service"
current_dir="/opt/markdown-todolist-sync"
next_dir="/opt/markdown-todolist-sync.next.20260715-115002"
env_file="/etc/markdown-todolist-sync.env"
service_file="/etc/systemd/system/markdown-todolist-sync.service"
stamp="${1:?deployment timestamp is required}"
backup_dir="/opt/markdown-todolist-sync.backup.${stamp}"
failed_dir="/opt/markdown-todolist-sync.failed.${stamp}"
service_stopped=0
swapped=0

rollback() {
  set +e
  if [ "$swapped" -eq 1 ]; then
    systemctl stop "$service_name"
    if [ -d "$current_dir" ] && [ ! -e "$failed_dir" ]; then
      mv "$current_dir" "$failed_dir"
    fi
    if [ -d "$backup_dir" ] && [ ! -e "$current_dir" ]; then
      mv "$backup_dir" "$current_dir"
    fi
  fi
  if [ "$service_stopped" -eq 1 ]; then
    systemctl start "$service_name"
  fi
}

on_error() {
  exit_code=$?
  line_number=$1
  printf 'Deployment failed at line %s; restoring the previous service.\n' "$line_number" >&2
  rollback
  exit "$exit_code"
}

trap 'on_error $LINENO' ERR

test -d "$current_dir"
test -d "$next_dir"
test -f "$next_dir/out/server/server/index.js"
test -f "$next_dir/out/renderer/index.html"
test -f "$env_file"
test -f "$service_file"
test ! -e "$backup_dir"
test ! -e "$failed_dir"
test "$(node -p "require('$next_dir/package.json').version")" = "0.4.0"

set -a
. "$env_file"
set +a
port="${TODO_PORT:-43158}"

systemctl stop "$service_name"
service_stopped=1
test "$(systemctl is-active "$service_name" || true)" = "inactive"

data_hash=$(sha256sum "$current_dir/data/sync-server.json" | cut -d' ' -f1)
mkdir "$next_dir/data"
cp -a "$current_dir/data/." "$next_dir/data/"
test "$(sha256sum "$next_dir/data/sync-server.json" | cut -d' ' -f1)" = "$data_hash"

mv "$current_dir" "$backup_dir"
swapped=1
mv "$next_dir" "$current_dir"

mkdir -p "$backup_dir/deployment-meta"
cp -a "$service_file" "$backup_dir/deployment-meta/"
cp -a "$env_file" "$backup_dir/deployment-meta/"
chmod 700 "$backup_dir/deployment-meta"
chmod 600 "$backup_dir/deployment-meta/$(basename "$env_file")"

test "$(sha256sum "$backup_dir/data/sync-server.json" | cut -d' ' -f1)" = "$data_hash"
test "$(sha256sum "$current_dir/data/sync-server.json" | cut -d' ' -f1)" = "$data_hash"

systemctl start "$service_name"
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 2 "http://127.0.0.1:${port}/health" > "/tmp/markdown-todolist-health-${stamp}.json"; then
    break
  fi
  sleep 0.5
done

test "$(systemctl is-active "$service_name")" = "active"
grep -q '"protocolVersion":3' "/tmp/markdown-todolist-health-${stamp}.json"
grep -q '"serverVersion":"0.4.0"' "/tmp/markdown-todolist-health-${stamp}.json"
grep -q '"nestedTodos":true' "/tmp/markdown-todolist-health-${stamp}.json"
grep -q '"backups":true' "/tmp/markdown-todolist-health-${stamp}.json"
grep -q '"recurringTodos":true' "/tmp/markdown-todolist-health-${stamp}.json"

printf 'backup=%s\n' "$backup_dir"
printf 'data_sha256=%s\n' "$data_hash"
printf 'health='
cat "/tmp/markdown-todolist-health-${stamp}.json"
printf '\n'
curl -fsS --max-time 5 \
  -H "Authorization: Bearer ${TODO_ACCESS_KEY}" \
  "http://127.0.0.1:${port}/api/snapshot" | \
  python3 -c 'import json, sys; snapshot = json.load(sys.stdin); lists = snapshot.get("lists", []); print("snapshot_version=%s lists=%s todos=%s" % (snapshot.get("version", 0), len(lists), sum(len(item.get("todos", [])) for item in lists)))'

trap - ERR
