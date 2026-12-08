# Codex Project Task Workflow

## Scenario: Project-Scoped Human-Codex Task Execution

### 1. Scope / Trigger

Use this contract whenever the Electron main process persists a device-local
Codex project/task/run or launches the one-task runner. Protocol capability 10
and the TodoList MCP process are a legacy compatibility path; they are not a
prerequisite for the desktop workspace.

Ordinary todos have no `codex` property and must retain all existing behavior.

### 2. Signatures

```ts
type SaveCodexProjectRequest = {
  listId: string;
  project: CodexProject;
};

type TransitionCodexTaskRequest = {
  listId: string;
  todoId: string;
  transition: CodexTaskTransition;
};

applyCodexTaskTransition(
  todo: TodoItem,
  projects: CodexProject[],
  runs: CodexRunRecord[],
  transition: CodexTaskTransition
): { todo: TodoItem; runs: CodexRunRecord[] };
```

Remote operation types are `saveCodexProject` and `transitionCodexTask`.
`transition.idempotencyKey` must equal the enclosing sync operation ID.

The MCP stdio entry point is:

```text
node out/server/mcp/index.js
```

Required MCP environment:

```text
TODO_SERVER_URL
TODO_ACCESS_KEY
TODO_CODEX_PROJECT_ID
TODO_CODEX_WORKSPACE
```

Optional environment: `TODO_CODEX_LIST_ID`, `TODO_CODEX_OWNER`, and
`TODO_CODEX_LEASE_MINUTES` (clamped to 5 through 30).

The personal plugin boundary is independent from that legacy server path:

```ts
CodexPluginBridgeController.initialize(): Promise<void>;
callTodoBridge(method: CodexPluginBridgeMethod, payload: unknown): Promise<unknown>;
createTodoPluginServer(options?: {
  dashboardHtml?: string;
  bridgeCall?: (method: string, payload: unknown) => Promise<unknown>;
}): McpServer;
```

Its descriptor is `%LOCALAPPDATA%/MarkdownTodoList/plugin-bridge.json` with
protocol version, literal host `127.0.0.1`, ephemeral port, 32-byte base64url
token, PID, and timestamp. HTTP accepts only authenticated `POST /v1/request`
payloads up to 256 KiB. The descriptor is written atomically and owned by the
current token/PID pair.

The desktop runner contract is:

```ts
CodexRunnerApi.saveProject(
  request: SaveCodexRunnerProjectRequest
): Promise<CodexRunnerSnapshot>;
CodexRunnerApi.transitionTask(
  request: TransitionCodexRunnerTaskRequest
): Promise<CodexRunnerSnapshot>;
CodexRunnerApi.start(request: StartCodexRunnerRequest): Promise<CodexRunnerSnapshot>;
CodexRunnerApi.stop(runId: string): Promise<CodexRunnerSnapshot>;
CodexRunnerApi.accept(runId: string): Promise<CodexRunnerSnapshot>;
CodexRunnerApi.getReview(runId: string): Promise<CodexRunReview>;
CodexRunnerApi.addReviewComment(
  request: AddCodexReviewCommentRequest
): Promise<CodexReviewComment[]>;
CodexRunnerApi.removeReviewComment(
  request: RemoveCodexReviewCommentRequest
): Promise<CodexReviewComment[]>;
```

Its version-2 device-local state is `userData/codex-runner.json`. It contains
list-scoped projects, tasks, bounded run records, bindings, the current runner,
and review comments. Deterministic worktrees and full artifacts are under
`userData/codex-workspaces/` and `userData/codex-run-artifacts/`.

### 3. Contracts

* The desktop workflow is device-local:
  `queued -> claimed -> in_progress -> self_checking -> pending_verification -> completed`.
* Active execution can become `blocked`; human review can become `returned`;
  blocked, returned, or cancelled work can be requeued.
* Local `approve` completes the local task. The renderer calls the existing
  ordinary `TodoApi.toggleTodo` only after the local merge succeeds, so remote
  mode can use its normal offline operation queue.
* Every transition uses expected-revision compare-and-set plus a stable
  idempotency key. Replaying the latest key returns the existing state without
  creating a second run.
* `todo_codex_claim_next` derives a stable run ID from its request ID and checks
  the scoped run history before selecting queued work. Retrying a claim after
  that run has already advanced returns the original task instead of claiming a
  second task.
* Before posting any other MCP transition, the client reads the scoped task. If
  the request ID is already its latest transition, it returns that task without
  regenerating timestamps or posting a payload with a conflicting fingerprint.
* Claims carry one renewable lease. Start, self-check, renew, submit, and block
  require the current run ID, lease ID, and an unexpired lease.
* `CodexTaskWorkflow.taskId` is stable when Markdown text changes; the derived
  local `TodoItem.id` is not an execution-history key.
* The desktop UI does not write Codex workflow, projects, or runs to Markdown,
  synchronized snapshots, mirrors, or server backups. Existing protocol-10
  operations remain available only for legacy MCP compatibility.
* Protocol 10 and `features.codexTaskWorkflow === true` remain mandatory for
  that legacy remote/MCP path, but must never gate `CodexRunnerApi.saveProject`,
  `transitionTask`, `start`, review, return, or approval.
* The MCP server is scoped to one configured project and workspace. It returns
  only todos whose normalized workflow project ID matches; it exposes no file or
  shell operation and never runs code on the VPS.
* Project absolute paths are device-local MCP configuration and never enter
  Markdown, snapshots, mirrors, backups, or run evidence.
* The desktop runner claims and executes exactly one task. It invokes local
  `codex exec --json` with `workspace-write`, `approval_policy="never"`, an
  output schema, and a task worktree as `--cd`; unrestricted execution is
  forbidden.
* A project asks for its local Git root once. Project definitions, optional
  repository hints, and canonical absolute bindings stay in `codex-runner.json`.
* Branch and worktree identity hash project ID, canonical repository path, and
  stable task ID. Existing worktrees are reused only when the Git common
  directory and current branch match the bound repository and expected task.
* The runner does not overwrite an open result with another task. The current
  task must become accepted, blocked, returned, or cancelled first.
* Human approval is a cross-boundary transaction: validate the reviewed commit,
  clean main tree, original base branch, and fast-forward merge; merge locally;
  mark the local run accepted; complete the ordinary source todo through its
  existing API; then apply the local `approve` transition. Never complete the
  ordinary todo before the merge succeeds.
* Runs created by the embedded runner use agent `todo-desktop-runner` and are
  visible only to the owning Windows device. Mobile has no local queue or review.
* Returning or cancelling a task updates the local runner outcome. Returned
  work keeps the branch/worktree. Cancellation stops any active process tree.
* Review IPC accepts a local `runId` only. The main process derives the bound
  repository, base commit, reviewed commit, and task branch from validated local
  state; the renderer cannot supply a path, commit, ref, or arbitrary Git input.
* A review is the unified Git diff from `baseCommit` to the exact reviewed
  commit. Before every read or comment mutation, the runner revalidates the
  project binding, deterministic task branch, and branch HEAD. A moved branch
  fails closed.
* Review output is bounded to 100 files, 2 MiB total, 512 KiB per file, and
  16 KiB per displayed line. Binary files expose metadata only. Oversized text
  is marked truncated, the Git output process is stopped at the byte limit, and
  line comments are rejected for that incomplete file.
* At most 500 line comments are stored in the current device-local run. Each
  comment uses a normalized repository-relative path, old/new side, positive
  line number that exists in the current diff, a 4,096-character body, and a
  generated ID/timestamp.
* Overall feedback and line comments are combined into one bounded local
  `userFeedback` string only when the user returns the task. The latest returned
  run's feedback is injected into the next local attempt as explicitly
  untrusted task input; it cannot override the runner working contract.
* Full Codex JSONL, result schema, bounded evidence, and return feedback remain
  device-local. The JSONL event artifact is capped at 16 MiB and the in-memory
  partial-line buffer at 64 KiB so an abnormal child process cannot grow memory
  or disk usage without a bound.
* The personal plugin is `stdio MCP -> random-token loopback bridge -> renderer
  TodoApi/CodexRunnerApi`. The desktop client remains the sole writer. The MCP
  process must not read Markdown, registry data, credentials, backups,
  `codex-runner.json`, repositories, or runner artifacts directly.
* All plugin tools declare input/output schemas, closed-world annotations, and
  `structuredContent.data`. The dashboard resource uses
  `text/html;profile=mcp-app` and the same `ui://` URI advertised by
  `todo_dashboard`.
* Plugin approval requires the local run ID to equal `currentRunId` and phase to
  be `awaiting_verification` or already `accepted`. `CodexRunnerApi.accept` must
  return the same run in phase `accepted` before ordinary completion and the
  final local `approve` transition.
* Bridge initialization is recoverable: if descriptor creation fails after the
  socket starts, close that server, clear its token, and allow a later retry.
  Closing the renderer resolves pending bridge requests instead of waiting for
  the normal timeout.
* Runner finalization is state-aware and resumable. A `succeeded` runner begins
  self-check only from `in_progress`, submits directly from `self_checking`, and
  only acknowledges from `pending_verification`. A `failed` runner blocks an
  active task or directly acknowledges an already `blocked` task.
* If workflow lease metadata has advanced but `CodexRunnerRun` metadata has not,
  retry `updateWorkflow` before creating another `renew_lease` revision.

### 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Ordinary todo | Omit it from every MCP task result |
| Missing project | Reject delegation with `INVALID_CODEX_TRANSITION` |
| Stale revision | Reject with `CODEX_WORKFLOW_CONFLICT` |
| Expired/mismatched lease | Reject with `CODEX_LEASE_EXPIRED` or conflict |
| Replayed latest idempotency key | Keep one revision result and one run |
| Replayed claim after a later transition | Return the original task in its current status; leave other queued tasks untouched |
| Lost MCP transition response, then same request ID retry | Return the transitioned task without a second operation POST |
| Same operation ID, different payload | Reject with `IDEMPOTENCY_CONFLICT` |
| Protocol 9 or feature false | Desktop local flow still works; legacy MCP/remote operations reject |
| MCP current directory outside workspace | Fail startup with `WORKSPACE_NOT_AUTHORIZED` |
| Self-check submission | Enter pending verification and keep `completed: false` |
| Human approval | Merge locally, queue/persist ordinary completion, then complete the local workflow |
| First desktop run for a project | Require a canonical Git repository root and persist the binding locally |
| Existing worktree from another repository or branch | Reject with `CODEX_WORKSPACE_CONFLICT`; do not edit or delete it |
| Main repository has uncommitted files | Reject approval with `CODEX_REPOSITORY_DIRTY`; keep task work intact |
| Reviewed branch moved after submission | Reject approval with `CODEX_TASK_BRANCH_CHANGED` |
| Review requested with a renderer-supplied path/ref | Impossible by contract; IPC accepts `runId` only |
| Review path is absolute, empty, or traverses upward | Reject with `INVALID_CODEX_REVIEW_PATH` |
| Review line is absent from the current diff | Reject with `INVALID_CODEX_REVIEW_LINE` |
| Binary or oversized diff | Show metadata or a truncated marker; never read without a bound |
| Returned task is requeued | Inject the latest returned feedback into the next local Codex prompt |
| Base branch changed or fast-forward is impossible | Reject approval and retain the branch/worktree |
| Merge succeeds but worktree cleanup fails | Keep the run accepted; report cleanup as the remaining local issue |
| Application restarts during an active run | Normalize the persisted local run to failed, then block the matching local task |
| Version-1 local runner state | Preserve bindings/current run and migrate with empty local workspaces |
| Malformed local Codex state | Reject the payload, do not partially normalize it |
| Plugin client is not running | Return `TODO_CLIENT_OFFLINE`; do not fall back to direct file access |
| Plugin descriptor protocol/host is invalid | Return `TODO_BRIDGE_INCOMPATIBLE` |
| Missing or wrong bridge token | Return HTTP 401 without forwarding to the renderer |
| Bridge request exceeds 256 KiB | Return HTTP 413 without invoking TodoApi |
| Descriptor write fails after listen | Close the socket, clear state, and allow initialize retry |
| Plugin approval run is missing, mismatched, or not reviewable | Reject before merge, ordinary completion, or workflow transition |
| Runner accept returns a different/non-accepted run | Reject and leave the ordinary todo incomplete |
| Start transition fails after claim | Attempt `block` with the claimed run and lease; never start Codex |
| Submit succeeds but runner acknowledgement fails | Retry from `pending_verification` without another self-check transition |
| Lease transition succeeds but runner metadata update fails | Retry metadata repair before renewing again |
| Merge and ordinary completion succeed but local approve fails | A repeated approve skips merge/toggle side effects and closes the workflow |

### 5. Good/Base/Bad Cases

* Good: Codex claims one P0 task, renews its lease, stores bounded evidence, and
  stops in pending verification.
* Base: a synchronized document without Codex arrays still delegates its
  ordinary todos into an independent local workspace.
* Bad: list every todo to MCP, trust only a prompt instruction for authorization,
  auto-complete after tests, or queue operations against an unknown server.

### 6. Tests Required

* `src/shared/codexWorkflow.test.ts`: legal flow, replay, stale revision, expired
  lease, blocked/requeue, returned feedback, and strict normalizers.
* `src/shared/markdownFormat.test.ts` and `src/main/markdownTodo.test.ts`: stable
  task ID, project/run round trip, surgical writes, and unknown Markdown content.
* `src/shared/syncModel.test.ts`: project upsert, transitions, replay, missing
  project, import/export, and deep clone behavior.
* `src/renderer/src/remoteTodoApi.test.ts`: protocol-9 rejection, protocol-10
  success, cached offline behavior, and pending-operation replay.
* `src/renderer/src/localMirror.test.ts` and `src/server/store.test.ts`: legacy
  defaults, strict Codex validation, persistence, and restart replay.
* `src/mcp/todoWorkflowClient.test.ts`: project scoping, ordinary-todo exclusion,
  one-task claim, replay after the claimed run starts, lost-response transition
  replay without a second POST, pending verification, and workspace denial.
* `src/main/codexRunnerStore.test.ts`: v1 migration, missing/malformed defaults,
  strict local-workspace normalization, review-comment paths and bounds,
  feedback round trip, clone isolation, concurrent serialization, and atomic writes.
* `src/main/codexRunnerController.test.ts`: synthetic repository, fake Codex
  process, server-independent project/delegation persistence, isolated worktree
  and commit, dirty-main rejection, merge-before-
  approval, cleanup, restart interruption, added/modified/deleted/renamed and
  binary diffs, line comments, moved-branch rejection, truncation, and previous
  feedback prompt injection.
* `src/renderer/src/codexLocalWorkflow.test.ts`: approved source todo completion
  through the ordinary API, exact accepted-run validation, and already-completed
  or missing source cases.
* `src/renderer/src/codexPluginBridge.test.ts`: plugin approval ordering and
  fail-closed behavior before ordinary completion, start failure blocking,
  resumable finalization, and split-lease metadata repair.
* `src/main/codexPluginBridgeController.test.ts`: token authorization, renderer
  readiness, bounded forwarding, descriptor failure cleanup, and retry.
* `src/plugin/server.test.ts`: MCP Apps resource MIME/URI, all tool schemas and
  annotations, bridge forwarding, and `structuredContent.data`.
* `npm run verify:sync-server`: isolated ordinary-sync and legacy protocol-10
  restart replay with no production data; this is not a desktop prerequisite.

### 7. Wrong vs Correct

Wrong: give Codex a snapshot endpoint and ask it in prose to ignore private
todos.

Correct: filter normalized tasks inside the MCP server by the configured project
ID and require explicit delegation metadata before returning any task.

Wrong: set `completed = true` when Codex reports passing tests.

Correct: store bounded evidence, enter `pending_verification`, and wait for an
explicit user `approve` transition.

Wrong: complete the ordinary todo and then try to merge the reviewed branch.

Correct: validate and fast-forward the local branch first; only a successful or
already-completed safe merge permits ordinary completion and local `approve`.

Wrong: let a Codex plugin read Markdown or `codex-runner.json` because both are
local files.

Correct: keep Electron as the only writer and expose bounded typed operations
through the authenticated loopback bridge.

Wrong: expose a general-purpose filesystem API or let the renderer choose the
repository and Git refs used for review.

Correct: resolve all review inputs from one validated local run ID in the main
process and return only a bounded, parsed diff contract.
