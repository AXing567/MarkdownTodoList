# Automatic Recurring Deadlines

## Goal

Remove unnecessary manual date selection for recurring todos. A recurrence rule
must derive the next concrete `dueDate`, while the concrete date remains stored
on each todo for filtering, countdowns, Markdown round trips, synchronization,
and platform reminders.

## Confirmed Product Behavior

- Non-recurring todos keep the existing manual date and time controls.
- Daily recurrence derives its first deadline from the configured time.
- Weekly recurrence accepts one or more weekdays and derives the nearest valid
  deadline from those weekdays and the configured time.
- Monthly recurrence accepts a day of month from 1 through 31 and derives the
  nearest valid deadline from that day and the configured time.
- If today matches and the configured time is still in the future, today is the
  first deadline. Otherwise use the next valid date.
- A requested monthly day that does not exist uses that month's last day without
  changing the durable requested day. For example, January 31 advances to
  February 28/29 and then March 31.
- The reminder checkbox remains independent. A recurring todo still has a
  deadline when notification delivery is disabled.
- An unfinished recurring todo may continue to remind according to its rule,
  but recurrence reconciliation must never create duplicate active todos.
- Completing the active occurrence prepares one next occurrence with its next
  concrete deadline.
- Existing one-time todo behavior remains unchanged.

## Scope

- Shared recurrence types, normalization, first/next deadline calculations.
- Todo edit UI and a read-only next-deadline preview for recurring rules.
- Markdown serialization/parsing and remote synchronization preservation.
- Android reminder scheduling for daily, weekly, and monthly rules.
- Capability negotiation if the remote protocol gains a durable field.
- Unit, integration, and regression tests for calendar boundaries and duplicate
  prevention.

## Validation Matrix

| Case | Expected result |
|------|-----------------|
| Daily time later today | First deadline is today |
| Daily time already passed | First deadline is tomorrow or the configured interval |
| Weekly Monday and Friday | Nearest future matching weekday is selected |
| Monthly day 31 in February | Deadline is February's last day |
| Monthly day 31 after February completion | Next deadline restores March 31 |
| Reminder disabled | Deadline persists; no platform notification is scheduled |
| Active occurrence remains unfinished | No additional todo row is materialized |
| Active occurrence completed | Exactly one next occurrence is materialized |
| Markdown/server round trip | Recurrence rule and derived due date are preserved |

## Release Target

- Application version `0.8.6`.
- Android `versionCode` `23`.
- Produce local Windows and Android test packages after all checks pass.
