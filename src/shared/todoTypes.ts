export const PRIORITIES = ["P0", "P1", "P2"] as const;
export const APP_VERSION = "0.8.6";
export const TODO_REMINDER_OFFSETS = [0, 1, 3] as const;
export const TODO_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const CODEX_TASK_STATUSES = [
  "queued",
  "claimed",
  "in_progress",
  "self_checking",
  "pending_verification",
  "blocked",
  "returned",
  "completed",
  "cancelled"
] as const;
export const CODEX_RUN_STATUSES = [
  "claimed",
  "in_progress",
  "self_checking",
  "submitted",
  "blocked",
  "returned",
  "accepted",
  "cancelled"
] as const;

export type Priority = (typeof PRIORITIES)[number];
export type CodexTaskStatus = (typeof CODEX_TASK_STATUSES)[number];
export type CodexRunStatus = (typeof CODEX_RUN_STATUSES)[number];

export type TodoRecurrenceUnit = "day" | "week" | "month";
export type TodoWeekday = (typeof TODO_WEEKDAYS)[number];

export type TodoRecurrence = {
  unit: TodoRecurrenceUnit;
  interval: number;
  weekdays?: TodoWeekday[];
  dayOfMonth?: number;
  timeZone?: string;
  skippedDates?: string[];
};

export type TodoRecurrenceSeries = {
  id: string;
  anchorDate: string;
  occurrenceDate: string;
};

export type TodoReminderOffsetDays = (typeof TODO_REMINDER_OFFSETS)[number];

export type TodoReminder = {
  offsetDays: TodoReminderOffsetDays;
  time: string;
};

export type CodexProject = {
  id: string;
  name: string;
  repository?: string;
  createdAt: string;
  updatedAt: string;
};

export type CodexTaskLease = {
  id: string;
  owner: string;
  expiresAt: string;
  renewedAt: string;
};

export type CodexTaskWorkflow = {
  taskId: string;
  projectId: string;
  status: CodexTaskStatus;
  revision: number;
  lastTransitionId: string;
  acceptanceCriteria: string[];
  updatedAt: string;
  currentRunId?: string;
  lease?: CodexTaskLease;
};

export type CodexCheckStatus = "passed" | "failed" | "skipped";

export type CodexCheckEvidence = {
  id: string;
  label: string;
  status: CodexCheckStatus;
  command?: string;
  summary?: string;
};

export type CodexRunRecord = {
  id: string;
  taskId: string;
  projectId: string;
  attempt: number;
  status: CodexRunStatus;
  agent: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  summary?: string;
  branch?: string;
  commit?: string;
  changedFiles?: string[];
  checks?: CodexCheckEvidence[];
  blocker?: string;
  userFeedback?: string;
};

export type CodexRunEvidenceInput = {
  summary: string;
  branch?: string;
  commit?: string;
  changedFiles?: string[];
  checks?: CodexCheckEvidence[];
};

type CodexTransitionBase = {
  idempotencyKey: string;
  expectedRevision: number;
  at: string;
};

export type CodexTaskTransition =
  | (CodexTransitionBase & {
      action: "delegate";
      taskId: string;
      projectId: string;
      acceptanceCriteria: string[];
    })
  | (CodexTransitionBase & {
      action: "update_definition";
      projectId: string;
      acceptanceCriteria: string[];
    })
  | (CodexTransitionBase & {
      action: "claim";
      runId: string;
      leaseId: string;
      owner: string;
      leaseExpiresAt: string;
    })
  | (CodexTransitionBase & {
      action: "start" | "begin_self_check";
      runId: string;
      leaseId: string;
    })
  | (CodexTransitionBase & {
      action: "renew_lease";
      runId: string;
      leaseId: string;
      leaseExpiresAt: string;
    })
  | (CodexTransitionBase & {
      action: "submit_for_verification";
      runId: string;
      leaseId: string;
      evidence: CodexRunEvidenceInput;
    })
  | (CodexTransitionBase & {
      action: "block";
      runId: string;
      leaseId: string;
      reason: string;
      evidence?: CodexRunEvidenceInput;
    })
  | (CodexTransitionBase & {
      action: "approve";
      runId: string;
    })
  | (CodexTransitionBase & {
      action: "return";
      runId: string;
      feedback: string;
    })
  | (CodexTransitionBase & {
      action: "requeue" | "cancel";
    });

export type TodoDateMetadata = {
  createdAt?: string;
  completedAt?: string;
  dueDate?: string;
  dueTime?: string;
  recurrence?: TodoRecurrence;
  recurrenceSeries?: TodoRecurrenceSeries;
  recurrenceKey?: string;
  reminder?: TodoReminder;
  codex?: CodexTaskWorkflow;
};

export type TodoItem = TodoDateMetadata & {
  id: string;
  parentId?: string;
  priority: Priority;
  text: string;
  completed: boolean;
  updatedAt?: string;
  version?: number;
};

export type TodoListSummary = {
  id: string;
  name: string;
  filePath: string;
  storage: "managed" | "external" | "remote";
  updatedAt: string;
  version?: number;
};

export type TodoListDocument = TodoListSummary & {
  todos: TodoItem[];
  reviews?: TodoReviewRecord[];
  codexProjects?: CodexProject[];
  codexRuns?: CodexRunRecord[];
};

export type TodoReviewRecord = {
  id: string;
  kind: "ai";
  startDate: string;
  endDate: string;
  content: string;
  prompt: string;
  createdAt: string;
};

export type RuleReviewStatistics = {
  completed: number;
  rootCompleted: number;
  childCompleted: number;
  created: number;
  due: number;
  overdue: number;
  open: number;
  onTimeCompleted: number;
  lateCompleted: number;
  legacyCompletedWithoutDate: number;
  completedByPriority: Record<Priority, number>;
};

export type RuleReviewRecord = {
  id: string;
  kind: "rule";
  date: string;
  content: string;
  statistics: RuleReviewStatistics;
  ruleVersion: number;
  generatedAt: string;
};

export type CreateTodoListRequest = {
  id?: string;
  name: string;
  mode: "managed" | "external";
};

export type RenameTodoListRequest = {
  listId: string;
  name: string;
};

export type AddTodoRequest = {
  listId: string;
  todoId?: string;
  priority: Priority;
  text: string;
  createdAt?: string;
  dueDate?: string;
  dueTime?: string;
  parentId?: string;
  recurrence?: TodoRecurrence;
  recurrenceSeries?: TodoRecurrenceSeries;
  recurrenceKey?: string;
  reminder?: TodoReminder;
};

export type ToggleTodoRequest = {
  listId: string;
  todoId: string;
  completed: boolean;
  completedAt?: string | null;
};

export type UpdateTodoRequest = {
  listId: string;
  todoId: string;
  text: string;
  dueDate?: string | null;
  dueTime?: string | null;
  recurrence?: TodoRecurrence | null;
  recurrenceSeries?: TodoRecurrenceSeries | null;
  reminder?: TodoReminder | null;
};

export type DeleteTodoRequest = {
  listId: string;
  todoId: string;
};

export type ReorderTodoRequest = {
  listId: string;
  todoId: string;
  targetTodoId: string;
};

export type MoveTodoRequest = {
  listId: string;
  todoId: string;
  targetPriority: Priority;
  targetTodoId?: string;
};

export type SaveTodoReviewRequest = {
  listId: string;
  reviewId?: string;
  startDate: string;
  endDate: string;
  content: string;
  prompt: string;
  createdAt?: string;
};

export type SaveRuleReviewRequest = {
  date: string;
  content: string;
  statistics: RuleReviewStatistics;
  ruleVersion: number;
  generatedAt?: string;
};

export type SaveCodexProjectRequest = {
  listId: string;
  project: CodexProject;
};

export type TransitionCodexTaskRequest = {
  listId: string;
  todoId: string;
  transition: CodexTaskTransition;
};

export type ImportMarkdownRequest = {
  id?: string;
  name: string;
  markdown: string;
};

export type SaveMarkdownToLocalRequest = {
  id?: string;
  name: string;
  markdown: string;
};

export type ExportMarkdownResponse = {
  fileName: string;
  markdown: string;
};

export type SyncServerConfig = {
  serverUrl: string;
  accessKey: string;
};

export type LocalMirrorPayload = {
  formatVersion: 1;
  savedAt: string;
  snapshot: SyncServerSnapshot;
  pendingOperations: SyncOperation[];
};

export type LocalMirrorEnvelope = LocalMirrorPayload & {
  checksum: string;
};

export type LocalMirrorFileSlots = {
  latest: string | null;
  previous: string | null;
  location: string;
};

export type WriteLocalMirrorFileRequest = {
  content: string;
  previousContent?: string;
};

export type LocalMirrorWriteResult = {
  location: string;
};

export type LocalMirrorSource = "latest" | "previous";

export type SyncStatus = {
  mode: "local" | "remote";
  connected: boolean;
  pendingOperations: number;
  message: string;
  clientVersion?: string;
  serverVersion?: string;
  protocolVersion?: number;
  lastSyncedAt?: string;
  lastError?: string;
  localMirrorSource?: LocalMirrorSource;
  localMirrorSavedAt?: string;
  localMirrorLocation?: string;
  localMirrorError?: string;
};

export type TodoChangeEvent = {
  version: number;
};

export type CreateListOperation = {
  id: string;
  type: "createList";
  createdAt: string;
  payload: {
    listId: string;
    name: string;
  };
};

export type RemoveListOperation = {
  id: string;
  type: "removeList";
  createdAt: string;
  payload: {
    listId: string;
  };
};

export type RenameListOperation = {
  id: string;
  type: "renameList";
  createdAt: string;
  payload: RenameTodoListRequest;
};

export type AddTodoOperation = {
  id: string;
  type: "addTodo";
  createdAt: string;
  payload: {
    listId: string;
    todoId: string;
    priority: Priority;
    text: string;
    createdAt?: string;
    dueDate?: string;
    dueTime?: string;
    parentId?: string;
    recurrence?: TodoRecurrence;
    recurrenceSeries?: TodoRecurrenceSeries;
    recurrenceKey?: string;
    reminder?: TodoReminder;
  };
};

export type ToggleTodoOperation = {
  id: string;
  type: "toggleTodo";
  createdAt: string;
  payload: {
    listId: string;
    todoId: string;
    completed: boolean;
    completedAt?: string | null;
  };
};

export type UpdateTodoOperation = {
  id: string;
  type: "updateTodo";
  createdAt: string;
  payload: {
    listId: string;
    todoId: string;
    text: string;
    dueDate?: string | null;
    dueTime?: string | null;
    recurrence?: TodoRecurrence | null;
    recurrenceSeries?: TodoRecurrenceSeries | null;
    reminder?: TodoReminder | null;
  };
};

export type DeleteTodoOperation = {
  id: string;
  type: "deleteTodo";
  createdAt: string;
  payload: {
    listId: string;
    todoId: string;
  };
};

export type ReorderTodoOperation = {
  id: string;
  type: "reorderTodo";
  createdAt: string;
  payload: {
    listId: string;
    todoId: string;
    targetTodoId: string;
  };
};

export type MoveTodoOperation = {
  id: string;
  type: "moveTodo";
  createdAt: string;
  payload: MoveTodoRequest;
};

export type ImportMarkdownOperation = {
  id: string;
  type: "importMarkdown";
  createdAt: string;
  payload: {
    listId: string;
    name: string;
    markdown: string;
  };
};

export type SaveReviewOperation = {
  id: string;
  type: "saveReview";
  createdAt: string;
  payload: {
    listId: string;
    reviewId: string;
    startDate: string;
    endDate: string;
    content: string;
    prompt: string;
  };
};

export type SaveRuleReviewOperation = {
  id: string;
  type: "saveRuleReview";
  createdAt: string;
  payload: RuleReviewRecord;
};

export type SaveCodexProjectOperation = {
  id: string;
  type: "saveCodexProject";
  createdAt: string;
  payload: SaveCodexProjectRequest;
};

export type TransitionCodexTaskOperation = {
  id: string;
  type: "transitionCodexTask";
  createdAt: string;
  payload: TransitionCodexTaskRequest;
};

export type SyncOperation =
  | CreateListOperation
  | RemoveListOperation
  | RenameListOperation
  | AddTodoOperation
  | ToggleTodoOperation
  | UpdateTodoOperation
  | DeleteTodoOperation
  | ReorderTodoOperation
  | MoveTodoOperation
  | SaveReviewOperation
  | SaveRuleReviewOperation
  | SaveCodexProjectOperation
  | TransitionCodexTaskOperation
  | ImportMarkdownOperation;

export type SyncOperationRequest = {
  operations: SyncOperation[];
};

export type TodoApi = {
  listTodoLists: () => Promise<TodoListSummary[]>;
  createTodoList: (request: CreateTodoListRequest) => Promise<TodoListDocument>;
  renameTodoList: (request: RenameTodoListRequest) => Promise<TodoListDocument>;
  openTodoList: () => Promise<TodoListDocument | null>;
  readTodoList: (listId: string) => Promise<TodoListDocument>;
  addTodo: (request: AddTodoRequest) => Promise<TodoListDocument>;
  toggleTodo: (request: ToggleTodoRequest) => Promise<TodoListDocument>;
  updateTodo: (request: UpdateTodoRequest) => Promise<TodoListDocument>;
  deleteTodo: (request: DeleteTodoRequest) => Promise<TodoListDocument>;
  reorderTodo: (request: ReorderTodoRequest) => Promise<TodoListDocument>;
  moveTodo: (request: MoveTodoRequest) => Promise<TodoListDocument>;
  saveReview: (request: SaveTodoReviewRequest) => Promise<TodoListDocument>;
  saveCodexProject: (request: SaveCodexProjectRequest) => Promise<TodoListDocument>;
  transitionCodexTask: (request: TransitionCodexTaskRequest) => Promise<TodoListDocument>;
  listRuleReviews: () => Promise<RuleReviewRecord[]>;
  saveRuleReview: (request: SaveRuleReviewRequest) => Promise<RuleReviewRecord[]>;
  removeTodoList: (listId: string) => Promise<TodoListSummary[]>;
  revealFile: (listId: string) => Promise<void>;
  importMarkdown?: (request: ImportMarkdownRequest) => Promise<TodoListDocument>;
  exportMarkdown?: (listId: string) => Promise<ExportMarkdownResponse>;
  saveMarkdownToLocal?: (request: SaveMarkdownToLocalRequest) => Promise<TodoListDocument>;
  getSyncStatus?: () => SyncStatus;
  subscribeToChanges?: (listener: (event: TodoChangeEvent) => void) => () => void;
  retrySync?: () => Promise<void>;
  listBackups?: () => Promise<SyncBackupSummary[]>;
  getBackupPolicy?: () => Promise<SyncBackupPolicy | null>;
  downloadBackup?: (backupId: string) => Promise<SyncBackupRecord>;
  restoreBackup?: (backupId: string) => Promise<SyncBackupRestoreResponse>;
  readLocalMirrorFiles?: () => Promise<LocalMirrorFileSlots>;
  writeLocalMirrorFile?: (
    request: WriteLocalMirrorFileRequest
  ) => Promise<LocalMirrorWriteResult>;
};

export type ApiErrorPayload = {
  message: string;
  code: string;
};

export type SyncServerSnapshot = {
  version: number;
  lists: TodoListDocument[];
  ruleReviews: RuleReviewRecord[];
};

export type SyncServerCapabilities = {
  protocolVersion: number;
  serverVersion: string;
  features: {
    nestedTodos: boolean;
    backups: boolean;
    recurringTodos: boolean;
    multiWeekdayRecurrence: boolean;
    dueDateReminders: boolean;
    crossPriorityMoves: boolean;
    ruleBasedReviews: boolean;
    listRename: boolean;
    automaticRecurrenceDeadlines: boolean;
    codexTaskWorkflow: boolean;
  };
};

export type SyncBackupReason = "pre-write" | "daily" | "pre-restore";

export type SyncBackupRetention = {
  daily: number;
  preWrite: number;
  preRestore: number;
};

export type SyncBackupPolicy = SyncBackupRetention & {
  total: number;
};

export const DEFAULT_SYNC_BACKUP_RETENTION: SyncBackupRetention = {
  daily: 14,
  preWrite: 10,
  preRestore: 3
};

export type SyncBackupSummary = {
  id: string;
  createdAt: string;
  reason: SyncBackupReason;
  snapshotVersion: number;
  size: number;
};

export type SyncBackupRecord = Omit<SyncBackupSummary, "size"> & {
  formatVersion: 1;
  snapshot: SyncServerSnapshot;
};

export type SyncBackupRestoreResponse = {
  snapshot: SyncServerSnapshot;
  restoredBackupId: string;
  safetyBackupId: string;
};

export type SyncOperationResponse = {
  snapshot: SyncServerSnapshot;
  acceptedOperationIds: string[];
};
