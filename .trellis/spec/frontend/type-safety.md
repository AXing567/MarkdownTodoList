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
  saveReview: (request: SaveTodoReviewRequest) => Promise<TodoListDocument>;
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
* Date filters use `createdAt` local calendar dates and provide `all`, `today`,
  `week`, `month`, and custom date-range modes. They do not infer that a todo is due on
  its creation date. Due dates remain independent `YYYY-MM-DD` strings.
* Reminder editing is opt-in and available only in the todo edit form. A rule
  requires a due date and uses one of the shared offsets plus a local `HH:mm`.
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

* `dateReview.test.ts`: date matching, parent visibility, and range aggregation.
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
  };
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
| Backup page opens before capabilities load | Fetch capabilities, then list backups |
| Restore requested with pending operations | Throw `PENDING_SYNC_OPERATIONS` before HTTP |

### 5. Good/Base/Bad Cases

* Good: upgrade the server, verify `nestedTodos`, then send `parentId`.
* Base: root todo creation does not require a hierarchy capability check.
* Bad: treat an accepted operation ID as proof that every new payload field was persisted.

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

### 7. Wrong vs Correct

Wrong: add a field to `SyncOperation`, deploy only the client, and assume the
server will reject an unsupported field.

Correct: add a shared capability, advertise it from the server, verify it in the
client before mutation, and assert the full response round trip.

## Tests Required

When shared types or priority values change, update Markdown tests and check all
renderer call sites with `npm run typecheck`.
