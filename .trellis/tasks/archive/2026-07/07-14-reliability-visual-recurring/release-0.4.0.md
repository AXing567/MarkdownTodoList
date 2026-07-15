# Release 0.4.0 Record

## Windows Portable

- Built on 2026-07-15 from the current working tree after lint, typecheck, 71
  tests, and production build passed.
- Artifact: `release/Markdown TodoList 0.4.0.exe`
- Size: `136954251` bytes
- SHA-256: `2BABFE2DF735A39018BCF9BACB23A34154FE74B2AF1E6624930FB29E68790753`
- Smoke test: launched with a unique temporary `--user-data-dir`, opened a
  `Markdown TodoList` window, created isolated runtime files, and left the real
  user-data directory timestamp and registry hash unchanged.

## Android Debug APK

- Artifact: `release/MarkdownTodoList-android-debug-0.4.0.apk`
- Size: `4341696` bytes
- SHA-256: `62ACFCBAB1F0891F9E4DAC2958B485A2B2E89299B4EE5D07B46FC2923A4EC2BE`
- Package: `local.markdown.todolist`
- Version: code `4`, name `0.4.0`
- Minimum SDK: 24; target SDK: 36
- Validation: PWA build and Capacitor sync passed, Gradle `assembleDebug`
  passed, and APK Signature Scheme v2 verification passed.

## VPS Artifact

- Artifact:
  `release/MarkdownTodoList-server-vps-0.4.0-20260715-115002.tar.gz`
- SHA-256: `85D9303E9C15C250BAEFEB10A450F4717FE35D80E616D0B43879698977F32011`
- Validation: archive contains the compiled server, PWA, package lock, and
  production dependencies; it contains no `data/` or `.env` entries.
- Pre-deployment smoke: extracted under a unique `/opt` staging path and
  started on `127.0.0.1:43259` with isolated empty data. Health, protocol 3,
  recurring capability, and static PWA HTTP 200 checks passed.

## VPS Deployment

- Host: `83.229.124.181`
- Deployed: 2026-07-15
- Service: `markdown-todolist-sync.service`
- Active directory: `/opt/markdown-todolist-sync`
- Rollback directory: `/opt/markdown-todolist-sync.backup.20260715115704`
- Frozen data SHA-256:
  `1ecddfb0df9526194497a6edbd6898c2cac5e231b673e3d682bba5b45c1a6351`
- Frozen and post-deployment snapshots matched at version `454`, with `2`
  lists and `88` todos.
- The rollback directory contains the old program, data, systemd unit, and a
  mode-`600` copy of the environment file.
- Sync base URL: `http://83.229.124.181/todo`
- The public PWA routes `/todo` and `/todo/` were disabled with HTTP 404 on
  2026-07-15. Desktop clients continue to derive `/todo-api` and `/todo-ws`
  from the sync base URL.
- Nginx configuration backup:
  `/root/nginx-backups/mealie.conf.20260715120554`
- Direct port `43158` is intentionally not publicly reachable; nginx proxies
  the `/todo`, `/todo-api`, and `/todo-ws` routes.

## Verification

- systemd state: `active / running`
- Server: `0.4.0`, protocol `3`
- Capabilities: nested todos, backups, and recurring todos are all enabled.
- Read-only snapshot, backup listing, and local server checks passed.
- Public `/todo/` returns 404, public unauthenticated `/todo-api` returns 401,
  and the authenticated sync API returns 200 through nginx.
- Backup API reported `12` retained backups at deployment time.
- Remote server and renderer entry-file hashes matched the local build.

## Manual Rollback

The old and new `0.4.0` builds use the same snapshot format. Preserve any data
written after deployment while restoring the old program:

```bash
stamp=$(date -u +%Y%m%d%H%M%S)
systemctl stop markdown-todolist-sync.service
mv /opt/markdown-todolist-sync "/opt/markdown-todolist-sync.failed.${stamp}"
mv /opt/markdown-todolist-sync.backup.20260715115704 /opt/markdown-todolist-sync
mv /opt/markdown-todolist-sync/data "/opt/markdown-todolist-sync/data.pre-rollback.${stamp}"
cp -a "/opt/markdown-todolist-sync.failed.${stamp}/data" /opt/markdown-todolist-sync/data
systemctl start markdown-todolist-sync.service
curl -fsS http://127.0.0.1:43158/health
```

Do not remove the failed directory or pre-rollback data until the restored
service and clients have been checked.
