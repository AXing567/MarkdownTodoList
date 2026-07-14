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
type UpdateTodoRequest = { text: string; dueDate?: string | null; /* ... */ };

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
| Custom range reversed | Normalize the earlier date as start and later date as end |
| Review range reversed | Normalize start/end before aggregation |
| AI configuration incomplete | Keep local review visible and show a settings error |
| AI request fails | Keep current todo data unchanged and surface the provider error |
| Review persistence fails | Do not report generation success; surface the write error |

### 5. Good/Base/Bad Cases

* Good: replace the active document with the `TodoApi` mutation response.
* Base: todos without any date metadata remain visible in the `all` filter.
* Bad: persist an API key in local storage or optimistically invent child IDs.

### 6. Tests Required

* `dateReview.test.ts`: date matching, parent visibility, and range aggregation.
* `aiReview.test.ts`: endpoint construction, response parsing, and missing settings.
* Cross-layer tests must assert `parentId`, `dueDate`, and cascade deletion.

### 7. Wrong vs Correct

Wrong: display AI output as saved while it exists only in React state.

Correct: wait for the `saveReview` document response, replace active state with
that document, and then report that the review was saved.

## Tests Required

When shared types or priority values change, update Markdown tests and check all
renderer call sites with `npm run typecheck`.
