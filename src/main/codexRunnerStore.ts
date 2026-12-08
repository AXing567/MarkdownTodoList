import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  CODEX_RUNNER_STATE_VERSION,
  type CodexLocalTask,
  type CodexLocalWorkspace,
  type CodexProjectBinding,
  type CodexRunnerCheck,
  type CodexRunnerPersistedState,
  type CodexRunnerResult,
  type CodexRunnerRun,
  type CodexReviewComment
} from "../shared/codexRunner";
import {
  CODEX_REVIEW_FEEDBACK_MAX_LENGTH,
  normalizeCodexProject,
  normalizeCodexRunRecord,
  normalizeCodexTaskWorkflow
} from "../shared/codexWorkflow";

const maxBindings = 200;
const maxPathLength = 4_096;
const maxTextLength = 65_536;
const maxChecks = 50;
const maxFiles = 200;
const maxReviewComments = 500;
const maxWorkspaces = 200;
const maxProjectsPerWorkspace = 500;
const maxTasksPerWorkspace = 5_000;
const maxRunsPerWorkspace = 10_000;

export type CodexRunnerStore = {
  read: () => Promise<CodexRunnerPersistedState>;
  update: (
    updater: (current: CodexRunnerPersistedState) => CodexRunnerPersistedState
  ) => Promise<CodexRunnerPersistedState>;
};

export function createDefaultCodexRunnerState(): CodexRunnerPersistedState {
  return { version: CODEX_RUNNER_STATE_VERSION, bindings: [], workspaces: [], run: null };
}

export function createCodexRunnerStore(filePath: string): CodexRunnerStore {
  let cached: CodexRunnerPersistedState | null = null;
  let writeQueue = Promise.resolve();

  async function read(): Promise<CodexRunnerPersistedState> {
    await writeQueue;
    cached ??= await readStateFile(filePath);
    return cloneState(cached);
  }

  async function update(
    updater: (current: CodexRunnerPersistedState) => CodexRunnerPersistedState
  ): Promise<CodexRunnerPersistedState> {
    let result = createDefaultCodexRunnerState();
    const operation = writeQueue.then(async () => {
      const current = cached ?? (await readStateFile(filePath));
      const next = normalizeCodexRunnerState(updater(cloneState(current)));
      if (!next) throw new Error("INVALID_CODEX_RUNNER_STATE");
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        await atomicWriteText(filePath, `${JSON.stringify(next, null, 2)}\n`);
      }
      cached = next;
      result = cloneState(next);
    });
    writeQueue = operation.catch(() => undefined);
    await operation;
    return result;
  }

  return { read, update };
}

export function normalizeCodexRunnerState(value: unknown): CodexRunnerPersistedState | null {
  if (
    !isRecord(value) ||
    (value.version !== 1 && value.version !== CODEX_RUNNER_STATE_VERSION)
  ) return null;
  if (!Array.isArray(value.bindings) || value.bindings.length > maxBindings) return null;
  const bindings: CodexProjectBinding[] = [];
  const projectIds = new Set<string>();
  for (const candidate of value.bindings) {
    const binding = normalizeBinding(candidate);
    if (!binding) return null;
    if (projectIds.has(binding.projectId)) continue;
    projectIds.add(binding.projectId);
    bindings.push(binding);
  }
  const run = value.run === null ? null : normalizeRun(value.run);
  if (value.run !== null && !run) return null;
  const workspaces = value.version === 1 ? [] : normalizeWorkspaces(value.workspaces);
  if (!workspaces) return null;
  return { version: CODEX_RUNNER_STATE_VERSION, bindings, workspaces, run };
}

function normalizeWorkspaces(value: unknown): CodexLocalWorkspace[] | null {
  if (!Array.isArray(value) || value.length > maxWorkspaces) return null;
  const workspaces: CodexLocalWorkspace[] = [];
  const listIds = new Set<string>();
  for (const candidate of value) {
    const workspace = normalizeWorkspace(candidate);
    if (!workspace || listIds.has(workspace.listId)) return null;
    listIds.add(workspace.listId);
    workspaces.push(workspace);
  }
  return workspaces;
}

function normalizeWorkspace(value: unknown): CodexLocalWorkspace | null {
  if (!isRecord(value)) return null;
  const listId = normalizeString(value.listId, 160);
  if (
    !listId ||
    !Array.isArray(value.projects) || value.projects.length > maxProjectsPerWorkspace ||
    !Array.isArray(value.tasks) || value.tasks.length > maxTasksPerWorkspace ||
    !Array.isArray(value.runs) || value.runs.length > maxRunsPerWorkspace
  ) return null;

  const projects = value.projects.map(normalizeCodexProject);
  const tasks = value.tasks.map(normalizeLocalTask);
  const runs = value.runs.map(normalizeCodexRunRecord);
  if (projects.some((project) => !project) || tasks.some((task) => !task) || runs.some((run) => !run)) {
    return null;
  }

  const normalizedProjects = projects as NonNullable<(typeof projects)[number]>[];
  const normalizedTasks = tasks as CodexLocalTask[];
  const normalizedRuns = runs as NonNullable<(typeof runs)[number]>[];
  const projectIds = new Set(normalizedProjects.map((project) => project.id));
  const todoIds = new Set<string>();
  const taskIds = new Set<string>();
  for (const task of normalizedTasks) {
    if (
      todoIds.has(task.id) || taskIds.has(task.codex.taskId) ||
      !projectIds.has(task.codex.projectId)
    ) return null;
    todoIds.add(task.id);
    taskIds.add(task.codex.taskId);
  }
  const runIds = new Set<string>();
  for (const run of normalizedRuns) {
    if (
      runIds.has(run.id) || !taskIds.has(run.taskId) || !projectIds.has(run.projectId)
    ) return null;
    runIds.add(run.id);
  }
  if (projectIds.size !== normalizedProjects.length) return null;

  return {
    listId,
    projects: normalizedProjects,
    tasks: normalizedTasks,
    runs: normalizedRuns
  };
}

function normalizeLocalTask(value: unknown): CodexLocalTask | null {
  if (!isRecord(value)) return null;
  const id = normalizeString(value.id, 160);
  const text = normalizeString(value.text, maxTextLength);
  const priority = value.priority;
  const completed = value.completed;
  const codex = normalizeCodexTaskWorkflow(value.codex);
  const createdAt = normalizeDate(value.createdAt);
  const completedAt = normalizeDate(value.completedAt);
  const updatedAt = normalizeDate(value.updatedAt);
  if (
    !id || !text || !codex ||
    (priority !== "P0" && priority !== "P1" && priority !== "P2") ||
    typeof completed !== "boolean" ||
    (codex.status === "completed") !== completed ||
    (value.createdAt !== undefined && !createdAt) ||
    (value.completedAt !== undefined && !completedAt) ||
    (value.updatedAt !== undefined && !updatedAt)
  ) return null;
  return {
    id,
    priority,
    text,
    completed,
    codex,
    ...(createdAt ? { createdAt } : {}),
    ...(completedAt ? { completedAt } : {}),
    ...(updatedAt ? { updatedAt } : {})
  };
}

function normalizeBinding(value: unknown): CodexProjectBinding | null {
  if (!isRecord(value)) return null;
  const projectId = normalizeString(value.projectId, 160);
  const repositoryPath = normalizeString(value.repositoryPath, maxPathLength);
  const repositoryName = normalizeString(value.repositoryName, 512);
  const updatedAt = normalizeDate(value.updatedAt);
  return projectId && repositoryPath && repositoryName && updatedAt
    ? { projectId, repositoryPath, repositoryName, updatedAt }
    : null;
}

function normalizeRun(value: unknown): CodexRunnerRun | null {
  if (!isRecord(value)) return null;
  const phase = normalizePhase(value.phase);
  const listId = normalizeString(value.listId, 160);
  const todoId = normalizeString(value.todoId, 160);
  const taskId = normalizeString(value.taskId, 160);
  const projectId = normalizeString(value.projectId, 160);
  const projectName = normalizeString(value.projectName, 512);
  const runId = normalizeString(value.runId, 160);
  const text = normalizeString(value.text, maxTextLength);
  const repositoryPath = normalizeString(value.repositoryPath, maxPathLength);
  const startedAt = normalizeDate(value.startedAt);
  const updatedAt = normalizeDate(value.updatedAt);
  const message = normalizeString(value.message, 2_000);
  const leaseId = normalizeString(value.leaseId, 160);
  const leaseExpiresAt = normalizeDate(value.leaseExpiresAt);
  const workflowRevision = value.workflowRevision;
  if (
    !phase || !listId || !todoId || !taskId || !projectId || !projectName || !runId ||
    !text || !repositoryPath || !startedAt || !updatedAt || !message || !leaseId ||
    !leaseExpiresAt || !Number.isInteger(workflowRevision) || Number(workflowRevision) < 1 ||
    !Array.isArray(value.acceptanceCriteria)
  ) return null;
  const acceptanceCriteria = value.acceptanceCriteria
    .map((item) => normalizeString(item, 2_000))
    .filter((item): item is string => Boolean(item));
  if (acceptanceCriteria.length !== value.acceptanceCriteria.length || acceptanceCriteria.length > 32) {
    return null;
  }
  const workspacePath = normalizeString(value.workspacePath, maxPathLength);
  const branch = normalizeString(value.branch, 512);
  const baseBranch = normalizeString(value.baseBranch, 512);
  const baseCommit = normalizeString(value.baseCommit, 160);
  const lastEvent = normalizeString(value.lastEvent, 2_000);
  const error = normalizeString(value.error, 8_192);
  const previousFeedback = normalizeString(
    value.previousFeedback,
    CODEX_REVIEW_FEEDBACK_MAX_LENGTH
  );
  const result = value.result === undefined ? undefined : normalizeResult(value.result);
  const reviewComments = value.reviewComments === undefined
    ? undefined
    : normalizeReviewComments(value.reviewComments);
  if (value.previousFeedback !== undefined && !previousFeedback) return null;
  if (value.result !== undefined && !result) return null;
  if (value.reviewComments !== undefined && !reviewComments) return null;
  return {
    phase, listId, todoId, taskId, projectId, projectName, runId, text,
    acceptanceCriteria, workflowRevision: Number(workflowRevision), leaseId,
    leaseExpiresAt, repositoryPath, startedAt, updatedAt, message,
    ...(workspacePath ? { workspacePath } : {}),
    ...(previousFeedback ? { previousFeedback } : {}),
    ...(branch ? { branch } : {}),
    ...(baseBranch ? { baseBranch } : {}),
    ...(baseCommit ? { baseCommit } : {}),
    ...(lastEvent ? { lastEvent } : {}),
    ...(result ? { result } : {}),
    ...(reviewComments ? { reviewComments } : {}),
    ...(error ? { error } : {})
  };
}

function normalizeReviewComments(value: unknown): CodexReviewComment[] | null {
  if (!Array.isArray(value) || value.length > maxReviewComments) return null;
  const comments = value.map(normalizeReviewComment);
  return comments.some((comment) => !comment) ? null : comments as CodexReviewComment[];
}

function normalizeReviewComment(value: unknown): CodexReviewComment | null {
  if (!isRecord(value)) return null;
  const id = normalizeString(value.id, 160);
  const filePath = normalizeReviewPath(value.filePath);
  const side = value.side;
  const line = value.line;
  const body = normalizeString(value.body, 4_096);
  const createdAt = normalizeDate(value.createdAt);
  if (
    !id || !filePath || (side !== "old" && side !== "new") ||
    !Number.isInteger(line) || Number(line) < 1 || !body || !createdAt
  ) return null;
  return { id, filePath, side, line: Number(line), body, createdAt };
}

function normalizeReviewPath(value: unknown): string | null {
  const path = normalizeString(value, 1_024)?.replace(/\\/gu, "/");
  if (
    !path || path.startsWith("/") || /^[a-zA-Z]:\//u.test(path) ||
    path.includes("\0") || path.split("/").some((part) => !part || part === "." || part === "..")
  ) return null;
  return path;
}

function normalizeResult(value: unknown): CodexRunnerResult | null {
  if (!isRecord(value)) return null;
  const summary = normalizeString(value.summary, 16_384);
  const branch = normalizeString(value.branch, 512);
  const commit = normalizeString(value.commit, 160);
  const changedFiles = normalizeStringArray(value.changedFiles, maxFiles, 1_024);
  if (!summary || !branch || !changedFiles || !Array.isArray(value.checks) || value.checks.length > maxChecks) {
    return null;
  }
  const checks = value.checks.map(normalizeCheck);
  if (checks.some((check) => !check)) return null;
  return {
    summary,
    branch,
    ...(commit ? { commit } : {}),
    changedFiles,
    checks: checks as CodexRunnerCheck[]
  };
}

function normalizeCheck(value: unknown): CodexRunnerCheck | null {
  if (!isRecord(value)) return null;
  const id = normalizeString(value.id, 160);
  const label = normalizeString(value.label, 200);
  const status = value.status;
  const summary = normalizeString(value.summary, 8_192);
  if (!id || !label || (status !== "passed" && status !== "failed" && status !== "skipped")) {
    return null;
  }
  return { id, label, status, ...(summary ? { summary } : {}) };
}

function normalizePhase(value: unknown): CodexRunnerRun["phase"] | null {
  return value === "preparing" || value === "running" || value === "stopping" ||
    value === "succeeded" || value === "failed" || value === "stopped" ||
    value === "awaiting_verification" || value === "blocked" || value === "returned" ||
    value === "cancelled" || value === "accepted"
    ? value : null;
}

function normalizeString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized && normalized.length <= maxLength ? normalized : null;
}

function normalizeStringArray(value: unknown, maxItems: number, maxLength: number): string[] | null {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const normalized = value.map((item) => normalizeString(item, maxLength));
  return normalized.some((item) => !item) ? null : normalized as string[];
}

function normalizeDate(value: unknown): string | null {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
}

async function readStateFile(filePath: string): Promise<CodexRunnerPersistedState> {
  try {
    const normalized = normalizeCodexRunnerState(JSON.parse(await readFile(filePath, "utf8")));
    return normalized ?? createDefaultCodexRunnerState();
  } catch {
    return createDefaultCodexRunnerState();
  }
}

async function atomicWriteText(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, content, "utf8");
    await rename(temporaryPath, filePath);
  } finally {
    await unlink(temporaryPath).catch(() => undefined);
  }
}

function cloneState(state: CodexRunnerPersistedState): CodexRunnerPersistedState {
  return JSON.parse(JSON.stringify(state)) as CodexRunnerPersistedState;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
