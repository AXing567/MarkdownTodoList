import { dialog, shell } from "electron";
import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type AddTodoRequest,
  type CreateTodoListRequest,
  type DeleteTodoRequest,
  type ExportMarkdownResponse,
  type MoveTodoRequest,
  type RenameTodoListRequest,
  type ReorderTodoRequest,
  type SaveMarkdownToLocalRequest,
  type SaveCodexProjectRequest,
  type SaveTodoReviewRequest,
  type TransitionCodexTaskRequest,
  type TodoDateMetadata,
  type TodoListDocument,
  type TodoListSummary,
  type TodoReviewRecord,
  type ToggleTodoRequest,
  type UpdateTodoRequest
} from "../shared/todoTypes";
import { createLocalCompletionTimestamp } from "../shared/recurrence";
import { AppError } from "./errors";
import {
  addTodoToFile,
  createEmptyMarkdown,
  createListId,
  createUntitledFileName,
  deleteTodoFromFile,
  deriveDefaultName,
  readTodoFile,
  readCodexProjects,
  readCodexRuns,
  readTodoReviews,
  moveTodoInFile,
  reorderTodoInFile,
  saveTodoReviewToFile,
  saveCodexProjectToFile,
  setTodoCompletedInFile,
  transitionCodexTaskInFile,
  updateTodoTextInFile
} from "./markdownTodo";
import { getManagedTodoDir, getRegistryPath } from "./paths";
import { findList, readRegistry, removeList, upsertList } from "./todoRegistry";

export async function listTodoLists(): Promise<TodoListSummary[]> {
  return readRegistry(getRegistryPath());
}

export async function createTodoList(
  request: CreateTodoListRequest
): Promise<TodoListDocument> {
  const name = normalizeListName(request.name);
  const filePath =
    request.mode === "managed"
      ? await createManagedFile(name)
      : await chooseExternalMarkdownPath(name);

  if (!filePath) {
    throw new AppError("FILE_SELECTION_CANCELLED", "已取消选择文件。");
  }

  await writeFile(filePath, createEmptyMarkdown(), { encoding: "utf8", flag: "wx" }).catch(
    async (error: unknown) => {
      if (isFileExistsError(error)) {
        throw new AppError("FILE_EXISTS", "目标文件已存在，请换一个名称或位置。");
      }
      throw error;
    }
  );

  return registerAndRead({
    id: createListId(filePath),
    name,
    filePath,
    storage: request.mode,
    updatedAt: new Date().toISOString()
  });
}

export async function openTodoList(): Promise<TodoListDocument | null> {
  const result = await dialog.showOpenDialog({
    title: "打开 TodoList Markdown 文件",
    filters: [{ name: "Markdown", extensions: ["md"] }],
    properties: ["openFile"]
  });

  if (result.canceled || !result.filePaths[0]) {
    return null;
  }

  const filePath = result.filePaths[0];
  const file = await stat(filePath);
  if (!file.isFile()) {
    throw new AppError("INVALID_FILE", "请选择一个 Markdown 文件。");
  }

  return registerAndRead({
    id: createListId(filePath),
    name: deriveDefaultName(filePath),
    filePath,
    storage: "external",
    updatedAt: new Date().toISOString()
  });
}

export async function readTodoList(listId: string): Promise<TodoListDocument> {
  const summary = await requireList(listId);
  return readDocument(summary);
}

export async function addTodo(request: AddTodoRequest): Promise<TodoListDocument> {
  const summary = await requireList(request.listId);
  const metadata: TodoDateMetadata = { createdAt: request.createdAt ?? new Date().toISOString() };
  if (request.dueDate) {
    metadata.dueDate = request.dueDate;
  }
  if (request.dueTime) {
    metadata.dueTime = request.dueTime;
  }
  if (request.recurrence) {
    metadata.recurrence = request.recurrence;
  }
  if (request.recurrenceSeries) {
    metadata.recurrenceSeries = request.recurrenceSeries;
  }
  if (request.recurrenceKey) {
    metadata.recurrenceKey = request.recurrenceKey;
  }
  if (request.reminder) {
    metadata.reminder = request.reminder;
  }
  const todos = await addTodoToFile(
    summary.filePath,
    request.priority,
    request.text,
    metadata,
    request.parentId
  );
  const updatedSummary = await touchSummary(summary);
  return readDocument(updatedSummary, todos);
}

export async function renameTodoList(
  request: RenameTodoListRequest
): Promise<TodoListDocument> {
  const summary = await requireList(request.listId);
  const updatedSummary: TodoListSummary = {
    ...summary,
    name: normalizeListName(request.name),
    updatedAt: new Date().toISOString()
  };
  await upsertList(getRegistryPath(), updatedSummary);
  return readDocument(updatedSummary);
}

export async function toggleTodo(request: ToggleTodoRequest): Promise<TodoListDocument> {
  const summary = await requireList(request.listId);
  const completedAt = request.completed
    ? request.completedAt ?? createLocalCompletionTimestamp()
    : null;
  const todos = await setTodoCompletedInFile(
    summary.filePath,
    request.todoId,
    request.completed,
    completedAt
  );
  const updatedSummary = await touchSummary(summary);
  return readDocument(updatedSummary, todos);
}

export async function updateTodo(request: UpdateTodoRequest): Promise<TodoListDocument> {
  const summary = await requireList(request.listId);
  const todos = await updateTodoTextInFile(
    summary.filePath,
    request.todoId,
    request.text,
    request.dueDate,
    request.recurrence,
    request.reminder,
    request.recurrenceSeries,
    request.dueTime
  );
  const updatedSummary = await touchSummary(summary);
  return readDocument(updatedSummary, todos);
}

export async function deleteTodo(request: DeleteTodoRequest): Promise<TodoListDocument> {
  const summary = await requireList(request.listId);
  const todos = await deleteTodoFromFile(summary.filePath, request.todoId);
  const updatedSummary = await touchSummary(summary);
  return readDocument(updatedSummary, todos);
}

export async function reorderTodo(request: ReorderTodoRequest): Promise<TodoListDocument> {
  const summary = await requireList(request.listId);
  const todos = await reorderTodoInFile(summary.filePath, request.todoId, request.targetTodoId);
  const updatedSummary = await touchSummary(summary);
  return readDocument(updatedSummary, todos);
}

export async function moveTodo(request: MoveTodoRequest): Promise<TodoListDocument> {
  const summary = await requireList(request.listId);
  const todos = await moveTodoInFile(
    summary.filePath,
    request.todoId,
    request.targetPriority,
    request.targetTodoId
  );
  const updatedSummary = await touchSummary(summary);
  return readDocument(updatedSummary, todos);
}

export async function saveReview(request: SaveTodoReviewRequest): Promise<TodoListDocument> {
  const summary = await requireList(request.listId);
  const startDate = normalizeReviewDate(request.startDate);
  const endDate = normalizeReviewDate(request.endDate);
  const content = normalizeReviewText(request.content, "EMPTY_REVIEW", "复盘内容不能为空。");
  const prompt = normalizeReviewText(
    request.prompt,
    "EMPTY_AI_PROMPT",
    "AI 提示词不能为空。"
  );
  const review: TodoReviewRecord = {
    id: request.reviewId ?? randomUUID(),
    kind: "ai",
    startDate: startDate <= endDate ? startDate : endDate,
    endDate: startDate <= endDate ? endDate : startDate,
    content,
    prompt,
    createdAt: request.createdAt ?? new Date().toISOString()
  };
  await saveTodoReviewToFile(summary.filePath, review);
  const updatedSummary = await touchSummary(summary);
  const todos = await readTodoFile(summary.filePath);
  return readDocument(updatedSummary, todos);
}

export async function saveCodexProject(
  request: SaveCodexProjectRequest
): Promise<TodoListDocument> {
  const summary = await requireList(request.listId);
  await saveCodexProjectToFile(summary.filePath, request.project);
  return readDocument(await touchSummary(summary));
}

export async function transitionCodexTask(
  request: TransitionCodexTaskRequest
): Promise<TodoListDocument> {
  const summary = await requireList(request.listId);
  await transitionCodexTaskInFile(
    summary.filePath,
    request.todoId,
    request.transition
  );
  return readDocument(await touchSummary(summary));
}

export async function revealFile(listId: string): Promise<void> {
  const summary = await requireList(listId);
  shell.showItemInFolder(summary.filePath);
}

export async function removeTodoList(listId: string): Promise<TodoListSummary[]> {
  const result = await removeList(getRegistryPath(), listId);
  if (!result.removed) {
    throw new AppError("LIST_NOT_FOUND", "没有找到这个 TodoList。");
  }

  return result.lists;
}

export async function importMarkdown(
  request: SaveMarkdownToLocalRequest
): Promise<TodoListDocument> {
  const name = normalizeListName(request.name);
  const existingList = request.id ? await findList(getRegistryPath(), request.id) : null;
  const filePath = existingList?.filePath ?? (await chooseExternalMarkdownPath(name));

  if (!filePath) {
    throw new AppError("FILE_SELECTION_CANCELLED", "已取消选择文件。");
  }

  await writeFile(filePath, normalizeMarkdownContent(request.markdown), "utf8");
  return registerAndRead({
    id: request.id ?? createListId(filePath),
    name,
    filePath,
    storage: existingList?.storage ?? "external",
    updatedAt: new Date().toISOString()
  });
}

export async function exportMarkdown(listId: string): Promise<ExportMarkdownResponse> {
  const summary = await requireList(listId);
  return {
    fileName: createUntitledFileName(summary.name),
    markdown: await readFile(summary.filePath, "utf8")
  };
}

async function createManagedFile(name: string): Promise<string> {
  const todoDir = getManagedTodoDir();
  await mkdir(todoDir, { recursive: true });
  const fileName = createUntitledFileName(name);
  return join(todoDir, fileName);
}

function normalizeMarkdownContent(markdown: string): string {
  return markdown.replace(/\r\n/g, "\n").replace(/\s*$/u, "\n");
}

async function chooseExternalMarkdownPath(name: string): Promise<string | null> {
  const result = await dialog.showSaveDialog({
    title: "选择 TodoList 保存位置",
    defaultPath: createUntitledFileName(name),
    filters: [{ name: "Markdown", extensions: ["md"] }]
  });

  if (result.canceled || !result.filePath) {
    return null;
  }

  return result.filePath.endsWith(".md") ? result.filePath : `${result.filePath}.md`;
}

async function registerAndRead(summary: TodoListSummary): Promise<TodoListDocument> {
  await upsertList(getRegistryPath(), summary);
  return readDocument(summary);
}

async function readDocument(
  summary: TodoListSummary,
  todos?: TodoListDocument["todos"]
): Promise<TodoListDocument> {
  const [documentTodos, reviews, codexProjects, codexRuns] = await Promise.all([
    todos ? Promise.resolve(todos) : readTodoFile(summary.filePath),
    readTodoReviews(summary.filePath),
    readCodexProjects(summary.filePath),
    readCodexRuns(summary.filePath)
  ]);
  return { ...summary, todos: documentTodos, reviews, codexProjects, codexRuns };
}

async function requireList(listId: string): Promise<TodoListSummary> {
  const summary = await findList(getRegistryPath(), listId);
  if (!summary) {
    throw new AppError("LIST_NOT_FOUND", "没有找到这个 TodoList。");
  }

  await access(summary.filePath).catch(() => {
    throw new AppError("FILE_NOT_FOUND", "对应的 Markdown 文件不存在或无法访问。");
  });

  return summary;
}

async function touchSummary(summary: TodoListSummary): Promise<TodoListSummary> {
  const updatedSummary = { ...summary, updatedAt: new Date().toISOString() };
  await upsertList(getRegistryPath(), updatedSummary);
  return updatedSummary;
}

function normalizeListName(name: string): string {
  const normalized = name.trim().replace(/\s+/g, " ");
  if (!normalized) {
    throw new AppError("EMPTY_LIST_NAME", "TodoList 名称不能为空。");
  }

  return normalized;
}

function normalizeReviewDate(value: string): string {
  const normalized = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    throw new AppError("INVALID_REVIEW_DATE", "复盘日期格式不正确。");
  }
  return normalized;
}

function normalizeReviewText(value: string, code: string, message: string): string {
  const normalized = value.trim();
  if (!normalized) throw new AppError(code, message);
  return normalized;
}

function isFileExistsError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "EEXIST"
  );
}
