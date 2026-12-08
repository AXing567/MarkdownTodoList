import { describe, expect, it } from "vitest";
import {
  applySyncOperation,
  applySyncOperations,
  createEmptySnapshot
} from "../shared/syncModel";
import type {
  SyncOperationRequest,
  SyncServerSnapshot
} from "../shared/todoTypes";
import {
  assertWorkspaceAllowed,
  TodoWorkflowClient,
  type TodoWorkflowClientConfig
} from "./todoWorkflowClient";
import type { TodoWorkflowClientError } from "./todoWorkflowClient";

const config: TodoWorkflowClientConfig = {
  serverUrl: "http://localhost:43158",
  accessKey: "test-only-key",
  projectId: "project-1",
  workspacePath: "C:\\workspace\\project",
  owner: "codex-test",
  leaseMinutes: 15
};

describe("TodoWorkflowClient", () => {
  it("returns and claims only explicitly authorized project tasks", async () => {
    let snapshot = createWorkflowSnapshot();
    const fetchMock = createServerFetch(() => snapshot, (operations) => {
      snapshot = applySyncOperations(snapshot, operations);
      return snapshot;
    });
    const client = new TodoWorkflowClient(config, fetchMock);

    const listed = await client.listTasks();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.todo.text).toBe("Authorized task");

    const claimed = await client.claimNext("claim-request-1");
    expect(claimed?.todo.codex).toEqual(
      expect.objectContaining({ status: "claimed", revision: 2 })
    );
    const replayed = await client.claimNext("claim-request-1");
    expect(replayed?.todo.codex.currentRunId).toBe(claimed?.todo.codex.currentRunId);
    expect(replayed?.runs).toHaveLength(1);
  });

  it("replays the original claim after that task has already started", async () => {
    let snapshot = createWorkflowSnapshot();
    snapshot = applySyncOperation(snapshot, {
      id: "add-second-authorized",
      type: "addTodo",
      createdAt: "2026-08-08T08:04:00.000Z",
      payload: {
        listId: "list-1",
        todoId: "todo-second-authorized",
        priority: "P1",
        text: "Second authorized task"
      }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "delegate-second-authorized",
      type: "transitionCodexTask",
      createdAt: "2026-08-08T08:05:00.000Z",
      payload: {
        listId: "list-1",
        todoId: "todo-second-authorized",
        transition: {
          action: "delegate",
          idempotencyKey: "delegate-second-authorized",
          expectedRevision: 0,
          at: "2026-08-08T08:05:00.000Z",
          taskId: "task-second-authorized",
          projectId: "project-1",
          acceptanceCriteria: ["Second task passes"]
        }
      }
    });
    const fetchMock = createServerFetch(() => snapshot, (operations) => {
      snapshot = applySyncOperations(snapshot, operations);
      return snapshot;
    });
    const client = new TodoWorkflowClient(config, fetchMock);

    const claimed = await client.claimNext("claim-request-replay");
    if (!claimed?.todo.codex.currentRunId || !claimed.todo.codex.lease) {
      throw new Error("Expected the first synthetic task to be claimed");
    }
    const startAt = new Date(
      Date.parse(claimed.todo.codex.updatedAt) + 1_000
    ).toISOString();
    await client.transition(claimed.listId, claimed.todo.id, {
      action: "start",
      idempotencyKey: "start-request-replay",
      expectedRevision: claimed.todo.codex.revision,
      at: startAt,
      runId: claimed.todo.codex.currentRunId,
      leaseId: claimed.todo.codex.lease.id
    });

    const replayed = await client.claimNext("claim-request-replay");
    expect(replayed?.todo.id).toBe("todo-authorized");
    expect(replayed?.todo.codex.status).toBe("in_progress");
    expect(
      (await client.listTasks()).find((task) => task.todo.id === "todo-second-authorized")
        ?.todo.codex.status
    ).toBe("queued");
  });

  it("does not repost a completed transition when its response must be retried", async () => {
    let snapshot = createWorkflowSnapshot();
    let operationPosts = 0;
    const serverFetch = createServerFetch(() => snapshot, (operations) => {
      snapshot = applySyncOperations(snapshot, operations);
      return snapshot;
    });
    const fetchMock: typeof fetch = async (input, init) => {
      if (new URL(input instanceof Request ? input.url : input).pathname === "/api/operations") {
        operationPosts += 1;
      }
      return serverFetch(input, init);
    };
    const client = new TodoWorkflowClient(config, fetchMock);
    const claimed = await client.claimNext("claim-transition-replay");
    if (!claimed?.todo.codex.currentRunId || !claimed.todo.codex.lease) {
      throw new Error("Expected a claimed synthetic task");
    }
    const transition = {
      action: "start" as const,
      idempotencyKey: "start-transition-replay",
      expectedRevision: claimed.todo.codex.revision,
      at: new Date(Date.parse(claimed.todo.codex.updatedAt) + 1_000).toISOString(),
      runId: claimed.todo.codex.currentRunId,
      leaseId: claimed.todo.codex.lease.id
    };
    const started = await client.transition(claimed.listId, claimed.todo.id, transition);
    const postsAfterStart = operationPosts;

    const replayed = await client.transition(claimed.listId, claimed.todo.id, {
      ...transition,
      at: new Date(Date.parse(transition.at) + 1_000).toISOString()
    });

    expect(replayed.todo.codex.status).toBe("in_progress");
    expect(replayed.todo.codex.revision).toBe(started.todo.codex.revision);
    expect(operationPosts).toBe(postsAfterStart);
  });

  it("moves claimed work to human verification without completing it", async () => {
    let snapshot = createWorkflowSnapshot();
    const fetchMock = createServerFetch(() => snapshot, (operations) => {
      snapshot = applySyncOperations(snapshot, operations);
      return snapshot;
    });
    const client = new TodoWorkflowClient(config, fetchMock);
    let task = await client.claimNext("claim-flow-1");
    if (!task?.todo.codex.currentRunId || !task.todo.codex.lease) {
      throw new Error("Expected a claimed synthetic task");
    }
    const runId = task.todo.codex.currentRunId;
    const leaseId = task.todo.codex.lease.id;
    task = await client.transition(task.listId, task.todo.id, {
      action: "start",
      idempotencyKey: "start-flow-1",
      expectedRevision: task.todo.codex.revision,
      at: new Date().toISOString(),
      runId,
      leaseId
    });
    task = await client.transition(task.listId, task.todo.id, {
      action: "begin_self_check",
      idempotencyKey: "check-flow-1",
      expectedRevision: task.todo.codex.revision,
      at: new Date().toISOString(),
      runId,
      leaseId
    });
    task = await client.transition(task.listId, task.todo.id, {
      action: "submit_for_verification",
      idempotencyKey: "submit-flow-1",
      expectedRevision: task.todo.codex.revision,
      at: new Date().toISOString(),
      runId,
      leaseId,
      evidence: {
        summary: "Implemented against synthetic data.",
        checks: [{ id: "tests", label: "Unit tests", status: "passed" }]
      }
    });

    expect(task.todo.codex.status).toBe("pending_verification");
    expect(task.todo.completed).toBe(false);
    expect(task.runs[0]).toEqual(
      expect.objectContaining({ status: "submitted", summary: "Implemented against synthetic data." })
    );
  });

  it("fails closed when protocol 10 Codex support is absent", async () => {
    const fetchMock: typeof fetch = async () =>
      jsonResponse({
        protocolVersion: 9,
        serverVersion: "0.8.6",
        features: { codexTaskWorkflow: false }
      });
    const client = new TodoWorkflowClient(config, fetchMock);

    await expect(client.listTasks()).rejects.toEqual(
      expect.objectContaining<Partial<TodoWorkflowClientError>>({
        code: "REMOTE_SERVER_INCOMPATIBLE"
      })
    );
  });

  it("rejects an MCP process outside the configured workspace", () => {
    expect(() =>
      assertWorkspaceAllowed("C:\\workspace\\project", "C:\\workspace\\other")
    ).toThrowError(expect.objectContaining({ code: "WORKSPACE_NOT_AUTHORIZED" }));
    expect(() =>
      assertWorkspaceAllowed("C:\\workspace\\project", "C:\\workspace\\project\\src")
    ).not.toThrow();
  });
});

function createWorkflowSnapshot(): SyncServerSnapshot {
  let snapshot = applySyncOperation(createEmptySnapshot(), {
    id: "create-list",
    type: "createList",
    createdAt: "2026-08-08T08:00:00.000Z",
    payload: { listId: "list-1", name: "Synthetic project" }
  });
  snapshot = applySyncOperation(snapshot, {
    id: "add-authorized",
    type: "addTodo",
    createdAt: "2026-08-08T08:01:00.000Z",
    payload: {
      listId: "list-1",
      todoId: "todo-authorized",
      priority: "P0",
      text: "Authorized task"
    }
  });
  snapshot = applySyncOperation(snapshot, {
    id: "add-ordinary",
    type: "addTodo",
    createdAt: "2026-08-08T08:01:30.000Z",
    payload: {
      listId: "list-1",
      todoId: "todo-ordinary",
      priority: "P0",
      text: "Ordinary private todo"
    }
  });
  snapshot = applySyncOperation(snapshot, {
    id: "save-project",
    type: "saveCodexProject",
    createdAt: "2026-08-08T08:02:00.000Z",
    payload: {
      listId: "list-1",
      project: {
        id: "project-1",
        name: "Synthetic repo",
        repository: "example/synthetic",
        createdAt: "2026-08-08T08:02:00.000Z",
        updatedAt: "2026-08-08T08:02:00.000Z"
      }
    }
  });
  return applySyncOperation(snapshot, {
    id: "delegate-authorized",
    type: "transitionCodexTask",
    createdAt: "2026-08-08T08:03:00.000Z",
    payload: {
      listId: "list-1",
      todoId: "todo-authorized",
      transition: {
        action: "delegate",
        idempotencyKey: "delegate-authorized",
        expectedRevision: 0,
        at: "2026-08-08T08:03:00.000Z",
        taskId: "task-authorized",
        projectId: "project-1",
        acceptanceCriteria: ["Tests pass"]
      }
    }
  });
}

function createServerFetch(
  readSnapshot: () => SyncServerSnapshot,
  applyOperations: (operations: SyncOperationRequest["operations"]) => SyncServerSnapshot
): typeof fetch {
  return async (input, init) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    if (path === "/api/capabilities") {
      return jsonResponse({
        protocolVersion: 10,
        serverVersion: "0.9.0-test",
        features: { codexTaskWorkflow: true }
      });
    }
    if (path === "/api/snapshot") return jsonResponse(readSnapshot());
    if (path === "/api/operations") {
      const body = JSON.parse(String(init?.body)) as SyncOperationRequest;
      const next = applyOperations(body.operations);
      return jsonResponse({
        snapshot: next,
        acceptedOperationIds: body.operations.map((operation) => operation.id)
      });
    }
    return jsonResponse({ message: "Not found", code: "NOT_FOUND" }, 404);
  };
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}
