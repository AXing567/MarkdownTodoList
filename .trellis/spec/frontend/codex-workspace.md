# Codex Workspace

## Scenario: Device-Local Human Verification Workspace

### 1. Scope / Trigger

Use this contract when rendering project registration, explicit delegation,
local Codex execution state, evidence, or approval/return controls.

### 2. Signatures

```ts
type CodexWorkspaceProps = {
  api: TodoApi;
  document: TodoListDocument | null;
  onDocumentChange(document: TodoListDocument): void;
  onSuccess(message: string): void;
  onError(error: unknown): void;
};

type CodexRunnerSnapshot = {
  available: boolean;
  bindings: CodexProjectBinding[];
  workspaces: CodexLocalWorkspace[];
  run: CodexRunnerRun | null;
};
```

The App workspace state accepts `"todos" | "review" | "codex"`.

The plugin renderer runtime installs through:

```ts
installCodexPluginBridgeRuntime(
  api: TodoApi,
  runnerApi: CodexRunnerApi | undefined
): () => void;
```

### 3. Contracts

* Codex is a third top-level workspace and does not change ordinary todo date,
  drag, completed-visibility, review, or synchronization behavior.
* `window.codexRunnerApi` is the only source of Codex projects, tasks, runs, and
  review state. The renderer must not call `TodoApi.saveCodexProject` or
  `TodoApi.transitionCodexTask` from the desktop workspace.
* Each local workspace is scoped by the active TodoList ID. Delegation stores a
  bounded snapshot of the source todo; current source text and priority may be
  projected for display without replacing the local workflow state.
* Delegation requires an incomplete ordinary todo, a local project, and at
  least one non-empty acceptance criterion. A todo already present in the local
  queue is excluded from the delegation selector.
* The runner band starts exactly one highest-priority queued task. A project's
  first run asks for the local Git root; later runs reuse the local binding.
* Project registration, transition, restart recovery, evidence, feedback, and
  review comments remain usable without server capability negotiation.
* Android and builds without `window.codexRunnerApi` show a local-only status
  instead of editable project or queue controls.
* The primary list is filtered by all, queued, active, pending verification,
  attention, and completed. Details appear only for the expanded task.
* A matching pending result exposes bounded local Git diff review and multiple
  line comments. Combined return feedback is stable, file/line sorted, and
  limited to 8,192 characters.
* One open local result must be resolved before another task starts.
* Approval order is mandatory: safe local merge, complete the ordinary source
  todo through `TodoApi.toggleTodo`, then apply the local `approve` transition.
  Never mark the ordinary todo complete before the merge succeeds.
* If the source todo is already completed or was deleted, approval skips the
  ordinary toggle and still closes the local workflow after the merge.
* Remote-mode ordinary completion may be applied optimistically and queued by
  the existing sync client. A disconnected or old server never blocks project
  registration, delegation, execution, review, return, or local approval.
* Return and cancel acknowledge the matching runner outcome. Return keeps the
  branch/worktree and supplies its feedback to the next local attempt.
* Every icon-only button has `title` and `aria-label`; long text and filters must
  not create document-level horizontal overflow.
* The personal plugin dashboard is rendered inside the Codex conversation with
  Todos, Review, and Codex views. It does not imitate native settings, floating
  focus windows, notifications, or file pickers.
* `installCodexPluginBridgeRuntime` is the renderer-side dispatcher for all
  plugin requests. It reuses the current `TodoApi`, so local Markdown, remote
  offline outbox, recurrence materialization, and backup behavior remain
  identical to client actions.
* Runner subscription, success/failure finalization, and lease renewal live in
  that app-level runtime, not in a mounted Codex workspace view. Minimizing the
  client or switching workspaces must not stop an active run's lifecycle.
* Finalization continues from the persisted workflow status after a partial
  failure: `in_progress -> self_checking -> pending_verification`, with each
  already-completed stage skipped on retry. Runner acknowledgement is retried
  independently after the workflow reaches its terminal review state.
* Approval through either the client UI or plugin validates the exact current
  run and confirms phase `accepted` after `runnerApi.accept` before completing
  the ordinary todo.

### 4. Validation Matrix

| Case | Expected behavior |
|------|-------------------|
| No active list | Show the compact list-selection state |
| No desktop runner API | Explain that the workspace is Windows-local; render no editable queue |
| Sync server offline or protocol below 10 | Local project add and delegation still succeed |
| No local project or no criteria | Disable delegation |
| Ordinary completed todo | Exclude it from delegation |
| Todo already in local workflow | Exclude it from delegation |
| Project has no binding | Open one directory picker; cancellation leaves the task queued |
| Local start fails after claim | Block the local task with the error |
| Local process completes | Store evidence locally and stop at pending verification |
| Merge fails | Keep task pending and retain branch/worktree |
| Merge succeeds while remote sync is offline | Queue normal todo completion and complete local workflow |
| Return has comments only | Enable return and include the comment count |
| Combined feedback exceeds 8,192 characters | Explain the limit and disable return |
| Large or binary diff | Show bounded metadata/truncation state |
| Restart during active run | Mark runner failed and allow the matching local task to become blocked |
| Codex host does not render MCP Apps | Typed tools remain callable and return the same structured data |
| Client is minimized | Bridge and runner lifecycle continue in the app-level runtime |
| Plugin approval has no matching accepted local run | Show an error and leave the ordinary todo incomplete |
| Start transition fails after a claim | Block the claimed task and do not launch the runner |
| Finalization retry starts at self-checking | Submit evidence directly; do not repeat begin-self-check |
| Finalization retry starts at pending verification | Acknowledge the runner only |
| Approval is retried after ordinary completion | Skip the ordinary toggle and complete the local workflow |

### 5. Good / Base / Bad

* Good: one pending-verification row becomes the visual focus and all Codex
  workflow state comes from the local runner snapshot.
* Base: zero local tasks keeps project and delegation controls usable without a
  server request.
* Bad: use the remote Todo document as the Codex source of truth, require
  protocol 10 for the desktop button, or complete the source todo before merge.

### 6. Tests Required

* `src/main/codexRunnerStore.test.ts` covers v1 migration, strict local workspace
  normalization, clone isolation, concurrency, and atomic persistence.
* `src/main/codexRunnerController.test.ts` covers local project/delegation
  persistence across restart plus isolated execution, review, and safe merge.
* `src/renderer/src/codexLocalWorkflow.test.ts` proves approval completes only
  after exact local accepted-run confirmation, then safely skips missing or
  already-completed source todos.
* `src/renderer/src/codexPluginBridge.test.ts` covers plugin request forwarding,
  approval order, and fail-closed completion behavior.
* `src/plugin/server.test.ts` covers the dashboard resource and tool metadata
  contract consumed by the Codex conversation UI.
* Full lint, typecheck, Vitest, production build, and isolated sync verification
  remain required. Legacy server coverage must not become a desktop Codex
  prerequisite.

### 7. Wrong vs Correct

Wrong: call `RemoteTodoApi.saveCodexProject` when the user presses Add Project.

Correct: persist the project through `CodexRunnerApi.saveProject` in
`userData/codex-runner.json`.

Wrong: make mobile or another computer appear able to approve a worktree it
cannot access.

Correct: keep execution and review on the Windows device that owns the local
repository, while ordinary todos retain their existing independent sync path.

Wrong: mount lease renewal and process-finalization effects only inside the
Codex workspace component.

Correct: install one app-level bridge runtime so background/minimized execution
continues regardless of the visible workspace.
