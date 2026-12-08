import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleDot,
  Clock3,
  Copy,
  FolderGit2,
  GitBranch,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import type {
  CodexLocalWorkspace,
  CodexReviewComment,
  CodexRunnerSnapshot
} from "../../shared/codexRunner";
import type {
  CodexProject,
  CodexTaskStatus,
  CodexTaskTransition,
  TodoApi,
  TodoItem,
  TodoListDocument
} from "../../shared/todoTypes";
import { CODEX_REVIEW_FEEDBACK_MAX_LENGTH } from "../../shared/codexWorkflow";
import { createClientId } from "../../shared/syncModel";
import { CodexDiffReview } from "./CodexDiffReview";
import {
  acceptCodexRunForApproval,
  completeApprovedCodexTodo,
  requireActiveCodexLocalTask
} from "./codexLocalWorkflow";
import { buildCodexReviewFeedback } from "./codexReviewFeedback";

type CodexWorkspaceProps = {
  api: TodoApi;
  document: TodoListDocument | null;
  onDocumentChange: (document: TodoListDocument) => void;
  onSuccess: (message: string) => void;
  onError: (error: unknown) => void;
};

type CodexFilter = "all" | "queued" | "active" | "review" | "attention" | "done";

const filterLabels: Record<CodexFilter, string> = {
  all: "全部",
  queued: "待处理",
  active: "执行中",
  review: "待核验",
  attention: "需处理",
  done: "已完成"
};

const statusLabels: Record<CodexTaskStatus, string> = {
  queued: "待 Codex 处理",
  claimed: "已领取",
  in_progress: "执行中",
  self_checking: "自检中",
  pending_verification: "待你核验",
  blocked: "受阻",
  returned: "已退回",
  completed: "已完成",
  cancelled: "已取消"
};

export function CodexWorkspace({
  api,
  document,
  onDocumentChange,
  onSuccess,
  onError
}: CodexWorkspaceProps): ReactElement {
  const [filter, setFilter] = useState<CodexFilter>("all");
  const [selectedTodoId, setSelectedTodoId] = useState<string | null>(null);
  const [projectName, setProjectName] = useState("");
  const [repository, setRepository] = useState("");
  const [delegateTodoId, setDelegateTodoId] = useState("");
  const [delegateProjectId, setDelegateProjectId] = useState("");
  const [criteria, setCriteria] = useState("");
  const [feedbackByTodoId, setFeedbackByTodoId] = useState<Record<string, string>>({});
  const [reviewCommentsByRunId, setReviewCommentsByRunId] = useState<
    Record<string, CodexReviewComment[]>
  >({});
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [runnerSnapshot, setRunnerSnapshot] = useState<CodexRunnerSnapshot | null>(null);
  const runnerApi = window.codexRunnerApi;
  const localWorkspace = runnerSnapshot?.workspaces.find(
    (workspace) => workspace.listId === document?.id
  );
  const projects = localWorkspace?.projects ?? [];
  const runs = localWorkspace?.runs ?? [];
  const localTaskIds = new Set(localWorkspace?.tasks.map((todo) => todo.id) ?? []);
  const eligibleTodos = (document?.todos ?? []).filter(
    (todo) => !todo.completed && !localTaskIds.has(todo.id)
  );
  const codexTodos = useMemo(
    () => (localWorkspace?.tasks ?? []).map((task) => {
      const source = document?.todos.find((todo) => todo.id === task.id);
      return source ? { ...task, text: source.text, priority: source.priority } : task;
    }),
    [document, localWorkspace]
  );
  const visibleTodos = useMemo(
    () => codexTodos.filter((todo) => matchesFilter(todo.codex.status, filter)),
    [codexTodos, filter]
  );
  const selectedTodo = codexTodos.find((todo) => todo.id === selectedTodoId) ?? null;
  const feedback = selectedTodoId ? feedbackByTodoId[selectedTodoId] ?? "" : "";
  const selectedRuns = selectedTodo
    ? runs
        .filter((run) => run.taskId === selectedTodo.codex.taskId)
        .sort((left, right) => right.attempt - left.attempt)
    : [];
  const latestRun = selectedRuns[0];
  const currentRunId = selectedTodo?.codex.currentRunId ?? null;
  const queuedTodos = useMemo(
    () => codexTodos
      .filter((todo) => todo.codex.status === "queued")
      .sort(compareCodexTodos),
    [codexTodos]
  );
  const localRun = runnerSnapshot?.run ?? null;
  const requiresLocalRunnerApproval = latestRun?.agent === "todo-desktop-runner";
  const matchingLocalApproval = Boolean(
    runnerApi && localRun && latestRun &&
    localRun.runId === latestRun.id &&
    (localRun.phase === "awaiting_verification" || localRun.phase === "accepted")
  );
  const matchingLocalReview = Boolean(
    runnerApi && localRun && latestRun && currentRunId &&
    localRun.runId === currentRunId && latestRun.id === currentRunId &&
    localRun.phase === "awaiting_verification"
  );
  const reviewComments = currentRunId
    ? reviewCommentsByRunId[currentRunId] ?? (
        localRun?.runId === currentRunId ? localRun.reviewComments ?? [] : []
      )
    : [];
  const returnFeedback = useMemo(
    () => buildCodexReviewFeedback(feedback, reviewComments),
    [feedback, reviewComments]
  );
  const returnFeedbackTooLong = returnFeedback.length > CODEX_REVIEW_FEEDBACK_MAX_LENGTH;
  const runnerIsActive =
    localRun?.phase === "preparing" ||
    localRun?.phase === "running" ||
    localRun?.phase === "stopping";
  const runnerHasOpenResult = Boolean(
    localRun &&
    localRun.phase !== "accepted" &&
    localRun.phase !== "blocked" &&
    localRun.phase !== "returned" &&
    localRun.phase !== "cancelled"
  );

  const handleReviewCommentsChange = useCallback(
    (runId: string, comments: CodexReviewComment[]) => {
      setReviewCommentsByRunId((current) => ({ ...current, [runId]: comments }));
    },
    []
  );

  useEffect(() => {
    if (!runnerApi) return;
    let disposed = false;
    void runnerApi.getSnapshot().then((snapshot) => {
      if (!disposed) setRunnerSnapshot(snapshot);
    }).catch(onError);
    const unsubscribe = runnerApi.subscribe((snapshot) => setRunnerSnapshot(snapshot));
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [runnerApi, onError]);

  async function saveProject(): Promise<void> {
    if (!document || !runnerApi || !projectName.trim()) return;
    const timestamp = new Date().toISOString();
    const project: CodexProject = {
      id: createClientId("codex-project"),
      name: projectName.trim(),
      createdAt: timestamp,
      updatedAt: timestamp
    };
    if (repository.trim()) project.repository = repository.trim();
    await runMutation("project", async () => {
      const next = await runnerApi.saveProject({ listId: document.id, project });
      setRunnerSnapshot(next);
      setProjectName("");
      setRepository("");
      if (!delegateProjectId) setDelegateProjectId(project.id);
      onSuccess("Codex 项目已添加");
    });
  }

  async function delegateTodo(): Promise<void> {
    if (!document || !delegateTodoId || !delegateProjectId) return;
    const acceptanceCriteria = criteria
      .split("\n")
      .map((item) => item.trim())
      .filter(Boolean);
    if (acceptanceCriteria.length === 0) return;
    const todo = document.todos.find((item) => item.id === delegateTodoId);
    if (!todo) return;
    await runMutation("delegate", async () => {
      const next = await transition(todo, {
        action: "delegate",
        idempotencyKey: createClientId("codex-delegate"),
        expectedRevision: 0,
        at: new Date().toISOString(),
        taskId: createClientId("codex-task"),
        projectId: delegateProjectId,
        acceptanceCriteria
      });
      setSelectedTodoId(next.tasks.find((item) => item.id === todo.id)?.id ?? null);
      setDelegateTodoId("");
      setCriteria("");
      onSuccess("待办已交给 Codex 队列");
    });
  }

  async function runNextTodo(): Promise<void> {
    if (!document || !runnerApi || runnerIsActive) return;
    const queuedTodo = queuedTodos[0];
    if (!queuedTodo) {
      onSuccess("Codex 队列中暂无待处理任务");
      return;
    }
    const previousReturnedRun = runs
      .filter((run) => run.taskId === queuedTodo.codex.taskId && run.status === "returned")
      .sort((left, right) => right.attempt - left.attempt)[0];
    const project = projects.find((item) => item.id === queuedTodo.codex.projectId);
    if (!project) throw new Error("Codex 项目不存在");
    const binding = runnerSnapshot?.bindings.find((item) => item.projectId === project.id);
    if (!binding) {
      const snapshot = await runnerApi.selectProject(project.id);
      setRunnerSnapshot(snapshot);
      if (!snapshot.bindings.some((item) => item.projectId === project.id)) {
        onSuccess("已取消选择项目目录");
        return;
      }
    }
    await runMutation("run-next", async () => {
      const now = new Date();
      const requestId = createClientId("codex-local-claim");
      const suffix = await createStableRunnerSuffix(requestId);
      let claimed = await transition(queuedTodo, {
        action: "claim",
        idempotencyKey: requestId,
        expectedRevision: queuedTodo.codex.revision,
        at: now.toISOString(),
        runId: `local-run-${suffix}`,
        leaseId: `local-lease-${suffix}`,
        owner: "todo-desktop-runner",
        leaseExpiresAt: new Date(now.getTime() + 15 * 60_000).toISOString()
      });
      let claimedTodo = requireActiveCodexLocalTask(
        claimed.tasks.find((item) => item.id === queuedTodo.id),
        "Codex 任务领取结果无效"
      );
      try {
        claimed = await transition(claimedTodo, {
          action: "start",
          idempotencyKey: createClientId("codex-local-start"),
          expectedRevision: claimedTodo.codex.revision,
          at: new Date().toISOString(),
          runId: claimedTodo.codex.currentRunId,
          leaseId: claimedTodo.codex.lease.id
        });
        claimedTodo = requireActiveCodexLocalTask(
          claimed.tasks.find((item) => item.id === queuedTodo.id),
          "Codex 任务启动结果无效"
        );
        await runnerApi.start({
          listId: document.id,
          todoId: claimedTodo.id,
          taskId: claimedTodo.codex.taskId,
          projectId: claimedTodo.codex.projectId,
          projectName: project.name,
          runId: claimedTodo.codex.currentRunId,
          text: claimedTodo.text,
          acceptanceCriteria: claimedTodo.codex.acceptanceCriteria,
          workflowRevision: claimedTodo.codex.revision,
          leaseId: claimedTodo.codex.lease.id,
          leaseExpiresAt: claimedTodo.codex.lease.expiresAt,
          ...(previousReturnedRun?.userFeedback
            ? { previousFeedback: previousReturnedRun.userFeedback }
            : {})
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "本地 Codex 无法启动";
        try {
          await transition(claimedTodo, {
            action: "block",
            idempotencyKey: createClientId("codex-local-start-failed"),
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
      setSelectedTodoId(claimedTodo.id);
      onSuccess("Codex 已开始处理下一项任务");
    });
  }

  async function stopLocalRun(): Promise<void> {
    if (!runnerApi || !localRun || !document) return;
    await runMutation("stop-runner", async () => {
      await runnerApi.stop(localRun.runId);
      const todo = codexTodos.find((item) => item.id === localRun.todoId);
      if (todo?.codex && todo.codex.status !== "completed" && todo.codex.status !== "cancelled") {
        await transition(todo, {
          action: "cancel",
          idempotencyKey: createClientId("codex-local-cancel"),
          expectedRevision: todo.codex.revision,
          at: new Date().toISOString()
        });
      }
      await runnerApi.acknowledgeOutcome({
        runId: localRun.runId,
        outcome: "cancelled"
      });
      onSuccess("Codex 任务已停止并取消");
    });
  }

  async function transition(
    todo: TodoItem & { codex?: NonNullable<TodoItem["codex"]> },
    value: CodexTaskTransition
  ): Promise<CodexLocalWorkspace> {
    if (!document || !runnerApi) throw new Error("本地 Codex 工作区不可用");
    const snapshot = await runnerApi.transitionTask({
      listId: document.id,
      source: {
        id: todo.id,
        priority: todo.priority,
        text: todo.text,
        completed: todo.completed,
        ...(todo.createdAt ? { createdAt: todo.createdAt } : {}),
        ...(todo.updatedAt ? { updatedAt: todo.updatedAt } : {})
      },
      transition: value
    });
    setRunnerSnapshot(snapshot);
    const workspace = snapshot.workspaces.find((item) => item.listId === document.id);
    if (!workspace) throw new Error("本地 Codex 工作区不存在");
    return workspace;
  }

  async function runSelectedTransition(action: "approve" | "return" | "requeue" | "cancel") {
    if (!selectedTodo) return;
    if (action === "approve" && requiresLocalRunnerApproval && !matchingLocalApproval) {
      onError(new Error("请回到执行此任务的电脑批准，代码需要先在本机安全合并。"));
      return;
    }
    const workflow = selectedTodo.codex;
    const at = new Date().toISOString();
    const idempotencyKey = createClientId(`codex-${action}`);
    let value: CodexTaskTransition;
    if (action === "approve") {
      if (!workflow.currentRunId) return;
      value = {
        action,
        idempotencyKey,
        expectedRevision: workflow.revision,
        at,
        runId: workflow.currentRunId
      };
    } else if (action === "return") {
      if (!workflow.currentRunId || !returnFeedback || returnFeedbackTooLong) return;
      value = {
        action,
        idempotencyKey,
        expectedRevision: workflow.revision,
        at,
        runId: workflow.currentRunId,
        feedback: returnFeedback
      };
    } else {
      value = {
        action,
        idempotencyKey,
        expectedRevision: workflow.revision,
        at
      };
    }
    await runMutation(`${action}-${selectedTodo.id}`, async () => {
      const acceptedRun = localRun;
      if (action === "approve" && runnerApi && workflow.currentRunId) {
        const acceptedSnapshot = await acceptCodexRunForApproval(
          runnerApi,
          acceptedRun,
          workflow.currentRunId
        );
        setRunnerSnapshot(acceptedSnapshot);
      }
      if (
        action === "cancel" && runnerApi && acceptedRun &&
        acceptedRun.runId === workflow.currentRunId && runnerIsActive
      ) {
        await runnerApi.stop(acceptedRun.runId);
      }
      if (action === "approve" && document) {
        const nextDocument = await completeApprovedCodexTodo(
          api,
          document,
          selectedTodo.id,
          at
        );
        if (nextDocument !== document) onDocumentChange(nextDocument);
      }
      await transition(selectedTodo, value);
      if (
        runnerApi && acceptedRun && acceptedRun.runId === workflow.currentRunId &&
        (action === "return" || action === "cancel")
      ) {
        await runnerApi.acknowledgeOutcome({
          runId: acceptedRun.runId,
          outcome: action === "return" ? "returned" : "cancelled"
        });
      }
      if (action === "return") {
        setFeedbackByTodoId((current) => ({ ...current, [selectedTodo.id]: "" }));
        if (workflow.currentRunId) {
          setReviewCommentsByRunId((current) => {
            const next = { ...current };
            delete next[workflow.currentRunId as string];
            return next;
          });
        }
      }
      onSuccess(
        action === "approve"
          ? "任务已通过核验"
          : action === "return"
            ? "任务已退回 Codex"
            : action === "requeue"
              ? "任务已重新排队"
              : "Codex 任务已取消"
      );
    });
  }

  async function runMutation(key: string, operation: () => Promise<void>): Promise<void> {
    if (busyAction) return;
    setBusyAction(key);
    try {
      await operation();
    } catch (error) {
      onError(error);
    } finally {
      setBusyAction(null);
    }
  }

  if (!runnerApi) {
    return (
      <section className="codex-workspace empty-codex-workspace">
        <Bot size={38} />
        <h3>Codex 工作区仅保存在 Windows 本机</h3>
      </section>
    );
  }

  if (!document) {
    return (
      <section className="codex-workspace empty-codex-workspace">
        <Bot size={38} />
        <h3>请选择一个 TodoList</h3>
      </section>
    );
  }

  return (
    <section className="codex-workspace">
      {runnerApi ? (
        <div className={`codex-runner-band${runnerIsActive ? " active" : ""}`}>
          <div className="codex-runner-copy">
            <span className="codex-runner-icon">
              {runnerIsActive ? <Loader2 className="spin" size={18} /> : <Bot size={18} />}
            </span>
            <div>
              <strong>
                {runnerIsActive && localRun
                  ? `正在处理：${localRun.text}`
                  : localRun?.phase === "awaiting_verification"
                    ? "Codex 已完成，等待你的核验"
                    : queuedTodos.length
                      ? `${queuedTodos.length} 项等待 Codex`
                      : "Codex 队列已清空"}
              </strong>
              <span>{localRun?.message ?? "一次运行一项，完成后停下来等你确认"}</span>
            </div>
          </div>
          <div className="codex-runner-actions">
            {localRun?.workspacePath ? (
              <button
                className="secondary"
                type="button"
                title="打开 Codex 工作区"
                onClick={() => void runnerApi.revealWorkspace(localRun.runId).catch(onError)}
              >
                <FolderGit2 size={16} />
                工作区
              </button>
            ) : null}
            {runnerIsActive && localRun ? (
              <button
                className="codex-stop-runner"
                type="button"
                disabled={busyAction !== null || localRun.phase === "stopping"}
                onClick={() => void stopLocalRun()}
              >
                <Square size={15} />
                停止
              </button>
            ) : (
              <button
                type="button"
                disabled={!queuedTodos.length || busyAction !== null || runnerHasOpenResult}
                onClick={() => void runNextTodo().catch(onError)}
              >
                {busyAction === "run-next" ? <Loader2 className="spin" size={16} /> : <Play size={16} />}
                运行下一项
              </button>
            )}
          </div>
        </div>
      ) : null}
      <div className="codex-setup-band">
        <div className="codex-section-heading">
          <div>
            <span className="codex-eyebrow">授权项目</span>
            <h3>项目</h3>
          </div>
          <span>{projects.length}</span>
        </div>
        <div className="codex-project-list">
          {projects.map((project) => (
            <div className="codex-project-row" key={project.id}>
              <GitBranch size={16} />
              <strong>{project.name}</strong>
              <span>{project.repository ?? "本地项目"}</span>
              <button
                className="icon-button codex-project-copy"
                type="button"
                title="复制项目 ID"
                aria-label={`复制 ${project.name} 的项目 ID`}
                onClick={() => {
                  void navigator.clipboard
                    .writeText(project.id)
                    .then(() => onSuccess("项目 ID 已复制"))
                    .catch(onError);
                }}
              >
                <Copy size={14} />
              </button>
            </div>
          ))}
          <form
            className="codex-project-form"
            onSubmit={(event) => {
              event.preventDefault();
              void saveProject();
            }}
          >
            <input
              value={projectName}
              placeholder="项目名称"
              aria-label="Codex 项目名称"
              onChange={(event) => setProjectName(event.target.value)}
            />
            <input
              value={repository}
              placeholder="仓库标识（可选）"
              aria-label="Git 仓库标识"
              onChange={(event) => setRepository(event.target.value)}
            />
            <button type="submit" disabled={!projectName.trim() || busyAction !== null}>
              {busyAction === "project" ? <Loader2 className="spin" size={16} /> : <Plus size={16} />}
              添加项目
            </button>
          </form>
        </div>
      </div>

      <form
        className="codex-delegate-band"
        onSubmit={(event) => {
          event.preventDefault();
          void delegateTodo();
        }}
      >
        <div className="codex-section-heading">
          <div>
            <span className="codex-eyebrow">明确授权</span>
            <h3>交给 Codex</h3>
          </div>
          <ShieldCheck size={18} />
        </div>
        <div className="codex-delegate-fields">
          <label>
            待办
            <select
              value={delegateTodoId}
              onChange={(event) => setDelegateTodoId(event.target.value)}
            >
              <option value="">选择一项未完成待办</option>
              {eligibleTodos.map((todo) => (
                <option key={todo.id} value={todo.id}>{todo.text}</option>
              ))}
            </select>
          </label>
          <label>
            项目
            <select
              value={delegateProjectId}
              onChange={(event) => setDelegateProjectId(event.target.value)}
            >
              <option value="">选择授权项目</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>{project.name}</option>
              ))}
            </select>
          </label>
          <label className="codex-criteria-field">
            验收标准
            <textarea
              rows={2}
              value={criteria}
              placeholder="每行一条验收标准"
              onChange={(event) => setCriteria(event.target.value)}
            />
          </label>
          <button
            type="submit"
            disabled={
              !delegateTodoId ||
              !delegateProjectId ||
              !criteria.trim() ||
              busyAction !== null
            }
          >
            {busyAction === "delegate" ? <Loader2 className="spin" size={16} /> : <Bot size={16} />}
            加入队列
          </button>
        </div>
      </form>

      <div className="codex-task-area">
        <div className="codex-filter-bar" role="tablist" aria-label="Codex 任务状态">
          {(Object.keys(filterLabels) as CodexFilter[]).map((value) => (
            <button
              className={filter === value ? "active" : ""}
              type="button"
              role="tab"
              aria-selected={filter === value}
              key={value}
              onClick={() => setFilter(value)}
            >
              {filterLabels[value]}
              <span>{codexTodos.filter((todo) => matchesFilter(todo.codex.status, value)).length}</span>
            </button>
          ))}
        </div>

        <div className="codex-task-list">
          {visibleTodos.map((todo) => {
            const project = projects.find((item) => item.id === todo.codex.projectId);
            const expanded = selectedTodo?.id === todo.id;
            return (
              <article className={`codex-task-row${expanded ? " expanded" : ""}`} key={todo.codex.taskId}>
                <button
                  className="codex-task-summary"
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setSelectedTodoId(expanded ? null : todo.id)}
                >
                  <StatusIcon status={todo.codex.status} />
                  <span className="codex-task-copy">
                    <strong>{todo.text}</strong>
                    <small>{project?.name ?? "未知项目"} · {statusLabels[todo.codex.status]}</small>
                  </span>
                  <span className={`codex-status codex-status-${todo.codex.status}`}>
                    {statusLabels[todo.codex.status]}
                  </span>
                  <ChevronDown size={17} />
                </button>
                {expanded ? (
                  <div className="codex-task-detail">
                    <section>
                      <h4>验收标准</h4>
                      <ul>
                        {todo.codex.acceptanceCriteria.map((item) => <li key={item}>{item}</li>)}
                      </ul>
                    </section>
                    {latestRun ? (
                      <section>
                        <h4>第 {latestRun.attempt} 次执行</h4>
                        <p>{latestRun.summary ?? latestRun.blocker ?? "Codex 正在处理"}</p>
                        {latestRun.branch || latestRun.commit ? (
                          <div className="codex-run-reference">
                            <GitBranch size={14} />
                            <span>{latestRun.branch ?? "未记录分支"}</span>
                            {latestRun.commit ? <code>{latestRun.commit}</code> : null}
                          </div>
                        ) : null}
                        {latestRun.checks?.length ? (
                          <div className="codex-check-list">
                            {latestRun.checks.map((check) => (
                              <span className={`codex-check codex-check-${check.status}`} key={check.id}>
                                {check.status === "passed" ? <Check size={13} /> : <CircleDot size={13} />}
                                {check.label}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </section>
                    ) : null}
                    {todo.codex.status === "pending_verification" ? (
                      <>
                        {runnerApi && currentRunId && matchingLocalReview ? (
                          <CodexDiffReview
                            runnerApi={runnerApi}
                            runId={currentRunId}
                            onCommentsChange={handleReviewCommentsChange}
                            onError={onError}
                          />
                        ) : null}
                        <div className="codex-review-actions">
                          <textarea
                            rows={2}
                            value={feedback}
                            maxLength={CODEX_REVIEW_FEEDBACK_MAX_LENGTH}
                            placeholder="总体反馈（也可以直接在代码行上添加批注）"
                            aria-label="退回 Codex 的总体反馈"
                            onChange={(event) => {
                              const value = event.target.value;
                              setFeedbackByTodoId((current) => ({
                                ...current,
                                [todo.id]: value
                              }));
                            }}
                          />
                          {returnFeedbackTooLong ? (
                            <p className="codex-local-approval-note">
                              汇总反馈过长，请精简总体反馈或删除部分代码批注。
                            </p>
                          ) : null}
                          {requiresLocalRunnerApproval && !matchingLocalApproval ? (
                            <p className="codex-local-approval-note">
                              请回到执行此任务的电脑批准，代码会先在本机安全合并。
                            </p>
                          ) : null}
                          <button
                            type="button"
                            disabled={
                              !todo.codex.currentRunId || busyAction !== null ||
                              (requiresLocalRunnerApproval && !matchingLocalApproval)
                            }
                            onClick={() => void runSelectedTransition("approve")}
                          >
                            <CheckCircle2 size={16} />批准完成
                          </button>
                          <button
                            className="secondary"
                            type="button"
                            disabled={
                              !todo.codex.currentRunId || !returnFeedback ||
                              returnFeedbackTooLong || busyAction !== null
                            }
                            onClick={() => void runSelectedTransition("return")}
                          >
                            <RotateCcw size={16} />
                            {reviewComments.length ? `退回修改（${reviewComments.length} 条批注）` : "退回修改"}
                          </button>
                        </div>
                      </>
                    ) : null}
                    {todo.codex.status === "blocked" || todo.codex.status === "returned" || todo.codex.status === "cancelled" ? (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void runSelectedTransition("requeue")}
                      >
                        <RefreshCw size={16} />重新排队
                      </button>
                    ) : null}
                    {todo.codex.status !== "completed" && todo.codex.status !== "cancelled" ? (
                      <button
                        className="codex-cancel-action"
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void runSelectedTransition("cancel")}
                      >
                        <X size={15} />取消 Codex 任务
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
          {visibleTodos.length === 0 ? (
            <div className="empty-todos">当前状态下没有 Codex 任务</div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function matchesFilter(status: CodexTaskStatus, filter: CodexFilter): boolean {
  if (filter === "all") return true;
  if (filter === "queued") return status === "queued";
  if (filter === "active") {
    return status === "claimed" || status === "in_progress" || status === "self_checking";
  }
  if (filter === "review") return status === "pending_verification";
  if (filter === "attention") {
    return status === "blocked" || status === "returned" || status === "cancelled";
  }
  return status === "completed";
}

function StatusIcon({ status }: { status: CodexTaskStatus }): ReactElement {
  if (status === "completed") return <CheckCircle2 className="codex-task-icon done" size={19} />;
  if (status === "blocked" || status === "returned") {
    return <AlertCircle className="codex-task-icon attention" size={19} />;
  }
  if (status === "pending_verification") {
    return <ShieldCheck className="codex-task-icon review" size={19} />;
  }
  if (status === "queued") return <Clock3 className="codex-task-icon" size={19} />;
  return <Bot className="codex-task-icon active" size={19} />;
}

function compareCodexTodos(
  left: TodoItem & { codex: NonNullable<TodoItem["codex"]> },
  right: TodoItem & { codex: NonNullable<TodoItem["codex"]> }
): number {
  const priorityOrder = { P0: 0, P1: 1, P2: 2 } as const;
  return priorityOrder[left.priority] - priorityOrder[right.priority] ||
    left.codex.updatedAt.localeCompare(right.codex.updatedAt);
}

async function createStableRunnerSuffix(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)]
    .slice(0, 12)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
