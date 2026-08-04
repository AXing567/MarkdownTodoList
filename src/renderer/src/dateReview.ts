import type { TodoItem } from "../../shared/todoTypes";
import { calculateTodoReminderAt } from "../../shared/reminder";

export type TodoDateFilter = "all" | "today" | "week" | "month" | "custom";
export type TodoDateFilterField = "completedAt" | "createdAt";
export type TodoDueDateState =
  | "none"
  | "future"
  | "imminent"
  | "today"
  | "overdue"
  | "completed";

export type TodoDueDatePresentation = {
  state: TodoDueDateState;
  label: string;
  daysFromToday: number | null;
};

export const DEFAULT_TODO_DATE_FILTER_FIELD: TodoDateFilterField = "completedAt";
export const TODO_DUE_IMMINENT_DAYS = 3;

export type ReviewDateRange = {
  start: string;
  end: string;
};

export type TodoReviewSummary = {
  range: ReviewDateRange;
  created: TodoItem[];
  completed: TodoItem[];
  due: TodoItem[];
  overdue: TodoItem[];
  open: TodoItem[];
};

export type TodoHierarchySearchResult = {
  todos: TodoItem[];
  matchingIds: Set<string>;
};

export function deduplicateTodosById(todos: TodoItem[]): TodoItem[] {
  const seenIds = new Set<string>();
  const uniqueTodos = todos.filter((todo) => {
    if (seenIds.has(todo.id)) return false;
    seenIds.add(todo.id);
    return true;
  });
  return uniqueTodos.length === todos.length ? todos : uniqueTodos;
}

export function getTodayDateKey(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getTodoDateKey(value?: string): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const timestamp = Date.parse(`${value}T00:00:00Z`);
    return !Number.isNaN(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value
      ? value
      : null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : getTodayDateKey(date);
}

export function getTodoDueDatePresentation(
  todo: Pick<TodoItem, "completed" | "dueDate" | "reminder">,
  today = getTodayDateKey(),
  now = new Date()
): TodoDueDatePresentation {
  const dueDate = getTodoDateKey(todo.dueDate);
  const todayDate = getTodoDateKey(today);
  if (!dueDate || !todayDate) {
    return { state: "none", label: "", daysFromToday: null };
  }

  const daysFromToday = getCalendarDayNumber(dueDate) - getCalendarDayNumber(todayDate);
  const dateLabel = formatDueDateLabel(dueDate, todayDate);
  if (todo.completed) {
    return { state: "completed", label: `截止 ${dateLabel}`, daysFromToday };
  }
  if (daysFromToday < 0) {
    return {
      state: "overdue",
      label: `已逾期 ${Math.abs(daysFromToday)} 天 · ${dateLabel}`,
      daysFromToday
    };
  }
  if (daysFromToday === 0) {
    const deadlineReminder = todo.reminder?.offsetDays === 0 ? todo.reminder : null;
    if (deadlineReminder) {
      const deadlineAt = calculateTodoReminderAt(dueDate, deadlineReminder);
      if (deadlineAt) {
        const millisecondsRemaining = deadlineAt.getTime() - now.getTime();
        return {
          state: millisecondsRemaining < 0 ? "overdue" : "today",
          label: `今天 ${deadlineReminder.time} 截止 · ${formatDeadlineDistance(millisecondsRemaining)}`,
          daysFromToday
        };
      }
    }
    return { state: "today", label: `今天截止 · ${dateLabel}`, daysFromToday };
  }
  if (daysFromToday <= TODO_DUE_IMMINENT_DAYS) {
    return {
      state: "imminent",
      label:
        daysFromToday === 1
          ? `明天截止 · ${dateLabel}`
          : `剩 ${daysFromToday} 天 · ${dateLabel}`,
      daysFromToday
    };
  }
  return { state: "future", label: `截止 ${dateLabel}`, daysFromToday };
}

export function getMillisecondsUntilNextLocalDay(now = new Date()): number {
  const nextDay = new Date(now.getTime());
  nextDay.setHours(24, 0, 0, 0);
  return Math.max(1, nextDay.getTime() - now.getTime());
}

export function getMillisecondsUntilNextLocalMinute(now = new Date()): number {
  const nextMinute = new Date(now.getTime());
  nextMinute.setSeconds(60, 0);
  return Math.max(1, nextMinute.getTime() - now.getTime());
}

export function matchesDateFilter(
  todo: TodoItem,
  dateField: TodoDateFilterField,
  filter: TodoDateFilter,
  today = getTodayDateKey(),
  customRange: ReviewDateRange = { start: today, end: today }
): boolean {
  if (filter === "all") return true;

  const todoDate = getTodoDateKey(todo[dateField]);
  if (dateField === "completedAt" && (!todo.completed || !todoDate)) return false;

  switch (filter) {
    case "today":
      return todoDate === today;
    case "week": {
      const { start, end } = getWeekRange(today);
      return Boolean(todoDate && todoDate >= start && todoDate <= end);
    }
    case "month":
      return Boolean(todoDate && todoDate.startsWith(today.slice(0, 7)));
    case "custom": {
      const start = customRange.start || today;
      const end = customRange.end || start;
      const normalizedRange = start <= end ? { start, end } : { start: end, end: start };
      return Boolean(
        todoDate && todoDate >= normalizedRange.start && todoDate <= normalizedRange.end
      );
    }
  }
}

export function filterTodoHierarchy(
  todos: TodoItem[],
  dateField: TodoDateFilterField,
  filter: TodoDateFilter,
  showCompleted: boolean,
  completionEffectIds: ReadonlySet<string> = new Set(),
  customRange: ReviewDateRange = {
    start: getTodayDateKey(),
    end: getTodayDateKey()
  },
  expandedCompletedParentIds: ReadonlySet<string> = new Set(),
  today = getTodayDateKey()
): TodoItem[] {
  const uniqueTodos = deduplicateTodosById(todos);
  const matchingIds = new Set(
    uniqueTodos
      .filter(
        (todo) =>
          matchesDateFilter(todo, dateField, filter, today, customRange) &&
          (showCompleted ||
            !todo.completed ||
            completionEffectIds.has(todo.id) ||
            Boolean(todo.parentId && expandedCompletedParentIds.has(todo.parentId)))
      )
      .map((todo) => todo.id)
  );
  let addedParent = true;
  while (addedParent) {
    addedParent = false;
    for (const todo of uniqueTodos) {
      if (todo.parentId && matchingIds.has(todo.id) && !matchingIds.has(todo.parentId)) {
        matchingIds.add(todo.parentId);
        addedParent = true;
      }
    }
  }
  return orderTodoHierarchy(uniqueTodos.filter((todo) => matchingIds.has(todo.id)));
}

export function searchTodoHierarchy(
  todos: TodoItem[],
  query: string
): TodoHierarchySearchResult {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) {
    return { todos: [], matchingIds: new Set() };
  }

  const uniqueTodos = deduplicateTodosById(todos);
  const matchingIds = new Set(
    uniqueTodos
      .filter((todo) => todo.text.toLocaleLowerCase().includes(normalizedQuery))
      .map((todo) => todo.id)
  );
  const visibleIds = new Set(matchingIds);
  let addedParent = true;
  while (addedParent) {
    addedParent = false;
    for (const todo of uniqueTodos) {
      if (todo.parentId && visibleIds.has(todo.id) && !visibleIds.has(todo.parentId)) {
        visibleIds.add(todo.parentId);
        addedParent = true;
      }
    }
  }

  return {
    todos: orderTodoHierarchy(uniqueTodos.filter((todo) => visibleIds.has(todo.id))),
    matchingIds
  };
}

export function orderTodoHierarchy(todos: TodoItem[]): TodoItem[] {
  const uniqueTodos = deduplicateTodosById(todos);
  const ids = new Set(uniqueTodos.map((todo) => todo.id));
  const childrenByParent = new Map<string, TodoItem[]>();
  for (const todo of uniqueTodos) {
    if (todo.parentId && ids.has(todo.parentId)) {
      const children = childrenByParent.get(todo.parentId) ?? [];
      children.push(todo);
      childrenByParent.set(todo.parentId, children);
    }
  }
  const ordered: TodoItem[] = [];
  const visited = new Set<string>();
  const append = (todo: TodoItem): void => {
    if (visited.has(todo.id)) return;
    visited.add(todo.id);
    ordered.push(todo);
    for (const child of childrenByParent.get(todo.id) ?? []) append(child);
  };
  for (const todo of uniqueTodos.filter((item) => !item.parentId || !ids.has(item.parentId))) append(todo);
  for (const todo of uniqueTodos) append(todo);
  return ordered;
}

export function createTodoReviewSummary(
  todos: TodoItem[],
  range: ReviewDateRange
): TodoReviewSummary {
  const uniqueTodos = deduplicateTodosById(todos);
  const today = getTodayDateKey();
  const completeRange = { start: range.start || today, end: range.end || range.start || today };
  const normalizedRange = completeRange.start <= completeRange.end
    ? completeRange
    : { start: completeRange.end, end: completeRange.start };
  const inRange = (value?: string): boolean => {
    const date = getTodoDateKey(value);
    return Boolean(date && date >= normalizedRange.start && date <= normalizedRange.end);
  };
  return {
    range: normalizedRange,
    created: uniqueTodos.filter((todo) => inRange(todo.createdAt)),
    completed: uniqueTodos.filter((todo) => inRange(todo.completedAt)),
    due: uniqueTodos.filter((todo) => inRange(todo.dueDate)),
    overdue: uniqueTodos.filter(
      (todo) => !todo.completed && Boolean(todo.dueDate && todo.dueDate < normalizedRange.end)
    ),
    open: uniqueTodos.filter((todo) => !todo.completed)
  };
}

export function createLocalReview(summary: TodoReviewSummary): string {
  const completionRate = summary.created.length
    ? Math.round((summary.completed.length / summary.created.length) * 100)
    : 0;
  const lines = [
    `${summary.range.start === summary.range.end ? summary.range.start : `${summary.range.start} 至 ${summary.range.end}`}复盘`,
    `期间新增 ${summary.created.length} 项，完成 ${summary.completed.length} 项，完成新增比为 ${completionRate}%。`,
    `到期 ${summary.due.length} 项，当前逾期 ${summary.overdue.length} 项，仍有 ${summary.open.length} 项未完成。`
  ];
  if (summary.completed.length) {
    lines.push(`完成事项：${summary.completed.slice(0, 5).map((todo) => todo.text.split("\n")[0]).join("；")}。`);
  }
  if (summary.overdue.length) {
    lines.push(`建议优先处理：${summary.overdue.slice(0, 5).map((todo) => todo.text.split("\n")[0]).join("；")}。`);
  } else {
    lines.push("当前没有逾期待办，可以继续按优先级推进未完成事项。");
  }
  return lines.join("\n\n");
}

export function formatTodoDate(value: string): string {
  const dateKey = getTodoDateKey(value);
  if (!dateKey) return value;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dateKey;
  const date = new Date(value);
  return `${dateKey} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function getWeekRange(dateKey: string): ReviewDateRange {
  const date = new Date(`${dateKey}T00:00:00`);
  const offsetFromMonday = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - offsetFromMonday);
  const start = getTodayDateKey(date);
  date.setDate(date.getDate() + 6);
  return { start, end: getTodayDateKey(date) };
}

function getCalendarDayNumber(dateKey: string): number {
  const [yearText, monthText, dayText] = dateKey.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  return Math.round(Date.UTC(year, month - 1, day) / 86_400_000);
}

function formatDueDateLabel(dateKey: string, todayDate: string): string {
  const [yearText, monthText, dayText] = dateKey.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const yearPrefix = dateKey.slice(0, 4) === todayDate.slice(0, 4) ? "" : `${year}年`;
  return `${yearPrefix}${month}月${day}日`;
}

function formatDeadlineDistance(millisecondsRemaining: number): string {
  if (millisecondsRemaining > 0) {
    if (millisecondsRemaining < 3_600_000) {
      const minutes = Math.max(1, Math.ceil(millisecondsRemaining / 60_000));
      return `剩余 ${minutes} 分钟`;
    }
    return `剩余 ${Math.ceil(millisecondsRemaining / 3_600_000)} 小时`;
  }
  if (millisecondsRemaining === 0) return "已到截止时间";

  const elapsed = Math.abs(millisecondsRemaining);
  if (elapsed < 3_600_000) {
    const minutes = Math.max(1, Math.floor(elapsed / 60_000));
    return `已逾期 ${minutes} 分钟`;
  }
  return `已逾期 ${Math.floor(elapsed / 3_600_000)} 小时`;
}
