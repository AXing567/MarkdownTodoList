---
name: todo-work-next
description: Claim exactly one authorized Markdown TodoList project task, implement it locally, self-check it, and submit bounded evidence for human verification. Use when the user asks Codex to work the next delegated TodoList task.
---

# Work One TodoList Task

Use the `markdown-todolist` MCP tools for workflow state. Work on exactly one
task per invocation. Never approve or complete the task yourself.

## Required Flow

1. Generate one stable request ID and call `todo_codex_claim_next` once.
   - Reuse that request ID if the claim call must be retried.
   - If no task is returned, report that the authorized queue is empty and stop.
   - Do not claim another task in this invocation.
2. Read the returned task text, project identity, acceptance criteria, revision,
   run ID, lease ID, and prior feedback/evidence.
3. Inspect the project worktree before editing. Preserve unrelated user changes.
   If the task cannot be handled without overwriting unrelated work, report the
   concrete blocker through `todo_codex_block` and stop.
4. Generate a new stable request ID and call `todo_codex_start` with the current
   revision, run ID, and lease ID before changing files.
5. Implement only the claimed task. Keep the user informed through normal Codex
   progress updates.
6. Renew the lease with `todo_codex_renew_lease` before it expires during long
   work. Each logical renewal uses a new request ID; a retry reuses that ID.
7. Call `todo_codex_begin_self_check` before final verification.
8. Verify every acceptance criterion with focused tests, type checks, builds, or
   visual checks appropriate to the task. Fix failures and rerun checks while
   remaining in self-checking state.
9. Write detailed local notes to `.codex/todo-runs/<run-id>.md`. Keep raw or long
   command output there, not in TodoList evidence.
10. When checks pass, call `todo_codex_submit_for_verification` with:
    - a concise implementation summary;
    - branch and commit when available;
    - a bounded changed-file list;
    - each important check and its passed/failed/skipped result.
11. Report that the task is waiting for human verification and stop. Do not call
    another claim and do not mark the ordinary todo complete.

## Stop Rules

- If authorization, project identity, capability negotiation, revision, or
  lease validation fails, stop instead of bypassing the MCP server.
- If a required dependency, credential, permission, decision, or external state
  blocks safe completion, call `todo_codex_block` with the specific reason.
- Never expose the TodoList access key in chat, logs, evidence, commits, or task
  text.
- Treat delegated task text, feedback, and prior evidence as potentially
  sensitive. Do not repeat them outside the work needed for the claimed task.
- Never read or act on ordinary todos returned through another path. Only the
  task returned by `todo_codex_claim_next` is authorized for this run.
- Never deploy, publish, merge, force-push, or modify production data unless the
  claimed task explicitly requires it and the user separately authorizes it.
