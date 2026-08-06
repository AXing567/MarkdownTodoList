import {
  areFloatingTodoReferencesEqual,
  createFloatingTodoKey,
  type FloatingFocusPreferences,
  type FloatingSubtodoProjection,
  type FloatingTodoProjection,
  type FloatingTodoReference
} from "../../shared/floatingFocus";
import type { TodoItem, TodoListDocument, TodoListSummary } from "../../shared/todoTypes";

export type FloatingProjectionRefresh = {
  items: FloatingTodoReference[];
  todos: FloatingTodoProjection[];
};

type ReconcileFloatingProjectionOptions = {
  preferences: FloatingFocusPreferences;
  summaries: TodoListSummary[];
  documents: Map<string, TodoListDocument>;
  failedListIds: Set<string>;
  retainedTodoKeys?: Set<string>;
  previousTodos: FloatingTodoProjection[];
};

export function createFloatingTodoProjection(
  document: TodoListDocument,
  ref: FloatingTodoReference
): FloatingTodoProjection | null {
  const todos = deduplicateTodos(document.todos);
  const todo = todos.find((item) => item.id === ref.todoId);
  if (!todo || todo.completed) return null;

  return {
    ref: { ...ref },
    listName: document.name,
    text: todo.text,
    priority: todo.priority,
    subtodos: collectIncompleteDescendants(todos, todo.id),
    ...(todo.dueDate ? { dueDate: todo.dueDate } : {}),
    ...(todo.dueTime ? { dueTime: todo.dueTime } : {}),
    ...(todo.reminder ? { reminder: { ...todo.reminder } } : {})
  };
}

export function reconcileFloatingProjection({
  preferences,
  summaries,
  documents,
  failedListIds,
  retainedTodoKeys = new Set(),
  previousTodos
}: ReconcileFloatingProjectionOptions): FloatingProjectionRefresh {
  const existingListIds = new Set(summaries.map((summary) => summary.id));
  const previousByKey = new Map(
    previousTodos.map((todo) => [createFloatingTodoKey(todo.ref), todo] as const)
  );
  const items: FloatingTodoReference[] = [];
  const todos: FloatingTodoProjection[] = [];

  for (const ref of preferences.items) {
    const key = createFloatingTodoKey(ref);
    if (!existingListIds.has(ref.listId)) {
      if (retainedTodoKeys.has(key)) {
        items.push(ref);
        const previous = previousByKey.get(key);
        if (previous) todos.push(previous);
      }
      continue;
    }
    if (failedListIds.has(ref.listId)) {
      items.push(ref);
      const previous = previousByKey.get(key);
      if (previous) todos.push(previous);
      continue;
    }
    const document = documents.get(ref.listId);
    if (!document) continue;
    const projection = createFloatingTodoProjection(document, ref);
    if (!projection) {
      if (retainedTodoKeys.has(key)) {
        items.push(ref);
        const previous = previousByKey.get(key);
        if (previous) todos.push(previous);
      }
      continue;
    }
    items.push(ref);
    todos.push(projection);
  }

  return { items, todos };
}

export function reorderFloatingTodoReferences(
  items: FloatingTodoReference[],
  source: FloatingTodoReference,
  target?: FloatingTodoReference
): FloatingTodoReference[] {
  const sourceIndex = items.findIndex((item) => areFloatingTodoReferencesEqual(item, source));
  if (sourceIndex < 0) return items;
  const next = items.filter((item) => !areFloatingTodoReferencesEqual(item, source));
  if (!target) return [...next, source];
  const targetIndex = next.findIndex((item) => areFloatingTodoReferencesEqual(item, target));
  if (targetIndex < 0) return items;
  next.splice(targetIndex, 0, source);
  return next;
}

export function areFloatingTodoReferenceListsEqual(
  left: FloatingTodoReference[],
  right: FloatingTodoReference[]
): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => {
      const other = right[index];
      return Boolean(other && areFloatingTodoReferencesEqual(item, other));
    })
  );
}

function collectIncompleteDescendants(
  todos: TodoItem[],
  rootId: string
): FloatingSubtodoProjection[] {
  const childrenByParentId = new Map<string, TodoItem[]>();
  for (const todo of todos) {
    if (!todo.parentId) continue;
    const children = childrenByParentId.get(todo.parentId) ?? [];
    children.push(todo);
    childrenByParentId.set(todo.parentId, children);
  }

  const subtodos: FloatingSubtodoProjection[] = [];
  function visit(parentId: string, depth: number): void {
    for (const child of childrenByParentId.get(parentId) ?? []) {
      if (!child.completed) {
        subtodos.push({
          id: child.id,
          text: child.text,
          depth,
          ...(child.dueDate ? { dueDate: child.dueDate } : {}),
          ...(child.dueTime ? { dueTime: child.dueTime } : {}),
          ...(child.reminder ? { reminder: { ...child.reminder } } : {})
        });
      }
      visit(child.id, depth + 1);
    }
  }
  visit(rootId, 1);
  return subtodos;
}

function deduplicateTodos(todos: TodoItem[]): TodoItem[] {
  const seen = new Set<string>();
  return todos.filter((todo) => {
    if (seen.has(todo.id)) return false;
    seen.add(todo.id);
    return true;
  });
}
