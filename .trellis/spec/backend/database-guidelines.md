# Backend Persistence Guidelines

## Scope / Trigger

This project has no database. Markdown files and a JSON registry are the
persistence layer.

## Contracts

* Managed Markdown files are stored under `data/todolists/` during development.
* Packaged apps store managed files under Electron `userData`.
* Registry entries match `TodoListSummary` from `src/shared/todoTypes.ts`.
* Registry path is resolved by `getRegistryPath()` in `src/main/paths.ts`.
* Remote sync batches treat duplicate `deleteTodo` operations for an already
  missing todo as idempotent retries. The server accepts the operation so a
  client pending queue cannot get stuck after a lost response or rapid delete.
* Todo date metadata is stored as a hidden Markdown comment immediately after
  the todo block. Business fields such as `createdAt`, `dueDate`, `dueTime`,
  `completedAt`, recurrence, and reminders are serialized. Sync fields such as
  `updatedAt` and `version` must not be written to Markdown.
* Multiline todo text is stored as a Markdown task line followed by indented
  continuation lines:

```md
- [ ] 第一行
  第二行
```

## Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Registry missing | Return an empty list |
| Registry invalid JSON | Return an empty list |
| List not found | Throw `AppError("LIST_NOT_FOUND", ...)` |
| File missing | Throw `AppError("FILE_NOT_FOUND", ...)` |
| Remove existing list | Rewrite registry without deleting Markdown file |
| Remove missing list | Throw `AppError("LIST_NOT_FOUND", ...)` |
| Remote duplicate todo delete | Accept as an idempotent sync retry |
| Add todo through app API | Persist `createdAt` metadata |
| Complete todo through app API | Persist `completedAt` metadata |
| Restore completed todo | Remove `completedAt` and keep other date metadata |

## Migration Rule

If the registry schema changes, add a versioned migration in `todoRegistry.ts`
and cover the behavior with tests.

## Scenario: Nested Todo Markdown Persistence

### 1. Scope / Trigger

Use this contract whenever a todo mutation can create, edit, reorder, or delete
a child todo. Markdown remains canonical storage.

### 2. Signatures

```ts
addTodoToFile(filePath, priority, text, metadata, parentId?): Promise<TodoItem[]>
updateTodoTextInFile(filePath, todoId, text, dueDate?): Promise<TodoItem[]>
deleteTodoFromFile(filePath, todoId): Promise<TodoItem[]>
```

### 3. Contracts

* `TodoItem.parentId` represents hierarchy in memory and sync snapshots.
* Markdown represents hierarchy with two spaces of indentation per level.
* Metadata comments use the same indentation as their owning task.
* A child inherits its parent's priority; `parentId` is inferred from Markdown
  indentation and is not duplicated in the metadata comment.
* `dueDate: null` removes the due date; omitted `dueDate` preserves it.
* Deleting a parent removes all descendants. Reordering is allowed only between
  todos with the same priority and the same `parentId`.

```md
- [ ] Parent
<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z"} -->
  - [ ] Child
  <!-- todo-meta: {"dueDate":"2026-07-14"} -->
```

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Missing parent | Throw `TODO_NOT_FOUND` |
| Parent priority differs | Reject the child add |
| Delete parent | Remove parent metadata and all descendant blocks |
| Reorder across parents | Reject with `TODO_NOT_FOUND` |
| Legacy flat Markdown | Parse every task with no `parentId` |

### 5. Good/Base/Bad Cases

* Good: indented child task plus equally indented metadata comment.
* Base: existing root tasks continue to use unindented checkbox lines.
* Bad: serialize `parentId` into a sidecar file or infer it in the renderer.

### 6. Tests Required

* `src/shared/markdownFormat.test.ts`: parse/render preserves child ownership.
* `src/main/markdownTodo.test.ts`: child add and parent cascade deletion update the file.
* `src/shared/syncModel.test.ts`: remote add/delete preserves the same hierarchy.

### 7. Wrong vs Correct

Wrong: delete only the parent checkbox and leave orphaned indented tasks.

Correct: collect descendant IDs and remove each owned task, continuation, and
metadata line in the same mutation.

## Scenario: Atomic Cross-Priority Family Moves

### 1. Scope / Trigger

Use this contract when a root todo moves between P0, P1, and P2 in local
Markdown or a remote sync snapshot.

### 2. Signatures

```ts
moveTodoInFile(
  filePath: string,
  todoId: string,
  targetPriority: Priority,
  targetTodoId?: string
): Promise<TodoItem[]>

type MoveTodoRequest = {
  listId: string;
  todoId: string;
  targetPriority: Priority;
  targetTodoId?: string;
};
```

Sync operation name: `moveTodo`. Server protocol: 5. Required feature flag:
`features.crossPriorityMoves`.

### 3. Contracts

* Only a root todo can initiate a cross-priority move. Its complete descendant
  tree moves atomically and preserves hierarchy, relative order, text, dates,
  recurrence, reminders, and completion state.
* `targetTodoId` is optional. When present it must identify a root todo in
  `targetPriority` and insertion occurs before that target. When omitted, the
  family is appended to the target priority before the next Markdown heading.
* A child cannot move independently or be used as the cross-priority target.
  Same-parent child sorting continues to use `reorderTodo`.
* Local Markdown moves the owning task line, continuation lines, metadata, and
  every descendant block as one unit. Remote snapshots rewrite the priority of
  every family member in one `moveTodo` operation.
* `TodoStore` persists the resulting snapshot before acknowledging the batch;
  reloading the store must return the same family order and priorities.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| P1 root with children moves before a P2 root | Entire family becomes P2 and remains contiguous |
| Target priority is empty | Insert at that priority section or snapshot boundary |
| `targetTodoId` omitted | Append before the next heading or after the last target-priority item |
| Source is a child | Reject with `INVALID_TODO_MOVE` locally and remotely |
| Target is a child or inside the moving family | Reject without modifying persistence |
| Target priority is invalid | Reject with `INVALID_TODO_MOVE` |
| Store process restarts after success | Reload the exact moved snapshot |

### 5. Good/Base/Bad Cases

* Good: collect the root family once, validate the destination, remove it, set
  every member's priority, and insert the family in one mutation.
* Base: moving a root with no children behaves like a one-item family move.
* Bad: update only the root priority or persist a priority update and reorder as
  two independent writes.

### 6. Tests Required

* `src/main/markdownTodo.test.ts`: root, child, and grandchild move together;
  empty/end insertion works; independent child and child-target moves reject.
* `src/shared/syncModel.test.ts`: the remote family is atomic and invalid moves
  return `INVALID_TODO_MOVE` without a partial update.
* `src/server/store.test.ts`: reload a persisted cross-priority family move and
  assert order, ownership, and priorities match the acknowledged snapshot.

### 7. Wrong vs Correct

Wrong: rewrite the root task under P2 and leave its indented Markdown children
under P1, or send separate update and reorder operations.

Correct: move the complete Markdown block or snapshot family through one
`moveTodo` contract and acknowledge only the fully persisted result.

## Scenario: Persistent AI Review Records

### 1. Scope / Trigger

Use this contract whenever AI review output is saved, imported, exported,
restored through undo, or synchronized with the remote server.

### 2. Signatures

```ts
saveTodoReviewToFile(filePath, review): Promise<TodoReviewRecord[]>
readTodoReviews(filePath): Promise<TodoReviewRecord[]>
TodoApi.saveReview(request: SaveTodoReviewRequest): Promise<TodoListDocument>
```

### 3. Contracts

* Every record stores `id`, `startDate`, `endDate`, `content`, `prompt`, and
  `createdAt`.
* Records are stored under `# Reviews` as one hidden JSON comment per record:
  `<!-- todo-review: {...} -->`.
* Newest records are first. Saving the same `id` replaces that record.
* Todo mutations preserve `# Reviews`; P2 insertion stops before any following
  Markdown heading, including `# Reviews`.
* `SaveReviewOperation` gives local and remote implementations the same behavior.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Empty review content | Reject with `EMPTY_REVIEW` |
| Empty prompt | Reject with `EMPTY_AI_PROMPT` |
| Invalid date | Reject with `INVALID_REVIEW_DATE` |
| Start later than end | Store normalized chronological order |
| Legacy Markdown without reviews | Return an empty review array |

### 5. Good/Base/Bad Cases

* Good: AI output is saved through `TodoApi.saveReview` before success is shown.
* Base: existing TodoLists continue to parse with no review metadata.
* Bad: keep review history only in React state or a renderer-only cache.

### 6. Tests Required

* Markdown tests assert record JSON round-trips without becoming a todo.
* File tests assert P2 mutations preserve records and remain under `# P2`.
* Sync tests assert save and Markdown export preserve prompt and content.

### 7. Wrong vs Correct

Wrong: append a P2 todo after `# Reviews`, where it no longer belongs to a
priority section.

Correct: treat any Markdown heading as the end of the current priority section.

## Scenario: System Rule Review Persistence

### 1. Scope / Trigger

Use this contract for deterministic daily reviews that aggregate every list.
They are system data and must never be attached to an arbitrary TodoList Markdown file.

### 2. Signatures

```ts
TodoApi.listRuleReviews(): Promise<RuleReviewRecord[]>
TodoApi.saveRuleReview(request: SaveRuleReviewRequest): Promise<RuleReviewRecord[]>
SyncServerSnapshot.ruleReviews: RuleReviewRecord[]
```

Desktop path: `<base>/data/rule-reviews.json`. File root:
`{ "formatVersion": 1, "reviews": RuleReviewRecord[] }`.
Remote operation: `saveRuleReview`. Protocol: 7. Capability:
`features.ruleBasedReviews`.

### 3. Contracts

* Stable IDs use `rule:daily:YYYY-MM-DD`; upsert replaces the same date and
  prepends it without duplicating history.
* `src/main/ruleReviewStore.ts` serializes writes and uses same-directory
  temporary-file rename. Missing means empty; malformed means
  `INVALID_RULE_REVIEW_STORE` and must not be overwritten.
* Old snapshots and backups without `ruleReviews` normalize to `[]`. A present
  malformed collection rejects the containing store, mirror, response, or backup.
* Rule-review content is limited to 65,536 characters at the shared contract.
  Desktop persistence also rejects a write that would make the complete store
  exceed 16 MiB, so a successful save can always be read back.
* Server store and backup normalization validates every list and todo container
  before cloning it. Malformed list elements or non-array `todos` reject the
  snapshot instead of escaping as a shape `TypeError`.
* Server snapshots, local mirrors, every backup reason, and restore preserve
  exact structured records. Restore increments the snapshot version and clears
  operation receipts under the existing restore contract.
* List-level AI review metadata remains under `# Reviews`; system rule reviews
  never enter TodoList Markdown.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Desktop file missing | Return `[]` |
| Desktop JSON malformed | Reject and leave the file unchanged |
| Same date saved twice | Keep one latest record |
| Old server snapshot lacks collection | Normalize to `[]` |
| Malformed statistics or date ID | Reject with `INVALID_RULE_REVIEW` |
| Content exceeds 65,536 characters | Reject with `INVALID_RULE_REVIEW` before writing or queueing |
| Saving would exceed the 16 MiB desktop store limit | Reject with `RULE_REVIEW_STORE_FULL` and preserve the old file |
| Snapshot contains a malformed list or `todos` value | Reject the store or backup without partially normalizing it |
| Replayed operation ID | Acknowledge without a second record |
| Backup restore | Preserve the selected backup's exact rule reviews |

### 5. Good/Base/Bad Cases

* Good: one atomic local upsert or one idempotent protocol-7 operation.
* Base: an old snapshot has lists only and loads with empty rule-review history.
* Bad: store a global record in one Markdown file or silently replace corrupt JSON.

### 6. Tests Required

* `ruleReviewStore.test.ts`: missing, malformed, size limits, upsert, concurrent writes.
* `syncModel.test.ts`: validation and stable system upsert.
* `store.test.ts`: restart, replay, daily backup, and restore preservation.
* `verify-sync-server.cjs`: one todo and one rule review survive response-loss replay.

### 7. Wrong vs Correct

Wrong: reuse list-level `saveReview` with a made-up `listId` and prompt.

Correct: persist through the dedicated system collection and operation.

## Scenario: Recurring Todo Persistence And Completion

### 1. Scope / Trigger

Use this contract when recurrence is edited, serialized to Markdown, or a todo
completion creates its next occurrence in local or remote storage.

### 2. Signatures

```ts
type TodoRecurrence = {
  unit: "day" | "week" | "month";
  interval: number;
  weekdays?: Array<1 | 2 | 3 | 4 | 5 | 6 | 7>;
  dayOfMonth?: number;
  timeZone?: string;
  skippedDates?: string[];
};

type TodoRecurrenceSeries = {
  id: string;
  anchorDate: string;
  occurrenceDate: string;
};

createNextRecurringMetadata(todo, completedAt): TodoDateMetadata | null
createNextScheduledTodoAfterSkip(todo, now?, version?): TodoItem | null
calculateNextRecurrenceDate(dueDate, completedAt, recurrence): string
calculateFirstRecurrenceDate(now, recurrence, dueTime): string
createLocalCompletionTimestamp(date?): string
TodoApi.updateTodo({ listId, todoId, text, dueDate, dueTime, recurrence }): Promise<TodoListDocument>
```

Protocol: 9. Required capability for `dayOfMonth` or `dueTime`:
`features.automaticRecurrenceDeadlines`.

### 3. Contracts

* `interval` is an integer from 1 through 365.
* `weekdays` is valid only for weekly rules. Values are unique ISO weekdays
  from 1 through 7. `skippedDates` contains unique valid `YYYY-MM-DD` dates.
  `dayOfMonth` is valid only for monthly rules and is an integer from 1 through 31.
* `calculateFirstRecurrenceDate` uses today only when today matches the rule and
  `dueTime` is still in the future. Daily rules otherwise advance by `interval`,
  weekly rules select the nearest configured weekday, and monthly rules select
  the configured day in the next active month.
* A monthly day that does not exist clamps to that month's last day without
  mutating `dayOfMonth`. January 31 therefore advances through February 28/29
  and then returns to March 31 instead of drifting to March 28/29.
* Markdown stores `dueTime`, `recurrence`, `recurrenceSeries`, and `recurrenceKey` in the
  owning todo metadata comment. Remote snapshots and backups store the same
  fields on `TodoItem` without a migration.
* `dueTime` is an independent `HH:mm` deadline. `reminder` controls platform
  notification delivery only; clearing it must not clear `dueDate` or `dueTime`.
  Legacy records without `dueTime` may use a same-day reminder time as a display
  fallback until the todo is next edited.
* A scheduled series keeps one active unfinished occurrence across all selected
  weekdays. Its deterministic key remains `${seriesId}:${occurrenceDate}`. An
  unfinished overdue occurrence is still active and blocks later materialization.
* Only when no unfinished occurrence exists does scheduled reconciliation search
  the next 14 calendar days and materialize the nearest valid date across the
  complete weekday set. Repeated reconciliation, reconnects, and server restarts
  must leave at most one removable unfinished occurrence for the series.
* Reconciliation preserves completed history, the earliest unfinished occurrence,
  the anchor occurrence when it is the keeper, and any occurrence that owns
  children. It removes surplus incomplete derived occurrences even when they are
  overdue and returns their IDs so local Markdown and remote snapshots converge.
  This compatibility cleanup must not add removed dates to `skippedDates`.
* Deleting one series occurrence adds its `occurrenceDate` to every remaining
  member's `skippedDates` before reconciliation. If it is the only series member,
  `createNextScheduledTodoAfterSkip` atomically carries the rule to the nearest
  valid date after the deleted occurrence. The deleted date must not be
  materialized again. Stopping a series removes future occurrences while
  preserving the selected occurrence as a normal todo.
* Leaving a series unfinished for any length of time never creates a backlog.
  Completing its overdue keeper resumes at the nearest valid current/future date
  and does not backfill dates missed while the app was unused.
* Completing an incomplete recurring todo creates one incomplete successor. Its
  `createdAt` is the completion timestamp and its date is advanced until it is
  later than the local completion date. This legacy behavior remains for rules
  without series metadata.
* Renderer and local-service completions generated by the app use
  `createLocalCompletionTimestamp`, including the UTC offset. The date prefix
  therefore remains the user's local calendar date when the same operation is
  replayed on a VPS in another timezone.
* `recurrenceKey` is `${sourceTodoId}:${completedAt}`. Local and remote writers
  use that form for legacy completion successors and the series/date form for
  scheduled occurrences. Writers must check it before inserting.
* A successor keeps the source text, priority, recurrence, `dueTime`, and `parentId`.
  Clearing recurrence through an update sends `null` and removes the metadata.
* A remote client must negotiate protocol 9 before adding or updating
  `dayOfMonth`/`dueTime`, and before completing a recurring todo whose successor
  will retain either field. An incompatible completion is rejected before the
  operation enters the durable pending queue.
* Todo editing omits the `recurrence` update field when the rule did not change.
  This keeps ordinary text and due-date edits independent from recurring-todo
  capability negotiation on older servers.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Unit is not day/week/month | Reject with `INVALID_RECURRENCE` |
| Interval is outside 1..365 or not an integer | Reject with `INVALID_RECURRENCE` |
| Weekday is outside 1..7, duplicated, or used by a non-weekly rule | Reject with `INVALID_RECURRENCE` |
| Monthly day is outside 1..31 or used by another unit | Reject with `INVALID_RECURRENCE` |
| `dueTime` is invalid or has no `dueDate` | Reject before persistence |
| `skippedDates` contains an invalid calendar date | Reject with `INVALID_RECURRENCE` |
| Today matches and its deadline time is still future | Derive today as the first `dueDate` |
| Today matches but its deadline time has passed | Derive the next valid occurrence |
| February follows a January-31 occurrence | Use February's final day, then restore March 31 |
| Reminder is disabled | Preserve `dueDate` and `dueTime`; schedule no platform notification |
| Wednesday is incomplete when Friday arrives | Keep Wednesday as the only active todo; do not materialize Friday |
| Scheduled reconciliation is retried | Keep at most one removable unfinished occurrence for the series |
| Old series contains several overdue and future derived occurrences | Keep the earliest unfinished occurrence and remove safe surplus items without adding skipped dates |
| Series remains unfinished for one year | Keep one overdue occurrence and create no backlog |
| Overdue keeper is completed | Preserve it as history and materialize the nearest current/future valid date |
| Surplus occurrence owns a child | Preserve the occurrence and child rather than deleting user data |
| Only occurrence is deleted | Persist its skipped date on one newly materialized successor |
| Source has a future due date | Advance from that due date |
| Source due date is missing or stale | Advance from completion date to a future date |
| Completion happens near local midnight | Use the offset-bearing local date, not the timestamp's UTC date |
| Completion operation is retried | Find the same `recurrenceKey`; do not insert again |
| Protocol 8 client completes a todo with `dayOfMonth` or `dueTime` | Reject before completion or queue mutation |
| Recurring child completes | Successor keeps the same `parentId` and priority |
| Text changes but recurrence does not | Omit `recurrence`; do not require recurring capability |

### 5. Good/Base/Bad Cases

* Good: Markdown and sync operations call the shared recurrence helpers, and
  clients generate offset-bearing completion timestamps.
* Base: a non-recurring todo changes completion state without creating a todo.
* Bad: generate the successor only in React state or use the current time as a
  non-deterministic retry key.

### 6. Tests Required

* `src/shared/recurrence.test.ts`: legacy date advancement, single-active-series
  convergence, one-year dormancy, completed history, every-N-weeks behavior,
  skipped dates, first-deadline time boundaries, month-end restoration, and invalid rules.
* `src/main/markdownTodo.test.ts`: idempotent materialization, surplus Markdown
  block removal, one-occurrence deletion, stop-series behavior, legacy
  completion, and nested recurrence.
* `src/shared/syncModel.test.ts`: the remote writer matches local series,
  surplus snapshot convergence, deletion, stop, and retry semantics.
* `src/shared/markdownFormat.test.ts`: all recurrence and series metadata
  plus independent `dueTime` round-trip through Markdown.
* `src/renderer/src/remoteTodoApi.test.ts`: protocol-8 rejection for edits and
  completion, plus protocol-9 edit and completion successor round-trips for
  `dayOfMonth` and `dueTime`.
* `src/renderer/src/reminderScheduler.test.ts`: daily repeat, weekly repeat,
  stable monthly repeat, rolling month-end notifications, and legacy nonzero
  monthly reminder offsets remain idempotent and use the correct calendar day.

### 7. Wrong vs Correct

Wrong: create the next occurrence in the renderer after marking the source
complete; retries and other clients can create duplicates.

Correct: make completion and successor insertion one persistence-layer mutation
guarded by `recurrenceKey`.

Wrong: materialize one unfinished todo per selected weekday or interpret
compatibility cleanup as a user-requested skipped date.

Correct: retain one active keeper for the entire series and reserve
`skippedDates` for explicit delete-this operations.

Wrong: advance a monthly date with `addMonths` alone or store deadline time only
inside `reminder`; February then permanently changes a 31st rule and disabling
notifications erases the precise deadline.

Correct: retain `dayOfMonth` as the durable intent, clamp each concrete month
independently, and persist `dueTime` separately from notification delivery.

Wrong: generate completion with `toISOString()` and derive the recurrence date
by slicing its UTC date on both the client and VPS.

Correct: generate an offset-bearing local completion timestamp and use its date
prefix deterministically across local and remote writers.

## Scenario: Due-Date Reminder Persistence

### 1. Scope / Trigger

Use this contract whenever a todo reminder is validated, written to Markdown,
updated through a local or remote mutation, or inherited by a recurring todo.

### 2. Signatures

```ts
type TodoReminder = { offsetDays: 0 | 1 | 3; time: string };

normalizeTodoReminder(value: unknown): TodoReminder | undefined
calculateTodoReminderAt(dueDate, reminder): Date | null
createTodoReminderSignature(dueDate, reminder): string

TodoApi.updateTodo({ listId, todoId, text, dueDate, reminder }):
  Promise<TodoListDocument>
```

### 3. Contracts

* `time` uses local wall-clock `HH:mm` in the `00:00` through `23:59` range.
* `offsetDays` is exactly `0`, `1`, or `3`; reminders require a valid
  date-only `dueDate` in `YYYY-MM-DD` form.
* Markdown stores `reminder` in the owning `todo-meta` JSON comment. Remote
  snapshots and `UpdateTodoOperation.payload` use the same object shape.
* Omitted `reminder` preserves the current rule. `reminder: null` clears it.
  Clearing `dueDate` also clears the reminder in both local and remote writers.
* Completing or deleting a todo leaves no active notification scheduling work.
  Restoring an incomplete todo allows the Android client to reconcile it again.
* A recurring successor inherits the source reminder rule and calculates a new
  occurrence from the successor due date.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Unsupported offset | Drop malformed persisted metadata; reject a new edit |
| Invalid `HH:mm` time | Drop malformed persisted metadata; reject a new edit |
| Reminder without due date | Reject before persistence |
| `dueDate: null` | Remove both `dueDate` and `reminder` |
| `reminder: null` with a due date | Keep the due date and remove the reminder |
| Ordinary text edit omits reminder | Preserve the existing reminder |
| Recurring completion | Successor keeps the reminder with its advanced due date |

### 5. Good/Base/Bad Cases

* Good: normalize reminder metadata at persistence boundaries and serialize one
  shared shape through Markdown and sync.
* Base: todos without reminders continue to round-trip unchanged.
* Bad: keep the reminder only in renderer local storage or leave it attached
  after its due date is cleared.

### 6. Tests Required

* `src/shared/reminder.test.ts`: offset/time validation, local date arithmetic,
  invalid calendar dates, and stable signatures.
* `src/shared/markdownFormat.test.ts`: valid reminders round-trip and malformed
  reminder metadata is ignored.
* `src/main/markdownTodo.test.ts`: setting, clearing, and due-date removal
  produce the expected file metadata.
* `src/shared/syncModel.test.ts`: remote update/clear behavior and recurring
  successor inheritance match the local writer.

### 7. Wrong vs Correct

Wrong: schedule directly from an edit event and assume the reminder rule will
survive a reload or another client's update.

Correct: persist the rule first, render the returned document, and let the
Android reconciliation layer derive notification state from that document.

## Scenario: Sync Server Backups And Restore

### 1. Scope / Trigger

Use this contract for writes to the VPS JSON snapshot, scheduled backups,
backup downloads, and restoring server state.

### 2. Signatures

```ts
type SyncBackupRetention = {
  daily: number;
  preWrite: number;
  preRestore: number;
};

new TodoStore(dataPath, { backupRetention: SyncBackupRetention })
TodoStore.ensureDailyBackup(): Promise<SyncBackupSummary>
TodoStore.enforceBackupRetention(): Promise<void>
TodoStore.getBackupPolicy(): SyncBackupPolicy
TodoStore.listBackups(): Promise<SyncBackupSummary[]>
TodoStore.readBackup(backupId): Promise<SyncBackupRecord>
TodoStore.restoreBackup(backupId): Promise<SyncBackupRestoreResponse>

GET  /api/backups
GET  /api/backup-policy
GET  /api/backups/:backupId
POST /api/backups/:backupId/restore
```

Environment defaults:

```text
TODO_DAILY_BACKUP_RETENTION=14
TODO_WRITE_BACKUP_RETENTION=10
TODO_RESTORE_BACKUP_RETENTION=3
```

### 3. Contracts

* Backups live in `backups/` beside `TODO_DATA_PATH` and contain
  `formatVersion: 1`, identity fields, reason, snapshot version, and a cloned
  `SyncServerSnapshot`.
* Every non-empty operation batch writes a `pre-write` backup before replacing
  the snapshot. Startup and the hourly scheduler ensure at most one `daily`
  backup for each UTC date.
* Retention is independently bounded at 14 `daily`, 10 `pre-write`, and 3
  `pre-restore` files by default. Frequent writes cannot evict daily or restore
  recovery points.
* The server enforces retention before creating the startup daily backup and
  after every new backup. Restarting with a lower policy prunes existing files.
* Backup timestamps generated by one store process are strictly increasing,
  even when several backups occur in the same millisecond. This prevents a new
  file from being selected as expired during a tied timestamp sort.
* Restore runs on the store write queue, first creates `pre-restore`, then
  assigns a version greater than both current and restored versions. The route
  broadcasts that version over WebSocket after persistence succeeds.
* All backup and policy routes require the normal bearer token. The policy route
  is read-only. Clients must refuse restore while local sync operations are pending.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Backup directory is missing | Listing returns an empty array |
| Backup JSON is malformed | Omit it from listing; direct read returns `BACKUP_NOT_FOUND` |
| Backup ID contains path characters | Return `BACKUP_NOT_FOUND`; never leave `backups/` |
| Restore target is missing | Preserve current snapshot and return `BACKUP_NOT_FOUND` |
| Restore succeeds | Return restored snapshot plus restored and safety backup IDs |
| Client has pending operations | Reject before sending the restore request |
| Scheduled daily backup fails | Log the failure and keep the server process alive |
| More than one reason exceeds its limit | Prune that reason only |
| Server restarts with excess backups | Prune before normal startup completes |
| Old server returns policy 404 | Keep list/download/restore working with no policy limits shown |
| Policy payload is malformed | Ignore policy metadata without hiding backups |
| Multiple backups share one wall-clock millisecond | Generate increasing timestamps and keep the newest file |

### 5. Good/Base/Bad Cases

* Good: restore is serialized with normal writes, creates a `pre-restore`
  backup, and leaves the daily and pre-write quotas independent.
* Base: an empty server can still create and restore a version-zero backup.
* Bad: overwrite `sync-server.json` directly from an HTTP handler or accept a
  backup ID as an arbitrary filesystem path.

### 6. Tests Required

* `src/server/store.test.ts`: independent reason limits, restart pruning,
  same-millisecond creation, malformed IDs, restore backup creation, and
  monotonic restored version.
* `src/renderer/src/remoteTodoApi.test.ts`: capability negotiation, list,
  policy/404/malformed fallback, download, restore, snapshot replacement, and
  pending-operation rejection.

### 7. Wrong vs Correct

Wrong: restore an older snapshot with its old version; connected clients may
ignore the change.

Correct: restore through `TodoStore.restoreBackup`, assign a newer version, and
broadcast it only after the write completes.

Wrong: combine `pre-write` and `pre-restore` into one quota or prune only when a
new client mutation arrives.

Correct: apply per-reason limits at startup and after backup creation, and expose
the effective policy through the authenticated read-only endpoint.

## Scenario: Durable Operation Receipts And WebSocket Liveness

### 1. Scope / Trigger

Use this contract whenever a client may retry an operation after losing an HTTP
response, or whenever a WebSocket can remain open while a desktop/mobile app is
backgrounded.

### 2. Signatures

```ts
type StoreFile = {
  snapshot: SyncServerSnapshot;
  operationReceipts: Array<{ id: string; fingerprint: string }>;
};

TodoStore.applyOperations(operations: SyncOperation[]): Promise<SyncOperationResponse>
startWebSocketHeartbeat(server: WebSocketServer, intervalMs = 30_000): () => void
```

`SyncModelErrorCode` includes `IDEMPOTENCY_CONFLICT`. The fingerprint is a
SHA-256 hash of the operation's canonical JSON payload.

### 3. Contracts

* Snapshot and receipts are read and written on the same serialized store write
  queue. A successful response is sent only after both are durable.
* The first use of an operation ID stores `{ id, fingerprint }`. Replaying the
  same ID and payload acknowledges the ID and returns the current snapshot
  without applying it again, advancing the version, or creating a backup.
* Reusing an ID with different content rejects the complete batch with
  `IDEMPOTENCY_CONFLICT`; no operation in that batch is applied.
* Receipts are retained across process restarts. Restoring a backup writes the
  restored snapshot with an empty receipt list so pre-restore acknowledgements
  cannot suppress valid operations against the restored state. Sync operations
  carry desired state (for example `completed: boolean`) or stable entity IDs,
  so replay after restore converges instead of toggling relative state.
* Store replacement writes JSON to a same-directory random `.tmp` path and then
  renames it over the configured data path. Missing files create an empty store;
  JSON parse and filesystem errors propagate instead of overwriting data with an
  empty snapshot.
* The server sends a protocol-level WebSocket ping every 30 seconds. A socket
  that fails to pong before the next interval is terminated. Browser WebSocket
  clients answer protocol pings without relying on throttled renderer timers.
* Stopping the server clears the heartbeat interval and detaches its connection
  listener. The interval is `unref()`'d so it cannot keep shutdown alive.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Same ID and same payload is retried | Acknowledge once more; do not mutate, back up, or broadcast a new version |
| Same ID and different payload | Return `IDEMPOTENCY_CONFLICT` (HTTP 409); keep snapshot and receipts unchanged |
| Process restarts, then receives an acknowledged operation | Read the receipt and treat it as a replay |
| Backup restore succeeds | Persist the restored snapshot with zero operation receipts |
| Client still owns a pending operation after restore | Reapply its desired state; do not acknowledge it from the pre-restore receipt namespace |
| JSON file is missing | Start from an empty store |
| JSON parsing fails | Fail the read/startup path; never replace it with empty data |
| Open socket returns pong | Keep it and send the next ping |
| Open socket misses one full pong window | Call `terminate()` |
| Heartbeat ping throws | Terminate only that socket and continue the loop |

### 5. Good/Base/Bad Cases

* Good: persist the operation result and its durable receipt atomically, then
  acknowledge the client operation ID.
* Base: an empty operation batch returns the current snapshot and no accepted IDs.
* Bad: deduplicate only in process memory, cap receipts by count, or acknowledge
  before persistence; a restart or delayed retry can then create duplicate todos.

### 6. Tests Required

* `src/server/store.test.ts`: same-payload replay, conflicting reuse, restart
  replay, restore-then-replay, no duplicate backup, and persisted receipt shape.
* `src/server/webSocketHeartbeat.test.ts`: ping, pong survival, missed-pong
  termination, ping failure, closed-socket skip, and cleanup.
* Route tests or isolated server verification must assert conflict status 409 and
  that only a newly persisted snapshot version is broadcast.

### 7. Wrong vs Correct

Wrong: assume a lost response means the write failed and send a newly generated
operation ID; the server cannot distinguish that retry from a second user action.

Correct: retain the original operation ID in the durable client queue and let
the server's persisted fingerprint receipt acknowledge a byte-equivalent retry.

Wrong: run a JavaScript heartbeat in the renderer; background throttling can
make a healthy browser appear dead.

Correct: use server-side WebSocket ping/pong and let the browser protocol stack
answer independently of renderer scheduling.

## Scenario: Duplicate Todo ID Recovery And Add Idempotency

### 1. Scope / Trigger

Use this contract when applying remote `addTodo` operations or reading a legacy
snapshot that may contain more than one todo with the same ID.

### 2. Signatures

```ts
deduplicateTodosById(todos: TodoItem[]): TodoItem[]
applySyncOperation(snapshot, addTodoOperation): SyncServerSnapshot
```

`TodoItem.id` is unique within one `TodoListDocument`.

### 3. Contracts

* A repeated `addTodo` whose `todoId` already exists is an idempotent replay.
  Return the current snapshot unchanged, but let `TodoStore.applyOperations`
  acknowledge the operation ID so the client pending queue can clear.
* Different operation IDs with the same `todoId` follow the same rule. The first
  stored record remains authoritative and later payload fields do not replace it.
* A legacy snapshot containing duplicate IDs remains readable. Renderer state,
  filtering, search, hierarchy ordering, counts, and review summaries retain the
  first record for each ID in snapshot order.
* Duplicate recovery is read-only. Do not silently delete, merge, rename, or
  persist historical rows during snapshot reads or server startup.
* A later explicit update acts on the authoritative record through the existing
  ID lookup. Existing delete behavior may remove every corrupted row sharing the
  ID; that user mutation is distinct from read-time normalization.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Same add operation is retried | Keep one todo and acknowledge the retry |
| Different operation ID reuses an existing `todoId` | Keep the first record unchanged |
| Duplicate add is followed by update in one batch | Apply the update to the existing record |
| First duplicate is completed, second is open | Hidden-completed UI shows neither record |
| Completed visibility is enabled | Show the first completed record once |
| Snapshot read finds duplicate IDs | Return data without writing a migration |
| No duplicate IDs exist | Preserve the original todo array reference in the renderer helper |

### 5. Good/Base/Bad Cases

* Good: make `addTodo` idempotent by `todoId`, acknowledge retries, and normalize
  only the renderer copy of historical data.
* Base: a unique new ID creates one todo and advances the snapshot version.
* Bad: append every retried add, reject the whole snapshot as empty, or rewrite
  production data while merely opening a list.

### 6. Tests Required

* `src/shared/syncModel.test.ts`: replay with a different operation ID keeps one
  todo, returns the same snapshot, and permits a subsequent update.
* `src/renderer/src/dateReview.test.ts`: a production-shaped completed/open
  duplicate keeps the first row across filtering, search, and review summaries.
* Full lint, typecheck, test, and production build checks remain required.

### 7. Wrong vs Correct

Wrong: collect matching todo IDs before handling duplicate rows; one open copy
can then make a completed copy visible.

Correct: retain the first row for each ID before deriving visibility, hierarchy,
counts, or review data, while leaving the persisted snapshot untouched.

Wrong: throw on a retried add after the server committed it but the client lost
the response; the pending queue can never converge.

Correct: return the current snapshot unchanged and acknowledge the retried
operation so offline synchronization converges.

## Scenario: Atomic Desktop Local Mirror Slots

### 1. Scope / Trigger

Use this contract for Electron main-process reads and writes of the remote-state
recovery mirror.

### 2. Signatures

```ts
readLocalMirrorFiles(): Promise<LocalMirrorFileSlots>
writeLocalMirrorFile(request: WriteLocalMirrorFileRequest): Promise<LocalMirrorWriteResult>
getLocalMirrorDir(): string
```

IPC channels: `todo:read-local-mirror` and `todo:write-local-mirror`.

### 3. Contracts

* `getLocalMirrorDir()` resolves under Electron's Documents directory as
  `Markdown TodoList Backup`. File names are exactly `latest.json` and
  `previous.json`.
* A write accepts at most 64 MiB of UTF-8 JSON, requires the versioned envelope
  fields, and recursively rejects credential-like keys. Renderer checksum and
  snapshot validation remains mandatory when reading recovery data.
* Serialize all writes in one process queue. Write each target to a random
  same-directory temporary file and rename it over the destination; always
  attempt temporary-file cleanup.
* When `previousContent` is supplied, replace previous before latest. Missing
  files read as `null`; other filesystem errors propagate through `withErrors`.
* Mirror failures are isolated from Markdown files, registry data, HTTP sync,
  and pending-operation acknowledgement.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Directory is missing | Read both slots as `null`; first valid write creates it |
| Latest exists, previous is missing | Return latest and `previous: null` |
| Envelope exceeds 64 MiB | Reject with `INVALID_LOCAL_MIRROR` |
| JSON contains `accessKey` at any depth | Reject without touching either slot |
| Rename succeeds | Destination is complete and no temporary file remains |
| Rename or disk write fails | Propagate the error and attempt temporary cleanup |

### 5. Good/Base/Bad Cases

* Good: validate both requested contents, rotate previous, then atomically
  replace latest through the serialized queue.
* Base: reading an untouched installation returns two null slots and its path.
* Bad: write directly to latest, accept credentials, or use the Markdown todo
  writer for this JSON sidecar.

### 6. Tests Required

* `src/main/localMirrorFiles.test.ts` asserts first write, previous rotation,
  missing-file reads, nested credential rejection, malformed JSON rejection,
  size limits, and no leftover `.tmp` files.
* IPC/preload typecheck must prove both optional `TodoApi` methods share the
  exact types from `src/shared/todoTypes.ts`.

### 7. Wrong vs Correct

Wrong: truncate `latest.json` and stream new JSON into the same path; a crash can
destroy the only current mirror.

Correct: write and close a same-directory temporary file, then rename it over
the destination after validation.

## Scenario: Stable TodoList Display-Name Rename

### 1. Scope / Trigger

Use this contract whenever a TodoList display name changes in local Markdown or
remote synchronization mode.

### 2. Signatures

```ts
type RenameTodoListRequest = {
  listId: string;
  name: string;
};

TodoApi.renameTodoList(request: RenameTodoListRequest): Promise<TodoListDocument>
```

Remote operation: `renameList`. IPC channel: `todo:rename`. Sync protocol: `8`.
Capability: `features.listRename`.

### 3. Contracts

* Normalize the name by trimming it and collapsing whitespace. Reject an empty
  result with `EMPTY_LIST_NAME`.
* Local mode updates only the matching registry summary and its `updatedAt`.
  Preserve the list ID, Markdown `filePath`, storage mode, todo content, and
  review content. Do not rename or move an external or managed Markdown file.
* Remote mode applies one idempotent `renameList` operation, advances the
  snapshot and list versions, and preserves `remote://<listId>` plus all list
  content.
* A client must verify protocol 8 and `features.listRename` before queueing. A
  known older server rejects with `REMOTE_SERVER_INCOMPATIBLE`. An offline
  client may queue only after compatible capabilities were cached.
* The sidebar summary and active document title update from the returned
  document. A failed write keeps the previous persisted name and the editor.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Local managed or external list | Registry name changes; ID and path remain unchanged |
| Remote protocol 8 server | Operation persists and another snapshot read returns the new name |
| Protocol 7 or missing capability | Reject before adding a pending operation |
| Offline with cached protocol 8 support | Apply optimistically, queue once, and converge on reconnect |
| Empty or whitespace-only name | Return `EMPTY_LIST_NAME`; preserve the previous name |
| Missing list ID | Return `LIST_NOT_FOUND`; do not create a replacement list |

### 5. Good/Base/Bad Cases

* Good: treat the registry or remote snapshot name as display metadata while
  keeping list identity and storage location stable.
* Base: renaming an empty list updates only its summary metadata.
* Bad: derive a new list ID from the name, rename the Markdown file, or send an
  unknown operation to an older server that can acknowledge and discard it.

### 6. Tests Required

* `src/shared/syncModel.test.ts` asserts normalized names, stable identity/path,
  unchanged todos, version updates, and empty-name rejection.
* `src/renderer/src/remoteTodoApi.test.ts` asserts protocol-7 rejection,
  protocol-8 round trip, and cached-capability offline queueing.
* `scripts/verify-sync-server.cjs` persists and replays a rename across a server
  restart while checking protocol 8 and `features.listRename`.
* Isolated Electron verification covers context menu entry, selection, Enter,
  outside-click save, Escape, reload persistence, and stable local paths.

### 7. Wrong vs Correct

Wrong: rename `Work.md` or create a new list identity when the user changes the
sidebar label.

Correct: update the registry or synchronized document name while retaining the
same `listId`, `filePath`, todos, and reviews.
