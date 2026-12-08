import { describe, expect, it } from "vitest";
import type {
  CodexProject,
  CodexRunRecord,
  CodexTaskTransition,
  TodoItem
} from "./todoTypes";
import {
  applyCodexTaskTransition,
  normalizeCodexRunRecord,
  normalizeCodexTaskWorkflow
} from "./codexWorkflow";
import type { CodexWorkflowError } from "./codexWorkflow";

const project: CodexProject = {
  id: "project-1",
  name: "Markdown TodoList",
  repository: "AXing567/MarkdownTodoList",
  createdAt: "2026-08-08T08:00:00.000Z",
  updatedAt: "2026-08-08T08:00:00.000Z"
};

function createTodo(): TodoItem {
  return {
    id: "todo-1",
    priority: "P0",
    text: "Implement Codex task workflow",
    completed: false
  };
}

function apply(
  todo: TodoItem,
  runs: CodexRunRecord[],
  transition: CodexTaskTransition
): { todo: TodoItem; runs: CodexRunRecord[] } {
  return applyCodexTaskTransition(todo, [project], runs, transition);
}

function delegate(todo = createTodo()): { todo: TodoItem; runs: CodexRunRecord[] } {
  return apply(todo, [], {
    action: "delegate",
    idempotencyKey: "delegate-1",
    expectedRevision: 0,
    at: "2026-08-08T08:01:00.000Z",
    taskId: "task-1",
    projectId: project.id,
    acceptanceCriteria: ["Tests pass", "Result is ready for human review"]
  });
}

function claim(todo: TodoItem, runs: CodexRunRecord[], runId = "run-1") {
  return apply(todo, runs, {
    action: "claim",
    idempotencyKey: `claim-${runId}`,
    expectedRevision: todo.codex?.revision ?? -1,
    at: "2026-08-08T08:02:00.000Z",
    runId,
    leaseId: `lease-${runId}`,
    owner: "codex-local",
    leaseExpiresAt: "2026-08-08T09:02:00.000Z"
  });
}

describe("Codex workflow", () => {
  it("moves one task through execution, self-check, verification, and approval", () => {
    let state = delegate();
    expect(state.todo.codex).toEqual(
      expect.objectContaining({ taskId: "task-1", status: "queued", revision: 1 })
    );

    state = claim(state.todo, state.runs);
    expect(state.todo.codex).toEqual(
      expect.objectContaining({ status: "claimed", currentRunId: "run-1", revision: 2 })
    );
    expect(state.runs).toEqual([
      expect.objectContaining({ id: "run-1", attempt: 1, status: "claimed" })
    ]);

    state = apply(state.todo, state.runs, {
      action: "start",
      idempotencyKey: "start-1",
      expectedRevision: 2,
      at: "2026-08-08T08:03:00.000Z",
      runId: "run-1",
      leaseId: "lease-run-1"
    });
    state = apply(state.todo, state.runs, {
      action: "begin_self_check",
      idempotencyKey: "self-check-1",
      expectedRevision: 3,
      at: "2026-08-08T08:20:00.000Z",
      runId: "run-1",
      leaseId: "lease-run-1"
    });
    state = apply(state.todo, state.runs, {
      action: "submit_for_verification",
      idempotencyKey: "submit-1",
      expectedRevision: 4,
      at: "2026-08-08T08:30:00.000Z",
      runId: "run-1",
      leaseId: "lease-run-1",
      evidence: {
        summary: "Implemented and verified the workflow.",
        branch: "codex/codex-project-workflow",
        commit: "abc1234",
        changedFiles: ["src/shared/codexWorkflow.ts"],
        checks: [
          {
            id: "test",
            label: "Unit tests",
            status: "passed",
            command: "npm test"
          }
        ]
      }
    });

    expect(state.todo.codex).toEqual(
      expect.objectContaining({ status: "pending_verification", revision: 5 })
    );
    expect(state.todo.codex).not.toHaveProperty("lease");
    expect(state.runs[0]).toEqual(
      expect.objectContaining({ status: "submitted", summary: "Implemented and verified the workflow." })
    );

    state = apply(state.todo, state.runs, {
      action: "approve",
      idempotencyKey: "approve-1",
      expectedRevision: 5,
      at: "2026-08-08T08:40:00.000Z",
      runId: "run-1"
    });

    expect(state.todo).toEqual(
      expect.objectContaining({
        completed: true,
        completedAt: "2026-08-08T08:40:00.000Z",
        codex: expect.objectContaining({ status: "completed", revision: 6 })
      })
    );
    expect(state.runs[0]).toEqual(expect.objectContaining({ status: "accepted" }));
  });

  it("rejects stale revisions before changing a task", () => {
    const state = delegate();

    expect(() =>
      apply(state.todo, state.runs, {
        action: "claim",
        idempotencyKey: "stale-claim",
        expectedRevision: 0,
        at: "2026-08-08T08:02:00.000Z",
        runId: "run-1",
        leaseId: "lease-1",
        owner: "codex-local",
        leaseExpiresAt: "2026-08-08T09:02:00.000Z"
      })
    ).toThrowError(expect.objectContaining<Partial<CodexWorkflowError>>({ code: "CODEX_WORKFLOW_CONFLICT" }));
    expect(state.todo.codex?.status).toBe("queued");
    expect(state.runs).toEqual([]);
  });

  it("replays the latest transition idempotently", () => {
    const state = delegate();
    const replayed = apply(state.todo, state.runs, {
      action: "delegate",
      idempotencyKey: "delegate-1",
      expectedRevision: 0,
      at: "2026-08-08T08:01:00.000Z",
      taskId: "task-1",
      projectId: project.id,
      acceptanceCriteria: ["Tests pass", "Result is ready for human review"]
    });

    expect(replayed.todo.codex?.revision).toBe(1);
    expect(replayed.todo.codex?.lastTransitionId).toBe("delegate-1");
    expect(replayed.runs).toEqual([]);
  });

  it("rejects work after the active lease expires", () => {
    let state = delegate();
    state = claim(state.todo, state.runs);

    expect(() =>
      apply(state.todo, state.runs, {
        action: "start",
        idempotencyKey: "expired-start",
        expectedRevision: 2,
        at: "2026-08-08T09:02:00.000Z",
        runId: "run-1",
        leaseId: "lease-run-1"
      })
    ).toThrowError(expect.objectContaining<Partial<CodexWorkflowError>>({ code: "CODEX_LEASE_EXPIRED" }));
  });

  it("records a blocker, requeues safely, and increments the next attempt", () => {
    let state = delegate();
    state = claim(state.todo, state.runs);
    state = apply(state.todo, state.runs, {
      action: "block",
      idempotencyKey: "block-1",
      expectedRevision: 2,
      at: "2026-08-08T08:10:00.000Z",
      runId: "run-1",
      leaseId: "lease-run-1",
      reason: "A required local dependency is unavailable."
    });
    expect(state.todo.codex?.status).toBe("blocked");
    expect(state.runs[0]).toEqual(
      expect.objectContaining({ status: "blocked", blocker: "A required local dependency is unavailable." })
    );

    state = apply(state.todo, state.runs, {
      action: "requeue",
      idempotencyKey: "requeue-1",
      expectedRevision: 3,
      at: "2026-08-08T08:11:00.000Z"
    });
    state = claim(state.todo, state.runs, "run-2");

    expect(state.runs[1]).toEqual(expect.objectContaining({ id: "run-2", attempt: 2 }));
  });

  it("preserves review feedback before a returned task is requeued", () => {
    let state = delegate();
    state = claim(state.todo, state.runs);
    state = apply(state.todo, state.runs, {
      action: "start",
      idempotencyKey: "start-return-flow",
      expectedRevision: 2,
      at: "2026-08-08T08:03:00.000Z",
      runId: "run-1",
      leaseId: "lease-run-1"
    });
    state = apply(state.todo, state.runs, {
      action: "begin_self_check",
      idempotencyKey: "self-check-return-flow",
      expectedRevision: 3,
      at: "2026-08-08T08:20:00.000Z",
      runId: "run-1",
      leaseId: "lease-run-1"
    });
    state = apply(state.todo, state.runs, {
      action: "submit_for_verification",
      idempotencyKey: "submit-return-flow",
      expectedRevision: 4,
      at: "2026-08-08T08:30:00.000Z",
      runId: "run-1",
      leaseId: "lease-run-1",
      evidence: { summary: "Ready for review." }
    });
    state = apply(state.todo, state.runs, {
      action: "return",
      idempotencyKey: "return-1",
      expectedRevision: 5,
      at: "2026-08-08T08:40:00.000Z",
      runId: "run-1",
      feedback: "Add coverage for the failure path."
    });

    expect(state.todo.codex?.status).toBe("returned");
    expect(state.runs[0]?.userFeedback).toBe("Add coverage for the failure path.");
  });

  it("normalizes only complete workflow and run records", () => {
    expect(
      normalizeCodexTaskWorkflow({
        taskId: "task-1",
        projectId: "project-1",
        status: "in_progress",
        revision: 2,
        lastTransitionId: "start-1",
        acceptanceCriteria: ["Pass"],
        updatedAt: "2026-08-08T08:00:00.000Z",
        currentRunId: "run-1"
      })
    ).toBeNull();
    expect(
      normalizeCodexRunRecord({
        id: "run-1",
        taskId: "task-1",
        projectId: "project-1",
        attempt: 1,
        status: "submitted",
        agent: "codex-local",
        startedAt: "2026-08-08T08:00:00.000Z",
        updatedAt: "2026-08-08T08:30:00.000Z",
        checks: [{ id: "test", label: "Tests", status: "unknown" }]
      })
    ).toBeNull();
  });
});
