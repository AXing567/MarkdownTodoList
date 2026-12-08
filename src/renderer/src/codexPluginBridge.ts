import type {
  CodexPluginBridgeRequest,
  CodexPluginBridgeResponse,
  CodexPluginDashboard,
  CodexPluginSearchResult
} from "../../shared/codexPluginBridge";
import { CODEX_PLUGIN_BRIDGE_PROTOCOL } from "../../shared/codexPluginBridge";
import type {
  CodexLocalTask,
  CodexLocalWorkspace,
  CodexRunnerApi,
  CodexRunnerSnapshot
} from "../../shared/codexRunner";
import type {
  CodexTaskTransition,
  SyncStatus,
  TodoApi,
  TodoItem,
  TodoListDocument
} from "../../shared/todoTypes";
import { createClientId } from "../../shared/syncModel";
import { createRuleReviewDraft } from "./ruleReview";
import {
  acceptCodexRunForApproval,
  completeApprovedCodexTodo,
  requireActiveCodexLocalTask
} from "./codexLocalWorkflow";

const maxSearchMatches = 200;
const leaseDurationMs = 15 * 60_000;
const leaseRenewalIntervalMs = 5 * 60_000;

export function installCodexPluginBridgeRuntime(
  api: TodoApi,
  runnerApi: CodexRunnerApi | undefined
): () => void {
  const bridgeApi = window.codexPluginBridgeApi;
  if (!bridgeApi) return () => undefined;
  let disposed = false;
  let latestRunnerSnapshot: CodexRunnerSnapshot | null = null;
  const finalizingRunIds = new Set<string>();
  let renewalInFlight = false;

  const respond = async (request: CodexPluginBridgeRequest): Promise<void> => {
    let response: CodexPluginBridgeResponse;
    try {
      const result = await handleCodexPluginBridgeRequest(api, runnerApi, request);
      response = { id: request.id, ok: true, result };
    } catch (error) {
      response = { id: request.id, ok: false, error: createBridgeError(error) };
    }
    if (!disposed) bridgeApi.respond(response);
  };

  const onRunnerSnapshot = (snapshot: CodexRunnerSnapshot) => {
    latestRunnerSnapshot = snapshot;
    void finalizeRunnerSnapshot(runnerApi, snapshot, finalizingRunIds)
      .catch(reportBackgroundRuntimeError);
  };

  const unsubscribeBridge = bridgeApi.subscribe((request) => {
    void respond(request);
  });
  const unsubscribeRunner = runnerApi?.subscribe(onRunnerSnapshot);
  if (runnerApi) {
    void runnerApi.getSnapshot().then(onRunnerSnapshot).catch(reportBackgroundRuntimeError);
  }
  const renewalTimer = window.setInterval(() => {
    if (!runnerApi || !latestRunnerSnapshot || renewalInFlight) return;
    renewalInFlight = true;
    void renewRunnerLease(runnerApi, latestRunnerSnapshot)
      .then((snapshot) => {
        if (snapshot) latestRunnerSnapshot = snapshot;
      })
      .catch(reportBackgroundRuntimeError)
      .finally(() => {
        renewalInFlight = false;
      });
  }, leaseRenewalIntervalMs);

  return () => {
    disposed = true;
    window.clearInterval(renewalTimer);
    unsubscribeBridge();
    unsubscribeRunner?.();
  };
}

export async function handleCodexPluginBridgeRequest(
  api: TodoApi,
  runnerApi: CodexRunnerApi | undefined,
  request: CodexPluginBridgeRequest
) {
  switch (request.method) {
    case "dashboard.get":
      return buildDashboard(api, runnerApi, request.payload);
    case "todo.search":
      return searchTodos(api, request.payload);
    case "list.create": {
      const document = await api.createTodoList(request.payload);
      return buildDashboard(api, runnerApi, { listId: document.id });
    }
    case "list.rename": {
      const document = await api.renameTodoList(request.payload);
      return buildDashboard(api, runnerApi, { listId: document.id });
    }
    case "list.remove":
      await api.removeTodoList(request.payload.listId);
      return buildDashboard(api, runnerApi, {});
    case "todo.add":
      await api.addTodo(request.payload);
      return buildDashboard(api, runnerApi, { listId: request.payload.listId });
    case "todo.toggle":
      await api.toggleTodo(request.payload);
      return buildDashboard(api, runnerApi, { listId: request.payload.listId });
    case "todo.update":
      await api.updateTodo(request.payload);
      return buildDashboard(api, runnerApi, { listId: request.payload.listId });
    case "todo.delete":
      await api.deleteTodo(request.payload);
      return buildDashboard(api, runnerApi, { listId: request.payload.listId });
    case "todo.reorder":
      await api.reorderTodo(request.payload);
      return buildDashboard(api, runnerApi, { listId: request.payload.listId });
    case "todo.move":
      await api.moveTodo(request.payload);
      return buildDashboard(api, runnerApi, { listId: request.payload.listId });
    case "review.save":
      await api.saveReview(request.payload);
      return buildDashboard(api, runnerApi, { listId: request.payload.listId });
    case "rule-review.preview": {
      const documents = await readAllDocuments(api);
      return createRuleReviewDraft(documents, request.payload.date);
    }
    case "rule-review.save":
      await api.saveRuleReview(request.payload);
      return buildDashboard(api, runnerApi, {});
    case "sync.retry":
      if (!api.retrySync) throw new Error("当前模式不需要手动同步。");
      await api.retrySync();
      return buildDashboard(api, runnerApi, {});
    case "backup.download":
      if (!api.downloadBackup) throw new Error("当前模式没有云端备份。");
      return api.downloadBackup(request.payload.backupId);
    case "backup.restore":
      if (!api.restoreBackup) throw new Error("当前模式没有云端备份。");
      await api.restoreBackup(request.payload.backupId);
      return buildDashboard(api, runnerApi, { includeBackups: true });
    case "codex.project.save":
      requireRunnerApi(runnerApi);
      await runnerApi.saveProject(request.payload);
      return buildDashboard(api, runnerApi, { listId: request.payload.listId });
    case "codex.project.select":
      requireRunnerApi(runnerApi);
      await runnerApi.selectProject(request.payload.projectId);
      return buildDashboard(api, runnerApi, {});
    case "codex.task.delegate":
      requireRunnerApi(runnerApi);
      await delegateCodexTask(api, runnerApi, request.payload);
      return buildDashboard(api, runnerApi, { listId: request.payload.listId });
    case "codex.run.next":
      requireRunnerApi(runnerApi);
      await startNextCodexTask(api, runnerApi, request.payload.listId);
      return buildDashboard(api, runnerApi, { listId: request.payload.listId });
    case "codex.run.stop":
      requireRunnerApi(runnerApi);
      await runnerApi.stop(request.payload.runId);
      return buildDashboard(api, runnerApi, {});
    case "codex.task.action":
      requireRunnerApi(runnerApi);
      await applyCodexTaskAction(api, runnerApi, request.payload);
      return buildDashboard(api, runnerApi, { listId: request.payload.listId });
    case "codex.review.get":
      requireRunnerApi(runnerApi);
      return runnerApi.getReview(request.payload.runId);
    case "codex.review.comment.add":
      requireRunnerApi(runnerApi);
      await runnerApi.addReviewComment(request.payload);
      return runnerApi.getReview(request.payload.runId);
    case "codex.review.comment.remove":
      requireRunnerApi(runnerApi);
      await runnerApi.removeReviewComment(request.payload);
      return runnerApi.getReview(request.payload.runId);
  }
}

async function buildDashboard(
  api: TodoApi,
  runnerApi: CodexRunnerApi | undefined,
  request: { listId?: string; includeBackups?: boolean }
): Promise<CodexPluginDashboard> {
  const lists = await api.listTodoLists();
  const selectedListId = request.listId && lists.some((list) => list.id === request.listId)
    ? request.listId
    : lists[0]?.id ?? null;
  const [document, ruleReviews, codex] = await Promise.all([
    selectedListId ? api.readTodoList(selectedListId) : Promise.resolve(null),
    api.listRuleReviews(),
    runnerApi?.getSnapshot() ?? Promise.resolve(null)
  ]);
  const result: CodexPluginDashboard = {
    protocolVersion: CODEX_PLUGIN_BRIDGE_PROTOCOL,
    lists,
    selectedListId,
    document,
    ruleReviews,
    syncStatus: api.getSyncStatus?.() ?? createLocalSyncStatus(),
    codex
  };
  if (request.includeBackups) {
    const [backups, backupPolicy] = await Promise.all([
      api.listBackups?.() ?? Promise.resolve([]),
      api.getBackupPolicy?.() ?? Promise.resolve(null)
    ]);
    result.backups = backups;
    result.backupPolicy = backupPolicy;
  }
  return result;
}

async function searchTodos(
  api: TodoApi,
  request: { query: string; listId?: string; scope?: "list" | "all"; includeCompleted?: boolean }
): Promise<CodexPluginSearchResult> {
  const query = request.query.trim().toLocaleLowerCase();
  if (!query) return { query: "", matches: [] };
  const summaries = await api.listTodoLists();
  const selected = request.scope === "all"
    ? summaries
    : summaries.filter((list) => list.id === (request.listId ?? summaries[0]?.id));
  const documents = await Promise.all(selected.map((list) => api.readTodoList(list.id)));
  const matches = documents.flatMap((document) => document.todos
    .filter((todo) => (request.includeCompleted || !todo.completed) &&
      todo.text.toLocaleLowerCase().includes(query))
    .map((todo) => ({ listId: document.id, listName: document.name, todo })))
    .slice(0, maxSearchMatches);
  return { query: request.query.trim(), matches };
}

async function readAllDocuments(api: TodoApi): Promise<TodoListDocument[]> {
  const summaries = await api.listTodoLists();
  return Promise.all(summaries.map((summary) => api.readTodoList(summary.id)));
}

async function delegateCodexTask(
  api: TodoApi,
  runnerApi: CodexRunnerApi,
  request: { listId: string; todoId: string; projectId: string; acceptanceCriteria: string[] }
): Promise<void> {
  const document = await api.readTodoList(request.listId);
  const todo = document.todos.find((item) => item.id === request.todoId);
  if (!todo || todo.completed) throw new Error("只能委派尚未完成的待办。");
  const criteria = request.acceptanceCriteria.map((item) => item.trim()).filter(Boolean);
  if (criteria.length === 0) throw new Error("请至少填写一条验收标准。");
  await transitionLocalTask(runnerApi, request.listId, todo, {
    action: "delegate",
    idempotencyKey: createClientId("codex-plugin-delegate"),
    expectedRevision: 0,
    at: new Date().toISOString(),
    taskId: createClientId("codex-task"),
    projectId: request.projectId,
    acceptanceCriteria: criteria
  });
}

async function startNextCodexTask(
  api: TodoApi,
  runnerApi: CodexRunnerApi,
  listId: string
): Promise<void> {
  const [document, initialSnapshot] = await Promise.all([
    api.readTodoList(listId),
    runnerApi.getSnapshot()
  ]);
  const workspace = requireWorkspace(initialSnapshot, listId);
  const queuedTodo = workspace.tasks
    .filter((todo) => todo.codex.status === "queued")
    .sort(compareCodexTasks)[0];
  if (!queuedTodo) throw new Error("Codex 队列中暂无待处理任务。");
  const project = workspace.projects.find((item) => item.id === queuedTodo.codex.projectId);
  if (!project) throw new Error("Codex 项目不存在。");
  let snapshot = initialSnapshot;
  if (!snapshot.bindings.some((binding) => binding.projectId === project.id)) {
    snapshot = await runnerApi.selectProject(project.id);
    if (!snapshot.bindings.some((binding) => binding.projectId === project.id)) {
      throw new Error("已取消选择项目目录。");
    }
  }
  const source = document.todos.find((todo) => todo.id === queuedTodo.id) ?? queuedTodo;
  const now = new Date();
  const suffix = createClientId("plugin-run");
  let currentWorkspace = await transitionLocalTask(runnerApi, listId, source, {
    action: "claim",
    idempotencyKey: createClientId("codex-plugin-claim"),
    expectedRevision: queuedTodo.codex.revision,
    at: now.toISOString(),
    runId: suffix,
    leaseId: `${suffix}-lease`,
    owner: "todo-codex-plugin",
    leaseExpiresAt: new Date(now.getTime() + leaseDurationMs).toISOString()
  });
  let claimedTodo = requireActiveCodexLocalTask(
    currentWorkspace.tasks.find((todo) => todo.id === queuedTodo.id),
    "Codex 任务领取结果无效。"
  );
  try {
    currentWorkspace = await transitionLocalTask(runnerApi, listId, claimedTodo, {
      action: "start",
      idempotencyKey: createClientId("codex-plugin-start"),
      expectedRevision: claimedTodo.codex.revision,
      at: new Date().toISOString(),
      runId: claimedTodo.codex.currentRunId,
      leaseId: claimedTodo.codex.lease.id
    });
    claimedTodo = requireActiveCodexLocalTask(
      currentWorkspace.tasks.find((todo) => todo.id === queuedTodo.id),
      "Codex 任务启动结果无效。"
    );
    const previousFeedback = currentWorkspace.runs
      .filter((run) => run.taskId === claimedTodo.codex.taskId && run.status === "returned")
      .sort((left, right) => right.attempt - left.attempt)[0]?.userFeedback;
    await runnerApi.start({
      listId,
      todoId: claimedTodo.id,
      taskId: claimedTodo.codex.taskId,
      projectId: project.id,
      projectName: project.name,
      runId: claimedTodo.codex.currentRunId,
      text: claimedTodo.text,
      acceptanceCriteria: claimedTodo.codex.acceptanceCriteria,
      workflowRevision: claimedTodo.codex.revision,
      leaseId: claimedTodo.codex.lease.id,
      leaseExpiresAt: claimedTodo.codex.lease.expiresAt,
      ...(previousFeedback ? { previousFeedback } : {})
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "本地 Codex 无法启动";
    try {
      await transitionLocalTask(runnerApi, listId, claimedTodo, {
        action: "block",
        idempotencyKey: createClientId("codex-plugin-start-failed"),
        expectedRevision: claimedTodo.codex.revision,
        at: new Date().toISOString(),
        runId: claimedTodo.codex.currentRunId,
        leaseId: claimedTodo.codex.lease.id,
        reason: message
      });
    } catch (transitionError) {
      const transitionMessage = transitionError instanceof Error
        ? transitionError.message
        : "任务状态更新失败";
      throw new Error(`${message}；${transitionMessage}`, { cause: transitionError });
    }
    throw error;
  }
}

async function applyCodexTaskAction(
  api: TodoApi,
  runnerApi: CodexRunnerApi,
  request: {
    listId: string;
    todoId: string;
    action: "approve" | "return" | "requeue" | "cancel";
    feedback?: string;
  }
): Promise<void> {
  const [document, snapshot] = await Promise.all([
    api.readTodoList(request.listId),
    runnerApi.getSnapshot()
  ]);
  const workspace = requireWorkspace(snapshot, request.listId);
  const todo = workspace.tasks.find((item) => item.id === request.todoId);
  if (!todo) throw new Error("本地 Codex 任务不存在。");
  const workflow = todo.codex;
  const run = snapshot.run?.runId === workflow.currentRunId ? snapshot.run : null;
  const at = new Date().toISOString();
  let transition: CodexTaskTransition;
  if (request.action === "approve") {
    if (!workflow.currentRunId) throw new Error("Codex 运行记录不存在。");
    await acceptCodexRunForApproval(runnerApi, run, workflow.currentRunId);
    await completeApprovedCodexTodo(api, document, todo.id, at);
    transition = {
      action: "approve",
      idempotencyKey: createClientId("codex-plugin-approve"),
      expectedRevision: workflow.revision,
      at,
      runId: workflow.currentRunId
    };
  } else if (request.action === "return") {
    const feedback = request.feedback?.trim() ?? "";
    if (!workflow.currentRunId || !feedback) throw new Error("退回任务时请填写反馈。");
    transition = {
      action: "return",
      idempotencyKey: createClientId("codex-plugin-return"),
      expectedRevision: workflow.revision,
      at,
      runId: workflow.currentRunId,
      feedback
    };
  } else {
    transition = {
      action: request.action,
      idempotencyKey: createClientId(`codex-plugin-${request.action}`),
      expectedRevision: workflow.revision,
      at
    };
    if (request.action === "cancel" && run && isActiveRunnerPhase(run.phase)) {
      await runnerApi.stop(run.runId);
    }
  }
  await transitionLocalTask(runnerApi, request.listId, todo, transition);
  if (run && (request.action === "return" || request.action === "cancel")) {
    await runnerApi.acknowledgeOutcome({
      runId: run.runId,
      outcome: request.action === "return" ? "returned" : "cancelled"
    });
  }
}

export async function finalizeRunnerSnapshot(
  runnerApi: CodexRunnerApi | undefined,
  snapshot: CodexRunnerSnapshot,
  finalizingRunIds: Set<string>
): Promise<void> {
  const run = snapshot.run;
  if (!runnerApi || !run || (run.phase !== "succeeded" && run.phase !== "failed")) return;
  if (finalizingRunIds.has(run.runId)) return;
  const workspace = snapshot.workspaces.find((item) => item.listId === run.listId);
  const todo = workspace?.tasks.find((item) => item.id === run.todoId);
  if (!todo?.codex.currentRunId || todo.codex.currentRunId !== run.runId) return;
  finalizingRunIds.add(run.runId);
  try {
    if (run.phase === "failed") {
      if (todo.codex.status !== "blocked") {
        if (
          todo.codex.status !== "claimed" && todo.codex.status !== "in_progress" &&
          todo.codex.status !== "self_checking"
        ) return;
        const activeTodo = requireActiveCodexLocalTask(todo, "Codex 任务租约不存在。");
        await transitionLocalTask(runnerApi, run.listId, activeTodo, {
          action: "block",
          idempotencyKey: createClientId("codex-local-block"),
          expectedRevision: activeTodo.codex.revision,
          at: new Date().toISOString(),
          runId: activeTodo.codex.currentRunId,
          leaseId: activeTodo.codex.lease.id,
          reason: run.error ?? "本地 Codex 执行失败"
        });
      }
      await runnerApi.acknowledgeOutcome({
        runId: run.runId,
        outcome: "blocked",
        message: "Codex 执行失败，任务已标记为受阻"
      });
      return;
    }
    if (!run.result) throw new Error("Codex 核验结果不存在。");
    let checkingTodo = todo;
    if (checkingTodo.codex.status === "in_progress") {
      const activeTodo = requireActiveCodexLocalTask(
        checkingTodo,
        "Codex 任务租约不存在。"
      );
      const checkingWorkspace = await transitionLocalTask(runnerApi, run.listId, activeTodo, {
        action: "begin_self_check",
        idempotencyKey: createClientId("codex-local-check"),
        expectedRevision: activeTodo.codex.revision,
        at: new Date().toISOString(),
        runId: activeTodo.codex.currentRunId,
        leaseId: activeTodo.codex.lease.id
      });
      const nextTodo = checkingWorkspace.tasks.find((item) => item.id === checkingTodo.id);
      if (!nextTodo) throw new Error("Codex 自检状态无效。");
      checkingTodo = nextTodo;
    }
    if (checkingTodo.codex.status === "self_checking") {
      const activeTodo = requireActiveCodexLocalTask(checkingTodo, "Codex 自检状态无效。");
      await transitionLocalTask(runnerApi, run.listId, activeTodo, {
        action: "submit_for_verification",
        idempotencyKey: createClientId("codex-local-submit"),
        expectedRevision: activeTodo.codex.revision,
        at: new Date().toISOString(),
        runId: activeTodo.codex.currentRunId,
        leaseId: activeTodo.codex.lease.id,
        evidence: run.result
      });
    } else if (checkingTodo.codex.status !== "pending_verification") {
      return;
    }
    await runnerApi.acknowledgeOutcome({
      runId: run.runId,
      outcome: "awaiting_verification"
    });
  } finally {
    finalizingRunIds.delete(run.runId);
  }
}

export async function renewRunnerLease(
  runnerApi: CodexRunnerApi,
  snapshot: CodexRunnerSnapshot
): Promise<CodexRunnerSnapshot | null> {
  const run = snapshot.run;
  if (!run || !isActiveRunnerPhase(run.phase)) return null;
  const workspace = snapshot.workspaces.find((item) => item.listId === run.listId);
  const todo = workspace?.tasks.find((item) => item.id === run.todoId);
  if (!todo?.codex.currentRunId || !todo.codex.lease) return null;
  if (
    run.workflowRevision !== todo.codex.revision ||
    run.leaseId !== todo.codex.lease.id ||
    run.leaseExpiresAt !== todo.codex.lease.expiresAt
  ) {
    return runnerApi.updateWorkflow({
      runId: todo.codex.currentRunId,
      workflowRevision: todo.codex.revision,
      leaseId: todo.codex.lease.id,
      leaseExpiresAt: todo.codex.lease.expiresAt
    });
  }
  const at = new Date();
  const nextWorkspace = await transitionLocalTask(runnerApi, run.listId, todo, {
    action: "renew_lease",
    idempotencyKey: createClientId("codex-local-renew"),
    expectedRevision: todo.codex.revision,
    at: at.toISOString(),
    runId: todo.codex.currentRunId,
    leaseId: todo.codex.lease.id,
    leaseExpiresAt: new Date(at.getTime() + leaseDurationMs).toISOString()
  });
  const updatedTodo = nextWorkspace.tasks.find((item) => item.id === todo.id);
  if (!updatedTodo?.codex.currentRunId || !updatedTodo.codex.lease) return null;
  return runnerApi.updateWorkflow({
    runId: updatedTodo.codex.currentRunId,
    workflowRevision: updatedTodo.codex.revision,
    leaseId: updatedTodo.codex.lease.id,
    leaseExpiresAt: updatedTodo.codex.lease.expiresAt
  });
}

async function transitionLocalTask(
  runnerApi: CodexRunnerApi,
  listId: string,
  todo: TodoItem,
  transition: CodexTaskTransition
): Promise<CodexLocalWorkspace> {
  const snapshot = await runnerApi.transitionTask({
    listId,
    source: {
      id: todo.id,
      priority: todo.priority,
      text: todo.text,
      completed: todo.completed,
      ...(todo.createdAt ? { createdAt: todo.createdAt } : {}),
      ...(todo.updatedAt ? { updatedAt: todo.updatedAt } : {})
    },
    transition
  });
  return requireWorkspace(snapshot, listId);
}

function requireWorkspace(snapshot: CodexRunnerSnapshot, listId: string): CodexLocalWorkspace {
  const workspace = snapshot.workspaces.find((item) => item.listId === listId);
  if (!workspace) throw new Error("本地 Codex 工作区不存在。");
  return workspace;
}

function requireRunnerApi(value: CodexRunnerApi | undefined): asserts value is CodexRunnerApi {
  if (!value) throw new Error("Codex Runner 仅在 Windows 客户端中可用。");
}

function compareCodexTasks(left: CodexLocalTask, right: CodexLocalTask): number {
  const priority = { P0: 0, P1: 1, P2: 2 } as const;
  return priority[left.priority] - priority[right.priority] ||
    (left.codex.updatedAt ?? "").localeCompare(right.codex.updatedAt ?? "");
}

function isActiveRunnerPhase(phase: string): boolean {
  return phase === "preparing" || phase === "running" || phase === "stopping";
}

function createLocalSyncStatus(): SyncStatus {
  return {
    mode: "local",
    connected: true,
    pendingOperations: 0,
    message: "本地模式"
  };
}

function createBridgeError(error: unknown): { code: string; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  try {
    const payload = JSON.parse(message) as { code?: unknown; message?: unknown };
    if (typeof payload.code === "string" && typeof payload.message === "string") {
      return { code: payload.code, message: payload.message };
    }
  } catch {
    // Plain application errors are returned as-is.
  }
  return { code: "PLUGIN_ACTION_FAILED", message };
}

function reportBackgroundRuntimeError(error: unknown): void {
  console.warn("[Markdown TodoList Codex runtime]", createBridgeError(error).message);
}
