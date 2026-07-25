# Release 0.7.0 Record

## Feature

* Weekly recurrence can select multiple weekdays such as Wednesday and Friday.
* Each scheduled date is an independent visible occurrence with its own due
  date, reminder, completion, overdue state, and deterministic series key.
* Delete-this records a skipped date; stop-series preserves the selected todo
  and removes future occurrences.
* Protocol 6 preserves recurrence series metadata across Markdown, sync,
  snapshots, backups, and the VPS scheduler.
* Android schedules one local weekly notification per selected weekday and
  reconciles one-off notifications safely around skipped occurrences.
* The responsive seven-day selector provides 42px touch targets at 390px
  without horizontal overflow.

## Verification

* `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` passed.
* 16 test files and 144 tests passed.
* Isolated protocol-6 UI QA covered Wednesday/Friday selection, independent
  materialization and completion, delete-this, stop-series, persistence after
  refresh, and Android skipped-date reconciliation.
* Desktop 1280px and mobile 390px screenshots show all seven weekdays. Mobile
  controls measure 42 by 42px and document scroll width stays below the 390px
  viewport.
* No production todo, snapshot, or backup content was inspected. Deployment
  copied the production data files byte-for-byte before replacing server code.

## Windows Portable

* Artifact: `release/Markdown TodoList 0.7.0.exe`
* Size: `137047581` bytes
* SHA-256: `A056B16EC0A02FAF095FD0C3BBF375D33D250BA0D10B93F728FC0AC8334F772E`
* Product/file version: `0.7.0`
* Smoke: launched with an isolated user-data directory and debugging port. Five
  owned processes were identified, the Chrome 148 endpoint responded, and all
  owned processes plus temporary profile data were removed.
* Authenticode signing is not configured; the portable executable is unsigned.

## Android Debug APK

* Artifact: `release/MarkdownTodoList-android-debug-0.7.0.apk`
* Size: `4288132` bytes
* SHA-256: `3A4CE1C4428E530DEA94C1F816AEA0A12A0F3C635707936113E9CBFEAA349A98`
* Package: `local.markdown.todolist`
* Version: code `11`, name `0.7.0`
* Minimum SDK: 24; target SDK: 36
* APK Signature Scheme v2 verification passed.

## VPS

* Bundle: `release/MarkdownTodoList-server-vps-0.7.0-20260717-143546.tar.gz`
* Size: `112725` bytes
* SHA-256: `6D17CEE325F336D59A9D827C36EE79EC95DC0F9DA9401A17CDBC58A52F1AC3C2`
* Before cutover, the 38,320-byte production snapshot and all 14 adjacent
  backups were copied to
  `/opt/markdown-todolist-sync-data-backup.20260717-054651` without inspecting
  their contents.
* The final series-identity hotfix created a second independent recovery point
  at `/opt/markdown-todolist-sync-data-backup.20260717-063948`; it also contains
  a 38,320-byte snapshot and 14 adjacent backups.
* An isolated VPS process passed protocol-6 health/capability checks before the
  systemd cutover. The active `markdown-todolist-sync.service` now reports
  server `0.7.0`, protocol 6, and `multiWeekdayRecurrence: true` from both
  `/health` and `/api/capabilities`.
* Temporary VPS staging, rollback, uploaded archive, and one-off deployment
  script paths were removed after successful verification.
