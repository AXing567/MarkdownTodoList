# Due-Date Reminders

## Goal

Add opt-in, persistent due-date reminders, with Android system notifications as
the first complete delivery surface and reminder rules synchronized through the
existing Markdown and VPS contracts.

## Requirements

- Configure reminders only while editing a todo; quick add remains minimal.
- A reminder requires a due date and stores a local notification time plus an
  offset of same day, one day before, or three days before.
- Reminders are disabled by default and request Android notification permission
  only when the user enables one.
- Android notifications continue to work while the app is not open and tapping
  one opens its TodoList.
- Editing the due date or reminder reschedules it; completion, deletion, or
  disabling the reminder cancels it.
- A recurring successor inherits its source reminder rule and schedules against
  the successor due date.
- Reminder rules survive Markdown round trips, import/export, undo, backup, and
  remote synchronization.
- A reminder occurrence is scheduled or caught up at most once per todo and due
  date; reopening the app must not produce repeated overdue notifications.
- The server advertises reminder support before remote clients send reminder
  mutation fields.

## Acceptance Criteria

- [x] Reminder metadata validates time and offset values and round-trips through Markdown.
- [x] Local and remote todo updates can set, change, and clear reminders.
- [x] Recurring successors retain the reminder rule.
- [x] Android permission, notification channel, scheduling, cancellation, and
      notification-tap handling work through Capacitor Local Notifications.
- [x] Past reminders catch up once and do not repeat on every reconciliation.
- [x] Non-Android clients do not request mobile notification permissions or
      pretend that a system reminder was scheduled.
- [x] An older VPS rejects reminder edits before mutation while ordinary edits
      continue to work.
- [x] Lint, typecheck, tests, web build, Android sync, Gradle build, APK signature,
      and isolated reminder tests pass.
- [x] Deployment preserves the production snapshot and retains a tested rollback path.

## Technical Approach

- Add `TodoReminder` to shared todo metadata and update requests.
- Keep reminder date calculation and notification IDs in a pure shared/renderer
  module with focused unit tests.
- Use `@capacitor/local-notifications` on Android and a local-storage registry to
  reconcile scheduled notification signatures without duplicates.
- Reconcile every list on app startup and remote change notifications when
  notification permission has already been granted.
- Bump the sync protocol and add a reminder capability before deploying the client.

## Decision

Android is the first complete notification surface. Desktop clients can edit,
display, and synchronize reminder rules, but background Windows notifications
remain a follow-up because reliable closed-app delivery requires an explicit
startup/background-process product decision.

## Definition Of Done

- Tests cover reminder calculation, persistence, recurrence, sync, and retries.
- Code-specs document reminder payloads, validation, scheduling ownership, and
  capability negotiation.
- A new Android APK is produced and verified.
- VPS deployment and rollback records are captured without exposing access keys.

## Out Of Scope

- Server push notifications, email/SMS, multiple reminders per todo, custom
  minute offsets, calendar integrations, and closed-app Windows delivery.

## Technical Notes

- Existing due dates are date-only `YYYY-MM-DD` values.
- The public PWA is disabled; Android is the active mobile surface.
- Production data must not be used for mutation tests.
