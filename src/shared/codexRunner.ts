import type {
  CodexProject,
  CodexRunRecord,
  CodexTaskTransition,
  CodexTaskWorkflow,
  Priority,
  TodoItem
} from "./todoTypes";

export const CODEX_RUNNER_STATE_VERSION = 2;

export const codexRunnerChannels = {
  getSnapshot: "codex-runner:get-snapshot",
  saveProject: "codex-runner:save-project",
  transitionTask: "codex-runner:transition-task",
  selectProject: "codex-runner:select-project",
  start: "codex-runner:start",
  stop: "codex-runner:stop",
  updateWorkflow: "codex-runner:update-workflow",
  acknowledgeOutcome: "codex-runner:acknowledge-outcome",
  accept: "codex-runner:accept",
  getReview: "codex-runner:get-review",
  addReviewComment: "codex-runner:add-review-comment",
  removeReviewComment: "codex-runner:remove-review-comment",
  revealWorkspace: "codex-runner:reveal-workspace",
  snapshotChanged: "codex-runner:snapshot-changed"
} as const;

export type CodexRunnerPhase =
  | "preparing"
  | "running"
  | "stopping"
  | "succeeded"
  | "failed"
  | "stopped"
  | "awaiting_verification"
  | "blocked"
  | "returned"
  | "cancelled"
  | "accepted";

export type CodexProjectBinding = {
  projectId: string;
  repositoryPath: string;
  repositoryName: string;
  updatedAt: string;
};

export type CodexLocalTask = TodoItem & { codex: CodexTaskWorkflow };

export type CodexLocalWorkspace = {
  listId: string;
  projects: CodexProject[];
  tasks: CodexLocalTask[];
  runs: CodexRunRecord[];
};

export type CodexLocalTodoSource = {
  id: string;
  priority: Priority;
  text: string;
  completed: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type SaveCodexRunnerProjectRequest = {
  listId: string;
  project: CodexProject;
};

export type TransitionCodexRunnerTaskRequest = {
  listId: string;
  source: CodexLocalTodoSource;
  transition: CodexTaskTransition;
};

export type CodexRunnerCheck = {
  id: string;
  label: string;
  status: "passed" | "failed" | "skipped";
  summary?: string;
};

export type CodexRunnerResult = {
  summary: string;
  branch: string;
  commit?: string;
  changedFiles: string[];
  checks: CodexRunnerCheck[];
};

export type StartCodexRunnerRequest = {
  listId: string;
  todoId: string;
  taskId: string;
  projectId: string;
  projectName: string;
  runId: string;
  text: string;
  acceptanceCriteria: string[];
  workflowRevision: number;
  leaseId: string;
  leaseExpiresAt: string;
  previousFeedback?: string;
};

export type CodexDiffLine = {
  kind: "context" | "add" | "delete";
  oldLine?: number;
  newLine?: number;
  text: string;
};

export type CodexDiffHunk = {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: CodexDiffLine[];
};

export type CodexDiffFile = {
  path: string;
  oldPath?: string;
  status: "added" | "modified" | "deleted" | "renamed" | "copied" | "type_changed";
  additions: number;
  deletions: number;
  binary: boolean;
  truncated: boolean;
  hunks: CodexDiffHunk[];
};

export type CodexReviewComment = {
  id: string;
  filePath: string;
  side: "old" | "new";
  line: number;
  body: string;
  createdAt: string;
};

export type CodexRunReview = {
  runId: string;
  commit: string;
  files: CodexDiffFile[];
  comments: CodexReviewComment[];
  truncated: boolean;
};

export type AddCodexReviewCommentRequest = {
  runId: string;
  filePath: string;
  side: "old" | "new";
  line: number;
  body: string;
};

export type RemoveCodexReviewCommentRequest = {
  runId: string;
  commentId: string;
};

export type UpdateCodexRunnerWorkflowRequest = {
  runId: string;
  workflowRevision: number;
  leaseId: string;
  leaseExpiresAt: string;
};

export type AcknowledgeCodexRunnerOutcomeRequest = {
  runId: string;
  outcome: "awaiting_verification" | "blocked" | "returned" | "cancelled";
  message?: string;
};

export type CodexRunnerRun = StartCodexRunnerRequest & {
  phase: CodexRunnerPhase;
  repositoryPath: string;
  workspacePath?: string;
  branch?: string;
  baseBranch?: string;
  baseCommit?: string;
  startedAt: string;
  updatedAt: string;
  message: string;
  lastEvent?: string;
  result?: CodexRunnerResult;
  reviewComments?: CodexReviewComment[];
  error?: string;
};

export type CodexRunnerSnapshot = {
  available: boolean;
  bindings: CodexProjectBinding[];
  workspaces: CodexLocalWorkspace[];
  run: CodexRunnerRun | null;
};

export type CodexRunnerApi = {
  getSnapshot: () => Promise<CodexRunnerSnapshot>;
  saveProject: (request: SaveCodexRunnerProjectRequest) => Promise<CodexRunnerSnapshot>;
  transitionTask: (
    request: TransitionCodexRunnerTaskRequest
  ) => Promise<CodexRunnerSnapshot>;
  selectProject: (projectId: string) => Promise<CodexRunnerSnapshot>;
  start: (request: StartCodexRunnerRequest) => Promise<CodexRunnerSnapshot>;
  stop: (runId: string) => Promise<CodexRunnerSnapshot>;
  updateWorkflow: (
    request: UpdateCodexRunnerWorkflowRequest
  ) => Promise<CodexRunnerSnapshot>;
  acknowledgeOutcome: (
    request: AcknowledgeCodexRunnerOutcomeRequest
  ) => Promise<CodexRunnerSnapshot>;
  accept: (runId: string) => Promise<CodexRunnerSnapshot>;
  getReview: (runId: string) => Promise<CodexRunReview>;
  addReviewComment: (
    request: AddCodexReviewCommentRequest
  ) => Promise<CodexReviewComment[]>;
  removeReviewComment: (
    request: RemoveCodexReviewCommentRequest
  ) => Promise<CodexReviewComment[]>;
  revealWorkspace: (runId: string) => Promise<void>;
  subscribe: (listener: (snapshot: CodexRunnerSnapshot) => void) => () => void;
};

export type CodexRunnerPersistedState = {
  version: typeof CODEX_RUNNER_STATE_VERSION;
  bindings: CodexProjectBinding[];
  workspaces: CodexLocalWorkspace[];
  run: CodexRunnerRun | null;
};
