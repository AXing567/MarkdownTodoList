# Release 0.8.2

Date: 2026-07-30

## Scope

- Keep one active unfinished occurrence for each scheduled recurrence series.
- Let an overdue occurrence block later materialization instead of accumulating a backlog.
- Resume at the nearest valid current/future date after completion without backfilling missed dates.
- Advance a single remaining series occurrence atomically after delete-this.
- Converge old generated surplus occurrences without adding compatibility removals to `skippedDates`.

## Quality Verification

- `npm run lint`: passed.
- `npm run typecheck`: passed.
- `npm test`: 22 files and 221 tests passed.
- `npm run build`: passed.
- `npm run verify:sync-server`: isolated restart/replay passed.
- Windows portable smoke: isolated `--user-data-dir`, renderer `readyState=complete`, title and initial workspace rendered.
- Server bundle smoke: isolated local data and port reported server `0.8.2`, protocol 7, and expected capabilities.
- VPS copy smoke: production snapshot copy converged from version 947 to 948, open scheduled todos from 3 to 2, and multi-occurrence series from 1 to 0.

## Artifacts

| Artifact | Size | SHA-256 |
|---|---:|---|
| `release/Markdown TodoList 0.8.2.exe` | 137,045,843 bytes | `454BEA4533485F060CA91ED61981098CEE304B1E33004BF2C8E06BC09D921993` |
| `release/MarkdownTodoList-android-debug-0.8.2.apk` | 4,729,232 bytes | `9163D1D3AF2A52B7C176486E436F2D1801B6C29D865BBC6181CBFD61D734FC83` |
| `release/MarkdownTodoList-server-vps-0.8.2-20260730-153709.tar.gz` | 1,701,907 bytes | `E1D7F515894F396802470A2D1D3016B2B9681217553A18B00C7970DFF556D484` |

Android metadata: application ID `local.markdown.todolist`, version code 19,
version name `0.8.2`, APK Signature Scheme v2 verified with one signer.

## VPS Deployment

- Service: `markdown-todolist-sync.service` only.
- Previous release: `/opt/markdown-todolist-sync/releases/server-vps-0.8.0-20260728-104458`.
- Active release: `/opt/markdown-todolist-sync/releases/server-vps-0.8.2-20260730-153709`.
- Deployment backup: `/opt/markdown-todolist-sync/deploy-backups/pre-0.8.2-20260730-091845.tar.gz`.
- Backup SHA-256: `83d064df3038998e44e565d267436813c60cd16e5b6c44ece2679c43c25d924d`.
- Production startup reconciliation advanced snapshot version 947 to 948 and left two open scheduled series with no multi-occurrence series.
- Local/public health and capabilities report version `0.8.2`, protocol 7, and all expected features.
- Public root remains closed with HTTP 404.
- Local, public-proxy, and external-client WebSocket handshakes passed.
- No systemd unit, environment file, Caddy route, Xray config, sub2api config, database config, Redis config, or subscription file was changed.

## Protected Services

The following services remained active with unchanged PIDs across the TodoList switch:

- Caddy: 586495
- Xray: 799
- sub2api: 597120
- PostgreSQL: 586603
- Redis: 586524

sub2api HTTP remained 200. The Clash subscription SHA-256 remained
`597ff5629f8ab104806a0a83aafa82e31c48ce0e2d843e8e7a0002f2ade8f6f1`.
