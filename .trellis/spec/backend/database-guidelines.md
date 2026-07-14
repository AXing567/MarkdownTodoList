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
