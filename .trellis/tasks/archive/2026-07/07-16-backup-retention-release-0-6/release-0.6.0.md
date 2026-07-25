# Release 0.6.0 Record

## Backup Policy

* Default retention is independently bounded at 14 daily, 10 pre-write, and 3
  pre-restore backups, for a maximum of 27 automated files.
* Retention runs at server startup and after every backup creation.
* The authenticated read-only `GET /api/backup-policy` endpoint reports the
  effective policy. Old servers returning 404 keep the backup list functional.
* The settings UI groups records by reason, shows count versus limit, defaults
  to at most ten rows, and expands each reason independently.

## Verification

* `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` passed.
* 13 test files and 106 tests passed.
* Isolated store tests covered independent quotas, restart pruning, and
  same-millisecond creation.
* Isolated remote tests covered the policy response, old-server 404, and
  malformed policy fallback.
* Isolated UI data contained 1 daily, 10 pre-write, and 3 pre-restore backups.
  Desktop and 390px mobile screenshots showed no horizontal overflow.

## Windows Portable

* Artifact: `release/Markdown TodoList 0.6.0.exe`
* Size: `137025650` bytes
* SHA-256: `DCA5DFD8D3CF4D763215B0372A498E74E13ECEA775F9C78B745CA4E82DF9DB3A`
* Product/file version: `0.6.0`
* Smoke: launched with a unique `--user-data-dir` and exposed a window through
  its isolated debugging port in approximately 4.1 seconds.

## Android Debug APK

* Artifact: `release/MarkdownTodoList-android-debug-0.6.0.apk`
* Size: `4275208` bytes
* SHA-256: `21C2C11560EE588E9DFC96602EFB014C30A8377EC269EF6CBB8C3AF1EB75C4E2`
* Package: `local.markdown.todolist`
* Version: code `7`, name `0.6.0`
* Minimum SDK: 24; target SDK: 36
* APK Signature Scheme v2 verification passed.

## VPS Artifact And Deployment

* Local artifact:
  `release/MarkdownTodoList-server-vps-0.6.0-20260716-015649.tar.gz`
* Size: `5886100` bytes
* SHA-256: `B0101EF255F348DCFC3847CF9C23C8E39A23BDCC257D097CA949EF82D2F65ABA`
* The archive contains compiled server/PWA files and production dependencies;
  it contains no data, backups, or environment secrets.
* Host: `83.229.124.181`
* Active service: `markdown-todolist-sync.service`
* Active directory: `/opt/markdown-todolist-sync`
* Rollback directory:
  `/opt/markdown-todolist-sync.backup.20260716-015649`
* Frozen archive:
  `/opt/markdown-todolist-sync.archive.20260716-015649.tar.gz`
* Frozen archive mode: `600`
* Frozen archive SHA-256:
  `1854512554bf5ba12dcc55df241e9f8c5359584079e94fdc7d1e498fc68450fb`
* Frozen production data SHA-256:
  `816acb0f8377db24ea8a35641f3e7359634b4e664b4171778048d7c19fdf61b3`
* The deployment script verified the frozen hash immediately before and after
  service replacement. The frozen snapshot was version 523 with 2 lists and 98
  todos.
* A connected client legitimately synchronized after service restart; the final
  read-only verification observed version 524 with 2 lists and 99 todos. This
  change was preserved and was not treated as a deployment rollback condition.
* Automated backups changed from 33 files (3 daily, 30 pre-write) to 13 files
  (3 daily, 10 pre-write). The full pre-cleanup set remains in both rollback
  locations.
* Production health reports server 0.6.0, protocol 5, and all capabilities,
  including due-date reminders and cross-priority moves.
* Public `/todo/` remains HTTP 404. Authenticated `/todo-api/backup-policy` and
  `/todo-api/capabilities` return HTTP 200.
* No todo mutation was sent as a deployment test. Post-deployment service error
  logs were empty.

## Manual Rollback

Preserve any data written after deployment while restoring the 0.5.0 program:

```bash
stamp=$(date -u +%Y%m%d%H%M%S)
systemctl stop markdown-todolist-sync.service
mv /opt/markdown-todolist-sync "/opt/markdown-todolist-sync.failed.${stamp}"
mv /opt/markdown-todolist-sync.backup.20260716-015649 /opt/markdown-todolist-sync
mv /opt/markdown-todolist-sync/data "/opt/markdown-todolist-sync/data.pre-rollback.${stamp}"
cp -a "/opt/markdown-todolist-sync.failed.${stamp}/data" /opt/markdown-todolist-sync/data
cp -a /opt/markdown-todolist-sync/deployment-meta/markdown-todolist-sync.env /etc/markdown-todolist-sync.env
chmod 600 /etc/markdown-todolist-sync.env
systemctl start markdown-todolist-sync.service
curl -fsS http://127.0.0.1:43158/health
```

Keep the failed directory, pre-rollback data, and compressed archive until the
restored service and both clients have been checked.
