# Release 0.7.2

Date: 2026-07-20

## Fixes

- Weekly recurrence no longer materializes every matching date in the 14-day
  search window. It keeps only the nearest current/future occurrence for each
  selected weekday.
- Existing surplus derived future occurrences converge automatically in local
  Markdown and protocol-6 remote snapshots.
- Completed history, incomplete overdue work, the anchor occurrence, and
  occurrences with children are preserved.
- `show completed` controls completed row visibility in both completion-date
  and creation-date modes. `all` applies no date restriction.
- Android repeating reminders require a valid incomplete target for the same
  weekday and cancel stale rows instead of falling back to another occurrence.

## Verification

- `npm run lint`: passed.
- `npm run typecheck`: passed.
- `npm test`: 16 files, 153 tests passed.
- `npm run build`: passed during Windows distribution packaging.
- Isolated protocol-6 snapshot containing three Mondays converged to one
  Monday and incremented the snapshot version exactly once.
- Isolated UI QA showed two incomplete rows, one hidden completed row, and one
  visible Monday recurrence under the default completion-date/all filter.
- Screenshot: `qa-fixed-desktop.png`.
- Windows portable launched with an isolated user-data directory.
- Android APK alignment and v2 signature verification passed.

## Artifacts

### Windows portable

- Path: `release/Markdown TodoList 0.7.2.exe`
- Product version: `0.7.2`
- Size: `137051175` bytes
- SHA-256: `1535FA33C06370E78429B53C92BCA0E2774CE64821DFFDA5B9EB0D815BE6A06E`

### Android debug APK

- Path: `release/MarkdownTodoList-android-debug-0.7.2.apk`
- Package: `local.markdown.todolist`
- Version name: `0.7.2`
- Version code: `13`
- Size: `4289272` bytes
- SHA-256: `3509B47DD125C8436E0242CE2661925E9C2C6486B37AFF48942EB349390A69D4`
- Signing: APK Signature Scheme v2
- Certificate SHA-256: `172835868e10808250528687e9e763135bd4ab2a93c4d84fd59cbef67444842e`

### VPS bundle

- Path: `release/MarkdownTodoList-server-vps-0.7.2-20260720-153346.tar.gz`
- Size: `114990` bytes
- SHA-256: `2061DC092A82D31C72EBC61D3CCC0E7E2DC9DCBD1999438E97CF149B243BE9DE`

## VPS Deployment

- Host: `83.229.124.181`.
- Service: `markdown-todolist-sync.service` is active.
- Health and authenticated capabilities report server `0.7.2`, protocol 6,
  and `multiWeekdayRecurrence: true` from localhost before and after cutover.
- Production data content was not inspected.
- Pre-cutover data backup:
  `/opt/markdown-todolist-sync-data-backup.20260720-073509`.
- Backup contains the 47,221-byte snapshot plus 17 adjacent backup files.
- Code rollback:
  `/opt/markdown-todolist-sync-code-backup.20260720-073509`.
- Startup reconciliation rewrote the production snapshot to 45,239 bytes.
- Uploaded bundle, isolated server, and staging paths were removed after the
  successful cutover.
