# Completion / Creation Date Filter

## Goal

Record the exact completion timestamp for completed todos and let the user
filter the active list by either completion date or creation date.

## Confirmed Product Behavior

- The default filter state is `completion date + all`.
- The user can switch the date field to `creation date` manually.
- Both date fields support `all`, `today`, `week`, `month`, and a normalized
  custom start/end date range.
- Completion-date filtering includes only completed todos with a valid
  `completedAt` value that matches the selected range.
- Completion-date mode shows matching completed todos even when the global
  `show completed` preference is off.
- Creation-date mode preserves the existing completion visibility behavior.
- Completing a todo records an exact local offset-bearing timestamp. Restoring
  it clears that timestamp; completing it again records a new timestamp.
- Existing todos without `completedAt` remain valid and are not assigned a
  fabricated completion time.
- Search keeps its existing behavior. Closing search restores the selected
  date field and range.
- `completedAt` must survive Markdown round trips, local persistence, remote
  synchronization, and backup snapshots through the existing TodoItem contract.

## UI

The desktop/right-side filter area exposes a compact date-field selector next
to the existing range selector:

```text
[Completion date | Creation date] [All] [Today] [This week] [This month] [Custom]
```

The controls remain usable without overflow at existing desktop and mobile
breakpoints.

## Acceptance Criteria

1. A newly completed todo appears in completion-date `today` and contains a
   durable `completedAt` timestamp after reload/round trip.
2. An incomplete todo never appears in completion-date ranges.
3. A legacy completed todo without `completedAt` does not appear in
   completion-date mode, including `all`; no timestamp is inferred.
4. Switching to creation date reproduces the prior date filter results.
5. Completion-date results remain visible with `show completed` disabled.
6. Parent context remains structurally valid when a matching child is shown.
7. Search and drag eligibility retain their existing contracts.
8. Lint, typecheck, tests, and production build pass.

## Non-Goals

- No migration that guesses completion dates for old todos.
- No change to due-date or reminder semantics.
- No read or mutation of production VPS todo data.
