# Deadline Time And Same-Day Countdown

## Goal

Replace the offset-based reminder editor with one precise deadline-time control,
while preserving same-day notification delivery and showing a live countdown for
unfinished todos due today.

## Requirements

- Rename the todo edit checkbox from reminder wording to `截止时间`.
- Keep the checkbox. When enabled, show one time input defaulting to `09:00`.
- Remove the `截止当天 / 提前 1 天 / 提前 3 天` selector from the UI.
- Continue using the existing `TodoReminder` sync contract, always writing
  `offsetDays: 0` from this editor.
- Preserve the existing notification permission, scheduling, recurrence, sync,
  Markdown, and capability behavior.
- For an incomplete todo due today with a same-day reminder time, display the
  precise deadline and a minute-refreshed remaining or overdue duration.
- For an incomplete todo due today without a reminder time, preserve the current
  date-only `今天截止` presentation.
- Completed todos never show a countdown.
- The countdown is derived client-side and is never persisted or synchronized.
- The desktop floating focus window uses the same deadline presentation and
  minute refresh for queued todos and visible unfinished descendants.
- No migration or special handling is required for offset 1/3 reminder records.

## Display Rules

- At least one hour before: `今天 09:00 截止 · 剩余 2 小时`.
- Less than one hour before: `今天 09:00 截止 · 剩余 18 分钟`.
- Less than one hour after: `今天 09:00 截止 · 已逾期 18 分钟`.
- At least one hour after: `今天 09:00 截止 · 已逾期 2 小时`.
- The renderer refreshes the derived presentation on local minute boundaries and
  when the window becomes visible or focused.

## Acceptance Criteria

- [x] The editor exposes only a `截止时间` checkbox and time input.
- [x] Enabling it requires a due date and persists `offsetDays: 0` plus the time.
- [x] Disabling it clears the reminder while preserving the due date.
- [x] Supported platforms still deliver the notification at the deadline time.
- [x] Today's unfinished todo shows the correct remaining/overdue label.
- [x] Date-only and completed todos preserve their existing presentation.
- [x] Desktop and 390px layouts remain usable without horizontal overflow.
- [x] The desktop floating focus window shows the same deadline wording and live refresh.
- [x] No server capability, protocol, or VPS deployment change is required.
- [x] Lint, typecheck, tests, build, and isolated UI verification pass.
