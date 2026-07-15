#!/usr/bin/env bash
set -euo pipefail

config="/etc/nginx/sites-enabled/mealie.conf"
stamp="${1:?timestamp is required}"
backup_dir="/root/nginx-backups"
backup="${backup_dir}/mealie.conf.${stamp}"

mkdir -p "$backup_dir"
chmod 700 "$backup_dir"
cp -a "$config" "$backup"

python3 - "$config" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
content = path.read_text(encoding="utf-8")
old = """    location = /todo {
        return 301 /todo/;
    }

    location /todo/ {
        proxy_pass http://127.0.0.1:43158/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_buffering off;
        proxy_read_timeout 120s;
    }
"""
new = """    location = /todo {
        return 404;
    }

    location /todo/ {
        return 404;
    }
"""
if content.count(old) != 1:
    raise SystemExit("Expected one public Todo PWA location block")
path.write_text(content.replace(old, new), encoding="utf-8")
PY

if ! nginx -t; then
  cp -a "$backup" "$config"
  nginx -t
  exit 1
fi

systemctl reload nginx

set -a
. /etc/markdown-todolist-sync.env
set +a
auth_header="Authorization: Bearer ${TODO_ACCESS_KEY}"

test "$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1/todo)" = "404"
test "$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1/todo/)" = "404"
test "$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' -H "$auth_header" http://127.0.0.1/todo-api/capabilities)" = "200"
test "$(systemctl is-active markdown-todolist-sync.service)" = "active"

printf 'nginx_backup=%s\n' "$backup"
printf 'public_todo=404 public_todo_slash=404 sync_api=200\n'
