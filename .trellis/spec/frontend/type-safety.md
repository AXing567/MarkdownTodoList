# Frontend Type Safety

## Scope / Trigger

Use this spec for renderer and shared TypeScript contracts.

## Contracts

* TypeScript is strict, with `noUncheckedIndexedAccess` and
  `exactOptionalPropertyTypes`.
* Cross-layer types live in `src/shared/todoTypes.ts`.
* Todo date fields are represented by `TodoDateMetadata`: optional
  `createdAt`, `completedAt`, and `dueDate`.
* `Priority` is derived from `PRIORITIES`, currently `P0`, `P1`, and `P2`.
* Do not use `any`.
* Configurable shortcuts use the closed `ShortcutAction` union and a versioned
  `ShortcutSettings` record. Normalize keyboard events into one
  `ShortcutBinding` shape before matching, validation, formatting, or storage.

## API Signature

```ts
type TodoApi = {
  listTodoLists: () => Promise<TodoListSummary[]>;
  createTodoList: (request: CreateTodoListRequest) => Promise<TodoListDocument>;
  openTodoList: () => Promise<TodoListDocument | null>;
  readTodoList: (listId: string) => Promise<TodoListDocument>;
  addTodo: (request: AddTodoRequest) => Promise<TodoListDocument>;
  toggleTodo: (request: ToggleTodoRequest) => Promise<TodoListDocument>;
  updateTodo: (request: UpdateTodoRequest) => Promise<TodoListDocument>;
  deleteTodo: (request: DeleteTodoRequest) => Promise<TodoListDocument>;
  reorderTodo: (request: ReorderTodoRequest) => Promise<TodoListDocument>;
  moveTodo: (request: MoveTodoRequest) => Promise<TodoListDocument>;
  saveReview: (request: SaveTodoReviewRequest) => Promise<TodoListDocument>;
  getBackupPolicy?: () => Promise<SyncBackupPolicy | null>;
  removeTodoList: (listId: string) => Promise<TodoListSummary[]>;
  revealFile: (listId: string) => Promise<void>;
};
```

`AddTodoRequest` may carry `createdAt` and `dueDate`; app implementations should
populate `createdAt` when absent. `ToggleTodoRequest` may carry `completedAt`;
completion should populate it and restoring should clear it.

## Scenario: Date, Hierarchy, and Review Contracts

### 1. Scope / Trigger

Use this contract for renderer features that add child todos, edit due dates,
filter by date, or generate reviews.

### 2. Signatures

```ts
type TodoItem = TodoDateMetadata & { id: string; parentId?: string; /* ... */ };
type AddTodoRequest = { parentId?: string; dueDate?: string; /* ... */ };
type TodoReminder = { offsetDays: 0 | 1 | 3; time: string };
type UpdateTodoRequest = {
  text: string;
  dueDate?: string | null;
  reminder?: TodoReminder | null;
  /* ... */
};

createTodoReviewSummary(todos, { start, end }): TodoReviewSummary
generateAiReview(summary, { endpoint, model, apiKey, prompt }): Promise<string>
```

### 3. Contracts

* `parentId` is optional. A missing value means a root todo.
* A child add uses its parent's priority and sends `parentId` through desktop
  IPC or `AddTodoOperation` without renderer-only reconstruction.
* Date filters select either `completedAt` or `createdAt` local calendar dates
  and provide `all`, `today`, `week`, `month`, and custom date-range modes. The
  default field is `completedAt`, while `all` applies no date restriction.
  Partial completion-date ranges require both `completed: true` and a valid
  timestamp. Completed visibility remains controlled by `showCompleted`; the
  filter never infers completion metadata for legacy todos. Due dates remain
  independent `YYYY-MM-DD` strings.
* Deadline-time editing is opt-in and available only in the todo edit form. It
  requires a due date, accepts a local `HH:mm`, and always creates the existing
  reminder contract with `offsetDays: 0`. The protocol union remains unchanged;
  the renderer simply no longer exposes offset selection.
* Build update requests conditionally: omit an unchanged reminder, send `null`
  when disabling it, and clear it whenever the due date is cleared.
* The local review always works without AI configuration.
* AI endpoints follow the OpenAI-compatible `/chat/completions` request shape.
  Endpoint, model, and the user-defined prompt are stored in local storage;
  API keys stay in React memory and must never be persisted or written to Markdown.
* Successful AI output is saved with the prompt snapshot through
  `TodoApi.saveReview` before the UI reports success. Saved records live in the
  TodoList document and therefore survive reload, export, undo, and remote sync.

### 4. Validation & Error Matrix

| Case | UI behavior |
|------|-------------|
| Empty child text | Show an error and do not call `TodoApi` |
| `dueDate` cleared | Send `null` so persistence removes it |
| Reminder enabled without `dueDate` | Show an error and do not call `TodoApi` |
| Reminder disabled | Send `reminder: null` only when a rule previously existed |
| Custom range reversed | Normalize the earlier date as start and later date as end |
| Impossible completion date such as `2026-02-31` | Exclude it from partial completion-date results |
| Review range reversed | Normalize start/end before aggregation |
| AI configuration incomplete | Keep local review visible and show a settings error |
| AI request fails | Keep current todo data unchanged and surface the provider error |
| Review persistence fails | Do not report generation success; surface the write error |

### 5. Good/Base/Bad Cases

* Good: replace the active document with the `TodoApi` mutation response.
* Base: todos without any date metadata remain visible in the `all` filter.
* Bad: persist an API key in local storage, optimistically invent child IDs, or
  display a reminder that was not persisted.

### 6. Tests Required

* `dateReview.test.ts`: creation/completion date matching, default field,
  completion visibility, parent context, and range aggregation.
* `aiReview.test.ts`: endpoint construction, response parsing, and missing settings.
* Cross-layer tests must assert `parentId`, `dueDate`, `reminder`, and cascade deletion.

### 7. Wrong vs Correct

Wrong: display AI output as saved while it exists only in React state.

Correct: wait for the `saveReview` document response, replace active state with
that document, and then report that the review was saved.

## Scenario: Remote Sync Feature Negotiation

### 1. Scope / Trigger

Use this contract when a desktop or web client sends a sync field that an older,
independently deployed server may accept but ignore.

### 2. Signatures

```ts
type SyncServerCapabilities = {
  protocolVersion: number;
  serverVersion: string;
  features: {
    nestedTodos: boolean;
    backups: boolean;
    recurringTodos: boolean;
    dueDateReminders: boolean;
    crossPriorityMoves: boolean;
    multiWeekdayRecurrence: boolean;
  };
};

type MoveTodoRequest = {
  listId: string;
  todoId: string;
  targetPriority: Priority;
  targetTodoId?: string;
};

type SyncBackupPolicy = {
  daily: number;
  preWrite: number;
  preRestore: number;
  total: number;
};

GET /api/capabilities -> SyncServerCapabilities
```

### 3. Contracts

* The current server reports capabilities from the authenticated API and from
  `/health`; `nestedTodos: true` means `AddTodoOperation.payload.parentId` is
  preserved in the returned snapshot.
* `RemoteTodoApi.addTodo` checks capabilities before sending an online child
  mutation. A successful check can be cached for that API instance.
* A network failure may still use the existing optimistic offline queue. An HTTP
  404 means the deployed server predates capability negotiation and must reject
  child creation before the add operation is queued.
* After a child add, the returned document must contain the generated todo ID
  with the requested `parentId`; otherwise the client reports incompatibility.
* Backup methods refresh capabilities when they have not been loaded yet. They
  reject with `REMOTE_SERVER_INCOMPATIBLE` only after the server explicitly
  reports `backups: false` or returns an old/malformed capability contract.
* Recurrence editing requires `recurringTodos: true` on the deployed server
  before a release advertises remote recurring todos.
* Reminder editing requires protocol 4 and `dueDateReminders: true` before an
  update containing `reminder` is sent or queued.
* A root-family move requires protocol 5 and `crossPriorityMoves: true` before
  a `moveTodo` operation is sent or queued. A previously cached positive
  capability permits offline queueing; an unconfirmed capability does not.
* Multi-weekday recurrence requires protocol 6 and
  `multiWeekdayRecurrence: true` before a mutation containing `weekdays`,
  `skippedDates`, `recurrenceSeries`, or a series/date recurrence key is sent or
  queued. An old server must never silently normalize those fields away.
* Protocol 6 must preserve the exact recurrence and series metadata through the
  operation response and subsequent snapshot refresh. Ordinary text, date,
  legacy recurrence, and reminder edits keep their existing capability rules.
* A successful `moveTodo` response must contain the root and every descendant
  at `targetPriority`. A partial family update is a compatibility failure.
* Build `UpdateTodoRequest` conditionally: omit `recurrence` when the rule is
  unchanged, send `null` only when clearing a rule, and send a value only when
  setting or changing one. Ordinary text edits must not trigger recurring-todo
  capability negotiation.
* Apply the same conditional rule to `reminder`; ordinary text and due-date
  edits that do not change a reminder must continue to work with older servers.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| `nestedTodos: true` | Send the operation and verify the response hierarchy |
| Capability endpoint returns 404 | Throw `REMOTE_SERVER_INCOMPATIBLE` before mutation |
| Capability request returns 401/500 | Surface the original remote error |
| Capability request has a network failure | Queue optimistically for offline sync |
| Capability payload is malformed or feature is false | Throw `REMOTE_SERVER_INCOMPATIBLE` |
| Reminder mutation with protocol below 4 | Reject before sending or queueing the operation |
| Reminder field omitted | Do not require `dueDateReminders` capability |
| `crossPriorityMoves: true` | Queue one atomic `moveTodo` operation and verify the returned family |
| Protocol below 5 or move feature false | Throw `REMOTE_SERVER_INCOMPATIBLE` with zero queued operations |
| Protocol 6 and multi-weekday feature true | Send the mutation and verify every recurrence/series field |
| Protocol below 6 or multi-weekday feature false | Reject before sending or queueing the mutation |
| Multi-weekday capability payload is malformed | Reject with zero pending operations |
| Ordinary text edit on a series occurrence | Omit unchanged recurrence fields and preserve compatibility |
| Cached move capability, then network failure | Keep one optimistic offline operation for later flush |
| Move response changes only the root | Report incompatibility instead of claiming success |
| Backup page opens before capabilities load | Fetch capabilities, then list backups |
| Restore requested with pending operations | Throw `PENDING_SYNC_OPERATIONS` before HTTP |

### 5. Good/Base/Bad Cases

* Good: upgrade the server, verify `nestedTodos`, then send `parentId`.
* Base: root todo creation does not require a hierarchy capability check.
* Bad: treat an accepted operation ID as proof that every new payload field or
  every descendant priority was persisted.

### 6. Tests Required

* `remoteTodoApi.test.ts` must assert that a remote child survives the server
  response with `parentId` and generated `createdAt`.
* The same test file must assert that a 404 capability response sends no add
  operation and leaves no pending operation.
* `store.test.ts` must reload a persisted child snapshot and retain `parentId`.
* Backup tests must assert capabilities are loaded before `/api/backups` and no
  restore request is sent while pending operations exist.
* Reminder tests must assert incompatible servers receive no reminder operation,
  while protocol 4 snapshots retain the exact reminder object.
* Move tests must assert protocol 5 success, protocol 4 rejection with zero
  pending operations, cached-capability offline queueing, and full-family
  priority verification.
* Multi-weekday tests must assert protocol 6 success, protocol 5 rejection with
  zero pending operations, malformed/false feature rejection, and exact
  recurrence/series response verification.
* Backup policy tests must accept positive integer limits, return `null` for a
  404 old-server response or malformed payload, and never block the backup list.

### 7. Wrong vs Correct

Wrong: add a field to `SyncOperation`, deploy only the client, and assume the
server will reject an unsupported field.

Correct: add a shared capability, advertise it from the server, verify it in the
client before mutation, and assert the full response round trip.

Wrong: send `updateTodo` for the root and then reorder it as a second operation;
an offline interruption can leave children behind.

Correct: send one `moveTodo` operation carrying `targetPriority` and optional
`targetTodoId`, then verify the root and all descendants together.

## Scenario: Remote Connection Recovery And Durable Offline Queue

### 1. Scope / Trigger

Use this contract for every authenticated remote request, WebSocket lifecycle
event, app visibility transition, and optimistic sync operation.

### 2. Signatures

```ts
type RemoteConnectionPhase =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "offline"
  | "error"
  | "disposed";

RemoteTodoApi.retrySync(): Promise<void>
RemoteTodoApi.dispose(): void
```

Request timeout: `15_000ms`. Reconnect delay starts at 1 second with bounded
jitter and caps at 30 seconds.

### 3. Contracts

* Persist an optimistic operation and emit its local result before starting the
  HTTP flush. A plain root add returns after durable local queueing; operations
  requiring response compatibility checks may wait for their own receipt.
* One `flushPromise` drains the queue until empty. Operations added while a flush
  is active join that drain without starting a concurrent POST. A caller waiting
  for an operation resolves when its own ID appears in `acceptedOperationIds`,
  not when unrelated later operations finish.
* `acceptedOperationIds` must be a unique set equal to the IDs in that exact POST
  batch. Unknown, missing, duplicate-only, or non-string acknowledgements are an
  `INVALID_REMOTE_RESPONSE`; retain the entire local pending batch.
* Every request owns an `AbortController` and 15-second timeout. `dispose()`
  aborts all active requests, cancels reconnect timers, detaches browser
  listeners, invalidates the socket, and prevents delayed work from persisting.
* Each immediate restart increments a connection generation. Snapshot,
  capability, and recovery continuations from an older generation must return
  without replacing state or flushing operations.
* Recovery order is capabilities, remote snapshot, then pending flush. When a
  snapshot arrives, reapply all pending operations with tolerant delete semantics
  before rendering so optimistic state never temporarily rolls back.
* Only one recovery promise may run per connection generation. Background
  recovery call sites catch their rejection after updating connection state;
  explicit `retrySync()` continues to reject to its UI caller.
* WebSocket close enters `reconnecting` and schedules exponential backoff. A
  browser `offline` event cancels that timer, invalidates the old socket, and
  stays offline. `online` and `visibilitychange` to visible invalidate stale
  work and reconnect immediately.
* HTTP 401/403 is a configuration error. HTTP 408/429/5xx and network failures
  are reconnectable. Other authenticated 4xx responses are business errors and
  do not claim the server is offline.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Operation POST response is lost | Keep the original operation ID queued and retry it |
| Response acknowledges an ID outside its POST batch | Reject the response and retain every pending operation |
| New operation arrives during an active flush | Send it in the same drain loop, never a concurrent duplicate POST |
| Recovery starts during an active flush | Await the existing drain; do not resend its current batch |
| Remote snapshot arrives with pending local deletes | Reapply deletes before publishing the snapshot |
| Socket closes while online | Enter reconnecting and create one socket after backoff |
| Browser goes offline with a timer pending | Cancel the timer and create no socket until online |
| App becomes visible | Close the stale socket and reconnect immediately |
| Old-generation request completes | Ignore its state and storage writes |
| Request exceeds 15 seconds | Abort and enter reconnecting state |
| API is disposed | Abort active requests and reject later explicit requests with `AbortError` |

### 5. Good/Base/Bad Cases

* Good: reuse the durable operation ID until the server acknowledges it, while
  serializing all queue drains through one promise.
* Base: a healthy socket and successful recovery leave zero pending operations
  and expose server protocol diagnostics.
* Bad: create a new operation ID after timeout, start one flush per UI action, or
  let an old snapshot overwrite optimistic pending changes.

### 6. Tests Required

* `src/renderer/src/remoteTodoApi.test.ts`: request timeout, root-add fast return,
  operations joining an active flush, operation-specific receipt waiting,
  active-flush recovery, snapshot reapplication, and HTTP error classification.
* The same file uses a fake WebSocket and lifecycle targets to assert close to
  backoff reconnect, offline/online transitions, visible restart, generation
  invalidation, dispose cleanup, and no delayed resurrection.
* Isolated server soak testing must include response loss after persistence,
  client reconnect, and server restart while retaining exactly one todo.

### 7. Wrong vs Correct

Wrong: on a timeout, generate a fresh add operation and let both requests race;
both can commit when the first response alone was lost.

Correct: persist one operation ID locally, retry that same operation, and remove
it only after the server returns the ID in `acceptedOperationIds`.

Wrong: replace local state with a freshly downloaded snapshot before considering
the offline queue.

Correct: apply pending operations over the remote snapshot, render that merged
state, then drain the queue against the server.

## Scenario: Credential-Free Local Mirror Recovery

### 1. Scope / Trigger

Use this contract whenever `RemoteTodoApi` persists or restores a remote
snapshot on desktop or Android.

### 2. Signatures

```ts
type LocalMirrorEnvelope = {
  formatVersion: 1;
  savedAt: string;
  snapshot: SyncServerSnapshot;
  pendingOperations: SyncOperation[];
  checksum: string;
};

type LocalMirrorFileSlots = {
  latest: string | null;
  previous: string | null;
  location: string;
};

RemoteTodoApi.waitForLocalMirrorIdle(): Promise<void>
TodoApi.readLocalMirrorFiles?(): Promise<LocalMirrorFileSlots>
TodoApi.writeLocalMirrorFile?(request): Promise<{ location: string }>
```

Desktop location: `Documents/Markdown TodoList Backup/{latest,previous}.json`.
Android location: app-private `Directory.Data/Markdown TodoList Backup/`.

### 3. Contracts

* The checksum is lowercase SHA-256 over canonical JSON containing only
  `formatVersion`, `savedAt`, `snapshot`, and `pendingOperations`.
  Configuration, access keys, API keys, passwords, secrets, and tokens are
  forbidden anywhere in an envelope.
* Read and validate `latest` first. Fall back to `previous` when `latest` is
  absent or invalid. A previous-slot recovery schedules a forced latest repair.
* Finish mirror selection before the first mirror write. Browser storage remains
  synchronous and authoritative when it has a newer snapshot version; a newer
  mirror restores both snapshot and pending operations when browser state is
  missing or older only if its pending queue contains every current browser
  operation with the same ID and payload. A higher snapshot version must never
  erase an operation that has not reached the server.
* Serialize writes and coalesce rapid state changes. Before replacing `latest`,
  write its last validated content to `previous`. Every persisted sync-state
  change schedules a mirror update, and an unchanged state is force-refreshed
  every 24 hours while the API instance remains active.
* Never replace a higher-version valid mirror with an older snapshot. Never
  replace a non-empty valid mirror with an equal-or-older empty snapshot. If
  both slots cannot be initialized, do not overwrite them from an empty state.
* Mirror read/write failures update diagnostics but never block HTTP, discard a
  pending operation, clear browser storage, or report a failed user mutation.
* `SyncStatus` exposes source, saved time, location, and error only. Diagnostics
  and exports must never include envelope contents or credentials.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Latest checksum is valid | Restore latest and report source `latest` |
| Latest is corrupt, previous is valid | Restore previous, retain pending operations, and repair latest |
| Both slots are corrupt and current state is empty | Keep both files untouched and report an error |
| Both slots are corrupt and current state is non-empty | Write a validated replacement without blocking sync |
| Browser snapshot version is higher | Keep browser state and refresh the older mirror |
| Mirror snapshot version is higher and its pending queue is a current-operation superset | Restore snapshot plus pending operations before the first mirror write |
| Mirror snapshot version is higher but drops or changes a browser pending operation | Keep browser state and its complete pending queue |
| File write fails | Keep local/remote state usable and expose `localMirrorError` |
| API is disposed | Cancel the 24-hour refresh timer and emit no later status changes |

### 5. Good/Base/Bad Cases

* Good: recover the validated previous slot, preserve its pending operation IDs,
  and atomically repair latest after initialization.
* Base: first launch has no files and creates latest from the current snapshot.
* Bad: write an empty constructor snapshot before reading existing files, put an
  access key in the envelope, or clear pending operations after a disk error.

### 6. Tests Required

* `src/renderer/src/localMirror.test.ts`: checksum tampering, credential
  rejection, previous fallback, version/empty guards, serialized coalescing,
  unreadable-slot protection, and non-fatal write errors.
* `src/renderer/src/remoteTodoApi.test.ts`: missing-storage recovery, newer
  browser-state protection, newer-mirror pending-superset validation, previous
  repair with pending operations, write failure isolation, and refresh-timer
  disposal.
* `src/main/localMirrorFiles.test.ts`: exact two-slot paths, previous rotation,
  atomic replacement cleanup, size/shape validation, and credential rejection.
* Manual desktop and Android checks must confirm the documented locations,
  reload recovery, and that diagnostics contain no access key.

### 7. Wrong vs Correct

Wrong: schedule a constructor write and then asynchronously read the existing
mirror; an empty startup state can overwrite the only recovery copy.

Correct: initialize and select the mirror first, restore when appropriate, then
schedule the first serialized write.

Wrong: treat mirror persistence as part of the HTTP transaction or pending queue
acknowledgement.

Correct: keep mirror I/O best effort and expose failures through diagnostics
without changing sync durability semantics.

## Scenario: System Rule Review Contract

### 1. Scope / Trigger

Use this contract when calculating, displaying, saving, or synchronizing a
deterministic daily review across every TodoList.

### 2. Signatures

```ts
type RuleReviewStatistics = {
  completed: number;
  rootCompleted: number;
  childCompleted: number;
  created: number;
  due: number;
  overdue: number;
  open: number;
  onTimeCompleted: number;
  lateCompleted: number;
  legacyCompletedWithoutDate: number;
  completedByPriority: Record<Priority, number>;
};

type RuleReviewRecord = {
  id: string;
  kind: "rule";
  date: string;
  content: string;
  statistics: RuleReviewStatistics;
  ruleVersion: number;
  generatedAt: string;
};
```

`TodoApi.listRuleReviews()` and `TodoApi.saveRuleReview()` own persistence.
Remote writes require protocol 7 plus `features.ruleBasedReviews`.

### 3. Contracts

* Preview reads every summary/document and deduplicates by `${listId}:${todoId}`.
  It has no write side effect.
* Completion belongs to a local calendar day through valid `completedAt`.
  Legacy completed todos without it are excluded and reported separately.
* Total completion includes roots and children; their sum and P0/P1/P2 sum must
  each equal `completed`. On-time plus late completion must also equal it.
* The selected local date creates stable ID `rule:daily:${date}`. UTC must not
  determine this ID.
* A client needs a cached or freshly fetched positive protocol-7 capability
  before queueing. Cached support permits offline optimistic save and replay.
* Legacy snapshots/mirrors missing `ruleReviews` normalize to `[]`; malformed
  present records reject the payload.
* Existing list-level AI records normalize to `kind: "ai"`; prompt and content
  remain unchanged, and API keys never enter either review record type.
* `RuleReviewRecord.content` is at most 65,536 characters. The shared normalizer
  enforces the same limit for local saves, remote operations, snapshots, mirrors,
  and backups before the record crosses a persistence boundary.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Invalid/impossible date | Reject preview/save |
| No lists | Show and allow a zero-valued review |
| Duplicate ID in two lists | Count both |
| Duplicate ID inside one list | Count once |
| Same date saved again | Update one history record |
| Protocol 6 or false feature | Reject with zero new pending operations |
| Cached protocol 7 while offline | Keep one optimistic pending operation |
| Malformed server response | Keep pending operation and report invalid response |
| Content exceeds 65,536 characters | Reject before creating a pending operation |

### 5. Good/Base/Bad Cases

* Good: automatic read-only preview followed by explicit Save/Update.
* Base: an old AI review remains list-level and an old snapshot has no rule history.
* Bad: generate IDs with `toISOString().slice(0, 10)` or infer saved history from prose.

### 6. Tests Required

* `ruleReview.test.ts`: metrics, hierarchy, priority, local dates, legacy data,
  deterministic prose, zero state, and list-scoped deduplication.
* `remoteTodoApi.test.ts`: protocol 7, protocol 6 rejection, cached offline save,
  response replay, and history reads.
* `localMirror.test.ts`: new round trip, legacy normalization, malformed rejection.
* UI verification covers desktop and 390px, Save/Update labels, history selection,
  no-list state, and no write from preview.

### 7. Wrong vs Correct

Wrong: calculate from only `activeList.todos` and call the AI `saveReview` API.

Correct: aggregate every document and persist through the system rule-review API.

## Tests Required

When shared types or priority values change, update Markdown tests and check all
renderer call sites with `npm run typecheck`.
