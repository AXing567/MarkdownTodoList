import type { TodoItem } from "../../shared/todoTypes";

export const subtaskViewPreferencesStorageKey =
  "markdown-todolist.subtask-view-preferences.v1";

export type SubtaskListViewPreference = {
  collapseAll: boolean;
  parentOverrides: Record<string, boolean>;
};

export type SubtaskViewPreferences = {
  version: 1;
  lists: Record<string, SubtaskListViewPreference>;
};

type SubtaskViewStorage = Pick<Storage, "getItem" | "setItem">;

export function createDefaultSubtaskViewPreferences(): SubtaskViewPreferences {
  return { version: 1, lists: {} };
}

export function readSubtaskViewPreferences(
  storage: SubtaskViewStorage
): SubtaskViewPreferences {
  try {
    const raw = storage.getItem(subtaskViewPreferencesStorageKey);
    return raw
      ? parseSubtaskViewPreferences(raw) ?? createDefaultSubtaskViewPreferences()
      : createDefaultSubtaskViewPreferences();
  } catch {
    return createDefaultSubtaskViewPreferences();
  }
}

export function writeSubtaskViewPreferences(
  storage: SubtaskViewStorage,
  preferences: SubtaskViewPreferences
): boolean {
  try {
    storage.setItem(subtaskViewPreferencesStorageKey, JSON.stringify(preferences));
    return true;
  } catch {
    return false;
  }
}

export function areAllSubtaskGroupsCollapsed(
  preferences: SubtaskViewPreferences,
  listId: string
): boolean {
  return preferences.lists[listId]?.collapseAll ?? false;
}

export function isSubtaskGroupExpanded(
  preferences: SubtaskViewPreferences,
  listId: string,
  parentId: string
): boolean {
  const listPreference = preferences.lists[listId];
  if (!listPreference) return true;
  return listPreference.parentOverrides[parentId] ?? !listPreference.collapseAll;
}

export function setAllSubtaskGroupsCollapsed(
  preferences: SubtaskViewPreferences,
  listId: string,
  collapsed: boolean
): SubtaskViewPreferences {
  const current = preferences.lists[listId];
  if (!collapsed) {
    if (!current) return preferences;
    const lists = { ...preferences.lists };
    delete lists[listId];
    return { version: 1, lists };
  }
  if (current?.collapseAll && Object.keys(current.parentOverrides).length === 0) {
    return preferences;
  }
  return {
    version: 1,
    lists: {
      ...preferences.lists,
      [listId]: { collapseAll: true, parentOverrides: {} }
    }
  };
}

export function setSubtaskGroupExpanded(
  preferences: SubtaskViewPreferences,
  listId: string,
  parentId: string,
  expanded: boolean
): SubtaskViewPreferences {
  const currentList = preferences.lists[listId] ?? {
    collapseAll: false,
    parentOverrides: {}
  };
  const currentExpanded =
    currentList.parentOverrides[parentId] ?? !currentList.collapseAll;
  if (currentExpanded === expanded) return preferences;

  const parentOverrides = { ...currentList.parentOverrides };
  const defaultExpanded = !currentList.collapseAll;
  if (expanded === defaultExpanded) delete parentOverrides[parentId];
  else parentOverrides[parentId] = expanded;

  const lists = { ...preferences.lists };
  if (!currentList.collapseAll && Object.keys(parentOverrides).length === 0) {
    delete lists[listId];
  } else {
    lists[listId] = { collapseAll: currentList.collapseAll, parentOverrides };
  }
  return { version: 1, lists };
}

export function toggleSubtaskGroup(
  preferences: SubtaskViewPreferences,
  listId: string,
  parentId: string
): SubtaskViewPreferences {
  return setSubtaskGroupExpanded(
    preferences,
    listId,
    parentId,
    !isSubtaskGroupExpanded(preferences, listId, parentId)
  );
}

export function filterTodosByExpandedSubtaskGroups(
  todos: readonly TodoItem[],
  allTodos: readonly TodoItem[],
  expandedRootIds: ReadonlySet<string>
): TodoItem[] {
  const todosById = new Map<string, TodoItem>();
  for (const todo of allTodos) {
    if (!todosById.has(todo.id)) todosById.set(todo.id, todo);
  }

  return todos.filter((todo) => {
    if (!todo.parentId) return true;
    const rootId = findRootTodoId(todo, todosById);
    return rootId ? expandedRootIds.has(rootId) : false;
  });
}

function parseSubtaskViewPreferences(raw: string): SubtaskViewPreferences | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.lists)) {
      return null;
    }

    const listEntries: Array<[string, SubtaskListViewPreference]> = [];
    for (const [listId, value] of Object.entries(parsed.lists)) {
      if (!listId || !isRecord(value) || typeof value.collapseAll !== "boolean") {
        return null;
      }
      if (!isRecord(value.parentOverrides)) return null;
      const overrideEntries: Array<[string, boolean]> = [];
      for (const [parentId, expanded] of Object.entries(value.parentOverrides)) {
        if (!parentId || typeof expanded !== "boolean") return null;
        overrideEntries.push([parentId, expanded]);
      }
      listEntries.push([
        listId,
        {
          collapseAll: value.collapseAll,
          parentOverrides: Object.fromEntries(overrideEntries)
        }
      ]);
    }
    return { version: 1, lists: Object.fromEntries(listEntries) };
  } catch {
    return null;
  }
}

function findRootTodoId(todo: TodoItem, todosById: ReadonlyMap<string, TodoItem>): string | null {
  let parentId = todo.parentId;
  const visitedIds = new Set([todo.id]);
  while (parentId) {
    if (visitedIds.has(parentId)) return null;
    visitedIds.add(parentId);
    const parent = todosById.get(parentId);
    if (!parent) return null;
    if (!parent.parentId) return parent.id;
    parentId = parent.parentId;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
