# Hover Metadata And TodoList Rename

## Goal

Restore calm progressive disclosure for desktop todo rows while keeping the
metadata of a partially visible long row usable, and let a user rename a
TodoList from the sidebar context menu with durable local or remote persistence.

## Requirements

- Desktop copy, created/completed date, recurrence, reminder, subtask, and
  floating-focus affordances are effectively hidden at rest.
- Hovering any visible part of a todo, or focusing a control within it, reveals
  its secondary metadata and actions without changing the priority list scroll
  position.
- When a long todo crosses the bottom edge of its independent priority
  scrollport, its revealed metadata is clamped into the visible scrollport and
  remains inside the owning todo.
- Mobile keeps secondary metadata visible because it has no persistent hover.
- Right-clicking a sidebar TodoList name opens a context menu containing a
  rename command.
- Rename uses an inline text field with the current name selected. Enter or an
  outside click saves; Escape cancels.
- Empty names are rejected and persistence failures keep the previous name.
- TodoList IDs and local Markdown paths remain stable. Local registry entries
  update their display name; remote mode persists one idempotent rename
  operation and synchronizes the new name to other clients.
- Remote rename requires an explicit protocol capability so an old server
  cannot acknowledge and discard an unknown operation.

## Data Contract

```ts
type RenameTodoListRequest = {
  listId: string;
  name: string;
};

TodoApi.renameTodoList(
  request: RenameTodoListRequest
): Promise<TodoListDocument>;
```

Remote operation: `renameList`. Protocol: 8. Capability:
`features.listRename`.

## Validation Matrix

| State | Expected result |
| --- | --- |
| Desktop todo at rest | Copy and secondary metadata have effective opacity 0 |
| Desktop todo hover/focus | Every rendered secondary icon and date is visible and interactive |
| Partially visible bottom long todo | Metadata stays within the list viewport; `scrollTop` does not change |
| Width 390px | Metadata remains visible and no horizontal overflow appears |
| Rename active remote list | Sidebar and workspace title update; reconnect retains the name |
| Rename inactive list | Only that summary changes; active document remains selected |
| Empty name | Show validation error and keep the previous name |
| Old remote server | Reject before queueing with `REMOTE_SERVER_INCOMPATIBLE` |
| Offline after protocol-8 capability was cached | Queue once and converge on reconnect |

## Acceptance Criteria

- [x] Progressive disclosure matches desktop and mobile behavior above.
- [x] Bottom-edge hover is visible without scroll jumps or sibling overlap.
- [x] Local and remote rename round-trip with stable list IDs.
- [x] Context menu, inline edit, Enter, blur, and Escape are verified.
- [x] Sync model, remote API, server store, and renderer tests pass.
- [x] Isolated Electron screenshots use synthetic data only.
- [x] Lint, typecheck, complete tests, production build, and signatures pass.
