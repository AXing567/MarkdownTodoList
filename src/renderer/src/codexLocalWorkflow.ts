import type {
  CodexLocalTask,
  CodexRunnerApi,
  CodexRunnerRun,
  CodexRunnerSnapshot
} from "../../shared/codexRunner";
import type { TodoApi, TodoListDocument } from "../../shared/todoTypes";

export type ActiveCodexLocalTask = CodexLocalTask & {
  codex: CodexLocalTask["codex"] & {
    currentRunId: string;
    lease: NonNullable<CodexLocalTask["codex"]["lease"]>;
  };
};

export function requireActiveCodexLocalTask(
  todo: CodexLocalTask | undefined,
  message: string
): ActiveCodexLocalTask {
  if (!todo?.codex.currentRunId || !todo.codex.lease) throw new Error(message);
  return todo as ActiveCodexLocalTask;
}

export async function acceptCodexRunForApproval(
  runnerApi: CodexRunnerApi,
  run: CodexRunnerRun | null,
  expectedRunId: string
): Promise<CodexRunnerSnapshot> {
  if (
    !run || run.runId !== expectedRunId ||
    (run.phase !== "awaiting_verification" && run.phase !== "accepted")
  ) {
    throw new Error("请回到执行此任务的电脑批准，代码需要先在本机安全合并。");
  }
  const snapshot = await runnerApi.accept(expectedRunId);
  if (snapshot.run?.runId !== expectedRunId || snapshot.run.phase !== "accepted") {
    throw new Error("Codex 任务尚未完成安全合并，普通待办不会被标记为完成。");
  }
  return snapshot;
}

export async function completeApprovedCodexTodo(
  api: TodoApi,
  document: TodoListDocument,
  todoId: string,
  completedAt: string
): Promise<TodoListDocument> {
  const todo = document.todos.find((item) => item.id === todoId);
  if (!todo || todo.completed) return document;
  return api.toggleTodo({
    listId: document.id,
    todoId,
    completed: true,
    completedAt
  });
}
