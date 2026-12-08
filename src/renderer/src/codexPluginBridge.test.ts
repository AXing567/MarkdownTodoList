import { describe, expect, it, vi } from "vitest";
import type { CodexRunnerApi, CodexRunnerSnapshot } from "../../shared/codexRunner";
import type { TodoApi, TodoItem, TodoListDocument } from "../../shared/todoTypes";
import {
  finalizeRunnerSnapshot,
  handleCodexPluginBridgeRequest,
  renewRunnerLease
} from "./codexPluginBridge";

describe("Codex plugin bridge actions", () => {
  it("approves in merge, ordinary completion, and workflow order", async () => {
    const events: string[] = [];
    const document = createDocument();
    const pending = createSnapshot("awaiting_verification");
    const accepted = createSnapshot("accepted");
    const sourceTodo = document.todos[0] as TodoItem;
    const completed: TodoListDocument = {
      ...document,
      todos: [{ ...sourceTodo, completed: true, completedAt: "2026-08-20T08:00:00.000Z" }]
    };
    const api = createApi(document, {
      toggleTodo: vi.fn(async () => {
        events.push("complete");
        return completed;
      })
    });
    const runnerApi = createRunnerApi(pending, {
      accept: vi.fn(async () => {
        events.push("accept");
        return accepted;
      }),
      transitionTask: vi.fn(async () => {
        events.push("transition");
        return createSnapshot("accepted", "completed");
      })
    });

    await handleCodexPluginBridgeRequest(api, runnerApi, {
      id: "request-a",
      method: "codex.task.action",
      payload: { listId: "list-a", todoId: "todo-a", action: "approve" }
    });

    expect(events).toEqual(["accept", "complete", "transition"]);
    expect(api.toggleTodo).toHaveBeenCalledTimes(1);
    expect(runnerApi.transitionTask).toHaveBeenCalledWith(expect.objectContaining({
      listId: "list-a",
      transition: expect.objectContaining({ action: "approve", runId: "run-a" })
    }));
  });

  it("does not complete the ordinary todo when the current runner is mismatched", async () => {
    const document = createDocument();
    const snapshot = createSnapshot("awaiting_verification");
    snapshot.run = snapshot.run ? { ...snapshot.run, runId: "run-b" } : null;
    const api = createApi(document);
    const runnerApi = createRunnerApi(snapshot);

    await expect(handleCodexPluginBridgeRequest(api, runnerApi, {
      id: "request-b",
      method: "codex.task.action",
      payload: { listId: "list-a", todoId: "todo-a", action: "approve" }
    })).rejects.toThrow("安全合并");

    expect(runnerApi.accept).not.toHaveBeenCalled();
    expect(api.toggleTodo).not.toHaveBeenCalled();
    expect(runnerApi.transitionTask).not.toHaveBeenCalled();
  });

  it("does not complete the ordinary todo when local merge confirmation is missing", async () => {
    const document = createDocument();
    const pending = createSnapshot("awaiting_verification");
    const api = createApi(document);
    const runnerApi = createRunnerApi(pending, {
      accept: vi.fn().mockResolvedValue(pending)
    });

    await expect(handleCodexPluginBridgeRequest(api, runnerApi, {
      id: "request-c",
      method: "codex.task.action",
      payload: { listId: "list-a", todoId: "todo-a", action: "approve" }
    })).rejects.toThrow("普通待办不会被标记为完成");

    expect(api.toggleTodo).not.toHaveBeenCalled();
    expect(runnerApi.transitionTask).not.toHaveBeenCalled();
  });

  it("retries an accepted approval without toggling an already completed source todo", async () => {
    const document = createDocument();
    document.todos = [{
      ...(document.todos[0] as TodoItem),
      completed: true,
      completedAt: "2026-08-20T08:00:00.000Z"
    }];
    const accepted = createSnapshot("accepted");
    const api = createApi(document);
    const runnerApi = createRunnerApi(accepted);

    await handleCodexPluginBridgeRequest(api, runnerApi, {
      id: "request-d",
      method: "codex.task.action",
      payload: { listId: "list-a", todoId: "todo-a", action: "approve" }
    });

    expect(runnerApi.accept).toHaveBeenCalledWith("run-a");
    expect(api.toggleTodo).not.toHaveBeenCalled();
    expect(runnerApi.transitionTask).toHaveBeenCalledWith(expect.objectContaining({
      transition: expect.objectContaining({ action: "approve" })
    }));
  });

  it("blocks a claimed task when the start transition fails", async () => {
    const document = createDocument();
    const queued = createQueueSnapshot("queued", 0);
    const claimed = createQueueSnapshot("claimed", 1);
    const blocked = createQueueSnapshot("blocked", 2);
    const transitionTask = vi.fn()
      .mockResolvedValueOnce(claimed)
      .mockRejectedValueOnce(new Error("start transition failed"))
      .mockResolvedValueOnce(blocked);
    const start = vi.fn();
    const api = createApi(document);
    const runnerApi = createRunnerApi(queued, { transitionTask, start });

    await expect(handleCodexPluginBridgeRequest(api, runnerApi, {
      id: "request-e",
      method: "codex.run.next",
      payload: { listId: "list-a" }
    })).rejects.toThrow("start transition failed");

    expect(transitionTask.mock.calls.map((call) => call[0].transition.action))
      .toEqual(["claim", "start", "block"]);
    expect(start).not.toHaveBeenCalled();
  });
});

describe("Codex plugin background runner lifecycle", () => {
  it("submits a successful run for verification even when the workspace is not visible", async () => {
    const initial = createActiveSnapshot("succeeded", 2);
    const checking = createActiveSnapshot("succeeded", 3, "self_checking");
    const pending = createActiveSnapshot("awaiting_verification", 4, "pending_verification");
    const transitionTask = vi.fn()
      .mockResolvedValueOnce(checking)
      .mockResolvedValueOnce(pending);
    const acknowledgeOutcome = vi.fn().mockResolvedValue(pending);
    const runnerApi = createRunnerApi(initial, { transitionTask, acknowledgeOutcome });

    await finalizeRunnerSnapshot(runnerApi, initial, new Set());

    expect(transitionTask).toHaveBeenNthCalledWith(1, expect.objectContaining({
      transition: expect.objectContaining({ action: "begin_self_check", runId: "run-a" })
    }));
    expect(transitionTask).toHaveBeenNthCalledWith(2, expect.objectContaining({
      transition: expect.objectContaining({
        action: "submit_for_verification",
        runId: "run-a",
        evidence: expect.objectContaining({ summary: "Implemented plugin" })
      })
    }));
    expect(acknowledgeOutcome).toHaveBeenCalledWith({
      runId: "run-a",
      outcome: "awaiting_verification"
    });
  });

  it("resumes finalization from self-checking and pending-verification states", async () => {
    const selfChecking = createActiveSnapshot("succeeded", 3, "self_checking");
    const pending = createActiveSnapshot("succeeded", 4, "pending_verification", false);
    const transitionTask = vi.fn().mockResolvedValue(pending);
    const acknowledgeOutcome = vi.fn().mockResolvedValue(pending);
    const runnerApi = createRunnerApi(selfChecking, { transitionTask, acknowledgeOutcome });

    await finalizeRunnerSnapshot(runnerApi, selfChecking, new Set());
    expect(transitionTask).toHaveBeenCalledTimes(1);
    expect(transitionTask).toHaveBeenCalledWith(expect.objectContaining({
      transition: expect.objectContaining({ action: "submit_for_verification" })
    }));

    transitionTask.mockClear();
    acknowledgeOutcome.mockClear();
    await finalizeRunnerSnapshot(runnerApi, pending, new Set());
    expect(transitionTask).not.toHaveBeenCalled();
    expect(acknowledgeOutcome).toHaveBeenCalledWith({
      runId: "run-a",
      outcome: "awaiting_verification"
    });
  });

  it("blocks a failed run and acknowledges the local outcome", async () => {
    const failed = createActiveSnapshot("failed", 2);
    if (failed.run) failed.run.error = "Codex exited";
    const blocked = createActiveSnapshot("blocked", 3, "blocked");
    const transitionTask = vi.fn().mockResolvedValue(blocked);
    const acknowledgeOutcome = vi.fn().mockResolvedValue(blocked);
    const runnerApi = createRunnerApi(failed, { transitionTask, acknowledgeOutcome });

    await finalizeRunnerSnapshot(runnerApi, failed, new Set());

    expect(transitionTask).toHaveBeenCalledWith(expect.objectContaining({
      transition: expect.objectContaining({ action: "block", reason: "Codex exited" })
    }));
    expect(acknowledgeOutcome).toHaveBeenCalledWith({
      runId: "run-a",
      outcome: "blocked",
      message: "Codex 执行失败，任务已标记为受阻"
    });
  });

  it("acknowledges an already blocked workflow without requiring its cleared lease", async () => {
    const blocked = createActiveSnapshot("failed", 3, "blocked", false);
    const transitionTask = vi.fn();
    const acknowledgeOutcome = vi.fn().mockResolvedValue(blocked);
    const runnerApi = createRunnerApi(blocked, { transitionTask, acknowledgeOutcome });

    await finalizeRunnerSnapshot(runnerApi, blocked, new Set());

    expect(transitionTask).not.toHaveBeenCalled();
    expect(acknowledgeOutcome).toHaveBeenCalledWith(expect.objectContaining({
      runId: "run-a",
      outcome: "blocked"
    }));
  });

  it("renews the active lease and forwards the new workflow revision to the runner", async () => {
    const running = createActiveSnapshot("running", 2);
    const renewed = createActiveSnapshot("running", 3);
    const transitionTask = vi.fn().mockResolvedValue(renewed);
    const updateWorkflow = vi.fn().mockResolvedValue(renewed);
    const runnerApi = createRunnerApi(running, { transitionTask, updateWorkflow });

    await expect(renewRunnerLease(runnerApi, running)).resolves.toBe(renewed);

    expect(transitionTask).toHaveBeenCalledWith(expect.objectContaining({
      transition: expect.objectContaining({ action: "renew_lease", runId: "run-a" })
    }));
    expect(updateWorkflow).toHaveBeenCalledWith(expect.objectContaining({
      runId: "run-a",
      workflowRevision: 3,
      leaseId: "lease-a"
    }));
  });

  it("repairs runner workflow metadata before creating another lease revision", async () => {
    const split = createActiveSnapshot("running", 3);
    if (split.run) split.run.workflowRevision = 2;
    const transitionTask = vi.fn();
    const updateWorkflow = vi.fn().mockResolvedValue(split);
    const runnerApi = createRunnerApi(split, { transitionTask, updateWorkflow });

    await expect(renewRunnerLease(runnerApi, split)).resolves.toBe(split);

    expect(transitionTask).not.toHaveBeenCalled();
    expect(updateWorkflow).toHaveBeenCalledWith(expect.objectContaining({
      workflowRevision: 3,
      leaseId: "lease-a"
    }));
  });
});

function createApi(
  document: TodoListDocument,
  overrides: Partial<TodoApi> = {}
): TodoApi {
  return {
    listTodoLists: vi.fn().mockResolvedValue([{
      id: document.id,
      name: document.name,
      filePath: document.filePath,
      storage: document.storage,
      updatedAt: document.updatedAt
    }]),
    readTodoList: vi.fn().mockResolvedValue(document),
    listRuleReviews: vi.fn().mockResolvedValue([]),
    toggleTodo: vi.fn().mockResolvedValue(document),
    ...overrides
  } as unknown as TodoApi;
}

function createRunnerApi(
  snapshot: CodexRunnerSnapshot,
  overrides: Partial<CodexRunnerApi> = {}
): CodexRunnerApi {
  return {
    getSnapshot: vi.fn().mockResolvedValue(snapshot),
    accept: vi.fn().mockResolvedValue(createSnapshot("accepted")),
    transitionTask: vi.fn().mockResolvedValue(createSnapshot("accepted", "completed")),
    ...overrides
  } as unknown as CodexRunnerApi;
}

function createDocument(): TodoListDocument {
  return {
    id: "list-a",
    name: "List A",
    filePath: "remote://list-a",
    storage: "remote",
    updatedAt: "2026-08-20T08:00:00.000Z",
    todos: [createTask("pending_verification")]
  };
}

function createTask(status: NonNullable<TodoItem["codex"]>["status"]): TodoItem {
  return {
    id: "todo-a",
    priority: "P1",
    text: "Build the Codex plugin",
    completed: status === "completed",
    codex: {
      taskId: "task-a",
      projectId: "project-a",
      status,
      revision: 4,
      lastTransitionId: "transition-a",
      acceptanceCriteria: ["Plugin is tested"],
      updatedAt: "2026-08-20T08:00:00.000Z",
      currentRunId: "run-a"
    }
  };
}

function createSnapshot(
  phase: NonNullable<CodexRunnerSnapshot["run"]>["phase"],
  taskStatus: "pending_verification" | "completed" = "pending_verification"
): CodexRunnerSnapshot {
  return {
    available: true,
    bindings: [],
    workspaces: [{
      listId: "list-a",
      projects: [],
      tasks: [createTask(taskStatus) as TodoItem & { codex: NonNullable<TodoItem["codex"]> }],
      runs: []
    }],
    run: {
      runId: "run-a",
      phase
    } as NonNullable<CodexRunnerSnapshot["run"]>
  };
}

function createActiveSnapshot(
  phase: NonNullable<CodexRunnerSnapshot["run"]>["phase"],
  revision: number,
  status: NonNullable<TodoItem["codex"]>["status"] = "in_progress",
  withLease = true
): CodexRunnerSnapshot {
  const task = createTask(status === "completed" ? "completed" : "pending_verification") as
    TodoItem & { codex: NonNullable<TodoItem["codex"]> };
  task.codex = {
    ...task.codex,
    status,
    revision
  };
  if (withLease) {
    task.codex.lease = {
      id: "lease-a",
      owner: "todo-codex-plugin",
      renewedAt: "2026-08-20T08:00:00.000Z",
      expiresAt: "2099-08-20T09:00:00.000Z"
    };
  }
  return {
    available: true,
    bindings: [],
    workspaces: [{ listId: "list-a", projects: [], tasks: [task], runs: [] }],
    run: {
      runId: "run-a",
      listId: "list-a",
      todoId: "todo-a",
      phase,
      workflowRevision: revision,
      leaseId: "lease-a",
      leaseExpiresAt: "2099-08-20T09:00:00.000Z",
      result: {
        summary: "Implemented plugin",
        branch: "codex/todo-a",
        commit: "abc123",
        changedFiles: ["src/plugin/server.ts"],
        checks: []
      }
    } as unknown as NonNullable<CodexRunnerSnapshot["run"]>
  };
}

function createQueueSnapshot(
  status: NonNullable<TodoItem["codex"]>["status"],
  revision: number
): CodexRunnerSnapshot {
  const task = createTask(status) as TodoItem & { codex: NonNullable<TodoItem["codex"]> };
  task.codex = {
    ...task.codex,
    status,
    revision,
    ...(status === "queued"
      ? {}
      : {
          currentRunId: "run-claimed",
          lease: {
            id: "run-claimed-lease",
            owner: "todo-codex-plugin",
            renewedAt: "2026-08-20T08:00:00.000Z",
            expiresAt: "2099-08-20T09:00:00.000Z"
          }
        })
  };
  return {
    available: true,
    bindings: [{
      projectId: "project-a",
      repositoryPath: "C:\\repo",
      repositoryName: "repo",
      updatedAt: "2026-08-20T08:00:00.000Z"
    }],
    workspaces: [{
      listId: "list-a",
      projects: [{
        id: "project-a",
        name: "Project A",
        createdAt: "2026-08-20T08:00:00.000Z",
        updatedAt: "2026-08-20T08:00:00.000Z"
      }],
      tasks: [task],
      runs: []
    }],
    run: null
  };
}
