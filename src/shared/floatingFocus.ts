import type { Priority, TodoReminder } from "./todoTypes";

export const FLOATING_FOCUS_PREFERENCES_VERSION = 1 as const;
export const FLOATING_FOCUS_DEFAULT_OPACITY = 0.92;
export const FLOATING_FOCUS_MIN_OPACITY = 0.55;
export const FLOATING_FOCUS_MAX_OPACITY = 1;

export const floatingFocusChannels = {
  getPreferences: "floating-focus:get-preferences",
  getSnapshot: "floating-focus:get-snapshot",
  addTodo: "floating-focus:add-todo",
  removeTodo: "floating-focus:remove-todo",
  replaceItems: "floating-focus:replace-items",
  setExpanded: "floating-focus:set-expanded",
  setOpacity: "floating-focus:set-opacity",
  publishProjection: "floating-focus:publish-projection",
  requestToggle: "floating-focus:request-toggle",
  reportToggleResult: "floating-focus:report-toggle-result",
  preferencesChanged: "floating-focus:preferences-changed",
  snapshotChanged: "floating-focus:snapshot-changed",
  toggleRequested: "floating-focus:toggle-requested",
  toggleResult: "floating-focus:toggle-result"
} as const;

export type FloatingTodoReference = {
  listId: string;
  todoId: string;
};

export type FloatingWindowPosition = {
  x: number;
  y: number;
};

export type FloatingFocusPreferences = {
  version: typeof FLOATING_FOCUS_PREFERENCES_VERSION;
  items: FloatingTodoReference[];
  expandedTodoKeys: string[];
  opacity: number;
  position?: FloatingWindowPosition;
};

export type FloatingSubtodoProjection = {
  id: string;
  text: string;
  depth: number;
  dueDate?: string;
  dueTime?: string;
  reminder?: TodoReminder;
};

export type FloatingTodoProjection = {
  ref: FloatingTodoReference;
  listName: string;
  text: string;
  priority: Priority;
  dueDate?: string;
  dueTime?: string;
  reminder?: TodoReminder;
  subtodos: FloatingSubtodoProjection[];
};

export type FloatingFocusSnapshot = {
  preferences: FloatingFocusPreferences;
  todos: FloatingTodoProjection[];
};

export type SetFloatingTodoExpandedRequest = {
  ref: FloatingTodoReference;
  expanded: boolean;
};

export type FloatingTodoToggleRequest = {
  requestId: string;
  ref: FloatingTodoReference;
  completed: boolean;
};

export type FloatingTodoToggleResult = {
  requestId: string;
  ok: boolean;
  message?: string;
};

export type FloatingFocusApi = {
  getPreferences: () => Promise<FloatingFocusPreferences>;
  getSnapshot: () => Promise<FloatingFocusSnapshot>;
  addTodo: (ref: FloatingTodoReference) => Promise<FloatingFocusPreferences>;
  removeTodo: (ref: FloatingTodoReference) => Promise<FloatingFocusPreferences>;
  replaceItems: (items: FloatingTodoReference[]) => Promise<FloatingFocusPreferences>;
  setExpanded: (
    request: SetFloatingTodoExpandedRequest
  ) => Promise<FloatingFocusPreferences>;
  setOpacity: (opacity: number) => Promise<FloatingFocusPreferences>;
  publishProjection: (todos: FloatingTodoProjection[]) => Promise<void>;
  requestToggle: (request: FloatingTodoToggleRequest) => Promise<void>;
  reportToggleResult: (result: FloatingTodoToggleResult) => Promise<void>;
  subscribeToPreferences: (
    listener: (preferences: FloatingFocusPreferences) => void
  ) => () => void;
  subscribeToSnapshot: (listener: (snapshot: FloatingFocusSnapshot) => void) => () => void;
  subscribeToToggleRequests: (
    listener: (request: FloatingTodoToggleRequest) => void
  ) => () => void;
  subscribeToToggleResults: (
    listener: (result: FloatingTodoToggleResult) => void
  ) => () => void;
};

export function createFloatingTodoKey(ref: FloatingTodoReference): string {
  return JSON.stringify([ref.listId, ref.todoId]);
}

export function areFloatingTodoReferencesEqual(
  left: FloatingTodoReference,
  right: FloatingTodoReference
): boolean {
  return left.listId === right.listId && left.todoId === right.todoId;
}
