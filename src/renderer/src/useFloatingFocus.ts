import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createFloatingTodoKey,
  type FloatingFocusPreferences,
  type FloatingTodoProjection,
  type FloatingTodoReference,
  type FloatingTodoToggleRequest,
  type FloatingTodoToggleResult
} from "../../shared/floatingFocus";
import type { TodoApi, TodoListDocument } from "../../shared/todoTypes";
import {
  areFloatingTodoReferenceListsEqual,
  reconcileFloatingProjection
} from "./floatingFocusModel";

type UseFloatingFocusOptions = {
  todoApi: TodoApi | null;
  activeDocument: TodoListDocument | null;
  onToggleRequest: (request: FloatingTodoToggleRequest) => Promise<void>;
  onError: (error: unknown) => void;
};

type FloatingFocusBridge = {
  isAvailable: boolean;
  isFloating: (ref: FloatingTodoReference) => boolean;
  toggleFloating: (ref: FloatingTodoReference) => Promise<boolean>;
};

export function useFloatingFocus({
  todoApi,
  activeDocument,
  onToggleRequest,
  onError
}: UseFloatingFocusOptions): FloatingFocusBridge {
  const floatingApi = window.floatingFocusApi;
  const [preferences, setPreferences] = useState<FloatingFocusPreferences | null>(null);
  const preferencesRef = useRef<FloatingFocusPreferences | null>(null);
  const activeDocumentRef = useRef(activeDocument);
  const previousTodosRef = useRef<FloatingTodoProjection[]>([]);
  const onToggleRequestRef = useRef(onToggleRequest);
  const onErrorRef = useRef(onError);
  const refreshGenerationRef = useRef(0);
  const preferenceRevisionRef = useRef(0);
  const pendingToggleIdsRef = useRef<Set<string>>(new Set());
  const pendingToggleOperationsRef = useRef<Map<string, Promise<void>>>(new Map());
  const toggleResultsRef = useRef<Map<string, FloatingTodoToggleResult>>(new Map());
  const missingTodoCountsRef = useRef<Map<string, number>>(new Map());
  const missingConfirmationTimerRef = useRef<number | null>(null);

  activeDocumentRef.current = activeDocument;
  onToggleRequestRef.current = onToggleRequest;
  onErrorRef.current = onError;

  useEffect(() => {
    if (!floatingApi) return;
    let disposed = false;
    const applyPreferences = (next: FloatingFocusPreferences) => {
      if (disposed) return;
      preferenceRevisionRef.current += 1;
      refreshGenerationRef.current += 1;
      preferencesRef.current = next;
      setPreferences(next);
    };
    void floatingApi.getPreferences().then(applyPreferences).catch(onErrorRef.current);
    const unsubscribe = floatingApi.subscribeToPreferences(applyPreferences);
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [floatingApi]);

  const refreshProjection = useCallback(async (): Promise<void> => {
    const currentPreferences = preferencesRef.current;
    if (!floatingApi || !todoApi || !currentPreferences) return;
    const generation = ++refreshGenerationRef.current;
    const preferenceRevision = preferenceRevisionRef.current;

    let summaries;
    try {
      summaries = await todoApi.listTodoLists();
    } catch (error) {
      if (generation === refreshGenerationRef.current) onErrorRef.current(error);
      return;
    }
    const existingListIds = new Set(summaries.map((summary) => summary.id));
    const neededListIds = [
      ...new Set(
        currentPreferences.items
          .map((item) => item.listId)
          .filter((listId) => existingListIds.has(listId))
      )
    ];
    const documents = new Map<string, TodoListDocument>();
    const failedListIds = new Set<string>();
    const currentActiveDocument = activeDocumentRef.current;

    await Promise.all(
      neededListIds.map(async (listId) => {
        if (currentActiveDocument?.id === listId) {
          documents.set(listId, currentActiveDocument);
          return;
        }
        try {
          documents.set(listId, await todoApi.readTodoList(listId));
        } catch {
          failedListIds.add(listId);
        }
      })
    );
    if (generation !== refreshGenerationRef.current) return;
    if (preferenceRevision !== preferenceRevisionRef.current) return;

    const retainedTodoKeys = new Set<string>();
    const currentItemKeys = new Set(currentPreferences.items.map(createFloatingTodoKey));
    for (const key of missingTodoCountsRef.current.keys()) {
      if (!currentItemKeys.has(key)) missingTodoCountsRef.current.delete(key);
    }
    for (const ref of currentPreferences.items) {
      const key = createFloatingTodoKey(ref);
      if (!existingListIds.has(ref.listId)) {
        const missCount = (missingTodoCountsRef.current.get(key) ?? 0) + 1;
        missingTodoCountsRef.current.set(key, missCount);
        if (missCount < 2) retainedTodoKeys.add(key);
        continue;
      }
      const document = documents.get(ref.listId);
      if (!document || failedListIds.has(ref.listId)) continue;
      if (document.todos.some((todo) => todo.id === ref.todoId)) {
        missingTodoCountsRef.current.delete(key);
        continue;
      }
      const missCount = (missingTodoCountsRef.current.get(key) ?? 0) + 1;
      missingTodoCountsRef.current.set(key, missCount);
      if (missCount < 2) retainedTodoKeys.add(key);
    }

    const refresh = reconcileFloatingProjection({
      preferences: currentPreferences,
      summaries,
      documents,
      failedListIds,
      retainedTodoKeys,
      previousTodos: previousTodosRef.current
    });
    if (preferenceRevision !== preferenceRevisionRef.current) return;
    if (!areFloatingTodoReferenceListsEqual(currentPreferences.items, refresh.items)) {
      const nextPreferences = await floatingApi.replaceItems(refresh.items);
      preferencesRef.current = nextPreferences;
      setPreferences(nextPreferences);
    }
    previousTodosRef.current = refresh.todos;
    await floatingApi.publishProjection(refresh.todos);
    if (missingConfirmationTimerRef.current !== null) {
      window.clearTimeout(missingConfirmationTimerRef.current);
      missingConfirmationTimerRef.current = null;
    }
    if (retainedTodoKeys.size > 0) {
      missingConfirmationTimerRef.current = window.setTimeout(() => {
        missingConfirmationTimerRef.current = null;
        void refreshProjection();
      }, 1_000);
    }
  }, [floatingApi, todoApi]);

  const queueKey = useMemo(
    () => preferences?.items.map(createFloatingTodoKey).join("\n") ?? "",
    [preferences]
  );

  useEffect(() => {
    void refreshProjection();
  }, [activeDocument, queueKey, refreshProjection]);

  useEffect(() => {
    const unsubscribe = todoApi?.subscribeToChanges?.(() => {
      void refreshProjection();
    });
    return unsubscribe;
  }, [refreshProjection, todoApi]);

  useEffect(() => {
    return () => {
      if (missingConfirmationTimerRef.current !== null) {
        window.clearTimeout(missingConfirmationTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!floatingApi) return;
    return floatingApi.subscribeToToggleRequests((request) => {
      const previousResult = toggleResultsRef.current.get(request.requestId);
      if (previousResult) {
        void floatingApi.reportToggleResult(previousResult);
        return;
      }
      if (pendingToggleIdsRef.current.has(request.requestId)) return;
      pendingToggleIdsRef.current.add(request.requestId);
      void (async () => {
        let result: FloatingTodoToggleResult;
        try {
          const operationKey = `${createFloatingTodoKey(request.ref)}:${String(request.completed)}`;
          let operation = pendingToggleOperationsRef.current.get(operationKey);
          if (!operation) {
            operation = onToggleRequestRef.current(request).finally(() => {
              pendingToggleOperationsRef.current.delete(operationKey);
            });
            pendingToggleOperationsRef.current.set(operationKey, operation);
          }
          await operation;
          await refreshProjection();
          result = { requestId: request.requestId, ok: true };
        } catch (error) {
          result = {
            requestId: request.requestId,
            ok: false,
            message: readErrorMessage(error)
          };
        } finally {
          pendingToggleIdsRef.current.delete(request.requestId);
        }
        rememberToggleResult(toggleResultsRef.current, result);
        await floatingApi.reportToggleResult(result).catch(onErrorRef.current);
      })();
    });
  }, [floatingApi, refreshProjection]);

  const isFloating = useCallback(
    (ref: FloatingTodoReference) =>
      Boolean(
        preferences?.items.some(
          (item) => createFloatingTodoKey(item) === createFloatingTodoKey(ref)
        )
      ),
    [preferences]
  );

  const toggleFloating = useCallback(
    async (ref: FloatingTodoReference): Promise<boolean> => {
      if (!floatingApi) return false;
      preferenceRevisionRef.current += 1;
      refreshGenerationRef.current += 1;
      const key = createFloatingTodoKey(ref);
      const currentlyFloating = Boolean(
        preferencesRef.current?.items.some((item) => createFloatingTodoKey(item) === key)
      );
      const nextPreferences = currentlyFloating
        ? await floatingApi.removeTodo(ref)
        : await floatingApi.addTodo(ref);
      preferenceRevisionRef.current += 1;
      preferencesRef.current = nextPreferences;
      setPreferences(nextPreferences);
      return !currentlyFloating;
    },
    [floatingApi]
  );

  return { isAvailable: Boolean(floatingApi), isFloating, toggleFloating };
}

function rememberToggleResult(
  results: Map<string, FloatingTodoToggleResult>,
  result: FloatingTodoToggleResult
): void {
  results.set(result.requestId, result);
  while (results.size > 100) {
    const oldestKey = results.keys().next().value as string | undefined;
    if (!oldestKey) break;
    results.delete(oldestKey);
  }
}

function readErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "无法更新待办，请稍后重试";
}
