#!/usr/bin/env bash
set -euo pipefail

stamp="${1:?deployment timestamp is required}"
service_name="markdown-todolist-sync.service"
current_dir="/opt/markdown-todolist-sync"
next_dir="/opt/markdown-todolist-sync.next.${stamp}"
backup_dir="/opt/markdown-todolist-sync.backup.${stamp}"
failed_dir="/opt/markdown-todolist-sync.failed.${stamp}"
archive_stage="/opt/markdown-todolist-sync.archive.${stamp}"
archive_file="${archive_stage}.tar.gz"
artifact="/tmp/MarkdownTodoList-server-vps-0.6.0-${stamp}.tar.gz"
env_file="/etc/markdown-todolist-sync.env"
service_file="/etc/systemd/system/markdown-todolist-sync.service"
health_file="/tmp/markdown-todolist-health-${stamp}.json"
snapshot_before_file="/tmp/markdown-todolist-snapshot-before-${stamp}.txt"
smoke_dir="/tmp/markdown-todolist-0.6.0-smoke-${stamp}"
smoke_port=43271
real_copy_smoke_port=43272
service_stopped=0
swapped=0
smoke_pid=""

cleanup_smoke() {
  if [ -n "$smoke_pid" ] && kill -0 "$smoke_pid" 2>/dev/null; then
    kill "$smoke_pid" 2>/dev/null || true
    wait "$smoke_pid" 2>/dev/null || true
  fi
}

rollback() {
  set +e
  cleanup_smoke
  if [ "$swapped" -eq 1 ]; then
    systemctl stop "$service_name"
    if [ -d "$current_dir" ] && [ ! -e "$failed_dir" ]; then
      mv "$current_dir" "$failed_dir"
    fi
    if [ -d "$backup_dir" ] && [ ! -e "$current_dir" ]; then
      mv "$backup_dir" "$current_dir"
      cp -a "$current_dir/deployment-meta/markdown-todolist-sync.env" "$env_file"
      chmod 600 "$env_file"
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
test -f "$artifact"
test -f "$env_file"
test -f "$service_file"
test ! -e "$next_dir"
test ! -e "$backup_dir"
test ! -e "$failed_dir"
test ! -e "$archive_stage"
test ! -e "$archive_file"

mkdir "$next_dir"
tar -xzf "$artifact" -C "$next_dir"
test -f "$next_dir/out/server/server/index.js"
test -f "$next_dir/out/renderer/index.html"
test "$(node -p "require('$next_dir/package.json').version")" = "0.6.0"

mkdir -p "$smoke_dir/data"
TODO_ACCESS_KEY="isolated-${stamp}" \
TODO_HOST=127.0.0.1 \
TODO_PORT="$smoke_port" \
TODO_DATA_PATH="$smoke_dir/data/sync-server.json" \
TODO_STATIC_DIR="$next_dir/out/renderer" \
TODO_DAILY_BACKUP_RETENTION=14 \
TODO_WRITE_BACKUP_RETENTION=10 \
TODO_RESTORE_BACKUP_RETENTION=3 \
node "$next_dir/out/server/server/index.js" > "$smoke_dir/server.log" 2>&1 &
smoke_pid=$!
for attempt in $(seq 1 30); do
  if curl -fsS --max-time 2 "http://127.0.0.1:${smoke_port}/health" > "$smoke_dir/health.json"; then
    break
  fi
  sleep 0.25
done
grep -q '"protocolVersion":5' "$smoke_dir/health.json"
grep -q '"serverVersion":"0.6.0"' "$smoke_dir/health.json"
curl -fsS --max-time 5 \
  -H "Authorization: Bearer isolated-${stamp}" \
  "http://127.0.0.1:${smoke_port}/api/backup-policy" | \
  python3 -c 'import json,sys; p=json.load(sys.stdin); assert p == {"daily":14,"preWrite":10,"preRestore":3,"total":27}'
cleanup_smoke
smoke_pid=""

set -a
. "$env_file"
set +a
port="${TODO_PORT:-43158}"
base_url="http://127.0.0.1:${port}"

systemctl stop "$service_name"
service_stopped=1
test "$(systemctl is-active "$service_name" || true)" = "inactive"

data_hash_before=$(sha256sum "$current_dir/data/sync-server.json" | cut -d' ' -f1)
python3 - "$current_dir/data/sync-server.json" > "$snapshot_before_file" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    snapshot = json.load(source).get("snapshot", {})
lists = snapshot.get("lists", [])
print("%s %s %s" % (
    snapshot.get("version", 0),
    len(lists),
    sum(len(item.get("todos", [])) for item in lists),
))
PY

mkdir "$archive_stage"
cp -a "$current_dir" "$archive_stage/program"
mkdir "$archive_stage/deployment-meta"
cp -a "$service_file" "$archive_stage/deployment-meta/"
cp -a "$env_file" "$archive_stage/deployment-meta/"
printf '%s  sync-server.json\n' "$data_hash_before" > "$archive_stage/data.sha256"
chmod 700 "$archive_stage/deployment-meta"
chmod 600 "$archive_stage/deployment-meta/$(basename "$env_file")"
tar -czf "$archive_file" -C /opt "$(basename "$archive_stage")"
chmod 600 "$archive_file"
test -s "$archive_file"

mkdir "$next_dir/data"
cp -a "$current_dir/data/." "$next_dir/data/"
test "$(sha256sum "$next_dir/data/sync-server.json" | cut -d' ' -f1)" = "$data_hash_before"

TODO_ACCESS_KEY="real-copy-${stamp}" \
TODO_HOST=127.0.0.1 \
TODO_PORT="$real_copy_smoke_port" \
TODO_DATA_PATH="$next_dir/data/sync-server.json" \
TODO_STATIC_DIR="$next_dir/out/renderer" \
TODO_DAILY_BACKUP_RETENTION=14 \
TODO_WRITE_BACKUP_RETENTION=10 \
TODO_RESTORE_BACKUP_RETENTION=3 \
node "$next_dir/out/server/server/index.js" > "$smoke_dir/real-copy.log" 2>&1 &
smoke_pid=$!
for attempt in $(seq 1 30); do
  if curl -fsS --max-time 2 "http://127.0.0.1:${real_copy_smoke_port}/health" > "$smoke_dir/real-copy-health.json"; then
    break
  fi
  sleep 0.25
done
grep -q '"protocolVersion":5' "$smoke_dir/real-copy-health.json"
real_copy_snapshot=$(curl -fsS --max-time 5 \
  -H "Authorization: Bearer real-copy-${stamp}" \
  "http://127.0.0.1:${real_copy_smoke_port}/api/snapshot" | \
  python3 -c 'import json,sys; s=json.load(sys.stdin); ls=s.get("lists",[]); print("%s %s %s" % (s.get("version",0),len(ls),sum(len(x.get("todos",[])) for x in ls)))')
test "$real_copy_snapshot" = "$(cat "$snapshot_before_file")"
test "$(sha256sum "$next_dir/data/sync-server.json" | cut -d' ' -f1)" = "$data_hash_before"
cleanup_smoke
smoke_pid=""

mv "$current_dir" "$backup_dir"
swapped=1
mv "$next_dir" "$current_dir"

mkdir -p "$backup_dir/deployment-meta"
cp -a "$service_file" "$backup_dir/deployment-meta/"
cp -a "$env_file" "$backup_dir/deployment-meta/"
chmod 700 "$backup_dir/deployment-meta"
chmod 600 "$backup_dir/deployment-meta/$(basename "$env_file")"

sed -i '/^TODO_BACKUP_RETENTION=/d; /^TODO_DAILY_BACKUP_RETENTION=/d; /^TODO_WRITE_BACKUP_RETENTION=/d; /^TODO_RESTORE_BACKUP_RETENTION=/d' "$env_file"
cat >> "$env_file" <<'EOF'
TODO_DAILY_BACKUP_RETENTION=14
TODO_WRITE_BACKUP_RETENTION=10
TODO_RESTORE_BACKUP_RETENTION=3
EOF
chmod 600 "$env_file"

test "$(sha256sum "$backup_dir/data/sync-server.json" | cut -d' ' -f1)" = "$data_hash_before"
test "$(sha256sum "$current_dir/data/sync-server.json" | cut -d' ' -f1)" = "$data_hash_before"

systemctl start "$service_name"
for attempt in $(seq 1 30); do
  if curl -fsS --max-time 2 "$base_url/health" > "$health_file"; then
    break
  fi
  sleep 0.25
done

test "$(systemctl is-active "$service_name")" = "active"
grep -q '"protocolVersion":5' "$health_file"
grep -q '"serverVersion":"0.6.0"' "$health_file"
grep -q '"crossPriorityMoves":true' "$health_file"
data_hash_after=$(sha256sum "$current_dir/data/sync-server.json" | cut -d' ' -f1)

auth_header="Authorization: Bearer ${TODO_ACCESS_KEY}"
policy=$(curl -fsS --max-time 5 -H "$auth_header" "$base_url/api/backup-policy")
python3 -c 'import json,sys; p=json.loads(sys.argv[1]); assert p == {"daily":14,"preWrite":10,"preRestore":3,"total":27}' "$policy"

snapshot_after=$(curl -fsS --max-time 5 -H "$auth_header" "$base_url/api/snapshot" | python3 -c 'import json,sys; s=json.load(sys.stdin); ls=s.get("lists",[]); print("%s %s %s" % (s.get("version",0),len(ls),sum(len(x.get("todos",[])) for x in ls)))')

backup_summary=$(curl -fsS --max-time 5 -H "$auth_header" "$base_url/api/backups" | python3 -c 'import json,sys,collections; xs=json.load(sys.stdin); c=collections.Counter(x.get("reason") for x in xs); assert c["daily"] <= 14; assert c["pre-write"] <= 10; assert c["pre-restore"] <= 3; assert len(xs) <= 27; print("%s %s %s %s" % (len(xs),c["daily"],c["pre-write"],c["pre-restore"]))')

public_page_status=$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1/todo/)
public_policy_status=$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' -H "$auth_header" http://127.0.0.1/todo-api/backup-policy)
test "$public_page_status" = "404"
test "$public_policy_status" = "200"

printf 'release=0.6.0\n'
printf 'backup_dir=%s\n' "$backup_dir"
printf 'archive_file=%s\n' "$archive_file"
printf 'archive_sha256=%s\n' "$(sha256sum "$archive_file" | cut -d' ' -f1)"
printf 'data_sha256=%s\n' "$data_hash_before"
printf 'data_sha256_after=%s\n' "$data_hash_after"
printf 'snapshot_before=%s\n' "$(cat "$snapshot_before_file")"
printf 'snapshot=%s\n' "$snapshot_after"
printf 'backups=%s\n' "$backup_summary"
printf 'health='
cat "$health_file"
printf '\npublic_page=%s public_policy=%s\n' "$public_page_status" "$public_policy_status"

rm -f "$artifact"
trap - ERR
