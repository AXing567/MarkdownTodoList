import type {
  AddTodoRequest,
  CreateTodoListRequest,
  DeleteTodoRequest,
  MoveTodoRequest,
  RenameTodoListRequest,
  ReorderTodoRequest,
  RuleReviewRecord,
  RuleReviewStatistics,
  SaveRuleReviewRequest,
  SaveTodoReviewRequest,
  SyncBackupPolicy,
  SyncBackupRecord,
  SyncBackupSummary,
  SyncStatus,
  TodoItem,
  TodoListDocument,
  TodoListSummary,
  ToggleTodoRequest,
  UpdateTodoRequest
} from "./todoTypes";
import type {
  AddCodexReviewCommentRequest,
  CodexRunReview,
  CodexRunnerSnapshot,
  RemoveCodexReviewCommentRequest,
  SaveCodexRunnerProjectRequest
} from "./codexRunner";

export const CODEX_PLUGIN_BRIDGE_PROTOCOL = 1;
export const CODEX_PLUGIN_BRIDGE_MAX_REQUEST_BYTES = 256 * 1024;

export const codexPluginBridgeChannels = {
  request: "codex-plugin-bridge:request",
  response: "codex-plugin-bridge:response"
} as const;

export type CodexPluginBridgeDescriptor = {
  protocolVersion: typeof CODEX_PLUGIN_BRIDGE_PROTOCOL;
  host: "127.0.0.1";
  port: number;
  token: string;
  pid: number;
  updatedAt: string;
};

export type CodexPluginDashboardRequest = {
  listId?: string;
  includeBackups?: boolean;
};

export type CodexPluginSearchRequest = {
  query: string;
  listId?: string;
  scope?: "list" | "all";
  includeCompleted?: boolean;
};

export type CodexPluginSearchMatch = {
  listId: string;
  listName: string;
  todo: TodoItem;
};

export type CodexPluginSearchResult = {
  query: string;
  matches: CodexPluginSearchMatch[];
};

export type CodexPluginRuleReviewDraft = {
  id: string;
  date: string;
  content: string;
  statistics: RuleReviewStatistics;
  ruleVersion: number;
};

export type CodexPluginDashboard = {
  protocolVersion: typeof CODEX_PLUGIN_BRIDGE_PROTOCOL;
  lists: TodoListSummary[];
  selectedListId: string | null;
  document: TodoListDocument | null;
  ruleReviews: RuleReviewRecord[];
  syncStatus: SyncStatus;
  codex: CodexRunnerSnapshot | null;
  backups?: SyncBackupSummary[];
  backupPolicy?: SyncBackupPolicy | null;
};

export type CodexPluginDelegateRequest = {
  listId: string;
  todoId: string;
  projectId: string;
  acceptanceCriteria: string[];
};

export type CodexPluginTaskActionRequest = {
  listId: string;
  todoId: string;
  action: "approve" | "return" | "requeue" | "cancel";
  feedback?: string;
};

type CodexPluginBridgePayloads = {
  "dashboard.get": CodexPluginDashboardRequest;
  "todo.search": CodexPluginSearchRequest;
  "list.create": CreateTodoListRequest;
  "list.rename": RenameTodoListRequest;
  "list.remove": { listId: string };
  "todo.add": AddTodoRequest;
  "todo.toggle": ToggleTodoRequest;
  "todo.update": UpdateTodoRequest;
  "todo.delete": DeleteTodoRequest;
  "todo.reorder": ReorderTodoRequest;
  "todo.move": MoveTodoRequest;
  "review.save": SaveTodoReviewRequest;
  "rule-review.preview": { date: string };
  "rule-review.save": SaveRuleReviewRequest;
  "sync.retry": Record<string, never>;
  "backup.download": { backupId: string };
  "backup.restore": { backupId: string };
  "codex.project.save": SaveCodexRunnerProjectRequest;
  "codex.project.select": { projectId: string };
  "codex.task.delegate": CodexPluginDelegateRequest;
  "codex.run.next": { listId: string };
  "codex.run.stop": { runId: string };
  "codex.task.action": CodexPluginTaskActionRequest;
  "codex.review.get": { runId: string };
  "codex.review.comment.add": AddCodexReviewCommentRequest;
  "codex.review.comment.remove": RemoveCodexReviewCommentRequest;
};

export type CodexPluginBridgeMethod = keyof CodexPluginBridgePayloads;

export type CodexPluginBridgeRequest = {
  [Method in CodexPluginBridgeMethod]: {
    id: string;
    method: Method;
    payload: CodexPluginBridgePayloads[Method];
  }
}[CodexPluginBridgeMethod];

export type CodexPluginBridgeResult =
  | CodexPluginDashboard
  | CodexPluginSearchResult
  | CodexPluginRuleReviewDraft
  | CodexRunReview
  | SyncBackupRecord
  | null;

export type CodexPluginBridgeError = {
  code: string;
  message: string;
};

export type CodexPluginBridgeResponse =
  | { id: string; ok: true; result: CodexPluginBridgeResult }
  | { id: string; ok: false; error: CodexPluginBridgeError };

export type CodexPluginBridgeApi = {
  subscribe: (listener: (request: CodexPluginBridgeRequest) => void) => () => void;
  respond: (response: CodexPluginBridgeResponse) => void;
};
