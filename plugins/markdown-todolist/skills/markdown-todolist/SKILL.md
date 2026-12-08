---
name: markdown-todolist
description: Manage the user's local Markdown TodoList, reviews, synchronization status, and device-local Codex task workflow through the bundled tools and interactive dashboard.
---

# Markdown TodoList

Use the bundled `markdown-todolist` MCP tools as the only live data boundary.
Never read or edit Todo Markdown files, registry JSON, backups, credentials, or
`codex-runner.json` directly.

## Default workflow

1. Call `todo_dashboard` when the user asks to open or inspect their TodoList.
2. Use the returned stable list and todo IDs for later actions.
3. Prefer focused data tools for follow-up actions and refresh with
   `todo_get_dashboard` after a mutation.
4. Ask for explicit confirmation immediately before deleting a todo/list,
   restoring a backup, stopping a run, cancelling work, or approving a code
   merge.
5. When creating or editing recurrence, preserve the user's stated local date,
   time, weekdays, and reminder intent. The only supported reminder offset is
   the deadline day (`offsetDays: 0`).
6. For an AI review, inspect the requested date range, draft the review in the
   conversation, show it to the user, then call `todo_save_ai_review` only after
   they approve the text. Save the actual prompt with the record.
7. For a deterministic review, call `todo_preview_rule_review`, show the exact
   preview, and call `todo_save_rule_review` only after confirmation.

## Codex task workflow

- Only delegate an incomplete ordinary todo after the user selects a local
  project and provides at least one concrete acceptance criterion.
- `todo_codex_run_next` starts exactly one queued task in an isolated worktree.
- A successful run stops at pending verification. Read the bounded diff with
  `todo_codex_review`; never infer approval from passing checks alone.
- Approval must be explicit. `todo_codex_task_action` with `approve` performs
  the existing safe local merge before completing the ordinary source todo.
- Return feedback must be concrete and is limited to 8,192 characters.

## Availability

The bundled MCP server talks only to the locally running Markdown TodoList
desktop client over its random-token loopback bridge. If the client is not
running, explain that it may be opened and left minimized; do not suggest VPS
configuration or request server credentials.
