import {
  applySyncOperation,
  applySyncOperations,
  createClientId,
  createEmptySnapshot,
  createSummaryFromDocument,
  exportListToMarkdown
} from "../../shared/syncModel";
import { createLocalCompletionTimestamp } from "../../shared/recurrence";
import { canonicalJson } from "../../shared/canonicalJson";
import {
  LocalMirrorCoordinator,
  normalizeSyncSnapshot,
  type LocalMirrorStatus,
  type LocalMirrorStorage
} from "./localMirror";
import {
  cloneRuleReviewRecord,
  createRuleReviewRecord
} from "../../shared/ruleReview";
import {
  APP_VERSION,
  type AddTodoRequest,
  type AddTodoOperation,
  type CreateTodoListRequest,
  type DeleteTodoRequest,
  type ExportMarkdownResponse,
  type ImportMarkdownRequest,
  type MoveTodoRequest,
  type RenameTodoListRequest,
  type ReorderTodoRequest,
  type RuleReviewRecord,
  type SaveRuleReviewRequest,
  type SaveCodexProjectRequest,
  type SaveTodoReviewRequest,
  type SyncBackupRecord,
  type SyncBackupPolicy,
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
  type TransitionCodexTaskRequest,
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

type RemoteConnectionPhase =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "offline"
  | "error"
  | "disposed";

type OperationWaiter = {
  resolve: () => void;
};

const storageKey = "markdown-todolist.remote-state.v1";
const remoteRequestTimeoutMs = 15_000;
const reconnectBaseDelayMs = 1_000;
const reconnectMaxDelayMs = 30_000;
const localMirrorRefreshIntervalMs = 24 * 60 * 60 * 1000;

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
  private flushPromise: Promise<void> | null = null;
  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private connectionGeneration = 0;
  private connectionPhase: RemoteConnectionPhase = "offline";
  private recoveryPromise: Promise<void> | null = null;
  private recoveryGeneration = -1;
  private activeRequestControllers = new Set<AbortController>();
  private operationWaiters = new Map<string, OperationWaiter>();
  private readonly localMirror: LocalMirrorCoordinator | null;
  private readonly localMirrorInitialization: Promise<void> | null;
  private localMirrorStatus: LocalMirrorStatus = {};
  private localMirrorRefreshTimer: number | null = null;
  private lifecycleListenersAttached = false;
  private listeners = new Set<(event: TodoChangeEvent) => void>();
  private nestedTodosSupported = false;
  private readonly handleOnline = (): void => this.restartConnectionImmediately();
  private readonly handleOffline = (): void => {
    if (this.connectionPhase === "disposed") return;
    this.connectionGeneration += 1;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.invalidateSocket();
    this.connected = false;
    this.connectionPhase = "offline";
    this.emitChange();
  };
  private readonly handleVisibilityChange = (): void => {
    if (document.visibilityState === "visible") {
      this.restartConnectionImmediately();
    }
  };

  constructor(
    config: SyncServerConfig,
    options: {
      remoteModeEnabled?: boolean;
      autoStart?: boolean;
      mirrorStorage?: LocalMirrorStorage | null;
    } = {}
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
    this.localMirror = options.mirrorStorage
      ? new LocalMirrorCoordinator(options.mirrorStorage, (status) => {
          this.localMirrorStatus = status;
          if (!this.isDisposed()) this.emitChange();
        })
      : null;
    this.nestedTodosSupported = Boolean(this.state.capabilities?.features.nestedTodos);
    writeStoredState(this.state);
    if (this.localMirror) {
      this.localMirrorInitialization = this.restoreLocalMirror(storedState);
      void this.localMirrorInitialization.finally(() => this.scheduleLocalMirrorRefresh());
    } else this.localMirrorInitialization = null;
    if (options.autoStart ?? true) {
      this.connectionPhase = "connecting";
      this.attachLifecycleListeners();
      this.connect();
      void this.runRecovery().catch(() => undefined);
    }
  }

  getSyncStatus(): SyncStatus {
    return {
      mode: "remote",
      connected: this.connected,
      pendingOperations: this.state.pendingOperations.length,
      clientVersion: APP_VERSION,
      message: this.getConnectionMessage(),
      ...(this.state.capabilities
        ? {
            serverVersion: this.state.capabilities.serverVersion,
            protocolVersion: this.state.capabilities.protocolVersion
          }
        : {}),
      ...(this.state.lastSyncedAt ? { lastSyncedAt: this.state.lastSyncedAt } : {}),
      ...(this.state.lastError ? { lastError: this.state.lastError } : {}),
      ...(this.localMirrorStatus.source
        ? { localMirrorSource: this.localMirrorStatus.source }
        : {}),
      ...(this.localMirrorStatus.savedAt
        ? { localMirrorSavedAt: this.localMirrorStatus.savedAt }
        : {}),
      ...(this.localMirrorStatus.location
        ? { localMirrorLocation: this.localMirrorStatus.location }
        : {}),
      ...(this.localMirrorStatus.error
        ? { localMirrorError: this.localMirrorStatus.error }
        : {})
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

  async renameTodoList(request: RenameTodoListRequest): Promise<TodoListDocument> {
    await this.ensureListRenameSupport();
    const operation: SyncOperation = {
      id: createClientId("op"),
      type: "renameList",
      createdAt: new Date().toISOString(),
      payload: request
    };
    await this.applyOperation(operation);
    return this.readTodoList(request.listId);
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
    if (request.recurrence?.weekdays?.length || request.recurrenceSeries !== undefined) {
      await this.ensureMultiWeekdayRecurrenceSupport();
    }
    if (request.reminder) {
      await this.ensureDueDateReminderSupport();
    }
    if (request.dueTime !== undefined || request.recurrence?.dayOfMonth !== undefined) {
      await this.ensureAutomaticRecurrenceDeadlineSupport();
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
    if (request.dueTime) {
      payload.dueTime = request.dueTime;
    }
    if (request.parentId) {
      payload.parentId = request.parentId;
    }
    if (request.recurrence) {
      payload.recurrence = request.recurrence;
    }
    if (request.recurrenceSeries) {
      payload.recurrenceSeries = request.recurrenceSeries;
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
    const requiresRemoteVerification = Boolean(
      request.parentId ||
        request.recurrence ||
        request.recurrenceSeries ||
        request.recurrenceKey ||
        request.dueTime ||
        request.reminder
    );
    await this.applyOperation(operation, requiresRemoteVerification);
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
    if (
      request.recurrenceSeries &&
      !hasMatchingRecurrenceSeries(createdTodo, request.recurrenceSeries)
    ) {
      throw createMultiWeekdayRecurrenceCompatibilityError();
    }
    if (request.reminder && !hasMatchingReminder(createdTodo, request.reminder)) {
      throw createDueDateReminderCompatibilityError();
    }
    if (request.dueTime && createdTodo?.dueTime !== request.dueTime) {
      throw createAutomaticRecurrenceDeadlineCompatibilityError();
    }
    return document;
  }

  async toggleTodo(request: ToggleTodoRequest): Promise<TodoListDocument> {
    const sourceTodo = this.requireDocument(request.listId).todos.find(
      (todo) => todo.id === request.todoId
    );
    const shouldCreateNextOccurrence = Boolean(
      request.completed &&
        sourceTodo?.recurrence &&
        !sourceTodo.recurrence.weekdays?.length &&
        !sourceTodo.completed
    );
    if (shouldCreateNextOccurrence) {
      await this.ensureRecurringTodoSupport();
      if (sourceTodo?.dueTime || sourceTodo?.recurrence?.dayOfMonth !== undefined) {
        await this.ensureAutomaticRecurrenceDeadlineSupport();
      }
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
    if (request.recurrence?.weekdays?.length || request.recurrenceSeries !== undefined) {
      await this.ensureMultiWeekdayRecurrenceSupport();
    }
    if (request.reminder !== undefined) {
      await this.ensureDueDateReminderSupport();
    }
    if (request.dueTime !== undefined || request.recurrence?.dayOfMonth !== undefined) {
      await this.ensureAutomaticRecurrenceDeadlineSupport();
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
      request.recurrenceSeries !== undefined &&
      (request.recurrenceSeries === null
        ? updatedTodo?.recurrenceSeries !== undefined
        : !hasMatchingRecurrenceSeries(updatedTodo, request.recurrenceSeries))
    ) {
      throw createMultiWeekdayRecurrenceCompatibilityError();
    }
    if (
      request.reminder !== undefined &&
      (request.reminder === null
        ? updatedTodo?.reminder !== undefined
        : !hasMatchingReminder(updatedTodo, request.reminder))
    ) {
      throw createDueDateReminderCompatibilityError();
    }
    if (
      request.dueTime !== undefined &&
      (request.dueTime === null
        ? updatedTodo?.dueTime !== undefined
        : updatedTodo?.dueTime !== request.dueTime)
    ) {
      throw createAutomaticRecurrenceDeadlineCompatibilityError();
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

  async moveTodo(request: MoveTodoRequest): Promise<TodoListDocument> {
    await this.ensureCrossPriorityMoveSupport();
    const operation: SyncOperation = {
      id: createClientId("op"),
      type: "moveTodo",
      createdAt: new Date().toISOString(),
      payload: request
    };
    await this.applyOperation(operation);
    const document = await this.readTodoList(request.listId);
    if (!todoFamilyHasPriority(document, request.todoId, request.targetPriority)) {
      throw createCrossPriorityMoveCompatibilityError();
    }
    return document;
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

  async saveCodexProject(
    request: SaveCodexProjectRequest
  ): Promise<TodoListDocument> {
    await this.ensureCodexTaskWorkflowSupport();
    const operation: SyncOperation = {
      id: createClientId("op"),
      type: "saveCodexProject",
      createdAt: request.project.updatedAt,
      payload: request
    };
    await this.applyOperation(operation);
    return this.readTodoList(request.listId);
  }

  async transitionCodexTask(
    request: TransitionCodexTaskRequest
  ): Promise<TodoListDocument> {
    await this.ensureCodexTaskWorkflowSupport();
    const operation: SyncOperation = {
      id: request.transition.idempotencyKey,
      type: "transitionCodexTask",
      createdAt: request.transition.at,
      payload: request
    };
    const current = this.state.snapshot.lists
      .find((list) => list.id === request.listId)
      ?.todos.find((todo) => todo.id === request.todoId);
    if (current?.codex?.lastTransitionId === operation.id) {
      return this.readTodoList(request.listId);
    }
    const pending = this.state.pendingOperations.find((item) => item.id === operation.id);
    if (pending) {
      if (canonicalJson(pending) !== canonicalJson(operation)) {
        throw new Error(
          JSON.stringify({
            message: "Codex 状态操作标识已被其他内容使用",
            code: "IDEMPOTENCY_CONFLICT"
          })
        );
      }
      await this.flushPendingOperations();
      return this.readTodoList(request.listId);
    }
    await this.applyOperation(operation);
    return this.readTodoList(request.listId);
  }

  async listRuleReviews(): Promise<RuleReviewRecord[]> {
    return this.state.snapshot.ruleReviews.map(cloneRuleReviewRecord);
  }

  async saveRuleReview(request: SaveRuleReviewRequest): Promise<RuleReviewRecord[]> {
    let review: RuleReviewRecord;
    try {
      review = createRuleReviewRecord(request);
    } catch {
      throw new Error(JSON.stringify({ message: "数据复盘记录无效", code: "INVALID_RULE_REVIEW" }));
    }
    await this.ensureRuleReviewSupport();
    const operation: SyncOperation = {
      id: createClientId("op"),
      type: "saveRuleReview",
      createdAt: review.generatedAt,
      payload: review
    };
    await this.applyOperation(operation, false);
    return this.listRuleReviews();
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
    try {
      await this.refreshCapabilities();
      await this.refreshSnapshot(true);
      await this.flushPendingOperations(true);
    } catch (error) {
      this.handleRequestFailure(error);
      throw error;
    }
  }

  async listBackups(): Promise<SyncBackupSummary[]> {
    await this.ensureBackupSupport();
    return this.request<SyncBackupSummary[]>("/api/backups", { method: "GET" });
  }

  async getBackupPolicy(): Promise<SyncBackupPolicy | null> {
    await this.ensureBackupSupport();
    try {
      const value = await this.request<unknown>("/api/backup-policy", { method: "GET" });
      return normalizeBackupPolicy(value);
    } catch (error) {
      if (error instanceof RemoteRequestError && error.status === 404) {
        return null;
      }
      throw error;
    }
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
    const snapshot = normalizeSyncSnapshot(result.snapshot);
    if (!snapshot) throw createInvalidRemoteResponseError();
    this.state.snapshot = snapshot;
    this.markSyncSuccess();
    this.persist();
    this.emitChange();
    return { ...result, snapshot };
  }

  dispose(): void {
    this.connectionGeneration += 1;
    this.connectionPhase = "disposed";
    this.connected = false;
    for (const controller of this.activeRequestControllers) controller.abort();
    this.activeRequestControllers.clear();
    this.resolveOperationWaiters();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.localMirrorRefreshTimer !== null) {
      window.clearTimeout(this.localMirrorRefreshTimer);
      this.localMirrorRefreshTimer = null;
    }
    this.detachLifecycleListeners();
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    this.listeners.clear();
  }

  private async applyOperation(
    operation: SyncOperation,
    waitForFlush = true
  ): Promise<void> {
    this.state.snapshot = applySyncOperation(this.state.snapshot, operation);
    this.state.pendingOperations = [...this.state.pendingOperations, operation];
    this.persist();
    this.emitChange();
    const hadActiveFlush = this.flushPromise !== null;
    const shouldWaitForReceipt = waitForFlush && !hadActiveFlush;
    const receipt = shouldWaitForReceipt
      ? new Promise<void>((resolve) => {
          this.operationWaiters.set(operation.id, { resolve });
        })
      : null;
    const flush = this.flushPendingOperations();
    if (receipt) {
      void flush.then(() => this.resolveOperationWaiter(operation.id));
      await receipt;
    }
  }

  private async refreshSnapshot(throwOnError = false): Promise<void> {
    if (!this.state.config) {
      return;
    }

    const generation = this.connectionGeneration;
    try {
      const response = await this.request<unknown>("/api/snapshot", {
        method: "GET"
      });
      const snapshot = normalizeSyncSnapshot(response);
      if (!snapshot) throw createInvalidRemoteResponseError();
      if (generation !== this.connectionGeneration || this.connectionPhase === "disposed") {
        return;
      }
      this.markConnectionHealthy();
      this.state.snapshot = applySyncOperations(snapshot, this.state.pendingOperations, {
        tolerateMissingDelete: true
      });
      this.markSyncSuccess();
      this.persist();
      this.emitChange();
    } catch (error) {
      if (generation !== this.connectionGeneration || this.connectionPhase === "disposed") {
        return;
      }
      this.handleRequestFailure(error);
      if (throwOnError) throw error;
    }
  }

  private flushPendingOperations(throwOnError = false): Promise<void> {
    if (this.state.pendingOperations.length === 0) return Promise.resolve();
    if (!this.flushPromise) {
      const flush = this.drainPendingOperations();
      this.flushPromise = flush;
      void flush.then(
        () => {
          if (this.flushPromise === flush) this.flushPromise = null;
        },
        () => {
          if (this.flushPromise === flush) this.flushPromise = null;
        }
      );
    }
    return throwOnError ? this.flushPromise : this.flushPromise.catch(() => undefined);
  }

  private async drainPendingOperations(): Promise<void> {
    try {
      while (
        this.state.pendingOperations.length > 0 &&
        !this.isDisposed()
      ) {
        const body: SyncOperationRequest = {
          operations: this.state.pendingOperations
        };
        const response = await this.request<unknown>("/api/operations", {
          method: "POST",
          body: JSON.stringify(body)
        });
        const result = parseSyncOperationResponse(response, body.operations);
        if (this.isDisposed()) return;
        this.markConnectionHealthy();
        const acceptedIds = new Set(result.acceptedOperationIds);
        for (const operationId of acceptedIds) this.resolveOperationWaiter(operationId);
        this.state.pendingOperations = this.state.pendingOperations.filter(
          (operation) => !acceptedIds.has(operation.id)
        );
        this.state.snapshot = applySyncOperations(result.snapshot, this.state.pendingOperations, {
          tolerateMissingDelete: true
        });
        this.markSyncSuccess();
        this.persist();
        this.emitChange();
      }
    } catch (error) {
      if (this.connectionPhase !== "disposed") this.handleRequestFailure(error);
      throw error;
    }
  }

  private resolveOperationWaiter(operationId: string): void {
    const waiter = this.operationWaiters.get(operationId);
    if (!waiter) return;
    this.operationWaiters.delete(operationId);
    waiter.resolve();
  }

  private resolveOperationWaiters(): void {
    const waiters = [...this.operationWaiters.values()];
    this.operationWaiters.clear();
    for (const waiter of waiters) waiter.resolve();
  }

  private connect(): void {
    if (!this.state.config || this.socket || this.connectionPhase === "disposed") {
      return;
    }

    this.connectionPhase = this.reconnectAttempt > 0 ? "reconnecting" : "connecting";
    this.emitChange();
    const socket = new WebSocket(createWebSocketUrl(this.state.config));
    this.socket = socket;

    socket.addEventListener("open", () => {
      if (this.socket !== socket) return;
      this.markConnectionHealthy();
      this.emitChange();
      void this.runRecovery().catch(() => undefined);
    });

    socket.addEventListener("message", (event) => {
      const message = parseRemoteMessage(event.data);
      if (!message) {
        return;
      }

      if (message.version > this.state.snapshot.version) {
        void this.runRecovery().catch(() => undefined);
      }
    });

    socket.addEventListener("close", () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.connectionGeneration += 1;
      this.connected = false;
      this.connectionPhase = isBrowserOffline() ? "offline" : "reconnecting";
      this.emitChange();
      this.scheduleReconnect();
    });

    socket.addEventListener("error", () => {
      socket.close();
    });
  }

  private scheduleReconnect(immediate = false): void {
    if (
      this.reconnectTimer !== null ||
      this.connectionPhase === "disposed" ||
      isBrowserOffline()
    ) {
      return;
    }

    this.connectionPhase = "reconnecting";
    const delay = immediate ? 0 : calculateReconnectDelay(this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
      void this.runRecovery().catch(() => undefined);
    }, delay);
  }

  private async request<T>(path: string, init: RequestInit): Promise<T> {
    if (!this.state.config) {
      throw new Error("Missing remote config");
    }
    if (this.connectionPhase === "disposed") {
      throw new DOMException("Remote API disposed", "AbortError");
    }

    const abortController = new AbortController();
    this.activeRequestControllers.add(abortController);
    const timeout = window.setTimeout(() => abortController.abort(), remoteRequestTimeoutMs);
    let response: Response;
    try {
      response = await fetch(createApiUrl(this.state.config, path), {
        ...init,
        signal: abortController.signal,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.state.config.accessKey}`,
          ...init.headers
        }
      });
    } finally {
      window.clearTimeout(timeout);
      this.activeRequestControllers.delete(abortController);
    }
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
    const generation = this.connectionGeneration;
    const value = await this.request<unknown>("/api/capabilities", { method: "GET" });
    const capabilities = normalizeCapabilities(value);
    if (generation !== this.connectionGeneration || this.connectionPhase === "disposed") {
      return capabilities;
    }
    this.state.capabilities = capabilities;
    this.nestedTodosSupported = capabilities.features.nestedTodos;
    this.markConnectionHealthy();
    delete this.state.lastError;
    this.persist();
    this.emitChange();
    return capabilities;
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

  private async ensureMultiWeekdayRecurrenceSupport(): Promise<void> {
    const knownCapabilities = this.state.capabilities;
    if (
      knownCapabilities &&
      knownCapabilities.protocolVersion >= 6 &&
      knownCapabilities.features.multiWeekdayRecurrence
    ) {
      return;
    }
    if (knownCapabilities) {
      throw createMultiWeekdayRecurrenceCompatibilityError();
    }

    try {
      const capabilities = await this.refreshCapabilities();
      if (
        capabilities.protocolVersion >= 6 &&
        capabilities.features.multiWeekdayRecurrence
      ) {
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
      if (!(error instanceof RemoteRequestError)) {
        return;
      }
    }

    throw createMultiWeekdayRecurrenceCompatibilityError();
  }

  private async ensureCrossPriorityMoveSupport(): Promise<void> {
    if (
      this.state.capabilities &&
      supportsCrossPriorityMoves(this.state.capabilities)
    ) {
      return;
    }

    try {
      const capabilities = await this.refreshCapabilities();
      if (supportsCrossPriorityMoves(capabilities)) {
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
    }

    throw createCrossPriorityMoveCompatibilityError();
  }

  private async ensureRuleReviewSupport(): Promise<void> {
    if (this.state.capabilities && supportsRuleBasedReviews(this.state.capabilities)) return;
    if (this.state.capabilities) throw createRuleReviewCompatibilityError();
    try {
      const capabilities = await this.refreshCapabilities();
      if (supportsRuleBasedReviews(capabilities)) return;
    } catch (error) {
      if (
        error instanceof RemoteRequestError &&
        error.status !== 404 &&
        error.code !== "INVALID_REMOTE_RESPONSE"
      ) {
        throw error;
      }
    }
    throw createRuleReviewCompatibilityError();
  }

  private async ensureListRenameSupport(): Promise<void> {
    if (this.state.capabilities && supportsListRename(this.state.capabilities)) return;
    if (this.state.capabilities) throw createListRenameCompatibilityError();
    try {
      const capabilities = await this.refreshCapabilities();
      if (supportsListRename(capabilities)) return;
    } catch (error) {
      if (
        error instanceof RemoteRequestError &&
        error.status !== 404 &&
        error.code !== "INVALID_REMOTE_RESPONSE"
      ) {
        throw error;
      }
    }
    throw createListRenameCompatibilityError();
  }

  private async ensureAutomaticRecurrenceDeadlineSupport(): Promise<void> {
    if (
      this.state.capabilities &&
      supportsAutomaticRecurrenceDeadlines(this.state.capabilities)
    ) {
      return;
    }
    if (this.state.capabilities) throw createAutomaticRecurrenceDeadlineCompatibilityError();
    try {
      const capabilities = await this.refreshCapabilities();
      if (supportsAutomaticRecurrenceDeadlines(capabilities)) return;
    } catch (error) {
      if (
        error instanceof RemoteRequestError &&
        error.status !== 404 &&
        error.code !== "INVALID_REMOTE_RESPONSE"
      ) {
        throw error;
      }
    }
    throw createAutomaticRecurrenceDeadlineCompatibilityError();
  }

  private async ensureCodexTaskWorkflowSupport(): Promise<void> {
    if (this.state.capabilities && supportsCodexTaskWorkflow(this.state.capabilities)) {
      return;
    }
    if (this.state.capabilities) throw createCodexTaskWorkflowCompatibilityError();
    try {
      const capabilities = await this.refreshCapabilities();
      if (supportsCodexTaskWorkflow(capabilities)) return;
    } catch (error) {
      if (
        error instanceof RemoteRequestError &&
        error.status !== 404 &&
        error.code !== "INVALID_REMOTE_RESPONSE"
      ) {
        throw error;
      }
    }
    throw createCodexTaskWorkflowCompatibilityError();
  }

  private markSyncSuccess(): void {
    this.state.lastSyncedAt = new Date().toISOString();
    delete this.state.lastError;
  }

  private isDisposed(): boolean {
    return this.connectionPhase === "disposed";
  }

  private markSyncError(error: unknown): void {
    if (this.connectionPhase === "disposed") return;
    this.state.lastError = readRemoteErrorMessage(error);
    this.persist();
  }

  private markConnectionHealthy(): void {
    this.connected = true;
    this.connectionPhase = "connected";
    this.reconnectAttempt = 0;
  }

  private handleRequestFailure(error: unknown): void {
    if (this.connectionPhase === "disposed") return;
    this.markSyncError(error);
    if (error instanceof RemoteRequestError) {
      if (error.status === 401 || error.status === 403) {
        this.connected = false;
        this.connectionPhase = "error";
      } else if (error.status === 408 || error.status === 429 || error.status >= 500) {
        this.connected = false;
        this.connectionPhase = "reconnecting";
        this.invalidateSocket();
        this.scheduleReconnect();
      } else {
        this.connected = true;
        this.connectionPhase = "connected";
      }
      this.emitChange();
      return;
    }
    this.connected = false;
    this.connectionPhase = isBrowserOffline() ? "offline" : "reconnecting";
    this.emitChange();
    this.invalidateSocket();
    this.scheduleReconnect();
  }

  private runRecovery(): Promise<void> {
    const generation = this.connectionGeneration;
    if (this.recoveryPromise && this.recoveryGeneration === generation) {
      return this.recoveryPromise;
    }
    const recovery = (async (): Promise<void> => {
      await this.refreshCapabilities();
      if (generation !== this.connectionGeneration) return;
      await this.refreshSnapshot(true);
      if (generation !== this.connectionGeneration) return;
      await this.flushPendingOperations(true);
    })().catch((error: unknown) => {
      if (generation === this.connectionGeneration) this.handleRequestFailure(error);
      throw error;
    });
    this.recoveryPromise = recovery;
    this.recoveryGeneration = generation;
    void recovery.then(
      () => {
        if (this.recoveryPromise === recovery) this.recoveryPromise = null;
      },
      () => {
        if (this.recoveryPromise === recovery) this.recoveryPromise = null;
      }
    );
    return recovery;
  }

  private restartConnectionImmediately(): void {
    if (this.connectionPhase === "disposed") return;
    this.connectionGeneration += 1;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.invalidateSocket();
    this.reconnectAttempt = 0;
    this.scheduleReconnect(true);
  }

  private invalidateSocket(): void {
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  private attachLifecycleListeners(): void {
    if (this.lifecycleListenersAttached) return;
    window.addEventListener?.("online", this.handleOnline);
    window.addEventListener?.("offline", this.handleOffline);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
    }
    this.lifecycleListenersAttached = true;
  }

  private detachLifecycleListeners(): void {
    if (!this.lifecycleListenersAttached) return;
    window.removeEventListener?.("online", this.handleOnline);
    window.removeEventListener?.("offline", this.handleOffline);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    }
    this.lifecycleListenersAttached = false;
  }

  private getConnectionMessage(): string {
    if (this.connectionPhase === "connected") {
      return this.state.pendingOperations.length > 0
        ? `${this.state.pendingOperations.length} 项更改等待同步`
        : "已连接同步服务器";
    }
    if (this.connectionPhase === "connecting") return "正在连接同步服务器";
    if (this.connectionPhase === "reconnecting") {
      return this.state.pendingOperations.length > 0
        ? `正在重连，${this.state.pendingOperations.length} 项更改已安全保存在本机`
        : "连接中断，正在自动重连";
    }
    if (this.connectionPhase === "offline") {
      return this.state.pendingOperations.length > 0
        ? `离线，${this.state.pendingOperations.length} 项更改等待同步`
        : "当前离线，将在网络恢复后自动连接";
    }
    if (this.connectionPhase === "error") return "同步认证或配置错误";
    return "同步连接已关闭";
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
    if (!this.localMirror) return;
    if (!this.localMirrorInitialization) {
      this.localMirror.scheduleWrite(this.state.snapshot, this.state.pendingOperations);
      return;
    }
    void this.localMirrorInitialization.then(() => {
      if (!this.isDisposed()) {
        this.localMirror?.scheduleWrite(this.state.snapshot, this.state.pendingOperations);
      }
    });
  }

  async waitForLocalMirrorIdle(): Promise<void> {
    await this.localMirrorInitialization;
    await this.localMirror?.waitForIdle();
  }

  private async restoreLocalMirror(
    storedState: StoredRemoteState | null
  ): Promise<void> {
    if (!this.localMirror) return;
    const selection = await this.localMirror.initialize();
    if (this.isDisposed()) return;
    if (
      selection &&
      shouldRestoreLocalMirror(storedState, this.state, selection.envelope)
    ) {
      this.state.snapshot = selection.envelope.snapshot;
      this.state.pendingOperations = selection.envelope.pendingOperations;
      writeStoredState(this.state);
      this.emitChange();
    }
    this.localMirror.scheduleWrite(
      this.state.snapshot,
      this.state.pendingOperations,
      selection?.source === "previous"
    );
  }

  private scheduleLocalMirrorRefresh(): void {
    if (!this.localMirror || this.isDisposed() || this.localMirrorRefreshTimer !== null) return;
    this.localMirrorRefreshTimer = window.setTimeout(() => {
      this.localMirrorRefreshTimer = null;
      if (this.isDisposed()) return;
      this.localMirror?.scheduleWrite(this.state.snapshot, this.state.pendingOperations, true);
      this.scheduleLocalMirrorRefresh();
    }, localMirrorRefreshIntervalMs);
  }
}

function shouldRestoreLocalMirror(
  storedState: StoredRemoteState | null,
  currentState: StoredRemoteState,
  mirror: { snapshot: SyncServerSnapshot; pendingOperations: SyncOperation[] }
): boolean {
  if (!storedState) return true;
  if (mirror.snapshot.version !== currentState.snapshot.version) {
    return (
      mirror.snapshot.version > currentState.snapshot.version &&
      containsPendingOperations(mirror.pendingOperations, currentState.pendingOperations)
    );
  }
  if (canonicalJson(mirror.snapshot) !== canonicalJson(currentState.snapshot)) return false;
  if (mirror.pendingOperations.length <= currentState.pendingOperations.length) return false;
  return containsPendingOperations(mirror.pendingOperations, currentState.pendingOperations);
}

function containsPendingOperations(
  candidate: SyncOperation[],
  required: SyncOperation[]
): boolean {
  const mirrorOperations = new Map(
    candidate.map((operation) => [operation.id, canonicalJson(operation)])
  );
  return required.every(
    (operation) => mirrorOperations.get(operation.id) === canonicalJson(operation)
  );
}

export function calculateReconnectDelay(
  attempt: number,
  randomValue = Math.random()
): number {
  const exponentialDelay = Math.min(
    reconnectMaxDelayMs,
    reconnectBaseDelayMs * 2 ** Math.max(0, Math.trunc(attempt))
  );
  const jitter = 0.8 + Math.min(1, Math.max(0, randomValue)) * 0.4;
  return Math.min(reconnectMaxDelayMs, Math.round(exponentialDelay * jitter));
}

function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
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

function createMultiWeekdayRecurrenceCompatibilityError(): Error {
  return new Error(
    JSON.stringify({
      message: "同步服务器版本过旧，不支持多星期重复，请先升级 VPS 服务端。",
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

function createCrossPriorityMoveCompatibilityError(): Error {
  return new Error(
    JSON.stringify({
      message: "同步服务器版本过旧，不支持跨优先级移动，请先升级 VPS 服务端。",
      code: "REMOTE_SERVER_INCOMPATIBLE"
    })
  );
}

function createRuleReviewCompatibilityError(): Error {
  return new Error(
    JSON.stringify({
      message: "同步服务器版本过旧或暂时无法确认能力，不支持数据复盘，请联网升级 VPS 服务端。",
      code: "REMOTE_SERVER_INCOMPATIBLE"
    })
  );
}

function createListRenameCompatibilityError(): Error {
  return new Error(
    JSON.stringify({
      message: "同步服务器版本过旧或暂时无法确认能力，不支持列表重命名，请联网升级 VPS 服务端。",
      code: "REMOTE_SERVER_INCOMPATIBLE"
    })
  );
}

function createAutomaticRecurrenceDeadlineCompatibilityError(): Error {
  return new Error(
    JSON.stringify({
      message: "同步服务器版本过旧或暂时无法确认能力，不支持自动周期截止日期，请联网升级 VPS 服务端。",
      code: "REMOTE_SERVER_INCOMPATIBLE"
    })
  );
}

function createCodexTaskWorkflowCompatibilityError(): Error {
  return new Error(
    JSON.stringify({
      message: "同步服务器版本过旧或暂时无法确认能力，不支持 Codex 项目任务，请联网升级 VPS 服务端。",
      code: "REMOTE_SERVER_INCOMPATIBLE"
    })
  );
}

function todoFamilyHasPriority(
  document: TodoListDocument,
  todoId: string,
  priority: MoveTodoRequest["targetPriority"]
): boolean {
  const familyIds = new Set([todoId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const todo of document.todos) {
      if (todo.parentId && familyIds.has(todo.parentId) && !familyIds.has(todo.id)) {
        familyIds.add(todo.id);
        changed = true;
      }
    }
  }
  return (
    document.todos.some((todo) => todo.id === todoId) &&
    document.todos
      .filter((todo) => familyIds.has(todo.id))
      .every((todo) => todo.priority === priority)
  );
}

function hasMatchingRecurrence(
  todo: TodoListDocument["todos"][number] | undefined,
  recurrence: NonNullable<AddTodoRequest["recurrence"]>
): boolean {
  return (
    todo?.recurrence?.unit === recurrence.unit &&
    todo.recurrence.interval === recurrence.interval &&
    todo.recurrence.dayOfMonth === recurrence.dayOfMonth &&
    arraysEqual(todo.recurrence.weekdays, recurrence.weekdays) &&
    todo.recurrence.timeZone === recurrence.timeZone &&
    stringArraysEqual(todo.recurrence.skippedDates, recurrence.skippedDates)
  );
}

function arraysEqual(left: number[] | undefined, right: number[] | undefined): boolean {
  if (!left || !right) return left === right;
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function stringArraysEqual(left: string[] | undefined, right: string[] | undefined): boolean {
  if (!left || !right) return left === right;
  return left.length === right.length && left.every((value, index) => value === right[index]);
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

function hasMatchingRecurrenceSeries(
  todo: TodoListDocument["todos"][number] | undefined,
  series: NonNullable<AddTodoRequest["recurrenceSeries"]>
): boolean {
  return (
    todo?.recurrenceSeries?.id === series.id &&
    todo.recurrenceSeries.anchorDate === series.anchorDate &&
    todo.recurrenceSeries.occurrenceDate === series.occurrenceDate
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

function supportsCrossPriorityMoves(capabilities: SyncServerCapabilities): boolean {
  return capabilities.protocolVersion >= 5 && capabilities.features.crossPriorityMoves;
}

function supportsRuleBasedReviews(capabilities: SyncServerCapabilities): boolean {
  return capabilities.protocolVersion >= 7 && capabilities.features.ruleBasedReviews;
}

function supportsListRename(capabilities: SyncServerCapabilities): boolean {
  return capabilities.protocolVersion >= 8 && capabilities.features.listRename;
}

function supportsAutomaticRecurrenceDeadlines(
  capabilities: SyncServerCapabilities
): boolean {
  return (
    capabilities.protocolVersion >= 9 &&
    capabilities.features.automaticRecurrenceDeadlines
  );
}

function supportsCodexTaskWorkflow(capabilities: SyncServerCapabilities): boolean {
  return capabilities.protocolVersion >= 10 && capabilities.features.codexTaskWorkflow;
}

function normalizeBackupPolicy(value: unknown): SyncBackupPolicy | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<SyncBackupPolicy>;
  if (
    !isPositiveInteger(candidate.daily) ||
    !isPositiveInteger(candidate.preWrite) ||
    !isPositiveInteger(candidate.preRestore)
  ) {
    return null;
  }
  return {
    daily: candidate.daily,
    preWrite: candidate.preWrite,
    preRestore: candidate.preRestore,
    total: candidate.daily + candidate.preWrite + candidate.preRestore
  };
}

function parseSyncOperationResponse(
  value: unknown,
  operations: SyncOperation[]
): SyncOperationResponse {
  if (!value || typeof value !== "object") throw createInvalidRemoteResponseError();
  const candidate = value as {
    snapshot?: unknown;
    acceptedOperationIds?: unknown;
  };
  const snapshot = normalizeSyncSnapshot(candidate.snapshot);
  if (
    !snapshot ||
    !Array.isArray(candidate.acceptedOperationIds)
  ) {
    throw createInvalidRemoteResponseError();
  }

  const acceptedOperationIds = candidate.acceptedOperationIds;
  const expectedIds = new Set(operations.map((operation) => operation.id));
  const acceptedIds = new Set<string>();
  for (const operationId of acceptedOperationIds) {
    if (
      typeof operationId !== "string" ||
      !expectedIds.has(operationId) ||
      acceptedIds.has(operationId)
    ) {
      throw createInvalidRemoteResponseError();
    }
    acceptedIds.add(operationId);
  }
  if (acceptedIds.size !== expectedIds.size) throw createInvalidRemoteResponseError();

  return {
    snapshot,
    acceptedOperationIds: [...acceptedIds]
  };
}

function createInvalidRemoteResponseError(): RemoteRequestError {
  return new RemoteRequestError(200, "INVALID_REMOTE_RESPONSE", "同步服务器返回格式错误");
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function normalizeCapabilities(value: unknown): SyncServerCapabilities {
  const candidate = value as {
    protocolVersion?: unknown;
    serverVersion?: unknown;
    features?: {
      nestedTodos?: unknown;
      backups?: unknown;
      recurringTodos?: unknown;
      multiWeekdayRecurrence?: unknown;
      dueDateReminders?: unknown;
      crossPriorityMoves?: unknown;
      ruleBasedReviews?: unknown;
      listRename?: unknown;
      automaticRecurrenceDeadlines?: unknown;
      codexTaskWorkflow?: unknown;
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
      multiWeekdayRecurrence: candidate?.features?.multiWeekdayRecurrence === true,
      dueDateReminders: candidate?.features?.dueDateReminders === true,
      crossPriorityMoves: candidate?.features?.crossPriorityMoves === true,
      ruleBasedReviews: candidate?.features?.ruleBasedReviews === true,
      listRename: candidate?.features?.listRename === true,
      automaticRecurrenceDeadlines:
        candidate?.features?.automaticRecurrenceDeadlines === true,
      codexTaskWorkflow: candidate?.features?.codexTaskWorkflow === true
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
    const snapshot = normalizeSyncSnapshot(parsed.snapshot);
    return {
      config: parsed.config ? normalizeConfig(parsed.config) : null,
      remoteModeEnabled:
        typeof parsed.remoteModeEnabled === "boolean"
          ? parsed.remoteModeEnabled
          : Boolean(parsed.config),
      snapshot: snapshot ?? createEmptySnapshot(),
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
    todos: document.todos.map((todo) => ({
      ...todo,
      ...(todo.codex
        ? {
            codex: {
              ...todo.codex,
              acceptanceCriteria: [...todo.codex.acceptanceCriteria],
              ...(todo.codex.lease ? { lease: { ...todo.codex.lease } } : {})
            }
          }
        : {})
    })),
    reviews: (document.reviews ?? []).map((review) => ({ ...review })),
    codexProjects: (document.codexProjects ?? []).map((project) => ({ ...project })),
    codexRuns: (document.codexRuns ?? []).map((run) => ({
      ...run,
      ...(run.changedFiles ? { changedFiles: [...run.changedFiles] } : {}),
      ...(run.checks ? { checks: run.checks.map((check) => ({ ...check })) } : {})
    }))
  };
}
