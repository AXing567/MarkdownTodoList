import {
  CODEX_RUN_STATUSES,
  CODEX_TASK_STATUSES,
  type CodexCheckEvidence,
  type CodexProject,
  type CodexRunEvidenceInput,
  type CodexRunRecord,
  type CodexRunStatus,
  type CodexTaskLease,
  type CodexTaskStatus,
  type CodexTaskTransition,
  type CodexTaskWorkflow,
  type TodoItem
} from "./todoTypes";

const MAX_ID_LENGTH = 160;
const MAX_NAME_LENGTH = 200;
const MAX_REPOSITORY_LENGTH = 1_024;
const MAX_ACCEPTANCE_CRITERIA = 32;
const MAX_CRITERION_LENGTH = 2_000;
const MAX_SUMMARY_LENGTH = 16_384;
const MAX_REASON_LENGTH = 8_192;
export const CODEX_REVIEW_FEEDBACK_MAX_LENGTH = MAX_REASON_LENGTH;
const MAX_CHANGED_FILES = 200;
const MAX_CHECKS = 50;

export type CodexWorkflowErrorCode =
  | "INVALID_CODEX_WORKFLOW"
  | "CODEX_WORKFLOW_CONFLICT"
  | "INVALID_CODEX_TRANSITION"
  | "CODEX_LEASE_EXPIRED"
  | "CODEX_RUN_CONFLICT";

export class CodexWorkflowError extends Error {
  readonly code: CodexWorkflowErrorCode;

  constructor(code: CodexWorkflowErrorCode, message: string) {
    super(message);
    this.name = "CodexWorkflowError";
    this.code = code;
  }
}

export type CodexTransitionResult = {
  todo: TodoItem;
  runs: CodexRunRecord[];
};

export function normalizeCodexProject(value: unknown): CodexProject | null {
  if (!isRecord(value)) return null;
  const id = normalizeString(value.id, MAX_ID_LENGTH);
  const name = normalizeString(value.name, MAX_NAME_LENGTH);
  const repository = normalizeString(value.repository, MAX_REPOSITORY_LENGTH);
  const createdAt = normalizeDateTime(value.createdAt);
  const updatedAt = normalizeDateTime(value.updatedAt);
  if (!id || !name || !createdAt || !updatedAt) return null;
  if (Date.parse(updatedAt) < Date.parse(createdAt)) return null;

  const project: CodexProject = { id, name, createdAt, updatedAt };
  if (repository) project.repository = repository;
  return project;
}

export function normalizeCodexTaskWorkflow(value: unknown): CodexTaskWorkflow | null {
  if (!isRecord(value)) return null;
  const taskId = normalizeString(value.taskId, MAX_ID_LENGTH);
  const projectId = normalizeString(value.projectId, MAX_ID_LENGTH);
  const status = normalizeTaskStatus(value.status);
  const revision = normalizePositiveInteger(value.revision);
  const lastTransitionId = normalizeString(value.lastTransitionId, MAX_ID_LENGTH);
  const acceptanceCriteria = normalizeStringArray(
    value.acceptanceCriteria,
    MAX_ACCEPTANCE_CRITERIA,
    MAX_CRITERION_LENGTH,
    false
  );
  const updatedAt = normalizeDateTime(value.updatedAt);
  const currentRunId = normalizeString(value.currentRunId, MAX_ID_LENGTH);
  const lease = normalizeCodexTaskLease(value.lease);
  if (
    !taskId ||
    !projectId ||
    !status ||
    !revision ||
    !lastTransitionId ||
    !acceptanceCriteria ||
    !updatedAt
  ) {
    return null;
  }

  const active = status === "claimed" || status === "in_progress" || status === "self_checking";
  if (active && (!currentRunId || !lease)) return null;
  if (!active && lease) return null;
  if (lease && Date.parse(lease.renewedAt) > Date.parse(updatedAt)) return null;
  if (
    (status === "pending_verification" ||
      status === "blocked" ||
      status === "returned" ||
      status === "completed") &&
    !currentRunId
  ) {
    return null;
  }

  const workflow: CodexTaskWorkflow = {
    taskId,
    projectId,
    status,
    revision,
    lastTransitionId,
    acceptanceCriteria,
    updatedAt
  };
  if (currentRunId) workflow.currentRunId = currentRunId;
  if (lease) workflow.lease = lease;
  return workflow;
}

export function normalizeCodexRunRecord(value: unknown): CodexRunRecord | null {
  if (!isRecord(value)) return null;
  const id = normalizeString(value.id, MAX_ID_LENGTH);
  const taskId = normalizeString(value.taskId, MAX_ID_LENGTH);
  const projectId = normalizeString(value.projectId, MAX_ID_LENGTH);
  const attempt = normalizePositiveInteger(value.attempt);
  const status = normalizeRunStatus(value.status);
  const agent = normalizeString(value.agent, MAX_NAME_LENGTH);
  const startedAt = normalizeDateTime(value.startedAt);
  const updatedAt = normalizeDateTime(value.updatedAt);
  const finishedAt = normalizeDateTime(value.finishedAt);
  const summary = normalizeString(value.summary, MAX_SUMMARY_LENGTH);
  const branch = normalizeString(value.branch, MAX_REPOSITORY_LENGTH);
  const commit = normalizeString(value.commit, MAX_ID_LENGTH);
  const changedFiles = normalizeStringArray(
    value.changedFiles,
    MAX_CHANGED_FILES,
    MAX_REPOSITORY_LENGTH,
    true
  );
  const checks = normalizeChecks(value.checks);
  const blocker = normalizeString(value.blocker, MAX_REASON_LENGTH);
  const userFeedback = normalizeString(value.userFeedback, CODEX_REVIEW_FEEDBACK_MAX_LENGTH);
  if (!id || !taskId || !projectId || !attempt || !status || !agent || !startedAt || !updatedAt) {
    return null;
  }
  if (value.changedFiles !== undefined && !changedFiles) return null;
  if (value.checks !== undefined && !checks) return null;
  if (Date.parse(updatedAt) < Date.parse(startedAt)) return null;
  const active = status === "claimed" || status === "in_progress" || status === "self_checking";
  if (active && finishedAt) return null;
  if (!active && !finishedAt) return null;
  if (finishedAt && Date.parse(finishedAt) < Date.parse(updatedAt)) return null;
  if ((status === "submitted" || status === "returned" || status === "accepted") && !summary) {
    return null;
  }
  if (status === "blocked" && !blocker) return null;
  if (status === "returned" && !userFeedback) return null;

  const record: CodexRunRecord = {
    id,
    taskId,
    projectId,
    attempt,
    status,
    agent,
    startedAt,
    updatedAt
  };
  if (finishedAt) record.finishedAt = finishedAt;
  if (summary) record.summary = summary;
  if (branch) record.branch = branch;
  if (commit) record.commit = commit;
  if (changedFiles) record.changedFiles = changedFiles;
  if (checks) record.checks = checks;
  if (blocker) record.blocker = blocker;
  if (userFeedback) record.userFeedback = userFeedback;
  return record;
}

export function applyCodexTaskTransition(
  todo: TodoItem,
  projects: CodexProject[],
  runs: CodexRunRecord[],
  transition: CodexTaskTransition
): CodexTransitionResult {
  const at = requireDateTime(transition.at, "transition time");
  const idempotencyKey = requireString(
    transition.idempotencyKey,
    MAX_ID_LENGTH,
    "transition idempotency key"
  );
  const workflow = todo.codex ? normalizeCodexTaskWorkflow(todo.codex) : null;
  if (todo.codex && !workflow) {
    throw invalidWorkflow("The todo contains invalid Codex workflow metadata.");
  }
  if (workflow?.lastTransitionId === idempotencyKey) {
    return { todo: { ...todo, codex: workflow }, runs: [...runs] };
  }

  if (transition.action === "delegate") {
    if (workflow || transition.expectedRevision !== 0 || todo.completed) {
      throw conflict("Only an incomplete ordinary todo can be delegated at revision 0.");
    }
    const taskId = requireString(transition.taskId, MAX_ID_LENGTH, "task ID");
    const projectId = requireProject(projects, transition.projectId);
    const acceptanceCriteria = requireAcceptanceCriteria(transition.acceptanceCriteria);
    if (runs.some((run) => run.taskId === taskId)) {
      throw runConflict("The Codex task ID already has execution history.");
    }
    return {
      todo: {
        ...todo,
        codex: {
          taskId,
          projectId,
          status: "queued",
          revision: 1,
          lastTransitionId: idempotencyKey,
          acceptanceCriteria,
          updatedAt: at
        }
      },
      runs: [...runs]
    };
  }

  if (!workflow) {
    throw invalidTransition("The todo has not been delegated to Codex.");
  }
  requireRevision(workflow, transition.expectedRevision);

  switch (transition.action) {
    case "update_definition": {
      requireStatus(workflow, ["queued", "blocked", "returned"]);
      const projectId = requireProject(projects, transition.projectId);
      const acceptanceCriteria = requireAcceptanceCriteria(transition.acceptanceCriteria);
      return updateWorkflow(todo, runs, workflow, at, idempotencyKey, {
        projectId,
        acceptanceCriteria
      });
    }
    case "claim": {
      requireStatus(workflow, ["queued"]);
      const runId = requireString(transition.runId, MAX_ID_LENGTH, "run ID");
      if (runs.some((run) => run.id === runId)) {
        throw runConflict("The Codex run ID already exists.");
      }
      const lease = createLease(transition.leaseId, transition.owner, transition.leaseExpiresAt, at);
      const run: CodexRunRecord = {
        id: runId,
        taskId: workflow.taskId,
        projectId: workflow.projectId,
        attempt: runs.filter((item) => item.taskId === workflow.taskId).length + 1,
        status: "claimed",
        agent: lease.owner,
        startedAt: at,
        updatedAt: at
      };
      return updateWorkflow(todo, [...runs, run], workflow, at, idempotencyKey, {
        status: "claimed",
        currentRunId: runId,
        lease
      });
    }
    case "start": {
      requireStatus(workflow, ["claimed"]);
      requireActiveRun(workflow, transition.runId, transition.leaseId, at);
      return updateWorkflow(
        todo,
        updateRunStatus(runs, transition.runId, "in_progress", at),
        workflow,
        at,
        idempotencyKey,
        {
        status: "in_progress"
        }
      );
    }
    case "begin_self_check": {
      requireStatus(workflow, ["in_progress"]);
      requireActiveRun(workflow, transition.runId, transition.leaseId, at);
      return updateWorkflow(
        todo,
        updateRunStatus(runs, transition.runId, "self_checking", at),
        workflow,
        at,
        idempotencyKey,
        { status: "self_checking" }
      );
    }
    case "renew_lease": {
      requireStatus(workflow, ["claimed", "in_progress", "self_checking"]);
      requireActiveRun(workflow, transition.runId, transition.leaseId, at);
      const lease = createLease(
        transition.leaseId,
        workflow.lease?.owner ?? "",
        transition.leaseExpiresAt,
        at
      );
      return updateWorkflow(todo, runs, workflow, at, idempotencyKey, { lease });
    }
    case "submit_for_verification": {
      requireStatus(workflow, ["self_checking"]);
      requireActiveRun(workflow, transition.runId, transition.leaseId, at);
      const evidence = requireEvidence(transition.evidence);
      const nextRuns = updateRun(runs, transition.runId, (run) => ({
        ...run,
        ...evidence,
        status: "submitted",
        updatedAt: at,
        finishedAt: at
      }));
      return updateWorkflow(todo, nextRuns, workflow, at, idempotencyKey, {
        status: "pending_verification",
        lease: null
      });
    }
    case "block": {
      requireStatus(workflow, ["claimed", "in_progress", "self_checking"]);
      requireActiveRun(workflow, transition.runId, transition.leaseId, at);
      const reason = requireString(transition.reason, MAX_REASON_LENGTH, "blocker");
      const evidence = transition.evidence ? requireEvidence(transition.evidence) : null;
      const nextRuns = updateRun(runs, transition.runId, (run) => {
        const next: CodexRunRecord = {
          ...run,
          status: "blocked",
          updatedAt: at,
          finishedAt: at,
          blocker: reason
        };
        return evidence ? { ...next, ...evidence } : next;
      });
      return updateWorkflow(todo, nextRuns, workflow, at, idempotencyKey, {
        status: "blocked",
        lease: null
      });
    }
    case "approve": {
      requireStatus(workflow, ["pending_verification"]);
      requireCurrentRun(workflow, transition.runId);
      const nextRuns = updateRunStatus(runs, transition.runId, "accepted", at, true);
      const result = updateWorkflow(todo, nextRuns, workflow, at, idempotencyKey, {
        status: "completed",
        lease: null
      });
      return {
        ...result,
        todo: { ...result.todo, completed: true, completedAt: at }
      };
    }
    case "return": {
      requireStatus(workflow, ["pending_verification"]);
      requireCurrentRun(workflow, transition.runId);
      const feedback = requireString(
        transition.feedback,
        CODEX_REVIEW_FEEDBACK_MAX_LENGTH,
        "review feedback"
      );
      const nextRuns = updateRun(runs, transition.runId, (run) => ({
        ...run,
        status: "returned",
        updatedAt: at,
        finishedAt: at,
        userFeedback: feedback
      }));
      return updateWorkflow(todo, nextRuns, workflow, at, idempotencyKey, {
        status: "returned",
        lease: null
      });
    }
    case "requeue": {
      requireStatus(workflow, ["blocked", "returned", "cancelled"]);
      return updateWorkflow(todo, runs, workflow, at, idempotencyKey, {
        status: "queued",
        currentRunId: null,
        lease: null
      });
    }
    case "cancel": {
      requireStatus(workflow, [
        "queued",
        "claimed",
        "in_progress",
        "self_checking",
        "pending_verification",
        "blocked",
        "returned"
      ]);
      const nextRuns = workflow.currentRunId
        ? updateRunStatus(runs, workflow.currentRunId, "cancelled", at, true)
        : runs;
      return updateWorkflow(todo, nextRuns, workflow, at, idempotencyKey, {
        status: "cancelled",
        lease: null
      });
    }
  }
}

function updateWorkflow(
  todo: TodoItem,
  runs: CodexRunRecord[],
  workflow: CodexTaskWorkflow,
  at: string,
  lastTransitionId: string,
  changes: {
    status?: CodexTaskStatus;
    projectId?: string;
    acceptanceCriteria?: string[];
    currentRunId?: string | null;
    lease?: CodexTaskLease | null;
  }
): CodexTransitionResult {
  const next: CodexTaskWorkflow = {
    ...workflow,
    revision: workflow.revision + 1,
    lastTransitionId,
    updatedAt: at
  };
  if (changes.status) next.status = changes.status;
  if (changes.projectId) next.projectId = changes.projectId;
  if (changes.acceptanceCriteria) next.acceptanceCriteria = changes.acceptanceCriteria;
  if (changes.currentRunId === null) delete next.currentRunId;
  else if (changes.currentRunId) next.currentRunId = changes.currentRunId;
  if (changes.lease === null) delete next.lease;
  else if (changes.lease) next.lease = changes.lease;
  return { todo: { ...todo, codex: next }, runs: [...runs] };
}

function updateRunStatus(
  runs: CodexRunRecord[],
  runId: string,
  status: CodexRunStatus,
  at: string,
  finished = false
): CodexRunRecord[] {
  return updateRun(runs, runId, (run) => {
    const next: CodexRunRecord = { ...run, status, updatedAt: at };
    if (finished) next.finishedAt = at;
    return next;
  });
}

function updateRun(
  runs: CodexRunRecord[],
  runId: string,
  updater: (run: CodexRunRecord) => CodexRunRecord
): CodexRunRecord[] {
  let found = false;
  const next = runs.map((run) => {
    if (run.id !== runId) return run;
    found = true;
    return updater(run);
  });
  if (!found) throw runConflict("The Codex run does not exist.");
  return next;
}

function requireRevision(workflow: CodexTaskWorkflow, expectedRevision: number): void {
  if (!Number.isInteger(expectedRevision) || expectedRevision !== workflow.revision) {
    throw conflict(
      `The Codex task changed from expected revision ${expectedRevision} to ${workflow.revision}.`
    );
  }
}

function requireStatus(workflow: CodexTaskWorkflow, allowed: CodexTaskStatus[]): void {
  if (!allowed.includes(workflow.status)) {
    throw invalidTransition(
      `Codex task status ${workflow.status} cannot perform this transition; expected ${allowed.join(", ")}.`
    );
  }
}

function requireCurrentRun(workflow: CodexTaskWorkflow, runId: string): void {
  if (!workflow.currentRunId || workflow.currentRunId !== runId) {
    throw runConflict("The transition does not match the current Codex run.");
  }
}

function requireActiveRun(
  workflow: CodexTaskWorkflow,
  runId: string,
  leaseId: string,
  at: string
): void {
  requireCurrentRun(workflow, runId);
  if (!workflow.lease || workflow.lease.id !== leaseId) {
    throw conflict("The Codex task lease does not match the active claim.");
  }
  if (Date.parse(workflow.lease.expiresAt) <= Date.parse(at)) {
    throw new CodexWorkflowError("CODEX_LEASE_EXPIRED", "The Codex task lease has expired.");
  }
}

function createLease(
  leaseIdValue: string,
  ownerValue: string,
  expiresAtValue: string,
  renewedAt: string
): CodexTaskLease {
  const id = requireString(leaseIdValue, MAX_ID_LENGTH, "lease ID");
  const owner = requireString(ownerValue, MAX_NAME_LENGTH, "lease owner");
  const expiresAt = requireDateTime(expiresAtValue, "lease expiration");
  if (Date.parse(expiresAt) <= Date.parse(renewedAt)) {
    throw invalidTransition("The Codex task lease must expire after the transition time.");
  }
  return { id, owner, expiresAt, renewedAt };
}

function normalizeCodexTaskLease(value: unknown): CodexTaskLease | null {
  if (!isRecord(value)) return null;
  const id = normalizeString(value.id, MAX_ID_LENGTH);
  const owner = normalizeString(value.owner, MAX_NAME_LENGTH);
  const expiresAt = normalizeDateTime(value.expiresAt);
  const renewedAt = normalizeDateTime(value.renewedAt);
  if (!id || !owner || !expiresAt || !renewedAt || Date.parse(expiresAt) <= Date.parse(renewedAt)) {
    return null;
  }
  return { id, owner, expiresAt, renewedAt };
}

function requireProject(projects: CodexProject[], projectIdValue: string): string {
  const projectId = requireString(projectIdValue, MAX_ID_LENGTH, "project ID");
  if (!projects.some((project) => project.id === projectId)) {
    throw invalidTransition("The Codex project is not registered in this TodoList.");
  }
  return projectId;
}

function requireAcceptanceCriteria(values: string[]): string[] {
  const normalized = normalizeStringArray(
    values,
    MAX_ACCEPTANCE_CRITERIA,
    MAX_CRITERION_LENGTH,
    false
  );
  if (!normalized) throw invalidWorkflow("At least one valid acceptance criterion is required.");
  return normalized;
}

function requireEvidence(value: CodexRunEvidenceInput): CodexRunEvidenceInput {
  const summary = requireString(value.summary, MAX_SUMMARY_LENGTH, "verification summary");
  const branch = normalizeString(value.branch, MAX_REPOSITORY_LENGTH);
  const commit = normalizeString(value.commit, MAX_ID_LENGTH);
  const changedFiles = normalizeStringArray(
    value.changedFiles,
    MAX_CHANGED_FILES,
    MAX_REPOSITORY_LENGTH,
    true
  );
  const checks = normalizeChecks(value.checks);
  if (value.changedFiles !== undefined && !changedFiles) {
    throw invalidWorkflow("Changed-file evidence is invalid or exceeds its limit.");
  }
  if (value.checks !== undefined && !checks) {
    throw invalidWorkflow("Check evidence is invalid or exceeds its limit.");
  }
  const evidence: CodexRunEvidenceInput = { summary };
  if (branch) evidence.branch = branch;
  if (commit) evidence.commit = commit;
  if (changedFiles) evidence.changedFiles = changedFiles;
  if (checks) evidence.checks = checks;
  return evidence;
}

function normalizeChecks(value: unknown): CodexCheckEvidence[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_CHECKS) return undefined;
  const checks: CodexCheckEvidence[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (!isRecord(item)) return undefined;
    const id = normalizeString(item.id, MAX_ID_LENGTH);
    const label = normalizeString(item.label, MAX_NAME_LENGTH);
    const status =
      item.status === "passed" || item.status === "failed" || item.status === "skipped"
        ? item.status
        : null;
    const command = normalizeString(item.command, MAX_REPOSITORY_LENGTH);
    const summary = normalizeString(item.summary, MAX_REASON_LENGTH);
    if (!id || !label || !status || ids.has(id)) return undefined;
    ids.add(id);
    const check: CodexCheckEvidence = { id, label, status };
    if (command) check.command = command;
    if (summary) check.summary = summary;
    checks.push(check);
  }
  return checks;
}

function normalizeStringArray(
  value: unknown,
  maxItems: number,
  maxLength: number,
  allowEmpty: boolean
): string[] | undefined {
  if (!Array.isArray(value) || value.length > maxItems) return undefined;
  const normalized = value.map((item) => normalizeString(item, maxLength));
  if (normalized.some((item) => !item)) return undefined;
  const unique = [...new Set(normalized as string[])];
  if (!allowEmpty && unique.length === 0) return undefined;
  return unique;
}

function normalizeTaskStatus(value: unknown): CodexTaskStatus | null {
  return typeof value === "string" && CODEX_TASK_STATUSES.includes(value as CodexTaskStatus)
    ? (value as CodexTaskStatus)
    : null;
}

function normalizeRunStatus(value: unknown): CodexRunStatus | null {
  return typeof value === "string" && CODEX_RUN_STATUSES.includes(value as CodexRunStatus)
    ? (value as CodexRunStatus)
    : null;
}

function normalizeString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return undefined;
  return trimmed;
}

function normalizeDateTime(value: unknown): string | undefined {
  const normalized = normalizeString(value, 80);
  return normalized && !Number.isNaN(Date.parse(normalized)) ? normalized : undefined;
}

function normalizePositiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : null;
}

function requireString(value: unknown, maxLength: number, label: string): string {
  const normalized = normalizeString(value, maxLength);
  if (!normalized) throw invalidWorkflow(`The Codex ${label} is missing or invalid.`);
  return normalized;
}

function requireDateTime(value: unknown, label: string): string {
  const normalized = normalizeDateTime(value);
  if (!normalized) throw invalidWorkflow(`The Codex ${label} is not a valid timestamp.`);
  return normalized;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidWorkflow(message: string): CodexWorkflowError {
  return new CodexWorkflowError("INVALID_CODEX_WORKFLOW", message);
}

function conflict(message: string): CodexWorkflowError {
  return new CodexWorkflowError("CODEX_WORKFLOW_CONFLICT", message);
}

function invalidTransition(message: string): CodexWorkflowError {
  return new CodexWorkflowError("INVALID_CODEX_TRANSITION", message);
}

function runConflict(message: string): CodexWorkflowError {
  return new CodexWorkflowError("CODEX_RUN_CONFLICT", message);
}
