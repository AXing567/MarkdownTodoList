# Release 0.7.5

Date: 2026-07-26

## Scope

- Credential-free local remote-state mirrors for desktop and Android.
- SHA-256 envelope validation with `latest.json` and `previous.json` recovery.
- Serialized, non-blocking mirror writes after sync-state changes plus a
  24-hour forced refresh.
- Newer-version and dangerous-empty overwrite protection.
- Recovery of snapshots and pending operation IDs, including the conservative
  same-version pending-operation superset case.
- Sync diagnostics for mirror status, source, saved time, location, and errors.
- New isolated VPS deployment with HTTPS and WSS on the domain's port 8443.

## Verification

- `npm run lint`: passed.
- `npm run typecheck`: passed.
- `npm test`: 19 files and 194 tests passed.
- `npm run build`: passed.
- `npm run verify:sync-server`: restart replay retained exactly one synthetic
  todo.
- Windows portable build: passed; executable metadata reports 0.7.5.
- Android Capacitor sync found Filesystem and Local Notifications; Gradle
  `assembleDebug` passed; APK reports versionCode 16 and versionName 0.7.5.

## Artifacts

| Artifact | Bytes | SHA-256 |
|----------|------:|---------|
| `release/Markdown TodoList 0.7.5.exe` | 137033376 | `8129759077BD043579010D20DD0FB9038013A1D936600E02DA71E1360E1777D3` |
| `release/MarkdownTodoList-android-debug-0.7.5.apk` | 4647505 | `A25DDCF2EAE09077769D1CDD6C38BAE7AE5931317102B77E039B46074FA6D15A` |
| `release/MarkdownTodoList-server-vps-0.7.5-20260721-182934.tar.gz` | 21144 | `E340138A0AA324F87CF1FA11783A566EEDF31054AD811BC1B59AE40C974DE192` |

The VPS archive contains compiled server runtime files, a minimal runtime
manifest for `date-fns` and `ws`, and the deployment document. It excludes todo
data, backups, credentials, tests, source maps, and client-only dependencies.

## VPS Deployment

- Public endpoint: `https://todo.guanxinxing.com:8443`.
- Todo process: `markdown-todolist-sync.service`, running as the dedicated
  `markdown-todo` system user.
- Runtime: isolated Node.js v22.23.1 under `/opt/markdown-todolist-runtime`.
- Application: `/opt/markdown-todolist-sync/current`.
- Data: `/var/lib/markdown-todolist-sync`.
- Listener: `127.0.0.1:43158` only.
- Caddy owns the independent domain block on port 8443; Xray remains on 443.
- Production snapshot: version 680, 2 lists, 129 todos, 11 durable operation
  receipts, and 18 migrated backups.
- Migrated main-data SHA-256:
  `EE8013B78FB2CA23D9CA5FC24B351D9D1E4F3A8C3BB2C75ED97C6D8A34AC460E`.
- HTTPS health, authenticated snapshot, and public WSS handshake passed.
- Caddy, Xray, sub2api, PostgreSQL, and Redis remained active. The sub2api HTTP
  response stayed 200, and the protected Clash subscription bytes and SHA-256
  were unchanged before and after the Caddy reload.
- The old VPS service was retained through client packaging and route
  confirmation. At final cleanup its SSH and sync ports were no longer
  reachable; no destructive old-data operation was issued from this project.
  No production mutation or restore request was used for validation.

## Recovery Copies

- Local old-VPS copy:
  `C:/Users/Administrator/Documents/VPS管理/MarkdownTodoList/20260721-183803-migration-0.7.5/old-vps`.
- Caddy's pre-change configuration was retained beside `/etc/caddy/Caddyfile`.
- The new VPS root deployment staging directory was removed after route
  confirmation. The running unit references only the release under `/opt` and
  the data under `/var/lib`; health output was unchanged before and after
  cleanup.
