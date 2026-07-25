# Fix Completed Todo Still Visible

## Goal

Ensure completed todos disappear after the bounded completion animation whenever
the global completed-visibility toggle is off.

## Requirements

- Inspect the production snapshot through read-only requests only.
- Preserve ancestor context only when it is genuinely required by a visible
  descendant.
- Treat the first todo with a given ID as canonical when an old remote snapshot
  contains duplicate IDs.
- Make replayed add operations idempotent so they cannot append another todo
  with the same ID.
- Preserve existing search, date-filter, expanded-completed-subtask, hierarchy,
  drag, and synchronization behavior.
- Do not mutate production data during investigation or verification.

## Acceptance Criteria

- [x] A completed root without a visible descendant is hidden after the
      completion animation finishes.
- [x] A completed ancestor is shown only when required to explain a visible
      descendant.
- [x] Existing duplicate IDs do not inflate counts or leak a completed copy
      into the hidden-completed view.
- [x] Replaying an add operation leaves exactly one todo with its ID.
- [x] Regression tests cover the production data shape and the responsible
      state transition.
- [x] Lint, typecheck, tests, and production build pass.

## Technical Notes

- The reported production row is `排查维护“每周查验货件汇总通知”`, completed at
  `2026-07-21 09:16`.
- Read-only snapshot version 654 contains two duplicate-ID groups. The reported
  row appears twice with the same ID: the first record is completed and the
  second is open. Neither has recurrence or hierarchy metadata.
- A final read-only check against snapshot version 662 normalized the reported
  ID from two rows to one and returned it as hidden when completed visibility
  was off.
- Production access is strictly limited to `GET`/read-only inspection.
