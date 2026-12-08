import { ipcMain } from "electron";
import type { ApiErrorPayload } from "../shared/todoTypes";
import { AppError, toErrorMessage } from "./errors";
import {
  addTodo,
  createTodoList,
  deleteTodo,
  exportMarkdown,
  importMarkdown,
  listTodoLists,
  moveTodo,
  openTodoList,
  readTodoList,
  renameTodoList,
  removeTodoList,
  reorderTodo,
  revealFile,
  saveCodexProject,
  saveReview,
  transitionCodexTask,
  toggleTodo,
  updateTodo
} from "./todoService";
import { readLocalMirrorFiles, writeLocalMirrorFile } from "./localMirrorFiles";
import { listRuleReviews, saveRuleReview } from "./ruleReviewStore";

export function registerIpcHandlers(): void {
  ipcMain.handle("todo:list", () => withErrors(listTodoLists));
  ipcMain.handle("todo:create", (_event, request) =>
    withErrors(() => createTodoList(request))
  );
  ipcMain.handle("todo:open", () => withErrors(openTodoList));
  ipcMain.handle("todo:read", (_event, listId) => withErrors(() => readTodoList(listId)));
  ipcMain.handle("todo:rename", (_event, request) =>
    withErrors(() => renameTodoList(request))
  );
  ipcMain.handle("todo:add", (_event, request) => withErrors(() => addTodo(request)));
  ipcMain.handle("todo:toggle", (_event, request) =>
    withErrors(() => toggleTodo(request))
  );
  ipcMain.handle("todo:update", (_event, request) =>
    withErrors(() => updateTodo(request))
  );
  ipcMain.handle("todo:delete", (_event, request) =>
    withErrors(() => deleteTodo(request))
  );
  ipcMain.handle("todo:reorder", (_event, request) =>
    withErrors(() => reorderTodo(request))
  );
  ipcMain.handle("todo:move", (_event, request) => withErrors(() => moveTodo(request)));
  ipcMain.handle("todo:save-review", (_event, request) =>
    withErrors(() => saveReview(request))
  );
  ipcMain.handle("todo:save-codex-project", (_event, request) =>
    withErrors(() => saveCodexProject(request))
  );
  ipcMain.handle("todo:transition-codex-task", (_event, request) =>
    withErrors(() => transitionCodexTask(request))
  );
  ipcMain.handle("todo:list-rule-reviews", () => withErrors(listRuleReviews));
  ipcMain.handle("todo:save-rule-review", (_event, request) =>
    withErrors(() => saveRuleReview(request))
  );
  ipcMain.handle("todo:remove", (_event, listId) =>
    withErrors(() => removeTodoList(listId))
  );
  ipcMain.handle("todo:reveal", (_event, listId) => withErrors(() => revealFile(listId)));
  ipcMain.handle("todo:import-markdown", (_event, request) =>
    withErrors(() => importMarkdown(request))
  );
  ipcMain.handle("todo:export-markdown", (_event, listId) =>
    withErrors(() => exportMarkdown(listId))
  );
  ipcMain.handle("todo:read-local-mirror", () => withErrors(readLocalMirrorFiles));
  ipcMain.handle("todo:write-local-mirror", (_event, request) =>
    withErrors(() => writeLocalMirrorFile(request))
  );
}

async function withErrors<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const payload: ApiErrorPayload = {
      message: toErrorMessage(error),
      code: error instanceof AppError ? error.code : "UNKNOWN_ERROR"
    };
    throw new Error(JSON.stringify(payload), { cause: error });
  }
}
