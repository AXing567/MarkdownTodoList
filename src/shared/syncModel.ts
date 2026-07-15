import {
  normalizeTodoText,
  parseMarkdown,
  parseTodoReviews,
  renderMarkdown
} from "./markdownFormat";
import {
  type ExportMarkdownResponse,
  type SyncOperation,
  type SyncServerSnapshot,
  type TodoItem,
  type TodoListDocument,
  type TodoListSummary
} from "./todoTypes";
import {
  createNextRecurringMetadata,
  normalizeTodoRecurrence
} from "./recurrence";
import { normalizeTodoReminder } from "./reminder";

type ApplySyncOperationOptions = {
  tolerateMissingDelete?: boolean;
};

export type SyncModelErrorCode =
  | "EMPTY_LIST_NAME"
  | "EMPTY_TODO"
  | "LIST_NOT_FOUND"
  | "TODO_NOT_FOUND"
  | "EMPTY_REVIEW"
  | "EMPTY_AI_PROMPT"
  | "INVALID_REVIEW_DATE"
  | "INVALID_RECURRENCE"
  | "INVALID_REMINDER"
  | "BACKUP_NOT_FOUND"
  | "INVALID_MARKDOWN";

export class SyncModelError extends Error {
  constructor(
    public readonly code: SyncModelErrorCode,
    message: string
  ) {
    super(message);
    this.name = "SyncModelError";
  }
}

export function createEmptySnapshot(): SyncServerSnapshot {
  return { version: 0, lists: [] };
}

export function applySyncOperation(
  snapshot: SyncServerSnapshot,
  operation: SyncOperation,
  options: ApplySyncOperationOptions = {}
): SyncServerSnapshot {
  const timestamp = operation.createdAt || new Date().toISOString();
  const version = snapshot.version + 1;
  const lists = snapshot.lists.map(cloneList);

  switch (operation.type) {
    case "createList": {
      const name = normalizeListName(operation.payload.name);
      upsertList(lists, {
        id: operation.payload.listId,
        name,
        filePath: `remote://${operation.payload.listId}`,
        storage: "remote",
        updatedAt: timestamp,
        version,
        todos: [],
        reviews: []
      });
      break;
    }
    case "removeList": {
      const nextLists = lists.filter((list) => list.id !== operation.payload.listId);
      if (nextLists.length === lists.length) {
        throw new SyncModelError("LIST_NOT_FOUND", "TodoList 不存在");
      }
      return { version, lists: nextLists };
    }
    case "addTodo": {
      const list = requireList(lists, operation.payload.listId);
      const text = normalizeTodoTextForModel(operation.payload.text);
      const parent = operation.payload.parentId
        ? requireTodo(list, operation.payload.parentId)
        : null;
      if (parent && parent.priority !== operation.payload.priority) {
        throw new SyncModelError("TODO_NOT_FOUND", "父待办与子待办必须属于同一优先级");
      }
      const todo: TodoItem = {
        id: operation.payload.todoId,
        priority: operation.payload.priority,
        text,
        completed: false,
        createdAt: operation.payload.createdAt ?? timestamp,
        updatedAt: timestamp,
        version
      };
      if (operation.payload.dueDate) {
        todo.dueDate = operation.payload.dueDate;
      }
      if (operation.payload.recurrence) {
        const recurrence = normalizeTodoRecurrence(operation.payload.recurrence);
        if (!recurrence) {
          throw new SyncModelError("INVALID_RECURRENCE", "重复规则无效");
        }
        todo.recurrence = recurrence;
      }
      if (operation.payload.recurrenceKey) {
        todo.recurrenceKey = operation.payload.recurrenceKey;
      }
      if (operation.payload.reminder) {
        if (!todo.dueDate) {
          throw new SyncModelError("INVALID_REMINDER", "请先设置截止日期");
        }
        const reminder = normalizeTodoReminder(operation.payload.reminder);
        if (!reminder) {
          throw new SyncModelError("INVALID_REMINDER", "提醒规则无效");
        }
        todo.reminder = reminder;
      }
      if (parent) {
        todo.parentId = parent.id;
      }
      list.todos = insertTodoAfterFamily(list.todos, todo, parent?.id);
      touchList(list, timestamp, version);
      break;
    }
    case "toggleTodo": {
      const list = requireList(lists, operation.payload.listId);
      const todo = requireTodo(list, operation.payload.todoId);
      const wasCompleted = todo.completed;
      todo.completed = operation.payload.completed;
      if (operation.payload.completed) {
        todo.completedAt = todo.completedAt ?? operation.payload.completedAt ?? timestamp;
      } else {
        delete todo.completedAt;
      }
      touchTodo(todo, timestamp, version);
      if (operation.payload.completed && !wasCompleted && todo.completedAt) {
        const metadata = createNextRecurringMetadata(todo, todo.completedAt);
        if (metadata?.recurrenceKey && !list.todos.some((item) => item.recurrenceKey === metadata.recurrenceKey)) {
          const nextTodo: TodoItem = {
            id: createRecurringTodoId(todo.id, todo.completedAt),
            priority: todo.priority,
            text: todo.text,
            completed: false,
            ...metadata,
            updatedAt: timestamp,
            version
          };
          if (todo.parentId) nextTodo.parentId = todo.parentId;
          list.todos = insertTodoAfterFamily(list.todos, nextTodo, todo.parentId);
        }
      }
      touchList(list, timestamp, version);
      break;
    }
    case "updateTodo": {
      const list = requireList(lists, operation.payload.listId);
      const todo = requireTodo(list, operation.payload.todoId);
      todo.text = normalizeTodoTextForModel(operation.payload.text);
      if (operation.payload.dueDate !== undefined) {
        if (operation.payload.dueDate) {
          todo.dueDate = operation.payload.dueDate;
        } else {
          delete todo.dueDate;
          delete todo.reminder;
        }
      }
      if (operation.payload.recurrence !== undefined) {
        if (operation.payload.recurrence === null) {
          delete todo.recurrence;
        } else {
          const recurrence = normalizeTodoRecurrence(operation.payload.recurrence);
          if (!recurrence) {
            throw new SyncModelError("INVALID_RECURRENCE", "重复规则无效");
          }
          todo.recurrence = recurrence;
        }
      }
      if (operation.payload.reminder !== undefined) {
        if (operation.payload.reminder === null) {
          delete todo.reminder;
        } else {
          if (!todo.dueDate) {
            throw new SyncModelError("INVALID_REMINDER", "请先设置截止日期");
          }
          const reminder = normalizeTodoReminder(operation.payload.reminder);
          if (!reminder) {
            throw new SyncModelError("INVALID_REMINDER", "提醒规则无效");
          }
          todo.reminder = reminder;
        }
      }
      touchTodo(todo, timestamp, version);
      touchList(list, timestamp, version);
      break;
    }
    case "deleteTodo": {
      const list = requireList(lists, operation.payload.listId);
      const idsToDelete = collectDescendantIds(list.todos, operation.payload.todoId);
      const nextTodos = list.todos.filter((todo) => !idsToDelete.has(todo.id));
      if (nextTodos.length === list.todos.length) {
        if (options.tolerateMissingDelete) {
          break;
        }
        throw new SyncModelError("TODO_NOT_FOUND", "待办不存在");
      }
      list.todos = nextTodos;
      touchList(list, timestamp, version);
      break;
    }
    case "reorderTodo": {
      const list = requireList(lists, operation.payload.listId);
      list.todos = reorderTodos(list.todos, operation.payload.todoId, operation.payload.targetTodoId);
      touchList(list, timestamp, version);
      break;
    }
    case "saveReview": {
      const list = requireList(lists, operation.payload.listId);
      const startDate = normalizeReviewDate(operation.payload.startDate);
      const endDate = normalizeReviewDate(operation.payload.endDate);
      const content = normalizeReviewText(
        operation.payload.content,
        "EMPTY_REVIEW",
        "复盘内容不能为空"
      );
      const prompt = normalizeReviewText(
        operation.payload.prompt,
        "EMPTY_AI_PROMPT",
        "AI 提示词不能为空"
      );
      const review = {
        id: operation.payload.reviewId,
        startDate: startDate <= endDate ? startDate : endDate,
        endDate: startDate <= endDate ? endDate : startDate,
        content,
        prompt,
        createdAt: timestamp
      };
      list.reviews = [
        review,
        ...(list.reviews ?? []).filter((item) => item.id !== review.id)
      ];
      touchList(list, timestamp, version);
      break;
    }
    case "importMarkdown": {
      const name = normalizeListName(operation.payload.name);
      const todos = parseImportedMarkdown(operation.payload.markdown, timestamp, version);
      const reviews = parseTodoReviews(operation.payload.markdown);
      upsertList(lists, {
        id: operation.payload.listId,
        name,
        filePath: `remote://${operation.payload.listId}`,
        storage: "remote",
        updatedAt: timestamp,
        version,
        todos,
        reviews
      });
      break;
    }
  }

  return { version, lists };
}

export function applySyncOperations(
  snapshot: SyncServerSnapshot,
  operations: SyncOperation[],
  options: ApplySyncOperationOptions = {}
): SyncServerSnapshot {
  return operations.reduce(
    (currentSnapshot, operation) => applySyncOperation(currentSnapshot, operation, options),
    snapshot
  );
}

export function createSummaryFromDocument(document: TodoListDocument): TodoListSummary {
  const summary: TodoListSummary = {
    id: document.id,
    name: document.name,
    filePath: document.filePath,
    storage: document.storage,
    updatedAt: document.updatedAt
  };
  if (document.version !== undefined) {
    summary.version = document.version;
  }
  return summary;
}

export function exportListToMarkdown(document: TodoListDocument): ExportMarkdownResponse {
  return {
    fileName: `${createSafeFileBaseName(document.name)}.md`,
    markdown: renderMarkdown(document.todos, document.reviews ?? [])
  };
}

export function createClientId(prefix: string): string {
  const randomPart =
    globalThis.crypto && "randomUUID" in globalThis.crypto
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${randomPart}`;
}

function cloneList(list: TodoListDocument): TodoListDocument {
  return {
    ...list,
    todos: list.todos.map((todo) => ({ ...todo })),
    reviews: (list.reviews ?? []).map((review) => ({ ...review }))
  };
}

function upsertList(lists: TodoListDocument[], list: TodoListDocument): void {
  const existingIndex = lists.findIndex((item) => item.id === list.id);
  if (existingIndex >= 0) {
    lists[existingIndex] = list;
    return;
  }

  lists.unshift(list);
}

function requireList(lists: TodoListDocument[], listId: string): TodoListDocument {
  const list = lists.find((item) => item.id === listId);
  if (!list) {
    throw new SyncModelError("LIST_NOT_FOUND", "TodoList 不存在");
  }

  return list;
}

function requireTodo(list: TodoListDocument, todoId: string): TodoItem {
  const todo = list.todos.find((item) => item.id === todoId);
  if (!todo) {
    throw new SyncModelError("TODO_NOT_FOUND", "待办不存在");
  }

  return todo;
}

function reorderTodos(
  todos: TodoItem[],
  todoId: string,
  targetTodoId: string
): TodoItem[] {
  if (todoId === targetTodoId) {
    return todos;
  }

  const todo = todos.find((item) => item.id === todoId);
  const targetTodo = todos.find((item) => item.id === targetTodoId);
  if (
    !todo ||
    !targetTodo ||
    todo.priority !== targetTodo.priority ||
    todo.parentId !== targetTodo.parentId
  ) {
    throw new SyncModelError("TODO_NOT_FOUND", "待办不存在");
  }

  const movingIds = collectDescendantIds(todos, todoId);
  const movingTodos = todos.filter((item) => movingIds.has(item.id));
  const nextTodos = todos.filter((item) => !movingIds.has(item.id));
  const targetIndex = nextTodos.findIndex((item) => item.id === targetTodoId);
  if (targetIndex === -1) {
    throw new SyncModelError("TODO_NOT_FOUND", "待办不存在");
  }

  nextTodos.splice(targetIndex, 0, ...movingTodos);
  return nextTodos;
}

function insertTodoAfterFamily(
  todos: TodoItem[],
  todo: TodoItem,
  parentId?: string
): TodoItem[] {
  if (!parentId) {
    return [...todos, todo];
  }
  const familyIds = collectDescendantIds(todos, parentId);
  let insertAt = todos.length;
  for (let index = todos.length - 1; index >= 0; index -= 1) {
    const item = todos[index];
    if (item && familyIds.has(item.id)) {
      insertAt = index + 1;
      break;
    }
  }
  const nextTodos = [...todos];
  nextTodos.splice(insertAt, 0, todo);
  return nextTodos;
}

function collectDescendantIds(todos: TodoItem[], todoId: string): Set<string> {
  const ids = new Set([todoId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const todo of todos) {
      if (todo.parentId && ids.has(todo.parentId) && !ids.has(todo.id)) {
        ids.add(todo.id);
        changed = true;
      }
    }
  }
  return ids;
}

function parseImportedMarkdown(
  markdown: string,
  timestamp: string,
  version: number
): TodoItem[] {
  try {
    return parseMarkdown(markdown).map((todo) => ({
      ...todo,
      updatedAt: timestamp,
      version
    }));
  } catch {
    throw new SyncModelError("INVALID_MARKDOWN", "Markdown 内容无法解析");
  }
}

function touchList(list: TodoListDocument, updatedAt: string, version: number): void {
  list.updatedAt = updatedAt;
  list.version = version;
}

function touchTodo(todo: TodoItem, updatedAt: string, version: number): void {
  todo.updatedAt = updatedAt;
  todo.version = version;
}

function normalizeListName(name: string): string {
  const normalized = name.trim().replace(/\s+/g, " ");
  if (!normalized) {
    throw new SyncModelError("EMPTY_LIST_NAME", "TodoList 名称不能为空");
  }

  return normalized;
}

function normalizeTodoTextForModel(text: string): string {
  try {
    return normalizeTodoText(text);
  } catch {
    throw new SyncModelError("EMPTY_TODO", "待办内容不能为空");
  }
}

function normalizeReviewDate(value: string): string {
  const normalized = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    throw new SyncModelError("INVALID_REVIEW_DATE", "复盘日期格式不正确");
  }
  return normalized;
}

function normalizeReviewText(
  value: string,
  code: "EMPTY_REVIEW" | "EMPTY_AI_PROMPT",
  message: string
): string {
  const normalized = value.trim();
  if (!normalized) throw new SyncModelError(code, message);
  return normalized;
}

function createSafeFileBaseName(name: string): string {
  const safeName = name
    .trim()
    .split("")
    .map((char) => (isSafeFileNameChar(char) ? char : "-"))
    .join("")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);

  return safeName || "todolist";
}

function createRecurringTodoId(todoId: string, completedAt: string): string {
  return `recurring-${todoId}-${completedAt.replace(/\D/gu, "")}`;
}

function isSafeFileNameChar(char: string): boolean {
  const forbiddenChars = new Set(["<", ">", ":", "\"", "/", "\\", "|", "?", "*"]);
  return !forbiddenChars.has(char) && char.charCodeAt(0) >= 32;
}
