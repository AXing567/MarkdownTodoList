import {
  normalizeTodoText,
  parseCodexProjects,
  parseCodexRuns,
  parseMarkdown,
  parseTodoReviews,
  renderMarkdown
} from "./markdownFormat";
import {
  PRIORITIES,
  type CodexRunRecord,
  type ExportMarkdownResponse,
  type Priority,
  type SyncOperation,
  type SyncServerSnapshot,
  type TodoItem,
  type TodoListDocument,
  type TodoListSummary
} from "./todoTypes";
import {
  applyCodexTaskTransition,
  CodexWorkflowError,
  normalizeCodexProject
} from "./codexWorkflow";
import {
  createNextRecurringMetadata,
  createNextScheduledTodoAfterSkip,
  normalizeTodoRecurrence,
  normalizeTodoRecurrenceSeries,
  reconcileScheduledRecurringTodos
} from "./recurrence";
import { normalizeTodoReminder, normalizeTodoTime } from "./reminder";
import { cloneRuleReviewRecord, normalizeRuleReviewRecord, normalizeRuleReviewRecords } from "./ruleReview";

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
  | "INVALID_RULE_REVIEW"
  | "INVALID_TODO_MOVE"
  | "INVALID_CODEX_PROJECT"
  | "INVALID_CODEX_WORKFLOW"
  | "CODEX_WORKFLOW_CONFLICT"
  | "INVALID_CODEX_TRANSITION"
  | "CODEX_LEASE_EXPIRED"
  | "CODEX_RUN_CONFLICT"
  | "IDEMPOTENCY_CONFLICT"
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
  return { version: 0, lists: [], ruleReviews: [] };
}

export function applySyncOperation(
  snapshot: SyncServerSnapshot,
  operation: SyncOperation,
  options: ApplySyncOperationOptions = {}
): SyncServerSnapshot {
  const timestamp = operation.createdAt || new Date().toISOString();
  const version = snapshot.version + 1;
  const lists = snapshot.lists.map(cloneList);
  const normalizedRuleReviews = normalizeRuleReviewRecords(snapshot.ruleReviews);
  if (!normalizedRuleReviews) {
    throw new SyncModelError("INVALID_RULE_REVIEW", "数据复盘记录无效");
  }
  let ruleReviews = normalizedRuleReviews.map(cloneRuleReviewRecord);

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
        reviews: [],
        codexProjects: [],
        codexRuns: []
      });
      break;
    }
    case "renameList": {
      const list = requireList(lists, operation.payload.listId);
      list.name = normalizeListName(operation.payload.name);
      touchList(list, timestamp, version);
      break;
    }
    case "removeList": {
      const nextLists = lists.filter((list) => list.id !== operation.payload.listId);
      if (nextLists.length === lists.length) {
        throw new SyncModelError("LIST_NOT_FOUND", "TodoList 不存在");
      }
      return { version, lists: nextLists, ruleReviews };
    }
    case "addTodo": {
      const list = requireList(lists, operation.payload.listId);
      if (list.todos.some((todo) => todo.id === operation.payload.todoId)) {
        return snapshot;
      }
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
      if (operation.payload.dueTime !== undefined) {
        const dueTime = normalizeTodoTime(operation.payload.dueTime);
        if (!todo.dueDate || !dueTime) {
          throw new SyncModelError("INVALID_REMINDER", "截止时间无效");
        }
        todo.dueTime = dueTime;
      }
      if (operation.payload.recurrence) {
        const recurrence = normalizeTodoRecurrence(operation.payload.recurrence);
        if (!recurrence) {
          throw new SyncModelError("INVALID_RECURRENCE", "重复规则无效");
        }
        todo.recurrence = recurrence;
      }
      if (operation.payload.recurrenceSeries) {
        const recurrenceSeries = normalizeTodoRecurrenceSeries(
          operation.payload.recurrenceSeries
        );
        if (
          !recurrenceSeries ||
          !todo.recurrence?.weekdays?.length ||
          todo.dueDate !== recurrenceSeries.occurrenceDate
        ) {
          throw new SyncModelError("INVALID_RECURRENCE", "重复系列无效");
        }
        todo.recurrenceSeries = recurrenceSeries;
        todo.recurrenceKey = `${recurrenceSeries.id}:${recurrenceSeries.occurrenceDate}`;
      }
      if (operation.payload.recurrenceKey) {
        if (
          todo.recurrenceSeries &&
          operation.payload.recurrenceKey !== todo.recurrenceKey
        ) {
          throw new SyncModelError("INVALID_RECURRENCE", "重复系列标识无效");
        }
        todo.recurrenceKey = operation.payload.recurrenceKey;
      }
      if (
        todo.recurrenceKey &&
        list.todos.some((item) => item.recurrenceKey === todo.recurrenceKey)
      ) {
        throw new SyncModelError("INVALID_RECURRENCE", "重复系列实例已存在");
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
      const previousSeries = todo.recurrenceSeries ? { ...todo.recurrenceSeries } : undefined;
      if (operation.payload.recurrenceSeries !== undefined && previousSeries) {
        const idsToRemove = new Set<string>();
        for (const item of list.todos) {
          if (
            item.id !== todo.id &&
            item.recurrenceSeries?.id === previousSeries.id &&
            !item.completed &&
            item.recurrenceSeries.occurrenceDate > previousSeries.occurrenceDate
          ) {
            for (const id of collectDescendantIds(list.todos, item.id)) idsToRemove.add(id);
          }
        }
        list.todos = list.todos.filter((item) => !idsToRemove.has(item.id));
        if (operation.payload.recurrenceSeries === null) {
          for (const item of list.todos) {
            if (item.id === todo.id || item.recurrenceSeries?.id !== previousSeries.id) continue;
            delete item.recurrence;
            delete item.recurrenceSeries;
            delete item.recurrenceKey;
            touchTodo(item, timestamp, version);
          }
        }
      }
      todo.text = normalizeTodoTextForModel(operation.payload.text);
      if (operation.payload.dueDate !== undefined) {
        if (operation.payload.dueDate) {
          todo.dueDate = operation.payload.dueDate;
        } else {
          delete todo.dueDate;
          delete todo.dueTime;
          delete todo.reminder;
        }
      }
      if (operation.payload.dueTime !== undefined) {
        if (operation.payload.dueTime === null) {
          delete todo.dueTime;
        } else {
          const dueTime = normalizeTodoTime(operation.payload.dueTime);
          if (!todo.dueDate || !dueTime) {
            throw new SyncModelError("INVALID_REMINDER", "截止时间无效");
          }
          todo.dueTime = dueTime;
        }
      }
      if (operation.payload.recurrence !== undefined) {
        if (operation.payload.recurrence === null) {
          delete todo.recurrence;
          delete todo.recurrenceSeries;
          delete todo.recurrenceKey;
        } else {
          const recurrence = normalizeTodoRecurrence(operation.payload.recurrence);
          if (!recurrence) {
            throw new SyncModelError("INVALID_RECURRENCE", "重复规则无效");
          }
          todo.recurrence = recurrence;
        }
      }
      if (operation.payload.recurrenceSeries !== undefined) {
        if (operation.payload.recurrenceSeries === null) {
          delete todo.recurrenceSeries;
          delete todo.recurrenceKey;
        } else {
          const recurrenceSeries = normalizeTodoRecurrenceSeries(
            operation.payload.recurrenceSeries
          );
          if (!recurrenceSeries || !todo.recurrence?.weekdays?.length) {
            throw new SyncModelError("INVALID_RECURRENCE", "重复系列无效");
          }
          todo.recurrenceSeries = recurrenceSeries;
          todo.recurrenceKey = `${recurrenceSeries.id}:${recurrenceSeries.occurrenceDate}`;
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
      if (
        todo.recurrenceSeries &&
        (
          !todo.recurrence?.weekdays?.length ||
          todo.dueDate !== todo.recurrenceSeries.occurrenceDate ||
          todo.recurrenceKey !==
            `${todo.recurrenceSeries.id}:${todo.recurrenceSeries.occurrenceDate}`
        )
      ) {
        throw new SyncModelError("INVALID_RECURRENCE", "重复系列实例无效");
      }
      touchTodo(todo, timestamp, version);
      touchList(list, timestamp, version);
      break;
    }
    case "deleteTodo": {
      const list = requireList(lists, operation.payload.listId);
      const sourceTodo = list.todos.find((todo) => todo.id === operation.payload.todoId);
      const idsToDelete = collectDescendantIds(list.todos, operation.payload.todoId);
      if (sourceTodo?.recurrenceSeries) {
        for (const todo of list.todos) {
          if (
            idsToDelete.has(todo.id) ||
            todo.recurrenceSeries?.id !== sourceTodo.recurrenceSeries.id ||
            !todo.recurrence?.weekdays?.length
          ) {
            continue;
          }
          todo.recurrence = {
            ...todo.recurrence,
            skippedDates: [
              ...new Set([
                ...(todo.recurrence.skippedDates ?? []),
                sourceTodo.recurrenceSeries.occurrenceDate
              ])
            ].sort()
          };
          touchTodo(todo, timestamp, version);
        }
      }
      let nextTodos = list.todos.filter((todo) => !idsToDelete.has(todo.id));
      if (nextTodos.length === list.todos.length) {
        if (options.tolerateMissingDelete) {
          break;
        }
        throw new SyncModelError("TODO_NOT_FOUND", "待办不存在");
      }
      if (
        sourceTodo?.recurrenceSeries &&
        !nextTodos.some(
          (todo) => todo.recurrenceSeries?.id === sourceTodo.recurrenceSeries?.id
        )
      ) {
        const successor = createNextScheduledTodoAfterSkip(
          sourceTodo,
          new Date(timestamp),
          version
        );
        if (successor) {
          nextTodos = insertTodoAfterFamily(nextTodos, successor, successor.parentId);
        }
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
    case "moveTodo": {
      const list = requireList(lists, operation.payload.listId);
      list.todos = moveTodos(
        list.todos,
        operation.payload.todoId,
        operation.payload.targetPriority,
        operation.payload.targetTodoId
      );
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
        kind: "ai" as const,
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
    case "saveRuleReview": {
      const review = normalizeRuleReviewRecord(operation.payload);
      if (!review) {
        throw new SyncModelError("INVALID_RULE_REVIEW", "数据复盘记录无效");
      }
      ruleReviews = [
        cloneRuleReviewRecord(review),
        ...ruleReviews.filter((item) => item.id !== review.id)
      ];
      break;
    }
    case "saveCodexProject": {
      const list = requireList(lists, operation.payload.listId);
      const project = normalizeCodexProject(operation.payload.project);
      if (!project) {
        throw new SyncModelError("INVALID_CODEX_PROJECT", "Codex 项目信息无效");
      }
      list.codexProjects = [
        project,
        ...(list.codexProjects ?? []).filter((item) => item.id !== project.id)
      ];
      touchList(list, timestamp, version);
      break;
    }
    case "transitionCodexTask": {
      const list = requireList(lists, operation.payload.listId);
      const todo = requireTodo(list, operation.payload.todoId);
      if (operation.payload.transition.idempotencyKey !== operation.id) {
        throw new SyncModelError(
          "INVALID_CODEX_TRANSITION",
          "Codex 状态操作的幂等标识不匹配"
        );
      }
      try {
        const result = applyCodexTaskTransition(
          todo,
          list.codexProjects ?? [],
          list.codexRuns ?? [],
          operation.payload.transition
        );
        list.todos = list.todos.map((item) =>
          item.id === todo.id ? result.todo : item
        );
        list.codexRuns = result.runs;
        touchTodo(result.todo, timestamp, version);
        touchList(list, timestamp, version);
      } catch (error) {
        if (error instanceof CodexWorkflowError) {
          throw new SyncModelError(error.code, error.message);
        }
        throw error;
      }
      break;
    }
    case "importMarkdown": {
      const name = normalizeListName(operation.payload.name);
      const todos = parseImportedMarkdown(operation.payload.markdown, timestamp, version);
      const reviews = parseTodoReviews(operation.payload.markdown);
      const codexProjects = parseCodexProjects(operation.payload.markdown);
      const codexRuns = parseCodexRuns(operation.payload.markdown);
      upsertList(lists, {
        id: operation.payload.listId,
        name,
        filePath: `remote://${operation.payload.listId}`,
        storage: "remote",
        updatedAt: timestamp,
        version,
        todos,
        reviews,
        codexProjects,
        codexRuns
      });
      break;
    }
  }

  for (const list of lists) {
    const reconciled = reconcileScheduledRecurringTodos(
      list.todos,
      new Date(timestamp),
      undefined,
      version
    );
    if (reconciled.created.length > 0 || reconciled.removedTodoIds.length > 0) {
      list.todos = reconciled.todos;
      touchList(list, timestamp, version);
    }
  }

  return { version, lists, ruleReviews };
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

export function reconcileScheduledRecurringSnapshot(
  snapshot: SyncServerSnapshot,
  now = new Date()
): SyncServerSnapshot {
  const version = snapshot.version + 1;
  const timestamp = now.toISOString();
  const normalizedRuleReviews = normalizeRuleReviewRecords(snapshot.ruleReviews);
  if (!normalizedRuleReviews) {
    throw new SyncModelError("INVALID_RULE_REVIEW", "数据复盘记录无效");
  }
  const ruleReviews = normalizedRuleReviews.map(cloneRuleReviewRecord);
  let changed = false;
  const lists = snapshot.lists.map((document) => {
    const list = cloneList(document);
    const reconciled = reconcileScheduledRecurringTodos(
      list.todos,
      now,
      undefined,
      version
    );
    if (reconciled.created.length === 0 && reconciled.removedTodoIds.length === 0) return list;
    changed = true;
    list.todos = reconciled.todos;
    touchList(list, timestamp, version);
    return list;
  });
  return changed ? { version, lists, ruleReviews } : snapshot;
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
    markdown: renderMarkdown(
      document.todos,
      document.reviews ?? [],
      document.codexProjects ?? [],
      document.codexRuns ?? []
    )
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
    todos: list.todos.map(cloneTodo),
    reviews: (list.reviews ?? []).map((review) => ({ ...review })),
    codexProjects: (list.codexProjects ?? []).map((project) => ({ ...project })),
    codexRuns: (list.codexRuns ?? []).map(cloneCodexRun)
  };
}

function cloneTodo(todo: TodoItem): TodoItem {
  const clone: TodoItem = { ...todo };
  if (todo.recurrence) {
    clone.recurrence = { ...todo.recurrence };
    if (todo.recurrence.weekdays) {
      clone.recurrence.weekdays = [...todo.recurrence.weekdays];
    }
    if (todo.recurrence.skippedDates) {
      clone.recurrence.skippedDates = [...todo.recurrence.skippedDates];
    }
  }
  if (todo.recurrenceSeries) clone.recurrenceSeries = { ...todo.recurrenceSeries };
  if (todo.reminder) clone.reminder = { ...todo.reminder };
  if (todo.codex) {
    clone.codex = {
      ...todo.codex,
      acceptanceCriteria: [...todo.codex.acceptanceCriteria]
    };
    if (todo.codex.lease) clone.codex.lease = { ...todo.codex.lease };
  }
  return clone;
}

function cloneCodexRun(run: CodexRunRecord): CodexRunRecord {
  const clone: CodexRunRecord = { ...run };
  if (run.changedFiles) clone.changedFiles = [...run.changedFiles];
  if (run.checks) clone.checks = run.checks.map((check) => ({ ...check }));
  return clone;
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

function moveTodos(
  todos: TodoItem[],
  todoId: string,
  targetPriority: Priority,
  targetTodoId?: string
): TodoItem[] {
  if (!PRIORITIES.includes(targetPriority)) {
    throw new SyncModelError("INVALID_TODO_MOVE", "目标优先级无效");
  }

  const todo = todos.find((item) => item.id === todoId);
  if (!todo || todo.parentId) {
    throw new SyncModelError("INVALID_TODO_MOVE", "子待办需要跟随父待办移动");
  }

  const movingIds = collectDescendantIds(todos, todoId);
  const targetTodo = targetTodoId
    ? todos.find((item) => item.id === targetTodoId)
    : undefined;
  if (
    targetTodoId &&
    (!targetTodo ||
      movingIds.has(targetTodo.id) ||
      targetTodo.parentId ||
      targetTodo.priority !== targetPriority)
  ) {
    throw new SyncModelError("INVALID_TODO_MOVE", "目标位置不支持这次移动");
  }

  const movingTodos = todos
    .filter((item) => movingIds.has(item.id))
    .map((item) => ({ ...item, priority: targetPriority }));
  const nextTodos = todos.filter((item) => !movingIds.has(item.id));
  let insertAt: number;
  if (targetTodo) {
    insertAt = nextTodos.findIndex((item) => item.id === targetTodo.id);
  } else {
    let lastTargetIndex = -1;
    for (let index = nextTodos.length - 1; index >= 0; index -= 1) {
      if (nextTodos[index]?.priority === targetPriority) {
        lastTargetIndex = index;
        break;
      }
    }
    if (lastTargetIndex >= 0) {
      insertAt = lastTargetIndex + 1;
    } else {
      const targetPriorityIndex = PRIORITIES.indexOf(targetPriority);
      const nextPriorityIndex = nextTodos.findIndex(
        (item) => PRIORITIES.indexOf(item.priority) > targetPriorityIndex
      );
      insertAt = nextPriorityIndex >= 0 ? nextPriorityIndex : nextTodos.length;
    }
  }

  if (insertAt < 0) {
    throw new SyncModelError("INVALID_TODO_MOVE", "没有找到目标优先级位置");
  }
  nextTodos.splice(insertAt, 0, ...movingTodos);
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
