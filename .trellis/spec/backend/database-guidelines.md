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
  the todo block. Only business date fields are serialized: `createdAt`,
  `dueDate`, and `completedAt`. Sync fields such as `updatedAt` and `version`
  must not be written to Markdown.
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

## Scenario: Recurring Todo Persistence And Completion

### 1. Scope / Trigger

Use this contract when recurrence is edited, serialized to Markdown, or a todo
completion creates its next occurrence in local or remote storage.

### 2. Signatures

```ts
type TodoRecurrence = { unit: "day" | "week" | "month"; interval: number };

createNextRecurringMetadata(todo, completedAt): TodoDateMetadata | null
calculateNextRecurrenceDate(dueDate, completedAt, recurrence): string
createLocalCompletionTimestamp(date?): string
TodoApi.updateTodo({ listId, todoId, text, recurrence }): Promise<TodoListDocument>
```

### 3. Contracts

* `interval` is an integer from 1 through 365.
* Markdown stores `recurrence` and `recurrenceKey` in the owning todo metadata
  comment. Remote snapshots store the same fields on `TodoItem`.
* Completing an incomplete recurring todo creates one incomplete successor. Its
  `createdAt` is the completion timestamp and its date is advanced until it is
  later than the local completion date.
* Renderer and local-service completions generated by the app use
  `createLocalCompletionTimestamp`, including the UTC offset. The date prefix
  therefore remains the user's local calendar date when the same operation is
  replayed on a VPS in another timezone.
* `recurrenceKey` is `${sourceTodoId}:${completedAt}`. Local and remote writers
  must check it before inserting, so a retried completion is idempotent.
* A successor keeps the source text, priority, recurrence, and `parentId`.
  Clearing recurrence through an update sends `null` and removes the metadata.
* Todo editing omits the `recurrence` update field when the rule did not change.
  This keeps ordinary text and due-date edits independent from recurring-todo
  capability negotiation on older servers.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Unit is not day/week/month | Reject with `INVALID_RECURRENCE` |
| Interval is outside 1..365 or not an integer | Reject with `INVALID_RECURRENCE` |
| Source has a future due date | Advance from that due date |
| Source due date is missing or stale | Advance from completion date to a future date |
| Completion happens near local midnight | Use the offset-bearing local date, not the timestamp's UTC date |
| Completion operation is retried | Find the same `recurrenceKey`; do not insert again |
| Recurring child completes | Successor keeps the same `parentId` and priority |
| Text changes but recurrence does not | Omit `recurrence`; do not require recurring capability |

### 5. Good/Base/Bad Cases

* Good: Markdown and sync operations call the shared recurrence helpers, and
  clients generate offset-bearing completion timestamps.
* Base: a non-recurring todo changes completion state without creating a todo.
* Bad: generate the successor only in React state or use the current time as a
  non-deterministic retry key.

### 6. Tests Required

* `src/shared/recurrence.test.ts`: date advancement, local-midnight behavior,
  and invalid intervals.
* `src/main/markdownTodo.test.ts`: duplicate completion creates one successor
  and a recurring child remains nested.
* `src/shared/syncModel.test.ts`: retried remote completion is idempotent and a
  recurring child keeps `parentId`.
* `src/shared/markdownFormat.test.ts`: recurrence metadata round-trips.

### 7. Wrong vs Correct

Wrong: create the next occurrence in the renderer after marking the source
complete; retries and other clients can create duplicates.

Correct: make completion and successor insertion one persistence-layer mutation
guarded by `recurrenceKey`.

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
new TodoStore(dataPath, { backupRetention })
TodoStore.ensureDailyBackup(): Promise<SyncBackupSummary>
TodoStore.listBackups(): Promise<SyncBackupSummary[]>
TodoStore.readBackup(backupId): Promise<SyncBackupRecord>
TodoStore.restoreBackup(backupId): Promise<SyncBackupRestoreResponse>

GET  /api/backups
GET  /api/backups/:backupId
POST /api/backups/:backupId/restore
```

Environment: `TODO_BACKUP_RETENTION` is a positive integer and defaults to 30.

### 3. Contracts

* Backups live in `backups/` beside `TODO_DATA_PATH` and contain
  `formatVersion: 1`, identity fields, reason, snapshot version, and a cloned
  `SyncServerSnapshot`.
* Every non-empty operation batch writes a `pre-write` backup before replacing
  the snapshot. Startup and the hourly scheduler ensure at most one `daily`
  backup for each UTC date.
* Retention is bounded independently for daily backups and safety backups
  (`pre-write` plus `pre-restore`).
* Restore runs on the store write queue, first creates `pre-restore`, then
  assigns a version greater than both current and restored versions. The route
  broadcasts that version over WebSocket after persistence succeeds.
* All `/api/backups` routes require the normal bearer token. Clients must refuse
  restore while local sync operations are pending.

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

### 5. Good/Base/Bad Cases

* Good: restore is serialized with normal writes and creates a safety backup.
* Base: an empty server can still create and restore a version-zero backup.
* Bad: overwrite `sync-server.json` directly from an HTTP handler or accept a
  backup ID as an arbitrary filesystem path.

### 6. Tests Required

* `src/server/store.test.ts`: pre-write/daily retention, malformed IDs, safety
  backup creation, and monotonic restored version.
* `src/renderer/src/remoteTodoApi.test.ts`: capability negotiation, list,
  download, restore, snapshot replacement, and pending-operation rejection.

### 7. Wrong vs Correct

Wrong: restore an older snapshot with its old version; connected clients may
ignore the change.

Correct: restore through `TodoStore.restoreBackup`, assign a newer version, and
broadcast it only after the write completes.
