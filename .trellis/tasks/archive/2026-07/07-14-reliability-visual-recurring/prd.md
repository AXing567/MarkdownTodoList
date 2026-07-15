# Reliability, Visual Redesign, And Recurring Todos

## Goal

Improve trust in remote synchronization and data recovery, redesign the todo
workspace into a quieter and more focused productivity interface, and add
recurring todos on top of the existing date, Markdown, and sync contracts.

## Requirements

### Release Closure

- Preserve and formally close the verified `0.2.1` compatibility fix.
- Keep VPS rollback and deployment records available.

### Sync Diagnostics And Backup

- Show client version, server protocol version, last successful sync time,
  pending operation count, and the latest sync error.
- Provide manual retry and diagnostic export actions.
- Create automatic server-side JSON backups before writes and on a daily
  cadence, with bounded retention.
- Provide authenticated backup listing, download, and restore endpoints.
- Require an explicit user confirmation before restore and refresh all clients
  after a successful restore.

### Frontend Redesign

- Move connection, AI, backup, and diagnostic settings out of the always-visible
  sidebar into a focused settings surface.
- Keep the primary workspace centered on list navigation, date filtering,
  priority columns, todo creation, and review.
- Establish reusable visual tokens for neutral surfaces, status accents,
  priority colors, spacing, typography, borders, and focus states.
- Improve todo hierarchy, metadata legibility, empty/loading/error states,
  drag targets, and command feedback.
- Allow completed child todos to be revealed for one parent without enabling
  the global completed-todo view.
- Add a current-list search opened by `Ctrl+F`, with hierarchy context, match
  highlighting, result navigation, and a mobile search control.
- Provide responsive desktop, tablet, and mobile layouts without overlapping or
  clipped controls.
- Preserve accessible labels, keyboard workflows, and reduced-motion behavior.

### Recurring Todos

- Support daily, weekly, monthly, and configurable interval recurrence.
- Store recurrence in Markdown metadata and remote snapshots.
- Allow recurrence to be configured while editing a todo, not during quick add.
- Completing a recurring todo creates the next occurrence exactly once.
- Preserve parent ownership and priority for recurring child todos.
- Include recurrence in import/export, undo, backup, and remote sync flows.

## Acceptance Criteria

- [x] Sync diagnostics distinguish connected, offline, pending, incompatible,
      and failed states without exposing access keys.
- [x] Server backups are created, retained, downloadable, and restorable through
      authenticated APIs with regression tests.
- [x] Restore updates server state and notifies connected clients.
- [x] Primary todo workflows require fewer always-visible settings controls and
      remain usable at 1440px, 1024px, and 390px widths.
- [x] No controls or text overlap in desktop or mobile screenshots.
- [x] Completed child todos can be expanded and collapsed independently per
      parent while global completed items remain hidden.
- [x] `Ctrl+F` opens current-list search; completed and date-filtered todos can
      be found, child matches retain parent context, and keyboard navigation,
      highlighting, close behavior, and mobile layout work without overflow.
- [x] Existing local, remote, AI review, date filter, undo, and subtask behavior
      remains functional.
- [x] Recurring completion creates one correctly dated next occurrence locally
      and remotely, including retry/idempotency coverage.
- [x] Markdown round trips recurrence without writing sync-only fields.
- [x] Lint, typecheck, all tests, production build, portable launch, and VPS
      smoke checks pass.

## Technical Approach

- Extend shared contracts first, then server persistence/routes, remote client,
  renderer state, and UI.
- Keep JSON snapshot backups beside the configured data file in a dedicated
  backup directory; restore through the store write queue.
- Reuse the existing sync operation model for restore notifications and
  recurring completion semantics.
- Keep quick-add minimal. Advanced task properties remain in the existing edit
  workflow.
- Implement visual changes in the existing React and CSS architecture without
  adding a second component framework.

## Definition Of Done

- Tests added or updated for every cross-layer contract.
- Specs document API signatures, backup validation, recurrence semantics, and
  failure behavior.
- Lint, typecheck, tests, build, and manual responsive checks pass.
- Release artifacts are produced with rollback instructions.

## Out Of Scope

- Multi-user accounts and permissions.
- Calendar-provider integrations.
- Tags, global archive, trend charts, and operating-system reminders; these stay
  on the subsequent roadmap after this release is stable.

## Technical Notes

- Existing renderer is concentrated in `src/renderer/src/App.tsx` and
  `styles.css`; changes should stay compatible with the current API provider.
- Remote operations are optimistic and persist in local storage when offline.
- Markdown files and server JSON snapshots remain canonical data stores.
- The production VPS now runs the compatible protocol 4 service at
  `/opt/markdown-todolist-sync` with a rollback directory retained.
