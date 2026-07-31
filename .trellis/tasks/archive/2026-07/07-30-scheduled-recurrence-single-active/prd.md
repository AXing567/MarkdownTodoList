# Scheduled Recurrence Single Active Occurrence

## Goal

Keep at most one unfinished todo for each scheduled recurrence series so dormant clients do not accumulate recurring todos over time.

## Requirements

- Materialize only the nearest valid occurrence across all selected weekdays.
- Treat any unfinished occurrence, including an overdue occurrence, as the active blocker for its series.
- After completion or skipping the active occurrence, create the nearest valid future occurrence without backfilling missed dates.
- Reconcile data created by the old per-weekday algorithm by retaining the earliest unfinished occurrence and removing redundant generated future occurrences.
- Removing old generated occurrences during reconciliation must not add their dates to `skippedDates`.
- Preserve recurrence time zone, reminder, priority, parent relationship, and idempotency behavior.
- Perform all development and snapshot-based compatibility checks locally. Do not modify production data or deploy to the VPS during implementation.
- Any later VPS rollout must update and restart only the Markdown TodoList service and must not alter sub2api, Clash, or unrelated services.

## Acceptance Criteria

- [x] A Wednesday-and-Friday series created on Thursday initially shows only Friday.
- [x] An unfinished overdue occurrence prevents any later occurrence from being generated.
- [x] Completing an overdue occurrence creates only the nearest occurrence after the completion time, without backfilling missed dates.
- [x] Advancing reconciliation by one year still leaves at most one unfinished todo per series.
- [x] Repeated reconciliation, reconnects, and server restarts remain idempotent.
- [x] Existing redundant generated future occurrences converge to one unfinished occurrence without recording skipped dates.
- [x] Existing completed history is preserved.
- [x] Automated tests, typecheck, and cross-layer verification pass.

## Technical Notes

- The current implementation groups by `recurrenceSeries.id` but selects one target occurrence per weekday. Replace that target set with a single active occurrence for the entire series.
- Prefer an existing unfinished occurrence as the active item. If several unfinished occurrences exist, retain the earliest occurrence and remove only redundant generated items that are safe to remove.
- The server owns periodic reconciliation, while clients may also reconcile local snapshots. Both paths use the shared recurrence implementation and must remain behaviorally identical.
