import { contextBridge, ipcRenderer } from "electron";
import type {
  AddTodoRequest,
  CreateTodoListRequest,
  DeleteTodoRequest,
  MoveTodoRequest,
  ReorderTodoRequest,
  SaveRuleReviewRequest,
  SaveMarkdownToLocalRequest,
  SaveTodoReviewRequest,
  TodoApi,
  ToggleTodoRequest,
  UpdateTodoRequest,
  WriteLocalMirrorFileRequest
} from "../shared/todoTypes";

const todoApi: TodoApi = {
  listTodoLists: () => ipcRenderer.invoke("todo:list"),
  createTodoList: (request: CreateTodoListRequest) =>
    ipcRenderer.invoke("todo:create", request),
  openTodoList: () => ipcRenderer.invoke("todo:open"),
  readTodoList: (listId: string) => ipcRenderer.invoke("todo:read", listId),
  addTodo: (request: AddTodoRequest) => ipcRenderer.invoke("todo:add", request),
  toggleTodo: (request: ToggleTodoRequest) => ipcRenderer.invoke("todo:toggle", request),
  updateTodo: (request: UpdateTodoRequest) => ipcRenderer.invoke("todo:update", request),
  deleteTodo: (request: DeleteTodoRequest) => ipcRenderer.invoke("todo:delete", request),
  reorderTodo: (request: ReorderTodoRequest) => ipcRenderer.invoke("todo:reorder", request),
  moveTodo: (request: MoveTodoRequest) => ipcRenderer.invoke("todo:move", request),
  saveReview: (request: SaveTodoReviewRequest) => ipcRenderer.invoke("todo:save-review", request),
  listRuleReviews: () => ipcRenderer.invoke("todo:list-rule-reviews"),
  saveRuleReview: (request: SaveRuleReviewRequest) =>
    ipcRenderer.invoke("todo:save-rule-review", request),
  removeTodoList: (listId: string) => ipcRenderer.invoke("todo:remove", listId),
  revealFile: (listId: string) => ipcRenderer.invoke("todo:reveal", listId),
  importMarkdown: (request: SaveMarkdownToLocalRequest) =>
    ipcRenderer.invoke("todo:import-markdown", request),
  exportMarkdown: (listId: string) => ipcRenderer.invoke("todo:export-markdown", listId),
  saveMarkdownToLocal: (request: SaveMarkdownToLocalRequest) =>
    ipcRenderer.invoke("todo:import-markdown", request),
  readLocalMirrorFiles: () => ipcRenderer.invoke("todo:read-local-mirror"),
  writeLocalMirrorFile: (request: WriteLocalMirrorFileRequest) =>
    ipcRenderer.invoke("todo:write-local-mirror", request)
};

contextBridge.exposeInMainWorld("todoApi", todoApi);
