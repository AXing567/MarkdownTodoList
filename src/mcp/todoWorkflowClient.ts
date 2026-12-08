import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve } from "node:path";
import {
  normalizeCodexProject,
  normalizeCodexRunRecord,
  normalizeCodexTaskWorkflow
} from "../shared/codexWorkflow.js";
import type {
  CodexProject,
  CodexRunRecord,
  CodexTaskTransition,
  SyncOperation,
  SyncOperationResponse,
  SyncServerCapabilities,
  SyncServerSnapshot,
  TodoItem,
  TodoListDocument
} from "../shared/todoTypes.js";

export type TodoWorkflowClientConfig = {
  serverUrl: string;
  accessKey: string;
  projectId: string;
  workspacePath: string;
  listId?: string;
  owner: string;
  leaseMinutes: number;
};

export type ScopedCodexTask = {
  listId: string;
  listName: string;
  todo: TodoItem & { codex: NonNullable<TodoItem["codex"]> };
  project: CodexProject;
  runs: CodexRunRecord[];
};

export class TodoWorkflowClientError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 0
  ) {
    super(message);
    this.name = "TodoWorkflowClientError";
  }
}

export class TodoWorkflowClient {
  private capabilitiesPromise: Promise<SyncServerCapabilities> | null = null;

  constructor(
    private readonly config: TodoWorkflowClientConfig,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  async listTasks(): Promise<ScopedCodexTask[]> {
    await this.ensureCapabilities();
    return collectScopedTasks(await this.getSnapshot(), this.config);
  }

  async getTask(listId: string, todoId: string): Promise<ScopedCodexTask> {
    const task = (await this.listTasks()).find(
      (item) => item.listId === listId && item.todo.id === todoId
    );
    if (!task) {
      throw new TodoWorkflowClientError(
        "CODEX_TASK_NOT_FOUND",
        "The Codex task is not authorized for this project."
      );
    }
    return task;
  }

  async claimNext(requestId: string): Promise<ScopedCodexTask | null> {
    requireRequestId(requestId);
    const tasks = await this.listTasks();
    const suffix = createHash("sha256").update(requestId).digest("hex").slice(0, 24);
    const runId = `run-${suffix}`;
    const replayed = tasks.find(
      (task) =>
        task.todo.codex.lastTransitionId === requestId ||
        task.runs.some((run) => run.id === runId)
    );
    if (replayed) return replayed;
    const task = tasks
      .filter((item) => item.todo.codex.status === "queued")
      .sort(compareTasks)[0];
    if (!task) return null;
    const now = new Date();
    return this.transition(task.listId, task.todo.id, {
      action: "claim",
      idempotencyKey: requestId,
      expectedRevision: task.todo.codex.revision,
      at: now.toISOString(),
      runId,
      leaseId: `lease-${suffix}`,
      owner: this.config.owner,
      leaseExpiresAt: new Date(
        now.getTime() + this.config.leaseMinutes * 60_000
      ).toISOString()
    });
  }

  async transition(
    listId: string,
    todoId: string,
    transition: CodexTaskTransition
  ): Promise<ScopedCodexTask> {
    requireRequestId(transition.idempotencyKey);
    const current = await this.getTask(listId, todoId);
    if (current.todo.codex.lastTransitionId === transition.idempotencyKey) {
      return current;
    }
    const operation: SyncOperation = {
      id: transition.idempotencyKey,
      type: "transitionCodexTask",
      createdAt: transition.at,
      payload: { listId, todoId, transition }
    };
    const response = await this.request<unknown>("/api/operations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operations: [operation] })
    });
    const parsed = normalizeOperationResponse(response, operation.id);
    const task = collectScopedTasks(parsed.snapshot, this.config).find(
      (item) => item.listId === listId && item.todo.id === todoId
    );
    if (!task) {
      throw new TodoWorkflowClientError(
        "CODEX_TASK_NOT_FOUND",
        "The transitioned task is no longer authorized for this project."
      );
    }
    return task;
  }

  private async getSnapshot(): Promise<SyncServerSnapshot> {
    const value = await this.request<unknown>("/api/snapshot", { method: "GET" });
    const snapshot = normalizeSnapshot(value);
    if (!snapshot) {
      throw new TodoWorkflowClientError(
        "INVALID_REMOTE_RESPONSE",
        "The TodoList server returned an invalid snapshot."
      );
    }
    return snapshot;
  }

  private async ensureCapabilities(): Promise<SyncServerCapabilities> {
    this.capabilitiesPromise ??= this.request<unknown>("/api/capabilities", {
      method: "GET"
    }).then(normalizeCapabilities);
    try {
      const capabilities = await this.capabilitiesPromise;
      if (
        capabilities.protocolVersion < 10 ||
        !capabilities.features.codexTaskWorkflow
      ) {
        throw new TodoWorkflowClientError(
          "REMOTE_SERVER_INCOMPATIBLE",
          "The TodoList server does not support the Codex task workflow."
        );
      }
      return capabilities;
    } catch (error) {
      this.capabilitiesPromise = null;
      throw error;
    }
  }

  private async request<T>(path: string, init: RequestInit): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await this.fetchImpl(new URL(path, this.config.serverUrl), {
        ...init,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.config.accessKey}`,
          ...init.headers
        }
      });
      const value = (await response.json().catch(() => null)) as unknown;
      if (!response.ok) {
        const payload = isRecord(value) ? value : {};
        throw new TodoWorkflowClientError(
          typeof payload.code === "string" ? payload.code : "REMOTE_ERROR",
          typeof payload.message === "string"
            ? payload.message
            : "The TodoList server request failed.",
          response.status
        );
      }
      return value as T;
    } catch (error) {
      if (error instanceof TodoWorkflowClientError) throw error;
      throw new TodoWorkflowClientError(
        error instanceof Error && error.name === "AbortError"
          ? "REMOTE_TIMEOUT"
          : "REMOTE_UNAVAILABLE",
        error instanceof Error ? error.message : "The TodoList server is unavailable."
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

export function assertWorkspaceAllowed(workspacePath: string, cwd = process.cwd()): void {
  const workspace = normalizePath(workspacePath);
  const current = normalizePath(cwd);
  const pathFromWorkspace = relative(workspace, current);
  if (
    pathFromWorkspace === "" ||
    (!pathFromWorkspace.startsWith("..") && !isAbsolute(pathFromWorkspace))
  ) {
    return;
  }
  throw new TodoWorkflowClientError(
    "WORKSPACE_NOT_AUTHORIZED",
    "The MCP server was started outside its configured project workspace."
  );
}

export function readTodoWorkflowClientConfig(
  environment: NodeJS.ProcessEnv = process.env
): TodoWorkflowClientConfig {
  const serverUrl = requireEnvironment(environment.TODO_SERVER_URL, "TODO_SERVER_URL");
  const accessKey = requireEnvironment(environment.TODO_ACCESS_KEY, "TODO_ACCESS_KEY");
  const projectId = requireEnvironment(
    environment.TODO_CODEX_PROJECT_ID,
    "TODO_CODEX_PROJECT_ID"
  );
  const workspacePath = requireEnvironment(
    environment.TODO_CODEX_WORKSPACE,
    "TODO_CODEX_WORKSPACE"
  );
  const leaseMinutesValue = Number.parseInt(
    environment.TODO_CODEX_LEASE_MINUTES ?? "15",
    10
  );
  const leaseMinutes = Number.isFinite(leaseMinutesValue)
    ? Math.min(30, Math.max(5, leaseMinutesValue))
    : 15;
  return {
    serverUrl: serverUrl.replace(/\/+$/u, ""),
    accessKey,
    projectId,
    workspacePath,
    ...(environment.TODO_CODEX_LIST_ID
      ? { listId: environment.TODO_CODEX_LIST_ID.trim() }
      : {}),
    owner: environment.TODO_CODEX_OWNER?.trim() || "codex-local",
    leaseMinutes
  };
}

function collectScopedTasks(
  snapshot: SyncServerSnapshot,
  config: Pick<TodoWorkflowClientConfig, "projectId" | "listId">
): ScopedCodexTask[] {
  const tasks: ScopedCodexTask[] = [];
  for (const list of snapshot.lists) {
    if (config.listId && list.id !== config.listId) continue;
    const project = (list.codexProjects ?? []).find(
      (item) => item.id === config.projectId
    );
    if (!project) continue;
    for (const todo of list.todos) {
      if (!todo.codex || todo.codex.projectId !== config.projectId) continue;
      tasks.push({
        listId: list.id,
        listName: list.name,
        todo: todo as TodoItem & { codex: NonNullable<TodoItem["codex"]> },
        project,
        runs: (list.codexRuns ?? []).filter(
          (run) => run.taskId === todo.codex?.taskId
        )
      });
    }
  }
  return tasks;
}

function normalizeSnapshot(value: unknown): SyncServerSnapshot | null {
  if (!isRecord(value) || !Number.isInteger(value.version) || !Array.isArray(value.lists)) {
    return null;
  }
  const lists: TodoListDocument[] = [];
  for (const listValue of value.lists) {
    if (!isRecord(listValue) || !Array.isArray(listValue.todos)) return null;
    if (
      typeof listValue.id !== "string" ||
      typeof listValue.name !== "string" ||
      typeof listValue.filePath !== "string" ||
      typeof listValue.updatedAt !== "string" ||
      (listValue.storage !== "managed" &&
        listValue.storage !== "external" &&
        listValue.storage !== "remote")
    ) return null;
    const projectsValue = listValue.codexProjects ?? [];
    const runsValue = listValue.codexRuns ?? [];
    if (!Array.isArray(projectsValue) || !Array.isArray(runsValue)) return null;
    const projects = projectsValue.map(normalizeCodexProject);
    const runs = runsValue.map(normalizeCodexRunRecord);
    if (projects.some((project) => !project) || runs.some((run) => !run)) return null;
    const todos: TodoItem[] = [];
    for (const todoValue of listValue.todos) {
      if (
        !isRecord(todoValue) ||
        typeof todoValue.id !== "string" ||
        typeof todoValue.text !== "string" ||
        typeof todoValue.completed !== "boolean" ||
        (todoValue.priority !== "P0" &&
          todoValue.priority !== "P1" &&
          todoValue.priority !== "P2")
      ) return null;
      const codex = todoValue.codex
        ? normalizeCodexTaskWorkflow(todoValue.codex)
        : null;
      if (todoValue.codex && !codex) return null;
      todos.push(codex ? { ...todoValue, codex } as TodoItem : todoValue as TodoItem);
    }
    lists.push({
      ...(listValue as unknown as TodoListDocument),
      id: listValue.id,
      name: listValue.name,
      filePath: listValue.filePath,
      storage: listValue.storage,
      updatedAt: listValue.updatedAt,
      todos,
      codexProjects: projects as CodexProject[],
      codexRuns: runs as CodexRunRecord[]
    });
  }
  return {
    version: value.version as number,
    lists,
    ruleReviews: Array.isArray(value.ruleReviews)
      ? value.ruleReviews as SyncServerSnapshot["ruleReviews"]
      : []
  };
}

function normalizeCapabilities(value: unknown): SyncServerCapabilities {
  if (!isRecord(value) || !isRecord(value.features)) {
    throw new TodoWorkflowClientError(
      "INVALID_REMOTE_RESPONSE",
      "The TodoList server returned invalid capabilities."
    );
  }
  return {
    protocolVersion: typeof value.protocolVersion === "number" ? value.protocolVersion : 0,
    serverVersion: typeof value.serverVersion === "string" ? value.serverVersion : "unknown",
    features: {
      nestedTodos: value.features.nestedTodos === true,
      backups: value.features.backups === true,
      recurringTodos: value.features.recurringTodos === true,
      multiWeekdayRecurrence: value.features.multiWeekdayRecurrence === true,
      dueDateReminders: value.features.dueDateReminders === true,
      crossPriorityMoves: value.features.crossPriorityMoves === true,
      ruleBasedReviews: value.features.ruleBasedReviews === true,
      listRename: value.features.listRename === true,
      automaticRecurrenceDeadlines: value.features.automaticRecurrenceDeadlines === true,
      codexTaskWorkflow: value.features.codexTaskWorkflow === true
    }
  };
}

function normalizeOperationResponse(
  value: unknown,
  operationId: string
): SyncOperationResponse {
  if (!isRecord(value) || !Array.isArray(value.acceptedOperationIds)) {
    throw new TodoWorkflowClientError(
      "INVALID_REMOTE_RESPONSE",
      "The TodoList server returned an invalid operation receipt."
    );
  }
  const snapshot = normalizeSnapshot(value.snapshot);
  if (
    !snapshot ||
    value.acceptedOperationIds.length !== 1 ||
    value.acceptedOperationIds[0] !== operationId
  ) {
    throw new TodoWorkflowClientError(
      "INVALID_REMOTE_RESPONSE",
      "The TodoList server did not acknowledge the expected operation."
    );
  }
  return { snapshot, acceptedOperationIds: [operationId] };
}

function compareTasks(left: ScopedCodexTask, right: ScopedCodexTask): number {
  const priorityOrder = { P0: 0, P1: 1, P2: 2 } as const;
  return priorityOrder[left.todo.priority] - priorityOrder[right.todo.priority];
}

function normalizePath(value: string): string {
  const path = resolve(value);
  return process.platform === "win32" ? path.toLocaleLowerCase("en-US") : path;
}

function requireEnvironment(value: string | undefined, name: string): string {
  const normalized = value?.trim();
  if (!normalized) {
    throw new TodoWorkflowClientError(
      "MCP_CONFIG_MISSING",
      `${name} is required for the TodoList MCP server.`
    );
  }
  return normalized;
}

function requireRequestId(value: string): void {
  if (!value.trim() || value.length > 120) {
    throw new TodoWorkflowClientError(
      "INVALID_REQUEST_ID",
      "requestId must contain 1 to 120 characters."
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
