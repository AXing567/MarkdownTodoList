# Release 0.7.4

Date: 2026-07-21

## Scope

- Durable server-side operation receipts with payload fingerprints.
- HTTP 409 `IDEMPOTENCY_CONFLICT` for reused IDs with different payloads.
- Atomic store replacement and restore receipt reset.
- Server WebSocket ping/pong heartbeat every 30 seconds.
- Client request timeout, reconnect backoff, online/visibility recovery, and
  generation guards for stale async work.
- One serialized pending-operation drain with operation-specific receipts.
- Root todo duplicate-submit locks.
- Child todo textarea shortcuts: Enter closes, Ctrl/Cmd+Enter continues, and
  Shift+Enter inserts a newline.
- Device-local shortcut settings v2 with v1 migration.

## Verification

- `npm test`: 17 files, 172 tests passed.
- `npm run lint`: passed.
- `npm run typecheck`: passed.
- `npm run build`: passed.
- `npm run verify:sync-server`: restart replay retained exactly one synthetic
  todo and conflicting payload reuse returned HTTP 409.
- Windows portable build: passed.
- Android Capacitor sync and Gradle `assembleDebug`: passed.
- VPS staging on loopback port 43159: restart replay retained one todo and
  conflict reuse returned HTTP 409.

## Artifacts

| Artifact | Bytes | SHA-256 |
|----------|------:|---------|
| `release/Markdown TodoList 0.7.4.exe` | 137039915 | `18223E57B570D6B57577E0C4A9396D9758580C21593DDA2DA441E7359ABA770B` |
| `release/MarkdownTodoList-android-debug-0.7.4.apk` | 4292848 | `CD6DE62918122D37069C7FF641409F9DA8E7A14485E130F319C8C5F2462EFA24` |
| `release/MarkdownTodoList-server-vps-0.7.4-20260721-133032.tar.gz` | 87872 | `EEFCA17EFBCA26C078EF21012446BDB371B0A6281FDFBCEFBCF66EC5A0BA4EF3` |

The server archive contains compiled runtime files, package manifests, and the
sync-server deployment document. It excludes tests, source maps, data, backups,
and credentials.

## VPS Deployment

- Host: `83.229.124.181`
- Service: `markdown-todolist-sync.service`
- Runtime: Node.js `v22.23.1`
- Upgraded server: `0.7.2` to `0.7.4`
- Protocol: 6
- Pre-deploy data SHA-256: `fe6993ab1867f1512eadfd5b5b4f79908c658ccddb6dd29fb5981abf0b5939d8`
- Post-deploy data SHA-256: unchanged.
- Snapshot before/after: version 669, 2 lists, 125 todos.
- Post-deploy backup policy: daily 14, pre-write 10, pre-restore 3.
- No production write or restore request was used for verification.

Pre-deploy archive:

- Remote: `/root/markdown-todolist-predeploy-0.7.4-20260721-133032.tar.gz`
- Local: `C:/Users/Administrator/Documents/VPS管理/MarkdownTodoList/20260721-133032-predeploy-0.7.4/markdown-todolist-predeploy-0.7.4-20260721-133032.tar.gz`
- SHA-256: `BB65133AD3C3474F15CF90BAD89585B376EEECF38192C13A5598506D1FB2BF2B`

The previous compiled server remains on the VPS at
`/opt/markdown-todolist-sync/out/server.pre-0.7.2-20260721-133032` for rollback.
