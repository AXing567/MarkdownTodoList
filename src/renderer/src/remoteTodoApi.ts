import {
  applySyncOperation,
  applySyncOperations,
  createClientId,
  createEmptySnapshot,
  createSummaryFromDocument,
  exportListToMarkdown
} from "../../shared/syncModel";
import { createLocalCompletionTimestamp } from "../../shared/recurrence";
import {
  APP_VERSION,
  type AddTodoRequest,
  type AddTodoOperation,
  type CreateTodoListRequest,
  type DeleteTodoRequest,
  type ExportMarkdownResponse,
  type ImportMarkdownRequest,
  type ReorderTodoRequest,
  type SaveTodoReviewRequest,
  type SyncBackupRecord,
  type SyncBackupRestoreResponse,
  type SyncBackupSummary,
  type SyncOperation,
  type SyncOperationResponse,
  type SyncOperationRequest,
  type SyncServerConfig,
  type SyncServerCapabilities,
  type SyncServerSnapshot,
  type SyncStatus,
  type TodoApi,
  type TodoChangeEvent,
  type TodoListDocument,
  type TodoListSummary,
  type ToggleTodoOperation,
  type ToggleTodoRequest,
  type UpdateTodoRequest
} from "../../shared/todoTypes";

type StoredRemoteState = {
  config: SyncServerConfig | null;
  remoteModeEnabled: boolean;
  snapshot: SyncServerSnapshot;
  pendingOperations: SyncOperation[];
  lastSyncedAt?: string;
  lastError?: string;
  capabilities?: SyncServerCapabilities;
};

type RemoteMessage =
  | { type: "snapshot"; version: number }
  | { type: "change"; version: number };

const storageKey = "markdown-todolist.remote-state.v1";

class RemoteRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(JSON.stringify({ message, code }));
    this.name = "RemoteRequestError";
  }
}

export class RemoteTodoApi implements TodoApi {
  private state: StoredRemoteState;
  private connected = false;
  private flushing = false;
  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private listeners = new Set<(event: TodoChangeEvent) => void>();
  private nestedTodosSupported = false;

  constructor(
    config: SyncServerConfig,
    options: { remoteModeEnabled?: boolean; autoStart?: boolean } = {}
  ) {
    const storedState = readStoredState();
    this.state = {
      config,
      remoteModeEnabled:
        options.remoteModeEnabled ?? storedState?.remoteModeEnabled ?? Boolean(storedState?.config),
      snapshot: storedState?.snapshot ?? createEmptySnapshot(),
      pendingOperations: storedState?.pendingOperations ?? [],
      ...(storedState?.lastSyncedAt ? { lastSyncedAt: storedState.lastSyncedAt } : {}),
      ...(storedState?.lastError ? { lastError: storedState.lastError } : {}),
      ...(storedState?.capabilities ? { capabilities: storedState.capabilities } : {})
    };
    this.nestedTodosSupported = Boolean(this.state.capabilities?.features.nestedTodos);
    this.persist();
    if (options.autoStart ?? true) {
      this.connect();
      this.refreshCapabilitiesInBackground();
      void this.refreshSnapshot();
      void this.flushPendingOperations();
    }
  }

  getSyncStatus(): SyncStatus {
    return {
      mode: "remote",
      connected: this.connected,
      pendingOperations: this.state.pendingOperations.length,
      clientVersion: APP_VERSION,
      message: this.connected
        ? this.state.pendingOperations.length > 0
          ? "有待同步更改"
          : "已连接同步服务器"
        : "离线模式，正在等待重连",
      ...(this.state.capabilities
        ? {
            serverVersion: this.state.capabilities.serverVersion,
            protocolVersion: this.state.capabilities.protocolVersion
          }
        : {}),
      ...(this.state.lastSyncedAt ? { lastSyncedAt: this.state.lastSyncedAt } : {}),
      ...(this.state.lastError ? { lastError: this.state.lastError } : {})
    };
  }

  subscribeToChanges(listener: (event: TodoChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async listTodoLists(): Promise<TodoListSummary[]> {
    return this.state.snapshot.lists.map(createSummaryFromDocument);
  }

  async createTodoList(request: CreateTodoListRequest): Promise<TodoListDocument> {
    const listId = request.id ?? createClientId("list");
    const operation: SyncOperation = {
      id: createClientId("op"),
      type: "createList",
      createdAt: new Date().toISOString(),
      payload: {
        listId,
        name: request.name
      }
    };
    await this.applyOperation(operation);
    return this.readTodoList(listId);
  }

  async openTodoList(): Promise<TodoListDocument | null> {
    return null;
  }

  async readTodoList(listId: string): Promise<TodoListDocument> {
    const document = this.state.snapshot.lists.find((list) => list.id === listId);
    if (!document) {
      throw new Error(JSON.stringify({ message: "TodoList 不存在", code: "LIST_NOT_FOUND" }));
    }

    return cloneDocument(document);
  }

  async addTodo(request: AddTodoRequest): Promise<TodoListDocument> {
    if (request.parentId) {
      await this.ensureNestedTodoSupport();
    }
    if (request.recurrence || request.recurrenceKey) {
      await this.ensureRecurringTodoSupport();
    }
    if (request.reminder) {
      await this.ensureDueDateReminderSupport();
    }

    const createdAt = new Date().toISOString();
    const payload: AddTodoOperation["payload"] = {
      listId: request.listId,
      todoId: request.todoId ?? createClientId("todo"),
      priority: request.priority,
      text: request.text,
      createdAt: request.createdAt ?? createdAt
    };
    if (request.dueDate) {
      payload.dueDate = request.dueDate;
    }
    if (request.parentId) {
      payload.parentId = request.parentId;
    }
    if (request.recurrence) {
      payload.recurrence = request.recurrence;
    }
    if (request.recurrenceKey) {
      payload.recurrenceKey = request.recurrenceKey;
    }
    if (request.reminder) {
      payload.reminder = request.reminder;
    }

    const operation: SyncOperation = {
      id: createClientId("op"),
      type: "addTodo",
      createdAt,
      payload
    };
    await this.applyOperation(operation);
    const document = await this.readTodoList(request.listId);
    const createdTodo = document.todos.find((todo) => todo.id === operation.payload.todoId);
    if (
      request.parentId &&
      createdTodo?.parentId !== request.parentId
    ) {
      throw createNestedTodoCompatibilityError();
    }
    if (request.recurrence && !hasMatchingRecurrence(createdTodo, request.recurrence)) {
      throw createRecurringTodoCompatibilityError();
    }
    if (request.reminder && !hasMatchingReminder(createdTodo, request.reminder)) {
      throw createDueDateReminderCompatibilityError();
    }
    return document;
  }

  async toggleTodo(request: ToggleTodoRequest): Promise<TodoListDocument> {
    const sourceTodo = this.requireDocument(request.listId).todos.find(
      (todo) => todo.id === request.todoId
    );
    const shouldCreateNextOccurrence = Boolean(
      request.completed && sourceTodo?.recurrence && !sourceTodo.completed
    );
    if (shouldCreateNextOccurrence) {
      await this.ensureRecurringTodoSupport();
    }
    const createdAt = new Date().toISOString();
    const payload: ToggleTodoOperation["payload"] = {
      ...request,
      completedAt: request.completed
        ? request.completedAt ?? createLocalCompletionTimestamp()
        : null
    };
    const operation: SyncOperation = {
      id: createClientId("op"),
      type: "toggleTodo",
      createdAt,
      payload
    };
    await this.applyOperation(operation);
    const document = await this.readTodoList(request.listId);
    if (
      shouldCreateNextOccurrence &&
      !document.todos.some(
        (todo) => todo.recurrenceKey === `${request.todoId}:${operation.payload.completedAt}`
      )
    ) {
      throw createRecurringTodoCompatibilityError();
    }
    return document;
  }

  async updateTodo(request: UpdateTodoRequest): Promise<TodoListDocument> {
    if (request.recurrence !== undefined) {
      await this.ensureRecurringTodoSupport();
    }
    if (request.reminder !== undefined) {
      await this.ensureDueDateReminderSupport();
    }
    const operation: SyncOperation = {
      id: createClientId("op"),
      type: "updateTodo",
      createdAt: new Date().toISOString(),
      payload: request
    };
    await this.applyOperation(operation);
    const document = await this.readTodoList(request.listId);
    const updatedTodo = document.todos.find((todo) => todo.id === request.todoId);
    if (
      request.recurrence !== undefined &&
      (request.recurrence === null
        ? updatedTodo?.recurrence !== undefined
        : !hasMatchingRecurrence(updatedTodo, request.recurrence))
    ) {
      throw createRecurringTodoCompatibilityError();
    }
    if (
      request.reminder !== undefined &&
      (request.reminder === null
        ? updatedTodo?.reminder !== undefined
        : !hasMatchingReminder(updatedTodo, request.reminder))
    ) {
      throw createDueDateReminderCompatibilityError();
    }
    return document;
  }

  async deleteTodo(request: DeleteTodoRequest): Promise<TodoListDocument> {
    const operation: SyncOperation = {
      id: createClientId("op"),
      type: "deleteTodo",
      createdAt: new Date().toISOString(),
      payload: request
    };
    await this.applyOperation(operation);
    return this.readTodoList(request.listId);
  }

  async reorderTodo(request: ReorderTodoRequest): Promise<TodoListDocument> {
    const operation: SyncOperation = {
      id: createClientId("op"),
      type: "reorderTodo",
      createdAt: new Date().toISOString(),
      payload: request
    };
    await this.applyOperation(operation);
    return this.readTodoList(request.listId);
  }

  async saveReview(request: SaveTodoReviewRequest): Promise<TodoListDocument> {
    const createdAt = request.createdAt ?? new Date().toISOString();
    const operation: SyncOperation = {
      id: createClientId("op"),
      type: "saveReview",
      createdAt,
      payload: {
        listId: request.listId,
        reviewId: request.reviewId ?? createClientId("review"),
        startDate: request.startDate,
        endDate: request.endDate,
        content: request.content,
        prompt: request.prompt
      }
    };
    await this.applyOperation(operation);
    return this.readTodoList(request.listId);
  }

  async removeTodoList(listId: string): Promise<TodoListSummary[]> {
    const operation: SyncOperation = {
      id: createClientId("op"),
      type: "removeList",
      createdAt: new Date().toISOString(),
      payload: { listId }
    };
    await this.applyOperation(operation);
    return this.listTodoLists();
  }

  async revealFile(): Promise<void> {
    throw new Error(JSON.stringify({ message: "远程列表没有本地文件位置", code: "REMOTE_ONLY" }));
  }

  async importMarkdown(request: ImportMarkdownRequest): Promise<TodoListDocument> {
    const listId = request.id ?? createClientId("list");
    const operation: SyncOperation = {
      id: createClientId("op"),
      type: "importMarkdown",
      createdAt: new Date().toISOString(),
      payload: {
        listId,
        name: request.name,
        markdown: request.markdown
      }
    };
    await this.applyOperation(operation);
    return this.readTodoList(listId);
  }

  async exportMarkdown(listId: string): Promise<ExportMarkdownResponse> {
    const response = await this.request<ExportMarkdownResponse>(`/api/lists/${listId}/markdown`, {
      method: "GET"
    }).catch(() => exportListToMarkdown(this.requireDocument(listId)));
    return response;
  }

  async retrySync(): Promise<void> {
    await this.refreshCapabilities();
    await this.refreshSnapshot(true);
    await this.flushPendingOperations(true);
  }

  async listBackups(): Promise<SyncBackupSummary[]> {
    await this.ensureBackupSupport();
    return this.request<SyncBackupSummary[]>("/api/backups", { method: "GET" });
  }

  async downloadBackup(backupId: string): Promise<SyncBackupRecord> {
    await this.ensureBackupSupport();
    return this.request<SyncBackupRecord>(`/api/backups/${encodeURIComponent(backupId)}`, {
      method: "GET"
    });
  }

  async restoreBackup(backupId: string): Promise<SyncBackupRestoreResponse> {
    await this.ensureBackupSupport();
    if (this.state.pendingOperations.length > 0) {
      throw new Error(
        JSON.stringify({
          message: "存在尚未同步的更改，请同步完成后再恢复备份。",
          code: "PENDING_SYNC_OPERATIONS"
        })
      );
    }
    const result = await this.request<SyncBackupRestoreResponse>(
      `/api/backups/${encodeURIComponent(backupId)}/restore`,
      { method: "POST", body: "{}" }
    );
    this.state.snapshot = result.snapshot;
    this.markSyncSuccess();
    this.persist();
    this.emitChange();
    return result;
  }

  dispose(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.socket?.close();
    this.socket = null;
    this.listeners.clear();
  }

  private async applyOperation(operation: SyncOperation): Promise<void> {
    this.state.snapshot = applySyncOperation(this.state.snapshot, operation);
    this.state.pendingOperations = [...this.state.pendingOperations, operation];
    this.persist();
    this.emitChange();
    await this.flushPendingOperations();
  }

  private async refreshSnapshot(throwOnError = false): Promise<void> {
    if (!this.state.config) {
      return;
    }

    try {
      const snapshot = await this.request<SyncServerSnapshot>("/api/snapshot", {
        method: "GET"
      });
      this.connected = true;
      this.state.snapshot = snapshot;
      this.markSyncSuccess();
      this.persist();
      this.emitChange();
    } catch (error) {
      this.connected = false;
      this.markSyncError(error);
      this.emitChange();
      if (throwOnError) throw error;
    }
  }

  private async flushPendingOperations(throwOnError = false): Promise<void> {
    if (this.flushing || this.state.pendingOperations.length === 0) {
      return;
    }

    this.flushing = true;
    let shouldFlushAgain = false;
    try {
      const body: SyncOperationRequest = {
        operations: this.state.pendingOperations
      };
      const result = await this.request<SyncOperationResponse>("/api/operations", {
        method: "POST",
        body: JSON.stringify(body)
      });
      this.connected = true;
      const acceptedIds = new Set(result.acceptedOperationIds);
      this.state.pendingOperations = this.state.pendingOperations.filter(
        (operation) => !acceptedIds.has(operation.id)
      );
      this.state.snapshot = applySyncOperations(result.snapshot, this.state.pendingOperations, {
        tolerateMissingDelete: true
      });
      this.markSyncSuccess();
      shouldFlushAgain = this.state.pendingOperations.length > 0;
      this.persist();
      this.emitChange();
    } catch (error) {
      this.connected = false;
      this.markSyncError(error);
      this.emitChange();
      if (throwOnError) throw error;
    } finally {
      this.flushing = false;
      if (shouldFlushAgain) {
        void this.flushPendingOperations();
      }
    }
  }

  private connect(): void {
    if (!this.state.config || this.socket) {
      return;
    }

    const socket = new WebSocket(createWebSocketUrl(this.state.config));
    this.socket = socket;

    socket.addEventListener("open", () => {
      this.connected = true;
      this.emitChange();
      this.refreshCapabilitiesInBackground();
      void this.refreshSnapshot().then(() => this.flushPendingOperations());
    });

    socket.addEventListener("message", (event) => {
      const message = parseRemoteMessage(event.data);
      if (!message) {
        return;
      }

      if (message.version > this.state.snapshot.version) {
        void this.refreshSnapshot().then(() => this.flushPendingOperations());
      }
    });

    socket.addEventListener("close", () => {
      if (this.socket === socket) {
        this.socket = null;
      }
      this.connected = false;
      this.emitChange();
      this.scheduleReconnect();
    });

    socket.addEventListener("error", () => {
      socket.close();
    });
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) {
      return;
    }

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
      void this.flushPendingOperations();
    }, 2500);
  }

  private async request<T>(path: string, init: RequestInit): Promise<T> {
    if (!this.state.config) {
      throw new Error("Missing remote config");
    }

    const response = await fetch(createApiUrl(this.state.config, path), {
      ...init,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.state.config.accessKey}`,
        ...init.headers
      }
    });
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { message?: string; code?: string }
        | null;
      throw new RemoteRequestError(
        response.status,
        payload?.code ?? "REMOTE_ERROR",
        payload?.message ?? "同步服务器请求失败"
      );
    }

    try {
      return (await response.json()) as T;
    } catch {
      throw new RemoteRequestError(
        response.status,
        "INVALID_REMOTE_RESPONSE",
        "同步服务器返回格式错误"
      );
    }
  }

  private async ensureNestedTodoSupport(): Promise<void> {
    if (this.nestedTodosSupported) {
      return;
    }

    let capabilities: unknown;
    try {
      capabilities = await this.refreshCapabilities();
    } catch (error) {
      if (
        error instanceof RemoteRequestError &&
        (error.status === 404 || error.code === "INVALID_REMOTE_RESPONSE")
      ) {
        throw createNestedTodoCompatibilityError();
      }
      if (error instanceof RemoteRequestError) {
        throw error;
      }
      // A disconnected client can still queue the child operation optimistically.
      return;
    }

    if (!supportsNestedTodos(capabilities)) {
      throw createNestedTodoCompatibilityError();
    }
    this.nestedTodosSupported = true;
  }

  private async refreshCapabilities(): Promise<SyncServerCapabilities> {
    const value = await this.request<unknown>("/api/capabilities", { method: "GET" });
    const capabilities = normalizeCapabilities(value);
    this.state.capabilities = capabilities;
    this.nestedTodosSupported = capabilities.features.nestedTodos;
    this.connected = true;
    delete this.state.lastError;
    this.persist();
    this.emitChange();
    return capabilities;
  }

  private refreshCapabilitiesInBackground(): void {
    void this.refreshCapabilities().catch((error: unknown) => {
      this.connected = false;
      this.markSyncError(error);
      this.emitChange();
    });
  }

  private async ensureBackupSupport(): Promise<void> {
    if (!this.state.capabilities) {
      await this.refreshCapabilities();
    }
    if (!this.state.capabilities?.features.backups) {
      throw new Error(
        JSON.stringify({
          message: "当前同步服务器不支持云端备份，请先升级服务端。",
          code: "REMOTE_SERVER_INCOMPATIBLE"
        })
      );
    }
  }

  private async ensureRecurringTodoSupport(): Promise<void> {
    if (this.state.capabilities?.features.recurringTodos) {
      return;
    }

    const hadKnownIncompatibleServer = Boolean(this.state.capabilities);
    try {
      const capabilities = await this.refreshCapabilities();
      if (capabilities.features.recurringTodos) {
        return;
      }
    } catch (error) {
      if (
        error instanceof RemoteRequestError &&
        error.status !== 404 &&
        error.code !== "INVALID_REMOTE_RESPONSE"
      ) {
        throw error;
      }
      if (!(error instanceof RemoteRequestError) && !hadKnownIncompatibleServer) {
        // An offline client with no capability record may queue the operation.
        return;
      }
    }

    throw createRecurringTodoCompatibilityError();
  }

  private async ensureDueDateReminderSupport(): Promise<void> {
    if (this.state.capabilities?.features.dueDateReminders) {
      return;
    }

    const hadKnownIncompatibleServer = Boolean(this.state.capabilities);
    try {
      const capabilities = await this.refreshCapabilities();
      if (capabilities.features.dueDateReminders) {
        return;
      }
    } catch (error) {
      if (
        error instanceof RemoteRequestError &&
        error.status !== 404 &&
        error.code !== "INVALID_REMOTE_RESPONSE"
      ) {
        throw error;
      }
      if (!(error instanceof RemoteRequestError) && !hadKnownIncompatibleServer) {
        return;
      }
    }

    throw createDueDateReminderCompatibilityError();
  }

  private markSyncSuccess(): void {
    this.state.lastSyncedAt = new Date().toISOString();
    delete this.state.lastError;
  }

  private markSyncError(error: unknown): void {
    this.state.lastError = readRemoteErrorMessage(error);
    this.persist();
  }

  private requireDocument(listId: string): TodoListDocument {
    const document = this.state.snapshot.lists.find((list) => list.id === listId);
    if (!document) {
      throw new Error(JSON.stringify({ message: "TodoList 不存在", code: "LIST_NOT_FOUND" }));
    }

    return document;
  }

  private emitChange(): void {
    const event = { version: this.state.snapshot.version };
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private persist(): void {
    writeStoredState(this.state);
  }
}

function createNestedTodoCompatibilityError(): Error {
  return new Error(
    JSON.stringify({
      message: "同步服务器版本过旧，不支持子待办，请先升级 VPS 服务端。",
      code: "REMOTE_SERVER_INCOMPATIBLE"
    })
  );
}

function createRecurringTodoCompatibilityError(): Error {
  return new Error(
    JSON.stringify({
      message: "同步服务器版本过旧，不支持重复待办，请先升级 VPS 服务端。",
      code: "REMOTE_SERVER_INCOMPATIBLE"
    })
  );
}

function createDueDateReminderCompatibilityError(): Error {
  return new Error(
    JSON.stringify({
      message: "同步服务器版本过旧，不支持到期提醒，请先升级 VPS 服务端。",
      code: "REMOTE_SERVER_INCOMPATIBLE"
    })
  );
}

function hasMatchingRecurrence(
  todo: TodoListDocument["todos"][number] | undefined,
  recurrence: NonNullable<AddTodoRequest["recurrence"]>
): boolean {
  return (
    todo?.recurrence?.unit === recurrence.unit &&
    todo.recurrence.interval === recurrence.interval
  );
}

function hasMatchingReminder(
  todo: TodoListDocument["todos"][number] | undefined,
  reminder: NonNullable<AddTodoRequest["reminder"]>
): boolean {
  return (
    todo?.reminder?.offsetDays === reminder.offsetDays &&
    todo.reminder.time === reminder.time
  );
}

function supportsNestedTodos(value: unknown): value is SyncServerCapabilities {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as { protocolVersion?: unknown; features?: unknown };
  if (typeof candidate.protocolVersion !== "number" || !candidate.features) {
    return false;
  }

  return (
    typeof candidate.features === "object" &&
    (candidate.features as { nestedTodos?: unknown }).nestedTodos === true
  );
}

function normalizeCapabilities(value: unknown): SyncServerCapabilities {
  const candidate = value as {
    protocolVersion?: unknown;
    serverVersion?: unknown;
    features?: {
      nestedTodos?: unknown;
      backups?: unknown;
      recurringTodos?: unknown;
      dueDateReminders?: unknown;
    };
  };
  return {
    protocolVersion:
      typeof candidate?.protocolVersion === "number" ? candidate.protocolVersion : 0,
    serverVersion:
      typeof candidate?.serverVersion === "string" ? candidate.serverVersion : "0.2.1",
    features: {
      nestedTodos: candidate?.features?.nestedTodos === true,
      backups: candidate?.features?.backups === true,
      recurringTodos: candidate?.features?.recurringTodos === true,
      dueDateReminders: candidate?.features?.dueDateReminders === true
    }
  };
}

function readRemoteErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) return "同步失败";
  try {
    const parsed = JSON.parse(error.message) as { message?: unknown };
    return typeof parsed.message === "string" ? parsed.message : error.message;
  } catch {
    return error.message || "同步失败";
  }
}

export function readRemoteConfig(): SyncServerConfig | null {
  const state = readStoredState();
  return state?.remoteModeEnabled ? state.config : null;
}

export function readSavedRemoteConfig(): SyncServerConfig | null {
  return readStoredState()?.config ?? null;
}

export function writeRemoteConfig(config: SyncServerConfig): void {
  const state = readStoredState() ?? {
    config: null,
    remoteModeEnabled: false,
    snapshot: createEmptySnapshot(),
    pendingOperations: []
  };
  writeStoredState({
    ...state,
    config: normalizeConfig(config),
    remoteModeEnabled: true
  });
}

export function disableRemoteMode(): void {
  const state = readStoredState();
  if (!state) {
    return;
  }

  writeStoredState({ ...state, remoteModeEnabled: false });
}

export function clearRemoteConfig(): void {
  const state = readStoredState() ?? {
    config: null,
    remoteModeEnabled: false,
    snapshot: createEmptySnapshot(),
    pendingOperations: []
  };

  writeStoredState({
    ...state,
    config: null,
    remoteModeEnabled: false,
    pendingOperations: []
  });
}

function readStoredState(): StoredRemoteState | null {
  const raw = window.localStorage.getItem(storageKey);
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as StoredRemoteState;
    return {
      config: parsed.config ? normalizeConfig(parsed.config) : null,
      remoteModeEnabled:
        typeof parsed.remoteModeEnabled === "boolean"
          ? parsed.remoteModeEnabled
          : Boolean(parsed.config),
      snapshot: parsed.snapshot ?? createEmptySnapshot(),
      pendingOperations: Array.isArray(parsed.pendingOperations)
        ? parsed.pendingOperations
        : [],
      ...(typeof parsed.lastSyncedAt === "string" ? { lastSyncedAt: parsed.lastSyncedAt } : {}),
      ...(typeof parsed.lastError === "string" ? { lastError: parsed.lastError } : {}),
      ...(parsed.capabilities ? { capabilities: normalizeCapabilities(parsed.capabilities) } : {})
    };
  } catch {
    return null;
  }
}

function writeStoredState(state: StoredRemoteState): void {
  window.localStorage.setItem(storageKey, JSON.stringify(state));
}

function normalizeConfig(config: SyncServerConfig): SyncServerConfig {
  return {
    serverUrl: config.serverUrl.replace(/\/+$/u, ""),
    accessKey: config.accessKey
  };
}

function createWebSocketUrl(config: SyncServerConfig): string {
  const url = new URL(config.serverUrl);
  const basePath = url.pathname.replace(/\/+$/u, "");
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = basePath ? `${basePath}-ws` : "/ws";
  url.search = new URLSearchParams({ token: config.accessKey }).toString();
  return url.toString();
}

function createApiUrl(config: SyncServerConfig, path: string): string {
  const url = new URL(config.serverUrl);
  const basePath = url.pathname.replace(/\/+$/u, "");
  if (basePath) {
    url.pathname = `${basePath}-api${path.replace(/^\/api/u, "")}`;
  } else {
    url.pathname = path;
  }
  return url.toString();
}

function parseRemoteMessage(value: unknown): RemoteMessage | null {
  if (typeof value !== "string") {
    return null;
  }

  try {
    const parsed = JSON.parse(value) as RemoteMessage;
    return typeof parsed.version === "number" ? parsed : null;
  } catch {
    return null;
  }
}

function cloneDocument(document: TodoListDocument): TodoListDocument {
  return {
    ...document,
    todos: document.todos.map((todo) => ({ ...todo })),
    reviews: (document.reviews ?? []).map((review) => ({ ...review }))
  };
}
