import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  GripVertical,
  PinOff,
  SlidersHorizontal
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import {
  FLOATING_FOCUS_DEFAULT_OPACITY,
  FLOATING_FOCUS_MAX_OPACITY,
  FLOATING_FOCUS_MIN_OPACITY,
  createFloatingTodoKey,
  type FloatingFocusSnapshot,
  type FloatingTodoProjection,
  type FloatingTodoReference
} from "../../shared/floatingFocus";
import { getTodayDateKey, getTodoDueDatePresentation } from "./dateReview";
import { reorderFloatingTodoReferences } from "./floatingFocusModel";
import { useMinuteClock } from "./useMinuteClock";

const departureDurationMs = 420;

type DepartingTodo = {
  key: string;
  index: number;
  todo: FloatingTodoProjection;
};

type FloatingQueueRow =
  | { key: string; ref: FloatingTodoReference; todo: FloatingTodoProjection | null; departing: false }
  | { key: string; ref: FloatingTodoReference; todo: FloatingTodoProjection; departing: true };

export function FloatingFocusApp(): ReactElement {
  const floatingApi = window.floatingFocusApi;
  const [snapshot, setSnapshot] = useState<FloatingFocusSnapshot | null>(null);
  const [opacityPercent, setOpacityPercent] = useState(
    Math.round(FLOATING_FOCUS_DEFAULT_OPACITY * 100)
  );
  const [isOpacityOpen, setIsOpacityOpen] = useState(false);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const [pendingTodoKeys, setPendingTodoKeys] = useState<Set<string>>(() => new Set());
  const [departingTodos, setDepartingTodos] = useState<DepartingTodo[]>([]);
  const [errorMessage, setErrorMessage] = useState("");
  const currentTime = useMinuteClock();
  const todayDateKey = getTodayDateKey(currentTime);
  const previousSnapshotRef = useRef<FloatingFocusSnapshot | null>(null);
  const pendingRequestsRef = useRef<Map<string, string>>(new Map());
  const departureTimersRef = useRef<Map<string, number>>(new Map());
  const isAdjustingOpacityRef = useRef(false);
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    if (!floatingApi) return;
    let disposed = false;
    const applySnapshot = (next: FloatingFocusSnapshot) => {
      if (disposed) return;
      addDepartingTodos(previousSnapshotRef.current, next);
      previousSnapshotRef.current = next;
      setSnapshot(next);
      if (!isAdjustingOpacityRef.current) {
        setOpacityPercent(Math.round(next.preferences.opacity * 100));
      }
    };
    void floatingApi.getSnapshot().then(applySnapshot).catch((error: unknown) => {
      if (!disposed) setErrorMessage(readFloatingError(error));
    });
    const unsubscribeSnapshot = floatingApi.subscribeToSnapshot(applySnapshot);
    const unsubscribeResults = floatingApi.subscribeToToggleResults((result) => {
      const todoKey = pendingRequestsRef.current.get(result.requestId);
      pendingRequestsRef.current.delete(result.requestId);
      if (todoKey) {
        setPendingTodoKeys((current) => {
          const next = new Set(current);
          next.delete(todoKey);
          return next;
        });
      }
      if (!result.ok) setErrorMessage(result.message ?? "无法更新待办，请稍后重试");
    });
    return () => {
      disposed = true;
      unsubscribeSnapshot();
      unsubscribeResults();
      for (const timerId of departureTimersRef.current.values()) {
        window.clearTimeout(timerId);
      }
      departureTimersRef.current.clear();
    };
  }, [floatingApi]);

  const projectionByKey = useMemo(
    () =>
      new Map(
        (snapshot?.todos ?? []).map((todo) => [createFloatingTodoKey(todo.ref), todo] as const)
      ),
    [snapshot?.todos]
  );
  const queueRows = useMemo(() => {
    const rows: FloatingQueueRow[] = (snapshot?.preferences.items ?? []).map((ref) => {
      const key = createFloatingTodoKey(ref);
      return { key, ref, todo: projectionByKey.get(key) ?? null, departing: false };
    });
    for (const departing of [...departingTodos].sort((left, right) => left.index - right.index)) {
      rows.splice(Math.min(departing.index, rows.length), 0, {
        key: departing.key,
        ref: departing.todo.ref,
        todo: departing.todo,
        departing: true
      });
    }
    return rows;
  }, [departingTodos, projectionByKey, snapshot?.preferences.items]);
  const currentKey = snapshot?.preferences.items[0]
    ? createFloatingTodoKey(snapshot.preferences.items[0])
    : null;
  const surfaceStyle = {
    "--floating-surface-opacity": String(opacityPercent / 100)
  } as CSSProperties;

  function addDepartingTodos(
    previous: FloatingFocusSnapshot | null,
    next: FloatingFocusSnapshot
  ): void {
    if (!previous || prefersReducedMotion) return;
    const nextKeys = new Set(next.preferences.items.map(createFloatingTodoKey));
    const previousProjectionByKey = new Map(
      previous.todos.map((todo) => [createFloatingTodoKey(todo.ref), todo] as const)
    );
    const removed = previous.preferences.items.flatMap((ref, index) => {
      const key = createFloatingTodoKey(ref);
      const todo = previousProjectionByKey.get(key);
      return nextKeys.has(key) || !todo ? [] : [{ key, index, todo }];
    });
    if (removed.length === 0) return;
    setDepartingTodos((current) => {
      const currentKeys = new Set(current.map((item) => item.key));
      return [...current, ...removed.filter((item) => !currentKeys.has(item.key))];
    });
    for (const item of removed) {
      if (departureTimersRef.current.has(item.key)) continue;
      const timerId = window.setTimeout(() => {
        departureTimersRef.current.delete(item.key);
        setDepartingTodos((current) => current.filter((todo) => todo.key !== item.key));
      }, departureDurationMs);
      departureTimersRef.current.set(item.key, timerId);
    }
  }

  async function requestTodoCompletion(ref: FloatingTodoReference): Promise<void> {
    if (!floatingApi) return;
    const todoKey = createFloatingTodoKey(ref);
    if (pendingTodoKeys.has(todoKey)) return;
    const requestId = crypto.randomUUID();
    pendingRequestsRef.current.set(requestId, todoKey);
    setPendingTodoKeys((current) => new Set(current).add(todoKey));
    setErrorMessage("");
    try {
      await floatingApi.requestToggle({ requestId, ref, completed: true });
    } catch (error) {
      pendingRequestsRef.current.delete(requestId);
      setPendingTodoKeys((current) => {
        const next = new Set(current);
        next.delete(todoKey);
        return next;
      });
      setErrorMessage(readFloatingError(error));
    }
  }

  async function removeFloatingTodo(ref: FloatingTodoReference): Promise<void> {
    if (!floatingApi) return;
    try {
      await floatingApi.removeTodo(ref);
    } catch (error) {
      setErrorMessage(readFloatingError(error));
    }
  }

  async function setExpanded(ref: FloatingTodoReference, expanded: boolean): Promise<void> {
    if (!floatingApi) return;
    try {
      await floatingApi.setExpanded({ ref, expanded });
    } catch (error) {
      setErrorMessage(readFloatingError(error));
    }
  }

  async function commitOpacity(): Promise<void> {
    isAdjustingOpacityRef.current = false;
    if (!floatingApi) return;
    try {
      await floatingApi.setOpacity(opacityPercent / 100);
    } catch (error) {
      setErrorMessage(readFloatingError(error));
    }
  }

  async function reorderQueue(target?: FloatingTodoReference): Promise<void> {
    if (!floatingApi || !snapshot || !draggingKey) return;
    const source = snapshot.preferences.items.find(
      (item) => createFloatingTodoKey(item) === draggingKey
    );
    if (!source) return;
    const nextItems = reorderFloatingTodoReferences(snapshot.preferences.items, source, target);
    setDraggingKey(null);
    setDropTargetKey(null);
    if (nextItems === snapshot.preferences.items) return;
    try {
      await floatingApi.replaceItems(nextItems);
    } catch (error) {
      setErrorMessage(readFloatingError(error));
    }
  }

  async function moveQueueItemByOffset(
    ref: FloatingTodoReference,
    offset: -1 | 1
  ): Promise<void> {
    if (!floatingApi || !snapshot) return;
    const index = snapshot.preferences.items.findIndex(
      (item) => createFloatingTodoKey(item) === createFloatingTodoKey(ref)
    );
    const nextIndex = index + offset;
    if (index < 0 || nextIndex < 0 || nextIndex >= snapshot.preferences.items.length) return;
    const target =
      offset < 0
        ? snapshot.preferences.items[nextIndex]
        : snapshot.preferences.items[index + 2];
    const nextItems = reorderFloatingTodoReferences(snapshot.preferences.items, ref, target);
    try {
      await floatingApi.replaceItems(nextItems);
    } catch (error) {
      setErrorMessage(readFloatingError(error));
    }
  }

  return (
    <main className="floating-focus-shell" style={surfaceStyle}>
      <section className="floating-focus-surface" aria-label="专注队列">
        <header className="floating-focus-header">
          <div className="floating-window-drag">
            <span className="floating-focus-mark" aria-hidden="true" />
            <strong>专注</strong>
            <span>{snapshot?.preferences.items.length ?? 0}</span>
          </div>
          <div className="floating-opacity-control">
            <button
              className="floating-icon-button"
              type="button"
              title="调整透明度"
              aria-label="调整悬浮窗透明度"
              aria-expanded={isOpacityOpen}
              onClick={() => setIsOpacityOpen((current) => !current)}
            >
              <SlidersHorizontal size={16} />
            </button>
            {isOpacityOpen ? (
              <div className="floating-opacity-popover">
                <div>
                  <span>透明度</span>
                  <output>{opacityPercent}%</output>
                </div>
                <input
                  type="range"
                  min={Math.round(FLOATING_FOCUS_MIN_OPACITY * 100)}
                  max={Math.round(FLOATING_FOCUS_MAX_OPACITY * 100)}
                  value={opacityPercent}
                  aria-label="悬浮窗背景透明度"
                  onPointerDown={() => {
                    isAdjustingOpacityRef.current = true;
                  }}
                  onChange={(event) => setOpacityPercent(Number(event.target.value))}
                  onPointerUp={() => void commitOpacity()}
                  onKeyUp={() => void commitOpacity()}
                  onBlur={() => void commitOpacity()}
                />
              </div>
            ) : null}
          </div>
        </header>

        {errorMessage ? (
          <div className="floating-focus-error" role="status">
            <AlertCircle size={14} />
            <span>{errorMessage}</span>
            <button type="button" aria-label="关闭错误提示" onClick={() => setErrorMessage("")}>
              <Check size={13} />
            </button>
          </div>
        ) : null}

        <div className="floating-focus-list" role="list">
          {queueRows.map((row) => {
            const isCurrent = !row.departing && row.key === currentKey;
            const expanded = Boolean(
              snapshot?.preferences.expandedTodoKeys.includes(row.key)
            );
            const isPending = pendingTodoKeys.has(row.key);
            const dueDatePresentation = row.todo
              ? getFloatingDueDatePresentation(row.todo, todayDateKey, currentTime)
              : null;
            return (
              <article
                className={[
                  "floating-focus-row",
                  isCurrent ? "current" : "",
                  row.departing ? "departing" : "",
                  draggingKey === row.key ? "dragging" : "",
                  dropTargetKey === row.key ? "drop-target" : ""
                ]
                  .filter(Boolean)
                  .join(" ")}
                key={`${row.key}:${row.departing ? "departing" : "active"}`}
                role="listitem"
                tabIndex={row.departing ? -1 : 0}
                aria-label={
                  row.todo
                    ? `${row.todo.text}${isCurrent ? "，当前专注项" : ""}`
                    : "正在载入悬浮待办"
                }
                draggable={!row.departing && Boolean(row.todo)}
                onKeyDown={(event) => {
                  if (row.departing || !event.altKey) return;
                  if (event.key === "ArrowUp") {
                    event.preventDefault();
                    void moveQueueItemByOffset(row.ref, -1);
                  }
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    void moveQueueItemByOffset(row.ref, 1);
                  }
                }}
                onDragStart={(event) => {
                  if (row.departing || !row.todo) return;
                  setDraggingKey(row.key);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", row.key);
                }}
                onDragOver={(event) => {
                  if (!draggingKey || draggingKey === row.key || row.departing) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  setDropTargetKey(row.key);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (!row.departing) void reorderQueue(row.ref);
                }}
                onDragEnd={() => {
                  setDraggingKey(null);
                  setDropTargetKey(null);
                }}
              >
                <div className="floating-row-main">
                  <GripVertical className="floating-drag-handle" size={15} aria-hidden="true" />
                  <button
                    className="floating-check-button"
                    type="button"
                    title="标记为完成"
                    aria-label={`标记为完成：${row.todo?.text ?? "正在载入"}`}
                    disabled={row.departing || !row.todo || isPending}
                    onClick={() => void requestTodoCompletion(row.ref)}
                  >
                    {isPending ? <span className="floating-pending-ring" /> : <Circle size={17} />}
                  </button>
                  <div className="floating-row-content">
                    {row.todo ? (
                      <>
                        <div className="floating-row-title">
                          <span className={`floating-priority priority-${row.todo.priority.toLowerCase()}`}>
                            {row.todo.priority}
                          </span>
                          <strong>{row.todo.text}</strong>
                        </div>
                        <div className="floating-row-meta">
                          <span>{row.todo.listName}</span>
                          {dueDatePresentation && dueDatePresentation.state !== "none" ? (
                            <span
                              className={`floating-due-date due-${dueDatePresentation.state}`}
                            >
                              {dueDatePresentation.label}
                            </span>
                          ) : null}
                        </div>
                      </>
                    ) : (
                      <span className="floating-row-loading">正在载入...</span>
                    )}
                  </div>
                  {!row.departing && row.todo ? (
                    <button
                      className="floating-icon-button floating-unpin-button"
                      type="button"
                      title="取消悬浮"
                      aria-label={`取消悬浮：${row.todo.text}`}
                      onClick={() => void removeFloatingTodo(row.ref)}
                    >
                      <PinOff size={15} />
                    </button>
                  ) : null}
                  {isCurrent && row.todo?.subtodos.length ? (
                    <button
                      className="floating-icon-button floating-expand-button"
                      type="button"
                      title={expanded ? "收起子待办" : "展开子待办"}
                      aria-label={expanded ? "收起子待办" : "展开子待办"}
                      aria-expanded={expanded}
                      onClick={() => void setExpanded(row.ref, !expanded)}
                    >
                      {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </button>
                  ) : null}
                </div>

                {isCurrent && expanded && row.todo?.subtodos.length ? (
                  <div className="floating-subtodo-list">
                    {row.todo.subtodos.map((subtodo) => {
                      const childRef = { listId: row.ref.listId, todoId: subtodo.id };
                      const childKey = createFloatingTodoKey(childRef);
                      const childPending = pendingTodoKeys.has(childKey);
                      const dueDatePresentation = getFloatingDueDatePresentation(
                        subtodo,
                        todayDateKey,
                        currentTime
                      );
                      return (
                        <div
                          className="floating-subtodo"
                          key={subtodo.id}
                          style={{ paddingLeft: `${Math.min(subtodo.depth - 1, 4) * 12}px` }}
                        >
                          <button
                            className="floating-subtodo-check"
                            type="button"
                            title="完成子待办"
                            aria-label={`完成子待办：${subtodo.text}`}
                            disabled={childPending}
                            onClick={() => void requestTodoCompletion(childRef)}
                          >
                            {childPending ? (
                              <span className="floating-pending-ring" />
                            ) : (
                              <Circle size={14} />
                            )}
                          </button>
                          <div className="floating-subtodo-content">
                            <span>{subtodo.text}</span>
                            {dueDatePresentation.state !== "none" ? (
                              <small
                                className={`floating-subtodo-due due-${dueDatePresentation.state}`}
                              >
                                {dueDatePresentation.label}
                              </small>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </article>
            );
          })}

          {draggingKey ? (
            <div
              className="floating-drop-end"
              onDragOver={(event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setDropTargetKey(null);
              }}
              onDrop={(event) => {
                event.preventDefault();
                void reorderQueue();
              }}
            />
          ) : null}

          {!snapshot?.preferences.items.length && departingTodos.length === 0 ? (
            <div className="floating-focus-empty" role="status" aria-live="polite">
              <Check size={20} />
              <span>专注队列已清空</span>
            </div>
          ) : null}
        </div>
      </section>
    </main>
  );
}

function getFloatingDueDatePresentation(
  todo: Pick<FloatingTodoProjection, "dueDate" | "dueTime" | "reminder">,
  todayDateKey: string,
  currentTime: Date
) {
  return getTodoDueDatePresentation(
    {
      completed: false,
      ...(todo.dueDate ? { dueDate: todo.dueDate } : {}),
      ...(todo.dueTime ? { dueTime: todo.dueTime } : {}),
      ...(todo.reminder ? { reminder: todo.reminder } : {})
    },
    todayDateKey,
    currentTime
  );
}

function readFloatingError(error: unknown): string {
  if (!(error instanceof Error)) return "悬浮窗暂时不可用";
  try {
    const parsed = JSON.parse(error.message) as { message?: unknown };
    if (typeof parsed.message === "string") return parsed.message;
  } catch {
    // Electron may return a plain IPC error string.
  }
  return error.message || "悬浮窗暂时不可用";
}
