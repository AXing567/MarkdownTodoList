# Frontend State Management

## Scope / Trigger

Use this spec for renderer state decisions.

## Contracts

* Use React local state by default.
* Treat Markdown files and the registry as the source of truth.
* After mutations, refresh summaries and replace the active document with the
  IPC response.
* Treat the first todo with a given ID as the canonical renderer record. Before
  replacing the active document, remove later duplicate-ID rows in memory only.
  Apply the same guard inside hierarchy filtering, search, ordering, and review
  summaries. Never write this display normalization back to remote storage.
* Derived values such as visible todos and completion counts can use `useMemo`.
* Per-parent completed-subtask visibility is renderer-only session state. Pass
  expanded parent IDs to `filterTodoHierarchy`; do not persist or sync this
  display preference. The global completed toggle reveals every matching
  completed todo, while a parent expansion reveals only that parent's completed
  children and continues to respect the active date filter.
* Subtask group collapse is durable device-local view state under
  `markdown-todolist.subtask-view-preferences.v1`. Validate the complete value
  before use, scope preferences by TodoList ID, and write storage successfully
  before replacing React state. This state must never enter `TodoItem`, Markdown,
  the sync protocol, backups, or the VPS.
* Apply subtask group filtering only after date/completion hierarchy filtering.
  Search bypasses the saved collapse state so matching children and their
  required ancestors remain visible. Drag, completion, deletion, and family
  operations continue to use the complete active document.
* The active date-filter field is renderer-only session state and defaults to
  `completedAt`. The `all` range applies no date restriction, so the default
  view still shows normal incomplete todos. The global completed-visibility
  toggle applies to both date fields; only the bounded completion animation or
  required ancestor context may temporarily reveal a completed row.
* Current-list search is also renderer-only session state. A non-empty query
  uses `searchTodoHierarchy` instead of date/completion filtering, includes
  completed matches, and adds only ancestor context for matching children.
  Search results must not enable drag reorder because they are a partial view.
* Same-day deadline countdowns are renderer-only derived state. Refresh the
  current local clock on minute boundaries and when the app becomes visible or
  focused; never persist the rendered remaining/overdue duration.
* Shortcut settings are durable device-local UI state under
  `markdown-todolist.shortcuts.v2`. Validate and write the complete settings
  object before replacing React state; malformed v2 storage may migrate a valid
  `markdown-todolist.shortcuts.v1` value, otherwise it falls back to defaults.
  Shortcut state never affects TodoList persistence or remote sync.
* Desktop sidebar visibility is durable device-local UI state under
  `markdown-todolist.sidebar-preferences.v1`. Validate the versioned object and
  write it successfully before replacing React state. The preference applies
  only above 980px and never enters Markdown, synchronization, backups, or VPS
  state; mobile navigation remains visible regardless of the stored value.
* Remote state is also mirrored to a credential-free device-local two-slot file.
  Persist browser storage synchronously, then schedule mirror I/O without
  blocking sync. Mirror initialization and recovery must finish before the first
  mirror write, and `waitForLocalMirrorIdle()` must wait for both phases.

## Validation & Error Matrix

| Case | UI behavior |
|------|-------------|
| Empty TodoList name | Show an error message before IPC |
| Empty todo text | Show an error message before IPC |
| IPC failure | Show the returned user-facing message |
| No lists | Show an empty state |
| Global completed items hidden, one parent expanded | Show completed children only for that parent |
| All subtask groups collapsed | Keep roots and progress counts visible while hiding every descendant |
| One subtask group expanded after collapse-all | Reveal that root's complete visible descendant family only |
| Stored subtask preference is malformed | Fall back to the default fully expanded presentation |
| Search child text while date/completion filters hide it | Show the child and its parent context |
| Completion-date mode while completed items are hidden | Hide completed matches except during the bounded completion animation or as ancestor context |
| Search has no matches | Show a per-priority no-match empty state and `0` results |
| No visible todos | Show `暂无待办` in the priority column |
| Sidebar preference is missing or malformed | Keep the desktop sidebar expanded |
| Stored sidebar preference is collapsed at mobile width | Preserve the mobile top bar and list navigation |

## Wrong vs Correct

Wrong: mark a todo complete locally without waiting for the file write.

Correct: call `window.todoApi.toggleTodo()` and render the returned document.

## Scenario: Android Reminder Reconciliation

### 1. Scope / Trigger

Use this contract when persisted todo documents are converted into Android local
notifications or when notification taps navigate back into the app.

### 2. Signatures

```ts
requestTodoReminderPermission(): Promise<{
  granted: boolean;
  exact: boolean;
}>

reconcileTodoListReminders(document, options?): Promise<void>
cancelTodoListReminders(listId, options?): Promise<void>
cancelMissingTodoListReminders(activeListIds, options?): Promise<void>
subscribeToTodoReminderActions(listener): Promise<() => Promise<void>>
```

Registry key: `markdown-todolist.reminder-registry.v1`.

### 3. Contracts

* Android owns notification delivery through Capacitor Local Notifications.
  Desktop and web clients may edit rules but must not request mobile permission
  or claim that a system notification was scheduled.
* Request display permission only when the user enables a reminder. Create the
  `todo-reminders` channel after display permission is granted, and report exact
  alarm availability separately.
* Persist the todo update before requesting permission or scheduling. Permission
  and scheduler failures are non-fatal delivery outcomes: keep the persisted
  reminder rule, close the editor, and surface a follow-up status message.
* Reconcile from persisted `TodoListDocument` values after startup, list refresh,
  sync change, and successful mutation. Do not schedule from optimistic state.
* The registry maps `${listId}:${todoId}` to a stable notification ID and the
  signature `${dueDate}:${offsetDays}:${time}`.
* A weekly interval-1 series also owns one stable repeating registry row per
  selected weekday: `${listId}:series:${seriesId}:${weekday}`. Its signature
  includes reminder settings, timezone, and the current target occurrence ID so
  notification taps follow the active incomplete occurrence.
* A repeating registry row requires an incomplete, non-skipped target for the
  same weekday. If no such target exists, cancel the old repeating notification
  instead of falling back to another weekday or a completed occurrence.
* Android schedules each selected weekday independently with Capacitor's
  calendar matching. Reminder time is interpreted as device-local wall-clock
  time; the stored timezone participates in change detection but does not
  convert the user's calendar rule across timezones.
* An upcoming `skippedDates` exception cancels that weekday's repeating
  notification and uses one-off notifications for materialized non-skipped
  occurrences. After the exception passes, reconciliation restores the weekly
  notification and cancels covered one-off rows to prevent duplicate delivery.
* A matching future signature is scheduled only when the OS pending list lost
  it. A changed signature cancels the old notification before scheduling.
* A past occurrence catches up once, two seconds after reconciliation. Keeping
  its signature in the registry prevents repeated catch-up notifications.
* Completion, deletion, reminder disablement, due-date removal, list deletion,
  and missing-list cleanup cancel pending notifications and remove registry rows.
* Notification actions carry `listId` and `todoId`; opening the action selects
  that list, scrolls to the todo, and applies a temporary highlight.
* All reconcile and cancellation writes use one serialized mutation queue so
  refresh and sync events cannot race the registry.

### 4. Validation & Error Matrix

| Case | UI or scheduler behavior |
|------|--------------------------|
| Non-Android platform | Return without permission or scheduling side effects |
| Display permission denied | Keep the persisted rule and report that permission is required |
| Exact alarm unavailable | Save the rule, schedule best effort, and show the timing warning |
| Same signature is still pending | Do not schedule a duplicate |
| Same signature is missing from OS pending list | Recreate the notification |
| Signature changed | Cancel old ID, schedule new occurrence, replace registry entry |
| Occurrence is already past | Schedule one catch-up and retain its signature |
| Todo completed or deleted | Cancel and remove its registry entry |
| Wednesday and Friday are selected | Keep two independent repeating notification rows |
| Friday occurrence is skipped | Cancel Friday repeat, retain Wednesday, and schedule valid Friday one-offs |
| Skipped Friday passes | Restore Friday repeat and cancel its covered one-off notification |
| Notification target occurrence changes | Reschedule so the tap targets the active occurrence |
| Registry JSON is malformed | Treat it as empty and rebuild from persisted documents |

### 5. Good/Base/Bad Cases

* Good: permission is requested from the explicit edit action, then the saved
  document is reconciled through the serialized scheduler.
* Base: a todo with no reminder creates no registry or plugin work.
* Bad: call `LocalNotifications.schedule` during render, use random IDs, or clear
  the registry before a catch-up has been recorded.

### 6. Tests Required

* `src/renderer/src/reminderScheduler.test.ts`: future scheduling, stable IDs,
  missing-pending recovery, rescheduling, cancellation, catch-up deduplication,
  malformed registry recovery, independent weekday repeats, skipped-date
  one-off fallback/restoration, non-overlapping queued reconciliations, and the
  persist-before-permission ordering with non-fatal delivery failures.
* `src/shared/reminder.test.ts`: local wall-clock calculation and signatures.
* Manual Android verification: permission grant/deny, notification while the
  app is closed, reboot restoration, exact-alarm warning, and tap navigation.

### 7. Wrong vs Correct

Wrong: treat local storage as the source of truth and reconstruct reminder rules
from scheduled Android notifications.

Correct: treat Markdown or the remote snapshot as the source of truth and use
local storage only as a scheduling deduplication registry.

Wrong: await Android permission before writing the reminder and return early
when permission or scheduling fails.

Correct: make the durable update the only fatal step, then run Android delivery
as a best-effort side effect against the persisted document.
