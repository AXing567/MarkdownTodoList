# Multi-Weekday Recurring Reminders

## Goal

Allow one recurring todo to run and remind on multiple weekdays, such as every
Wednesday and Friday, without creating duplicate todos manually.

## What I Already Know

* The current editor exposes a weekly interval such as `every 1 week`.
* The current UI shown by the user has no weekday multi-select control.
* `TodoRecurrence` currently stores only `unit` and `interval`; weekly dates are
  advanced with `addWeeks`, so one todo cannot represent Wednesday and Friday.
* The next occurrence is currently created only when the active occurrence is
  completed.
* Android reminders are scheduled locally from the occurrence `dueDate` and
  reminder time. Electron/Windows currently stores reminder settings but does
  not issue Windows system notifications.
* Protocol 5 advertises generic recurring-todo support, but an old VPS will
  normalize away a new weekday field. The server bundle and capability contract
  must therefore be upgraded before multi-weekday rules are enabled remotely.
* Existing todo, recurrence, reminder, Markdown, and VPS sync data must remain
  backward compatible.

## Assumptions

* A weekly rule should support one or more selected weekdays.
* Each selected occurrence should use the todo's configured reminder time.
* Existing single-weekday weekly rules should migrate without user action.
* The first implementation should preserve the existing skip-missed behavior:
  completing a late occurrence creates one future occurrence rather than
  backfilling every missed date.

## Open Questions

* None blocking for the planning phase.

## Requirements

* Support recurring schedules such as every Wednesday and Friday.
* Scheduled weekdays trigger independently. An incomplete Wednesday must not
  block Friday's reminder.
* Each scheduled date creates a separate visible todo occurrence with its own
  due date, reminder, completion state, and overdue state.
* Completing, editing, or deleting one occurrence must not silently alter a
  different occurrence.
* Provide a compact desktop and mobile-friendly weekday selector.
* Preserve reminders, Markdown round trips, sync, and existing recurrence rules.
* Add an explicit `multiWeekdayRecurrence` server capability and upgrade the
  protocol/server before exposing the rule on remote lists.
* Show a readable summary such as `Every week: Wed, Fri` on todo cards.

## Acceptance Criteria

* [x] A user can select Wednesday and Friday in one weekly recurrence rule.
* [x] Leaving Wednesday incomplete does not block Friday's reminder.
* [x] Wednesday and Friday appear as separate todo cards with independent
      completion and overdue states.
* [x] Completing one occurrence affects only that occurrence.
* [x] Reminder scheduling follows each generated occurrence at the configured
      local time.
* [x] Existing weekly todos continue to work without manual migration.
* [x] Markdown import/export and VPS sync preserve the weekday selection.
* [x] Desktop and mobile layouts remain usable without overflow.

## Definition Of Done

* Unit and integration tests cover recurrence boundaries and compatibility.
* Lint, typecheck, tests, production build, and isolated UI QA pass.
* Related specs and release notes document the new recurrence contract.

## Out Of Scope

* Calendar-service integration.
* Server-side push notifications while every client is offline.
* Arbitrary cron expressions.
* Windows system notifications unless explicitly added to this task.

## Technical Notes

* Planning task created from the 2026-07-17 user report and supplied screenshot.
* Model: `src/shared/todoTypes.ts`; normalization and next-date calculation:
  `src/shared/recurrence.ts`.
* Markdown metadata: `src/shared/markdownFormat.ts`; shared completion behavior:
  `src/shared/syncModel.ts`; local completion behavior:
  `src/main/markdownTodo.ts`.
* Editor and summaries: `src/renderer/src/App.tsx` and `styles.css`; remote
  capability and equality checks: `src/renderer/src/remoteTodoApi.ts`.
* Android reminder scheduling remains occurrence-based in
  `src/renderer/src/reminderScheduler.ts`.
* Recommended additive contract:

```ts
type TodoRecurrence = {
  unit: "day" | "week" | "month";
  interval: number;
  weekdays?: number[];
};
```

* `weekdays` is valid only for weekly rules, must contain unique valid weekday
  values, and is absent for legacy rules. Legacy rules keep their exact behavior.
* Recommended rollout is protocol 6 plus a `multiWeekdayRecurrence` capability.
  Existing server JSON snapshots and backups require no data migration.

## Proposed UX

* Show the weekday selector only when recurrence is `weekly`.
* Place seven toggles below the interval control and above the reminder control.
* Desktop uses compact weekday toggles; 390px uses a seven-column full-width
  grid with at least 42px touch targets and no horizontal scrolling.
* Initialize an old weekly rule from its current due-date weekday.
* Require at least one selected weekday and update the card summary immediately.

## Implementation Plan

1. Add the optional weekday contract, canonical validation, equality helpers,
   and schedule-date tests for same-week, cross-week, every-N-weeks, missed
   dates, month/year boundaries, and legacy rules.
2. Carry the field through Markdown metadata, local completion, shared sync
   operations, remote verification, recurrence keys, snapshots, and backups.
3. Add protocol 6 and `multiWeekdayRecurrence`; reject or disable multi-weekday
   editing against an old server instead of silently losing data.
4. Add the responsive weekday selector, default derivation, validation, and
   card summary to the inline editor on desktop and mobile.
5. Add idempotent schedule reconciliation so upcoming weekday occurrences are
   created independently of completion, then reconcile Android reminders for
   each occurrence. Test permission,
   denied-permission, exact-alarm, offline, catch-up, edit, complete, and delete
   cases.
6. Run full unit/integration tests plus isolated desktop and 390px UI QA. Back
   up the VPS snapshot, deploy the compatible server, verify capabilities, then
   release updated Windows and Android clients without mutating production
   todos during validation.

## Decision Notes

* Recommended compatibility direction: additive optional field, protocol 6,
  capability-gated UI, and no migration of existing todos.
* User decision on 2026-07-17: use schedule-driven independent occurrences.
  An incomplete earlier occurrence must never block a later scheduled date.

## Architecture Options

### Option A: One Todo, Independent Notifications

* Keep one visible todo and schedule one notification for every selected
  weekday.
* Lowest migration and UI cost, but there is only one completion state; the app
  cannot separately show whether Wednesday and Friday were completed.

### Option B: Series With Independent Occurrences

* Add stable `seriesId` and `occurrenceDate` metadata. Each date has a
  deterministic key such as `seriesId:YYYY-MM-DD` and its own todo/completion
  state.
* Supports overdue history and independent completion correctly, but requires
  series edit/delete semantics and idempotent scheduled generation.
* Recommended if the user expects Wednesday and Friday to remain separately
  visible in the todo list.

### Scheduling Constraint

* Android local notifications can be scheduled ahead from the series rule and
  should remain the delivery mechanism.
* Client-only occurrence generation is insufficient when all clients are
  closed. A true independent-occurrence model needs an authoritative VPS
  scheduler or an equivalent deterministic materialization strategy.

## Final Product Decisions

* User decision on 2026-07-17: choose independent scheduled triggering.
* User decision on 2026-07-17: choose separate visible todo occurrences rather
  than repeated notifications on a single card.
* Recommended series editing UX: `Only this occurrence` and `This and future`.
* Recommended deletion UX: `Delete this occurrence` and `Stop series`; stopping
  a series preserves historical occurrences.
* Completed occurrences remain ordinary completed todos and continue to follow
  the existing show/hide-completed control.

## Recommended Generation Model

* Add stable `seriesId`, canonical `occurrenceDate`, and deterministic
  `recurrenceKey = seriesId:occurrenceDate` metadata.
* Materialize a bounded upcoming window instead of an infinite series. The
  initial recommendation is enough dates to cover the maximum reminder offset
  plus the next selected weekday.
* The VPS performs authoritative periodic reconciliation. Clients perform the
  same deterministic repair after load/reconnect so offline work recovers
  safely; server-side key checks make both paths idempotent.
* Android schedules local notifications ahead from occurrence dates. The VPS
  creates/synchronizes data but does not send notification pushes.
