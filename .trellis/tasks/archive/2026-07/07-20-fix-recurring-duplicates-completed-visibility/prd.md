# Fix Recurring Duplicates And Completed Visibility

## Bugs

1. Creating a weekly Monday recurring todo immediately materializes multiple
   future Mondays, so one user action appears to create three todos.
2. A completed todo remains in the normal todo view while `show completed` is
   off, including after remote synchronization.

## Expected Behavior

### Recurring series

- Keep completed historical occurrences.
- Keep incomplete overdue occurrences because they are still unfinished work.
- For each configured weekday, keep only the nearest occurrence whose due date
  is today or later.
- Materialize a missing nearest future occurrence without waiting for another
  weekday in the same series to complete.
- Remove surplus system-generated future occurrences for the same
  series/weekday during reconciliation. Never remove ordinary todos or completed
  history.
- Wednesday/Friday recurrence therefore has at most one current/future
  Wednesday and one current/future Friday, while a Monday-only rule has one
  current/future Monday.
- Local Markdown and remote protocol-6 snapshots must converge to the same set
  and remain idempotent when reconciliation repeats.

### Completed visibility

- `showCompleted` controls completed-item visibility in every date-field mode.
- `all` means no date restriction, regardless of whether the selected field is
  completion date or creation date. With completed items hidden it shows normal
  incomplete todos.
- Partial completion-date ranges match timestamped completed todos, but those
  rows are visible only when `showCompleted` is enabled.
- The short completion animation may keep a newly completed row visible only
  for its existing bounded duration; sync refreshes must not make that state
  permanent.
- Search keeps its existing behavior and may include completed matches.

## Regression Safety

- Do not inspect or mutate production VPS data during development or QA.
- Use synthetic local Markdown and isolated protocol-6 snapshots.
- Preserve recurrence reminders, skipped dates, parent ownership, priorities,
  and deterministic recurrence keys.
- Existing synchronized duplicates should converge automatically after a
  client/server reconciliation using the fixed code.

## Acceptance Criteria

1. Adding a Monday weekly series on Monday yields one current/future Monday,
   not three future copies.
2. A Wednesday/Friday series yields one current/future occurrence per selected
   weekday and remains idempotent across repeated reconciliation.
3. Existing surplus future occurrences are pruned locally and remotely without
   deleting completed history or overdue incomplete work.
4. Completing a todo hides it after the bounded animation when `showCompleted`
   is off, before and after sync refresh.
5. `completion date + all` with completed hidden still shows incomplete todos.
6. Lint, typecheck, all tests, production build, isolated UI QA, and release
   artifact verification pass.
