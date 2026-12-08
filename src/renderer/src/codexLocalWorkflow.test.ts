import { describe, expect, it, vi } from "vitest";
import type {
  CodexRunnerApi,
  CodexRunnerRun,
  CodexRunnerSnapshot
} from "../../shared/codexRunner";
import type { TodoApi, TodoListDocument } from "../../shared/todoTypes";
import {
  acceptCodexRunForApproval,
  completeApprovedCodexTodo
} from "./codexLocalWorkflow";

describe("acceptCodexRunForApproval", () => {
  it("accepts the exact local run and verifies that the merge completed", async () => {
    const run = createRun("awaiting_verification");
    const accepted = createSnapshot(createRun("accepted"));
    const accept = vi.fn().mockResolvedValue(accepted);
    const runnerApi = { accept } as unknown as CodexRunnerApi;

    await expect(acceptCodexRunForApproval(runnerApi, run, run.runId)).resolves.toBe(accepted);
    expect(accept).toHaveBeenCalledWith("run-a");
  });

  it("refuses mismatched or unfinished runs before ordinary todo completion", async () => {
    const accept = vi.fn();
    const runnerApi = { accept } as unknown as CodexRunnerApi;

    await expect(acceptCodexRunForApproval(
      runnerApi,
      createRun("running"),
      "run-a"
    )).rejects.toThrow("安全合并");
    await expect(acceptCodexRunForApproval(
      runnerApi,
      createRun("awaiting_verification", "run-b"),
      "run-a"
    )).rejects.toThrow("安全合并");
    expect(accept).not.toHaveBeenCalled();
  });

  it("fails closed when accept does not return the expected accepted run", async () => {
    const run = createRun("awaiting_verification");
    const accept = vi.fn().mockResolvedValue(createSnapshot(run));
    const runnerApi = { accept } as unknown as CodexRunnerApi;

    await expect(acceptCodexRunForApproval(runnerApi, run, run.runId))
      .rejects.toThrow("普通待办不会被标记为完成");
  });
});

describe("completeApprovedCodexTodo", () => {
  it("completes the ordinary todo through its existing API after local approval", async () => {
    const completed = createDocument(true);
    const toggleTodo = vi.fn().mockResolvedValue(completed);
    const api = { toggleTodo } as unknown as TodoApi;
    const document = createDocument(false);

    await expect(completeApprovedCodexTodo(
      api,
      document,
      "todo-a",
      "2026-08-14T01:02:03.000Z"
    )).resolves.toBe(completed);
    expect(toggleTodo).toHaveBeenCalledWith({
      listId: "list-a",
      todoId: "todo-a",
      completed: true,
      completedAt: "2026-08-14T01:02:03.000Z"
    });
  });

  it("does not toggle an already completed or removed ordinary todo", async () => {
    const toggleTodo = vi.fn();
    const api = { toggleTodo } as unknown as TodoApi;
    const completed = createDocument(true);
    const removed = { ...completed, todos: [] };

    await expect(completeApprovedCodexTodo(api, completed, "todo-a", completed.updatedAt))
      .resolves.toBe(completed);
    await expect(completeApprovedCodexTodo(api, removed, "todo-a", removed.updatedAt))
      .resolves.toBe(removed);
    expect(toggleTodo).not.toHaveBeenCalled();
  });
});

function createDocument(completed: boolean): TodoListDocument {
  return {
    id: "list-a",
    name: "List A",
    filePath: "remote://list-a",
    storage: "remote",
    updatedAt: "2026-08-14T01:02:03.000Z",
    todos: [{
      id: "todo-a",
      priority: "P1",
      text: "Implement local Codex state",
      completed,
      ...(completed ? { completedAt: "2026-08-14T01:02:03.000Z" } : {})
    }]
  };
}

function createRun(
  phase: CodexRunnerRun["phase"],
  runId = "run-a"
): CodexRunnerRun {
  return { runId, phase } as CodexRunnerRun;
}

function createSnapshot(run: CodexRunnerRun): CodexRunnerSnapshot {
  return { available: true, bindings: [], workspaces: [], run };
}
