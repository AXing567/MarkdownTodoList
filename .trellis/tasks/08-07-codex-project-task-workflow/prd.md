# Brainstorm: Codex Project Task Workflow

## Goal

Extend Markdown TodoList from a personal task recorder into an opt-in human-Codex
project workflow. Project tasks can be claimed and executed by Codex one at a
time, self-checked with durable evidence, and then handed to the user for final
verification without changing the behavior of ordinary company or personal
todos.

## What I Already Know

- Existing ordinary todos must remain ordinary Markdown-backed todos.
- A task must be explicitly associated with a project and authorized for Codex
  before Codex may read or act on it.
- Codex should claim one task, implement it, and perform its own verification.
- A self-checked task moves to a dedicated pending-verification state rather
  than being marked complete automatically.
- The user retains the final decision to accept the result or return it for
  more work.
- Git work should happen on a dedicated feature branch.

## Assumptions (Temporary)

- The first release is single-user and desktop-only; mobile continues to manage
  ordinary todos but does not inspect or mutate the local Codex workspace.
- Project access is local and allow-listed by workspace path.
- Codex projects and execution records are durable and device-local, while
  bulky command output remains in bounded local artifacts.
- The integration should preserve Markdown readability and use structured
  metadata for state transitions and verification evidence.

## Decision (ADR-Lite)

**Context:** The first release needs a safe Codex integration that works with
the existing desktop/CLI surfaces without making TodoList responsible for Codex
authentication, process supervision, or unattended execution.

**Decision:** Build the durable state machine and MCP/skill boundary first, then
add a conservative local desktop runner inspired by Symphony's workspace and
single-dispatcher model. The primary user flow starts one task from TodoList with
one click; the existing MCP skill remains an advanced alternative.

**Consequences:** The desktop runner invokes stable `codex exec --json`, uses one
deterministic Git worktree per project task, stops for human verification, and
merges before local approval and ordinary-todo completion. It does not automatically drain the queue,
run code on the VPS, or use the experimental app-server protocol.

### Confirmed Local-Only Refinement (2026-08-14)

User testing showed that server capability negotiation added friction without
value for this single-user, single-runner workflow. The Windows desktop runner
is therefore the source of truth for Codex projects, queues, task state, bounded
evidence, review comments, and feedback. These records persist in
`userData/codex-runner.json` and never require or enter the sync server.

Ordinary todos keep their existing local/remote storage behavior. After the
reviewed branch merges successfully, approval completes the source todo through
the ordinary `TodoApi.toggleTodo` path; an offline remote client queues that one
normal operation and syncs it later. Android does not expose or synchronize the
Windows Codex workspace. Protocol-10 MCP operations remain only as a legacy
advanced compatibility path and do not gate the in-app **Run next task** flow.

## Open Questions

- None blocking for the first implementation slice.

## Requirements (Evolving)

- Keep ordinary todo workflows and data unchanged by default.
- Add project identity, Codex authorization, execution state, acceptance
  criteria, and verification evidence to eligible tasks.
- Define an explicit state machine covering queued, claimed, in progress,
  self-checking, pending verification, completed, returned, and blocked states.
- Prevent duplicate claims and duplicate execution across reconnects or devices.
- Record who/what changed state, when it changed, and the evidence associated
  with the transition.
- Let the user approve, return with feedback, or cancel a Codex task.
- Fail closed when the project path, capability, task version, or authorization
  is invalid.

## Acceptance Criteria (Evolving)

- [ ] An ordinary todo is never visible to Codex unless explicitly opted in.
- [ ] Codex can discover and claim one eligible task from an allowed project.
- [ ] A claimed task cannot be claimed a second time while its lease is valid.
- [ ] Codex can report progress, blocking information, and self-check evidence.
- [ ] Self-check success moves the task to pending verification, not completed.
- [ ] User approval completes the task; return feedback creates a new actionable
      revision without losing prior evidence.
- [ ] State and evidence survive desktop restart in the local runner store;
      ordinary source-todo completion survives the existing sync replay.
- [ ] Old clients and old servers reject unsupported Codex workflow operations
      instead of silently discarding them.
- [ ] Tests cover valid, stale, duplicate, offline, blocked, returned, and
      unauthorized transitions.
- [ ] The desktop client runs one queued task with one click after a one-time
      local repository binding.
- [ ] Every desktop task uses an isolated worktree and cannot merge until the
      user approves a verified commit from a clean main repository.
- [ ] Project registration, delegation, execution, review, return, and local
      approval work while the sync server is offline or older than protocol 10.
- [ ] A successful approval completes the ordinary source todo through its
      existing sync/outbox behavior without synchronizing Codex workspace state.

## Definition Of Done

- Tests cover domain state transitions, local persistence, ordinary-todo
  synchronization, the Codex access boundary, and the main user flows.
- Lint, typecheck, production builds, and isolated sync verification pass.
- Executable frontend/backend specifications document contracts and failure
  behavior.
- Existing ordinary todo and production sync data remain compatible.
- Rollout and rollback behavior is documented before any server deployment.

## Personal Codex Plugin Extension (2026-08-20)

The user also wants the complete day-to-day TodoList workflow available from
Codex without reintroducing a VPS dependency. The supported host extension is a
personal plugin with bundled skills, a local stdio MCP server, and an MCP Apps
dashboard rendered inside the conversation. Codex does not expose a supported
API for registering a custom top-level sidebar destination.

The installed plugin must never read or write Markdown files,
`codex-runner.json`, remote credentials, or backup files directly. The running
desktop app remains the only writer and exposes a random-token loopback bridge
on `127.0.0.1`. The bridge descriptor is device-local, bounded, removed during
clean shutdown, and accepted only from the bundled MCP process using its bearer
token. This preserves the existing local/remote TodoApi behavior, offline
outbox, recurrence materialization, and runner safety checks.

Plugin-facing capabilities include:

- list and todo read/write operations, including nested todos, priority moves,
  due dates, reminders, recurrence, reorder, search, and date filtering;
- AI-review record and deterministic rule-review read/save flows without
  exposing the user's AI API key;
- synchronization diagnostics, retry, and bounded backup inspection/restore
  through the existing TodoApi only;
- local Codex project registration, explicit delegation, one-task execution,
  bounded review, approval, return, requeue, cancellation, and comments;
- a compact `Todos / Review / Codex` MCP Apps UI plus tools that remain useful
  when a host does not render custom UI.

OS-owned presentation such as native notifications, the floating focus window,
file pickers, and settings sheets stays in the desktop client. The plugin may
edit the underlying reminder and recurrence data but must not imitate native
window behavior inside the MCP iframe.

## Out Of Scope (Initial Proposal)

- Multi-user permissions or team review roles.
- Running arbitrary code on the VPS.
- A cloud-hosted Codex worker managed by the Todo server.
- Giving Codex blanket access to every todo or every local folder.
- Automatically accepting Codex results without user review.

## Technical Notes

- This is a cross-layer feature affecting shared types, Markdown persistence,
  local APIs, synchronization, desktop UI, and a Codex-facing integration.
- The implementation must define idempotent commands and explicit capability
  negotiation before changing the sync protocol.
- Research will map the existing todo/sync contracts and compare project-local
  Markdown, CLI/skill, and local API integration approaches.

## Research Notes

### Existing Application Constraints

- `TodoItem` currently has one ordinary completion flag plus date metadata;
  Codex workflow state must be optional and separate from `completed`.
- `TodoListDocument` currently stores todos and reviews. A project identity and
  compact Codex task state can extend this contract, but verbose execution logs
  should not inflate every todo row or every sync operation.
- Markdown parsing explicitly normalizes known metadata fields, so every new
  durable field needs a defined parse/render contract and migration default.
- Remote operations already use durable operation IDs and server-side
  fingerprints. This can support idempotent state transitions, but task claim
  leases and compare-and-set revisions are new behavior.
- The current UI has top-level Todo and Review workspaces. A third Codex
  workspace can remain isolated from ordinary priority/date/search behavior.
- Absolute workspace paths must be device-local. Only a stable project ID,
  display name, repository identity, task state, and evidence should sync.

### Official Codex Integration Guidance

- Skills are the reusable workflow layer and can tell Codex how to claim,
  implement, self-check, and report a task.
- MCP servers are the live data and controlled-action layer. They expose typed
  tools that validate reads and state transitions.
- The official guidance explicitly recommends using an MCP server for live
  data, authorization, and controlled actions, with a skill for sequences,
  decision points, and output requirements.
- The Codex SDK can start and resume local coding threads from a Node.js
  application. It is suitable for a later in-app Start Codex button.
- `codex exec --json` is suitable for a later non-interactive queue runner, but
  automatic execution needs stricter sandbox, approval, retry, and secret
  boundaries than the first release.

Official references:

- https://developers.openai.com/plugins/build/skills
- https://developers.openai.com/plugins/concepts/mcp-server
- https://learn.chatgpt.com/docs/codex-sdk
- https://learn.chatgpt.com/docs/non-interactive-mode
- https://learn.chatgpt.com/docs/third-party/linear

### Comparable Workflow

Codex for Linear uses an explicit assignment boundary, selects a repository,
posts progress, and returns a result for human review. The proposed TodoList
workflow follows the same safety shape locally: explicit delegation, project
selection, visible activity, evidence, and final human acceptance.

## Feasible Approaches

### Approach A: Repo Skill + TodoList MCP Server (Recommended MVP)

- Codex invokes a focused skill such as `$todo-work-next` from the selected
  repository.
- The skill calls typed MCP tools to list eligible tasks, claim exactly one,
  renew the lease, report progress, submit self-check evidence, or block it.
- TodoList remains the source of truth and validates every transition.
- Advantages: smallest trusted boundary, works with existing Codex surfaces,
  easy to inspect, no embedded Codex authentication, and strong opt-in control.
- Cost: the user starts the Codex run explicitly; TodoList does not yet launch
  Codex itself.

### Approach B: TodoList Launches Codex Through The SDK

- A Start Codex button starts or resumes a local Codex thread for the task.
- TodoList can stream progress and attach the Codex thread directly to the task.
- Advantages: integrated experience with fewer manual steps.
- Cost: larger security and lifecycle surface, Codex installation/auth/version
  handling, process supervision, approvals, cancellation, and crash recovery.

### Approach C: Automatic Queue Runner

- A local background worker invokes Codex SDK or `codex exec --json`, claims the
  next queued task, and continues until the queue stops or requires attention.
- Advantages: closest to unattended sequential execution.
- Cost: highest risk of runaway work, stale workspaces, conflicting edits,
  repeated spend, and ambiguous approval. It should build on A and B rather than
  be the first implementation.

## Proposed Data Boundary

- `CodexProject`: device-local stable identity and repository hint; the
  allow-listed workspace path is also stored locally.
- `TodoItem.codex`: optional compact state containing project ID, workflow
  status, revision, current run ID, and last transition time.
- `CodexRunRecord`: device-local append-oriented execution summary with actor,
  timestamps, branch/commit, changed-file summary, checks, result, blocker, and
  user feedback.
- The local runner keeps bounded parsed Git diffs and structured line comments
  device-local. Returning a task projects overall feedback plus every line note
  into the local run's bounded `userFeedback`; the next attempt receives
  that text as untrusted task input.
- Full terminal output and build artifacts stay in the project workspace;
  TodoList stores only bounded evidence and hashes/paths needed for review.

## Proposed State Machine

`queued -> claimed -> in_progress -> self_checking -> pending_verification -> completed`

Alternative exits:

- `claimed | in_progress | self_checking -> blocked`
- `pending_verification -> returned -> queued`
- A requeued local task inherits the latest returned run feedback without
  copying full source patches outside device-local state.
- Any non-completed state can be cancelled by the user.
- Every transition carries an expected revision and idempotency key.
- Claims use a renewable lease so a crashed Codex run does not lock a task
  permanently.

## Implementation Plan (Small PRs)

### PR1: Domain Contract And Markdown Round Trip

- Add project, task workflow, run evidence, revision, and transition types.
- Define a strict state-transition reducer with Good/Base/Bad cases.
- Extend Markdown round trips without changing ordinary todo rendering.
- Add migration/default behavior and tests; no UI and no Codex execution yet.

### PR2: Local And Remote Workflow Operations

- Add project registration, queue, claim/renew/release, progress, block,
  submit-for-verification, approve, return, cancel operations.
- Add protocol capability negotiation and explicit old-server rejection.
- Reuse durable operation receipts; add compare-and-set revision and lease tests.
- Keep the VPS deployment separate until isolated protocol tests pass.

### PR3: Codex Workspace UI

- Add a third top-level Codex workspace.
- Provide project setup, queued/in-progress/blocked/pending-verification/completed
  views and a task detail panel.
- Add explicit Delegate to Codex, approve, return with feedback, cancel, and
  retry controls.
- Use a single-column filtered view on mobile; desktop may use a restrained
  status board or grouped list after visual QA.

### PR4: TodoList MCP Server And Codex Skill

- Expose narrowly scoped typed tools for task discovery and validated
  transitions; never expose arbitrary file reads or shell execution.
- Add the repo/user skill that enforces one-task-at-a-time execution,
  acceptance-criteria reading, self-check, bounded evidence, and stop rules.
- Bind locally or use STDIO with an unguessable capability token and project
  allow-list. Fail closed when TodoList or authorization is unavailable.
- Add end-to-end tests with a fake Codex client and synthetic projects.

### PR5: Hardening And Controlled Rollout

- Test crash recovery, lease expiry, replay, offline queueing, stale revisions,
  multiple devices, project relocation, and old-client/server compatibility.
- Add backup/restore coverage, specs, bilingual documentation, and a feature
  flag.
- Release local test clients first; only then deploy the new sync protocol.

### Implemented Extension: In-App Local Codex Runner

- Start/Stop Codex and streamed activity use `codex exec --json` in the Electron
  main process, not the experimental app-server protocol.
- The runner handles exactly one task, retains local artifacts, and stops on
  review. Automatic queue draining remains out of scope.
- The pending-verification view reads a bounded unified diff from the exact
  reviewed commit, supports multiple local line comments, combines them with
  optional overall feedback on return, and injects that feedback into the next
  attempt. This adopts Vibe Kanban's review ergonomics without its multi-agent
  board or remote source-code surface.
