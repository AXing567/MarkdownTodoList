# Journal - codex-agent (Part 1)

> AI development session journal
> Started: 2026-06-15

---



## Session 1: Release TodoList v0.2.0

**Date**: 2026-07-14
**Task**: Release TodoList v0.2.0
**Branch**: `main`

### Summary

Released date-aware todos, nested subtasks, rapid-delete sync reliability, date-range and persistent AI reviews, custom prompts, responsive UI, Windows portable and VPS artifacts; verified 45 tests and real gpt-5.5 end-to-end persistence.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `a237760` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 2: Markdown TodoList 0.5.1 release

**Date**: 2026-07-15
**Task**: Markdown TodoList 0.5.1 release
**Branch**: `main`

### Summary

Released 0.5.1 with recurring todos, due-date reminders, synchronization diagnostics and recovery, completed-subtask filtering, Ctrl+F search, refreshed desktop UI, desktop-only todo scrolling, Android reminder save fix, and verified Windows/Android portable artifacts.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `b5843205e89acc3b3625c18ea9ec90f7d161cb2b` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 3: Release 0.7.5 and complete VPS migration cleanup

**Date**: 2026-07-25
**Task**: Release 0.7.5 and complete VPS migration cleanup
**Branch**: `main`

### Summary

Committed the 0.7.5 client/server release and executable specs, verified the new HTTPS sync endpoint, removed the new VPS deployment staging directory without affecting the running service, confirmed the old VPS is unreachable, and archived all completed July and legacy tasks while excluding local QA screenshots.

### Main Changes

- Released the 0.7.5 desktop, Android, and protocol-6 sync changes.
- Captured executable backend/frontend contracts for local mirrors, durable
  operation receipts, HTTPS/WSS recovery, recurrence, and reminders.
- Migrated the sync service to a protected HTTPS/WSS endpoint without changing
  any co-hosted services.
- Archived completed 0.7.5 and legacy tasks and published GitHub tag/release
  `v0.7.5` with Windows and Android artifacts.

### Git Commits

| Hash | Message |
|------|---------|
| `56d9eb5` | (see git log) |
| `b21b8a7` | (see git log) |
| `8fd5867` | (see git log) |
| `435bd8d` | (see git log) |
| `372d662` | (see git log) |

### Testing

- `npm run lint`: passed.
- `npm run typecheck`: passed.
- `npm test`: 19 files and 194 tests passed.
- `npm run build`: passed.
- `npm run verify:sync-server`: restart replay retained exactly one synthetic todo.
- Windows portable 0.7.5 and Android APK artifacts were built and hashed.
- HTTPS health, authenticated snapshot, public WSS, and co-hosted services were
  verified without mutating production todo data.

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 4: Release v0.8.0 reviews and due-date visibility

**Date**: 2026-07-28
**Task**: Release v0.8.0 reviews and due-date visibility
**Branch**: `main`

### Summary

Released deterministic daily rule reviews, protocol-7 sync and persistence, due-date presentation, hardened data validation and size limits, rebuilt Windows/Android/server artifacts, and verified the private server rollout.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `97765f0` | (see git log) |
| `ae642b7` | (see git log) |
| `48fe116` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 5: Release 0.8.1 desktop elegance refresh

**Date**: 2026-07-29
**Task**: Release 0.8.1 desktop elegance refresh
**Branch**: `main`

### Summary

Applied the approved near-white desktop visual hierarchy, collapsed secondary desktop controls, preserved mobile behavior, updated executable frontend specs, and built verified Windows and Android 0.8.1 artifacts.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `945177e` | (see git log) |
| `1afb855` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 6: Release v0.8.3 desktop focus and deadlines

**Date**: 2026-08-04
**Task**: Release v0.8.3 desktop focus and deadlines
**Branch**: `main`

### Summary

Released v0.8.3 with the Windows floating focus queue, independent priority scrolling, collapsible subtask groups, same-day deadline countdowns, popover dismissal, and full editor expansion fixes. Updated bilingual README and version metadata, archived the four completed tasks, passed lint plus 246 tests and production builds, built Windows/Android clients, and published both verified assets to GitHub Release v0.8.3 without changing the sync protocol or VPS server.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `6f742da` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 7: Release v0.8.6 signed clients and recurring deadlines

**Date**: 2026-08-06
**Task**: Release v0.8.6 signed clients and recurring deadlines
**Branch**: `main`

### Summary

Released v0.8.6 with automatic recurring deadlines, list rename and sidebar refinements, resilient todo-row metadata layout, free Windows and Android signing, protocol-9 sync support, verified signed artifacts, protected VPS deployment, and GitHub Release publication.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `084b556` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete
