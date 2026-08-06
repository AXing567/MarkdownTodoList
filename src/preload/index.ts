import { contextBridge, ipcRenderer } from "electron";
import type {
  FloatingFocusApi,
  FloatingFocusPreferences,
  FloatingFocusSnapshot,
  FloatingTodoProjection,
  FloatingTodoReference,
  FloatingTodoToggleRequest,
  FloatingTodoToggleResult,
  SetFloatingTodoExpandedRequest
} from "../shared/floatingFocus";
import { floatingFocusChannels } from "../shared/floatingFocus";
import type {
  AddTodoRequest,
  CreateTodoListRequest,
  DeleteTodoRequest,
  MoveTodoRequest,
  RenameTodoListRequest,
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
  renameTodoList: (request: RenameTodoListRequest) =>
    ipcRenderer.invoke("todo:rename", request),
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

const floatingFocusApi: FloatingFocusApi = {
  getPreferences: () => ipcRenderer.invoke(floatingFocusChannels.getPreferences),
  getSnapshot: () => ipcRenderer.invoke(floatingFocusChannels.getSnapshot),
  addTodo: (ref: FloatingTodoReference) =>
    ipcRenderer.invoke(floatingFocusChannels.addTodo, ref),
  removeTodo: (ref: FloatingTodoReference) =>
    ipcRenderer.invoke(floatingFocusChannels.removeTodo, ref),
  replaceItems: (items: FloatingTodoReference[]) =>
    ipcRenderer.invoke(floatingFocusChannels.replaceItems, items),
  setExpanded: (request: SetFloatingTodoExpandedRequest) =>
    ipcRenderer.invoke(floatingFocusChannels.setExpanded, request),
  setOpacity: (opacity: number) =>
    ipcRenderer.invoke(floatingFocusChannels.setOpacity, opacity),
  publishProjection: (todos: FloatingTodoProjection[]) =>
    ipcRenderer.invoke(floatingFocusChannels.publishProjection, todos),
  requestToggle: (request: FloatingTodoToggleRequest) =>
    ipcRenderer.invoke(floatingFocusChannels.requestToggle, request),
  reportToggleResult: (result: FloatingTodoToggleResult) =>
    ipcRenderer.invoke(floatingFocusChannels.reportToggleResult, result),
  subscribeToPreferences: (listener) =>
    subscribeToFloatingFocusEvent<FloatingFocusPreferences>(
      floatingFocusChannels.preferencesChanged,
      listener
    ),
  subscribeToSnapshot: (listener) =>
    subscribeToFloatingFocusEvent<FloatingFocusSnapshot>(
      floatingFocusChannels.snapshotChanged,
      listener
    ),
  subscribeToToggleRequests: (listener) =>
    subscribeToFloatingFocusEvent<FloatingTodoToggleRequest>(
      floatingFocusChannels.toggleRequested,
      listener
    ),
  subscribeToToggleResults: (listener) =>
    subscribeToFloatingFocusEvent<FloatingTodoToggleResult>(
      floatingFocusChannels.toggleResult,
      listener
    )
};

contextBridge.exposeInMainWorld("todoApi", todoApi);
contextBridge.exposeInMainWorld("floatingFocusApi", floatingFocusApi);

function subscribeToFloatingFocusEvent<T>(
  channel: string,
  listener: (value: T) => void
): () => void {
  const eventListener = (_event: Electron.IpcRendererEvent, value: T) => listener(value);
  ipcRenderer.on(channel, eventListener);
  return () => ipcRenderer.removeListener(channel, eventListener);
}
