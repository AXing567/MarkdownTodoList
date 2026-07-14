# Fix Remote Subtasks And Simplify Todo Creation Date

## Goal

Make child todo creation reliable in portable remote-sync mode and simplify todo creation so dates are always generated automatically.

## Requirements

- Fix child todo creation when the desktop client uses a remote sync server.
- Detect or clearly report an incompatible remote server instead of silently losing the parent-child relationship.
- Remove the date picker from root todo creation forms.
- Remove the date picker from child todo creation forms.
- Keep automatic `createdAt` generation for all newly created todos.
- Keep existing due-date data and the todo edit flow intact.

## Acceptance Criteria

- [x] A child todo created in local mode remains linked to its parent.
- [x] A child todo created against the current remote server remains linked after the server response is loaded.
- [x] An incompatible remote server cannot report a false successful child creation.
- [x] Root and child creation forms contain no date input.
- [x] Newly created root and child todos receive a generated creation timestamp.
- [x] Existing due dates can still be displayed and edited.
- [x] Lint, typecheck, tests, and production build pass.

## Technical Notes

- The `parentId` field is an existing cross-layer contract in `AddTodoRequest` and `SyncOperation`.
- Prefer response validation for compatibility because older servers may accept unknown payload fields.
- Do not remove `dueDate` from shared persistence types or Markdown metadata.

## Implementation Notes

- Root cause: an older independently deployed VPS server accepted the new
  `parentId` field but ignored it, so the client replaced its optimistic child
  with a flattened server response.
- Added protocol capability reporting through `/health` and
  `/api/capabilities`; remote child creation verifies `nestedTodos` before write
  and validates the returned hierarchy.
- Kept offline child operations queueable while rejecting known incompatible
  servers before mutation.
- Released matching Windows portable and VPS artifacts as `0.2.1`.

## Deployment

- Deployed `0.2.1` to `83.229.124.181` on 2026-07-14.
- Upgraded `markdown-todolist-sync.service` from `0.1.0` to `0.2.1`.
- Preserved the previous deployment at
  `/opt/markdown-todolist-sync.backup.20260714065929`.
- Verified the production data checksum was unchanged across the switch.
- Verified public `/todo/health`, authenticated capability negotiation through
  the Nginx `/todo-api` route, static assets, and active systemd state.
- Ran an isolated deployed-code smoke server on port `43159`; a child add
  round-trip retained `parentId=smoke-parent` and its `createdAt`. The temporary
  process and data were removed afterward.
