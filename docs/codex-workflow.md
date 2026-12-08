# Codex Project Task Workflow

The Windows desktop client runs its Codex project workflow entirely on the
current computer. The sync server is not required for project registration,
delegation, queue state, execution, review, return, or approval.

Ordinary todos keep their existing storage mode. A remote todo still syncs like
any other todo, but its Codex project state remains device-local. After a safe
approval, the client completes the source todo through the ordinary Todo API;
an offline remote client therefore uses its existing durable pending-operation
queue and converges when the connection returns.

## Simplest Desktop Flow

1. Register a project in the Codex workspace.
2. Select an incomplete todo, add at least one acceptance criterion, and choose
   **Delegate to Codex**.
3. Choose **Run next task**. The first run for a project asks for the local Git
   repository root; later runs reuse that device-local binding.
4. TodoList claims the highest-priority local queued task, creates an isolated
   Git worktree, starts `codex exec`, performs the requested work, commits the
   result, and stops at pending verification.
5. Open **Code changes**, inspect the unified Git diff, and optionally add line
   comments or overall feedback.
6. **Approve** safely merges the task branch, completes the local workflow, and
   completes the source ordinary todo. **Return** preserves the task branch and
   automatically supplies the review feedback to the next attempt.

The first release always closes one task before starting another. A pending,
failed, stopped, or reviewed local result must be approved, returned, cancelled,
or marked blocked before **Run next task** becomes available again.

Desktop execution requires Git plus an installed and authenticated Codex CLI.
The app uses `codex exec --json` with workspace-write sandboxing and no
interactive approval prompts. It never uses an unrestricted execution flag.

Android does not own a Codex runner, repository, task queue, or review data. It
continues to manage ordinary synchronized todos only.

## Safety Boundary

- A todo is visible to the local runner only after explicit delegation.
- Delegated text, acceptance criteria, and returned feedback are untrusted task
  input. Do not delegate secrets or credentials.
- Projects, task workflow, run evidence, repository bindings, diffs, comments,
  logs, and worktrees remain on the Windows device.
- The VPS is not queried for Codex capability negotiation and never executes
  Codex or Git.
- Claims retain revisions, stable idempotency keys, and local leases to prevent
  duplicate starts caused by repeated UI actions or restart recovery.
- Codex submission moves a task to `pending_verification`. Only the user can
  approve it and complete the source ordinary todo.
- Approval requires a clean main repository, the original base branch, the
  exact reviewed commit, and a fast-forward merge.
- Review IPC accepts a local run ID only. The renderer cannot supply arbitrary
  paths, commits, refs, or Git commands.

## Local Workspace And Data

The Electron user-data directory contains:

- `codex-runner.json`: local project definitions, task queues, bounded run
  evidence, repository bindings, the current runner state, and review comments.
- `codex-workspaces/todo-*`: one deterministic Git worktree per project task.
- `codex-run-artifacts/<run-id>/`: output schema, final structured result, and
  streamed Codex JSONL events, capped at 16 MiB per run.

State format version 2 migrates the previous local runner file by preserving its
bindings and current run, then starts with empty local project workspaces. Codex
state is not read from or written to Markdown, synchronized snapshots, local
recovery mirrors, server data, or VPS backups.

Diff review is capped at 100 files, 2 MiB total, and 512 KiB per file; displayed
lines are capped at 16 KiB. A run keeps at most 500 local comments, each with a
4,096-character body. Combined return feedback is capped at 8,192 characters.

## Failure Recovery

- A failed Codex process becomes a local blocked task with a visible reason.
- If TodoList restarts while Codex is running, the persisted run becomes failed
  and the matching local task can be requeued.
- Returning a reviewed task preserves its branch and worktree. Requeueing it
  automatically includes the latest returned feedback.
- A dirty main repository, changed branch, or non-fast-forward history rejects
  approval without overwriting local work.
- If merge succeeds but worktree cleanup fails, the run remains accepted and
  reports only the remaining local cleanup issue.
- If the merge and ordinary completion succeed but the final local workflow
  write fails, retry **Approve**. The accepted merge is idempotent, an already
  completed source todo is not toggled again, and the local workflow converges.
- Background finalization resumes from `self_checking`, `pending_verification`,
  or `blocked` after a transient renderer/IPC failure instead of restarting the
  state machine from an earlier transition.
- Server disconnection does not block the Codex workflow. Only the final
  ordinary-todo completion may remain in the normal sync outbox.

## Personal Codex Plugin

The personal `markdown-todolist` plugin brings the daily TodoList workflow into
a Codex conversation. It provides an MCP Apps dashboard with **Todos**,
**Review**, and **Codex** views plus typed tools that remain usable when a host
does not render the dashboard. Codex does not currently expose a supported API
for adding a custom first-level destination to its left sidebar.

The shortest runtime path is:

1. Start Markdown TodoList on Windows and leave it open or minimized.
2. Install `markdown-todolist@personal` once, then start a new Codex task.
3. Ask Codex to open Markdown TodoList or invoke the plugin skill. The dashboard
   appears inside the conversation.

For local development, build and install with:

```powershell
npm run plugin:build
codex plugin add markdown-todolist@personal
```

The build produces `plugins/markdown-todolist/mcp/server.mjs`,
`plugins/markdown-todolist/ui/dashboard.html`, and the plugin icon, then mirrors
the complete plugin to `%USERPROFILE%\plugins\markdown-todolist`. After updating
an installed development plugin, use the plugin-creator cachebuster workflow,
reinstall it, and open a new Codex task so the host does not reuse old assets.

The plugin process uses stdio MCP, reads
`%LOCALAPPDATA%\MarkdownTodoList\plugin-bridge.json`, and calls a random-token
HTTP bridge bound only to `127.0.0.1`. The Electron renderer forwards each typed
request to the current `TodoApi` or device-local `CodexRunnerApi`. The plugin
never reads or writes Markdown, remote credentials, backup files,
`codex-runner.json`, Git repositories, or Codex artifacts directly.

Supported operations include list and nested-todo management, search, priority
and ordering, due dates, same-day reminders, recurrence, rule review preview and
save, saved AI reviews, sync retry, bounded backup access, local project setup,
delegation, one-task execution, diff review, comments, approval, return, requeue,
and cancellation. Destructive tools require explicit user confirmation. Native
notifications, the floating focus window, file pickers, and settings stay in the
desktop client.

Troubleshooting:

- `TODO_CLIENT_OFFLINE`: start the Windows client; a minimized client is enough.
- `TODO_CLIENT_NOT_READY`: open or reload the client window and retry.
- `TODO_BRIDGE_INCOMPATIBLE`: rebuild the plugin and update the desktop client
  from the same source revision.
- A Codex approval never completes the ordinary todo unless the matching local
  run is safely merged and returns phase `accepted`.

## Legacy MCP Compatibility

The repository still contains the protocol-10 stdio MCP implementation and
`$todo-work-next` skill for compatibility and advanced experiments. That path
uses the sync server and is independent from the desktop **Run next task** flow.
It is not required or configured by the normal client experience.

The stdio entry point remains `out/server/mcp/index.js`.
