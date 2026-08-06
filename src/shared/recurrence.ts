import {
  addDays,
  addMonths,
  addWeeks,
  differenceInCalendarISOWeeks,
  format,
  getDaysInMonth,
  getISODay,
  isAfter,
  isBefore,
  isEqual,
  isValid,
  parseISO
} from "date-fns";
import {
  TODO_WEEKDAYS,
  type TodoDateMetadata,
  type TodoItem,
  type TodoRecurrence,
  type TodoRecurrenceSeries,
  type TodoWeekday
} from "./todoTypes";
import { normalizeTodoReminder, normalizeTodoTime } from "./reminder";

const datePattern = /^\d{4}-\d{2}-\d{2}$/u;
export const RECURRENCE_MATERIALIZATION_DAYS = 14;

export type RecurrenceReconcileResult = {
  todos: TodoItem[];
  created: TodoItem[];
  removedTodoIds: string[];
};

export function normalizeTodoRecurrence(value: unknown): TodoRecurrence | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as {
    unit?: unknown;
    interval?: unknown;
    weekdays?: unknown;
    dayOfMonth?: unknown;
    timeZone?: unknown;
    skippedDates?: unknown;
  };
  if (
    (candidate.unit !== "day" && candidate.unit !== "week" && candidate.unit !== "month") ||
    typeof candidate.interval !== "number" ||
    !Number.isInteger(candidate.interval) ||
    candidate.interval < 1 ||
    candidate.interval > 365
  ) {
    return undefined;
  }

  const recurrence: TodoRecurrence = {
    unit: candidate.unit,
    interval: candidate.interval
  };
  if (candidate.dayOfMonth !== undefined) {
    if (
      candidate.unit !== "month" ||
      typeof candidate.dayOfMonth !== "number" ||
      !Number.isInteger(candidate.dayOfMonth) ||
      candidate.dayOfMonth < 1 ||
      candidate.dayOfMonth > 31
    ) {
      return undefined;
    }
    recurrence.dayOfMonth = candidate.dayOfMonth;
  }
  if (
    candidate.weekdays !== undefined ||
    candidate.timeZone !== undefined ||
    candidate.skippedDates !== undefined
  ) {
    if (candidate.unit !== "week" || !Array.isArray(candidate.weekdays)) {
      return undefined;
    }
    const weekdays = normalizeWeekdays(candidate.weekdays);
    if (!weekdays) return undefined;
    recurrence.weekdays = weekdays;
    if (candidate.timeZone !== undefined) {
      const timeZone = normalizeTimeZone(candidate.timeZone);
      if (!timeZone) return undefined;
      recurrence.timeZone = timeZone;
    }
    if (candidate.skippedDates !== undefined) {
      if (!Array.isArray(candidate.skippedDates)) return undefined;
      const skippedDates = normalizeDates(candidate.skippedDates);
      if (!skippedDates) return undefined;
      if (skippedDates.length > 0) recurrence.skippedDates = skippedDates;
    }
  }
  return recurrence;
}

export function normalizeTodoRecurrenceSeries(
  value: unknown
): TodoRecurrenceSeries | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as {
    id?: unknown;
    anchorDate?: unknown;
    occurrenceDate?: unknown;
  };
  const id = normalizeNonEmptyString(candidate.id);
  const anchorDate = normalizeDate(candidate.anchorDate);
  const occurrenceDate = normalizeDate(candidate.occurrenceDate);
  if (!id || !anchorDate || !occurrenceDate) return undefined;
  return { id, anchorDate, occurrenceDate };
}

export function isScheduledRecurrence(
  recurrence: TodoRecurrence | undefined
): recurrence is TodoRecurrence & { weekdays: TodoWeekday[] } {
  return recurrence?.unit === "week" && Boolean(recurrence.weekdays?.length);
}

export function createNextRecurringMetadata(
  todo: TodoItem,
  completedAt: string
): TodoDateMetadata | null {
  const recurrence = normalizeTodoRecurrence(todo.recurrence);
  if (!recurrence) return null;
  if (isScheduledRecurrence(recurrence)) return null;
  const metadata: TodoDateMetadata = {
    createdAt: completedAt,
    dueDate: calculateNextRecurrenceDate(todo.dueDate, completedAt, recurrence),
    recurrence,
    recurrenceKey: createRecurrenceKey(todo.id, completedAt)
  };
  const dueTime = normalizeTodoTime(todo.dueTime ?? todo.reminder?.time);
  if (dueTime) metadata.dueTime = dueTime;
  const reminder = normalizeTodoReminder(todo.reminder);
  if (reminder) metadata.reminder = reminder;
  return metadata;
}

export function calculateNextRecurrenceDate(
  dueDate: string | undefined,
  completedAt: string,
  recurrence: TodoRecurrence
): string {
  const completionDate = normalizeCompletionDate(completedAt);
  const baseDate = isDateOnly(dueDate) ? dueDate : completionDate;
  if (isScheduledRecurrence(recurrence)) {
    const [nextDate] = calculateScheduledRecurrenceDates(
      baseDate,
      addDaysToDateString(completionDate, 1),
      addDaysToDateString(completionDate, Math.max(14, recurrence.interval * 14)),
      recurrence
    );
    if (!nextDate) throw new Error("RECURRENCE_DATE_NOT_FOUND");
    return nextDate;
  }
  let next = advanceDate(parseISO(baseDate), recurrence);
  let attempts = 0;
  while (format(next, "yyyy-MM-dd") <= completionDate && attempts < 5000) {
    next = advanceDate(next, recurrence);
    attempts += 1;
  }
  return format(next, "yyyy-MM-dd");
}

export function calculateFirstRecurrenceDate(
  now: Date,
  recurrence: TodoRecurrence,
  dueTime: string
): string {
  if (!isValid(now)) throw new Error("INVALID_RECURRENCE_DATE");
  const normalized = normalizeTodoRecurrence(recurrence);
  const normalizedTime = normalizeTodoTime(dueTime);
  if (!normalized || !normalizedTime) throw new Error("INVALID_RECURRENCE_RULE");

  const current = getLocalDateTime(now);
  const today = parseISO(current.date);
  const todayStillAvailable = current.time < normalizedTime;

  if (normalized.unit === "day") {
    return format(todayStillAvailable ? today : addDays(today, normalized.interval), "yyyy-MM-dd");
  }

  if (isScheduledRecurrence(normalized)) {
    const fromDate = todayStillAvailable
      ? current.date
      : format(addDays(today, 1), "yyyy-MM-dd");
    const throughDate = format(
      addDays(today, Math.max(14, normalized.interval * 14)),
      "yyyy-MM-dd"
    );
    const [nextDate] = calculateScheduledRecurrenceDates(
      current.date,
      fromDate,
      throughDate,
      normalized
    );
    if (!nextDate) throw new Error("RECURRENCE_DATE_NOT_FOUND");
    return nextDate;
  }

  if (normalized.unit === "week") {
    return format(todayStillAvailable ? today : addWeeks(today, normalized.interval), "yyyy-MM-dd");
  }

  const dayOfMonth = normalized.dayOfMonth ?? today.getDate();
  const currentMonthDate = createMonthlyOccurrenceDate(today, 0, dayOfMonth);
  const currentMonthDateKey = format(currentMonthDate, "yyyy-MM-dd");
  if (
    currentMonthDateKey > current.date ||
    (currentMonthDateKey === current.date && todayStillAvailable)
  ) {
    return currentMonthDateKey;
  }
  return format(
    createMonthlyOccurrenceDate(today, normalized.interval, dayOfMonth),
    "yyyy-MM-dd"
  );
}

export function createRecurrenceKey(todoId: string, completedAt: string): string {
  return `${todoId}:${completedAt}`;
}

export function createScheduledRecurrenceKey(seriesId: string, occurrenceDate: string): string {
  return `${seriesId}:${occurrenceDate}`;
}

export function calculateScheduledRecurrenceDates(
  anchorDate: string,
  fromDate: string,
  throughDate: string,
  recurrence: TodoRecurrence
): string[] {
  const normalized = normalizeTodoRecurrence(recurrence);
  if (
    !isScheduledRecurrence(normalized) ||
    !isDateOnly(anchorDate) ||
    !isDateOnly(fromDate) ||
    !isDateOnly(throughDate)
  ) {
    return [];
  }

  const anchor = parseISO(anchorDate);
  let candidate = parseISO(fromDate);
  const through = parseISO(throughDate);
  if (!isValid(anchor) || !isValid(candidate) || !isValid(through) || isAfter(candidate, through)) {
    return [];
  }
  if (isBefore(candidate, anchor)) candidate = anchor;

  const selected = new Set<number>(normalized.weekdays);
  const skippedDates = new Set(normalized.skippedDates ?? []);
  const dates: string[] = [];
  while (isBefore(candidate, through) || isEqual(candidate, through)) {
    const weeksFromAnchor = differenceInCalendarISOWeeks(candidate, anchor);
    const candidateDate = format(candidate, "yyyy-MM-dd");
    if (
      weeksFromAnchor >= 0 &&
      weeksFromAnchor % normalized.interval === 0 &&
      selected.has(getISODay(candidate)) &&
      !skippedDates.has(candidateDate)
    ) {
      dates.push(candidateDate);
    }
    candidate = addDays(candidate, 1);
  }
  return dates;
}

export function reconcileScheduledRecurringTodos(
  todos: TodoItem[],
  now = new Date(),
  horizonDays = RECURRENCE_MATERIALIZATION_DAYS,
  version?: number
): RecurrenceReconcileResult {
  if (!isValid(now) || !Number.isInteger(horizonDays) || horizonDays < 0) {
    throw new Error("INVALID_RECURRENCE_RECONCILE_RANGE");
  }

  const groups = new Map<string, TodoItem[]>();
  for (const todo of todos) {
    const recurrence = normalizeTodoRecurrence(todo.recurrence);
    const series = normalizeTodoRecurrenceSeries(todo.recurrenceSeries);
    if (!isScheduledRecurrence(recurrence) || !series) continue;
    const group = groups.get(series.id) ?? [];
    group.push(todo);
    groups.set(series.id, group);
  }

  const created: TodoItem[] = [];
  const removedTodoIds = new Set<string>();
  const timestamp = now.toISOString();

  for (const [seriesId, group] of groups) {
    const source = [...group].sort(compareSeriesSources).at(-1);
    const recurrence = normalizeTodoRecurrence(source?.recurrence);
    const series = normalizeTodoRecurrenceSeries(source?.recurrenceSeries);
    if (!source || !isScheduledRecurrence(recurrence) || !series) continue;

    const today = formatDateInTimeZone(now, recurrence.timeZone ?? "UTC");
    const throughDate = addDaysToDateString(today, horizonDays);
    const scheduledDates = calculateScheduledRecurrenceDates(
      series.anchorDate,
      today,
      throughDate,
      recurrence
    );
    const completedKeys = new Set(
      group
        .filter((todo) => todo.completed)
        .map((todo) => todo.recurrenceKey)
        .filter((key): key is string => Boolean(key))
    );
    const activeKeeper = group
      .filter((todo) => !todo.completed && normalizeTodoRecurrenceSeries(todo.recurrenceSeries))
      .sort(compareActiveOccurrences)[0];
    const targetDate = activeKeeper
      ? normalizeTodoRecurrenceSeries(activeKeeper.recurrenceSeries)?.occurrenceDate
      : scheduledDates.find(
          (occurrenceDate) =>
            !completedKeys.has(createScheduledRecurrenceKey(seriesId, occurrenceDate))
        );

    for (const todo of group) {
      if (todo.completed || todo === activeKeeper) continue;
      const occurrence = normalizeTodoRecurrenceSeries(todo.recurrenceSeries);
      const keeperOccurrence = normalizeTodoRecurrenceSeries(activeKeeper?.recurrenceSeries);
      const duplicatesActiveDate = Boolean(
        occurrence && keeperOccurrence && occurrence.occurrenceDate === keeperOccurrence.occurrenceDate
      );
      if (
        (isGeneratedScheduledTodo(todo) || duplicatesActiveDate) &&
        !todos.some((candidate) => candidate.parentId === todo.id)
      ) {
        removedTodoIds.add(todo.id);
      }
    }

    if (!activeKeeper && targetDate) {
      created.push(createScheduledTodo(source, recurrence, series, targetDate, timestamp, version));
    }
  }

  const retainedTodos = removedTodoIds.size > 0
    ? todos.filter((todo) => !removedTodoIds.has(todo.id))
    : todos;
  return {
    todos: created.length > 0 ? [...retainedTodos, ...created] : retainedTodos,
    created,
    removedTodoIds: [...removedTodoIds]
  };
}

export function createNextScheduledTodoAfterSkip(
  todo: TodoItem,
  now = new Date(),
  version?: number
): TodoItem | null {
  if (!isValid(now)) throw new Error("INVALID_RECURRENCE_RECONCILE_RANGE");
  const recurrence = normalizeTodoRecurrence(todo.recurrence);
  const series = normalizeTodoRecurrenceSeries(todo.recurrenceSeries);
  if (!isScheduledRecurrence(recurrence) || !series) return null;

  const nextRecurrence: TodoRecurrence & { weekdays: TodoWeekday[] } = {
    ...recurrence,
    weekdays: [...recurrence.weekdays],
    skippedDates: [
      ...new Set([...(recurrence.skippedDates ?? []), series.occurrenceDate])
    ].sort()
  };
  const today = formatDateInTimeZone(now, nextRecurrence.timeZone ?? "UTC");
  const afterOccurrence = addDaysToDateString(series.occurrenceDate, 1);
  const fromDate = today > afterOccurrence ? today : afterOccurrence;
  const searchDays = Math.max(
    RECURRENCE_MATERIALIZATION_DAYS,
    nextRecurrence.interval * 7 + 6
  );
  const [nextDate] = calculateScheduledRecurrenceDates(
    series.anchorDate,
    fromDate,
    addDaysToDateString(fromDate, searchDays),
    nextRecurrence
  );
  if (!nextDate) return null;
  return createScheduledTodo(
    todo,
    nextRecurrence,
    series,
    nextDate,
    now.toISOString(),
    version
  );
}

export function createLocalCompletionTimestamp(date = new Date()): string {
  if (!isValid(date)) throw new Error("INVALID_COMPLETION_DATE");
  return format(date, "yyyy-MM-dd'T'HH:mm:ss.SSSxxx");
}

function advanceDate(date: Date, recurrence: TodoRecurrence): Date {
  if (!isValid(date)) throw new Error("INVALID_RECURRENCE_DATE");
  if (recurrence.unit === "day") return addDays(date, recurrence.interval);
  if (recurrence.unit === "week") return addWeeks(date, recurrence.interval);
  return recurrence.dayOfMonth
    ? createMonthlyOccurrenceDate(date, recurrence.interval, recurrence.dayOfMonth)
    : addMonths(date, recurrence.interval);
}

function createMonthlyOccurrenceDate(date: Date, monthOffset: number, dayOfMonth: number): Date {
  const month = addMonths(new Date(date.getFullYear(), date.getMonth(), 1), monthOffset);
  return new Date(
    month.getFullYear(),
    month.getMonth(),
    Math.min(dayOfMonth, getDaysInMonth(month))
  );
}

function getLocalDateTime(date: Date): { date: string; time: string } {
  return {
    date: format(date, "yyyy-MM-dd"),
    time: format(date, "HH:mm")
  };
}

function normalizeCompletionDate(completedAt: string): string {
  const date = completedAt.slice(0, 10);
  return isDateOnly(date) ? date : format(new Date(), "yyyy-MM-dd");
}

function normalizeWeekdays(value: unknown[]): TodoWeekday[] | undefined {
  const weekdays = [...new Set(value)];
  if (
    weekdays.length === 0 ||
    weekdays.some(
      (weekday) => typeof weekday !== "number" || !TODO_WEEKDAYS.includes(weekday as TodoWeekday)
    )
  ) {
    return undefined;
  }
  return weekdays.sort((left, right) => Number(left) - Number(right)) as TodoWeekday[];
}

function normalizeTimeZone(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const timeZone = value.trim();
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date(0));
    return timeZone;
  } catch {
    return undefined;
  }
}

function normalizeDates(values: unknown[]): string[] | undefined {
  if (values.some((value) => !isDateOnly(value))) {
    return undefined;
  }
  return [...new Set(values as string[])].sort();
}

function normalizeNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.trim() || undefined;
}

function normalizeDate(value: unknown): string | undefined {
  return isDateOnly(value) ? value : undefined;
}

function isDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !datePattern.test(value)) return false;
  const parsed = parseISO(value);
  return isValid(parsed) && format(parsed, "yyyy-MM-dd") === value;
}

function addDaysToDateString(value: string, days: number): string {
  return format(addDays(parseISO(value), days), "yyyy-MM-dd");
}

function formatDateInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) throw new Error("INVALID_RECURRENCE_TIME_ZONE");
  return `${year}-${month}-${day}`;
}

function compareSeriesSources(left: TodoItem, right: TodoItem): number {
  const leftDate = left.recurrenceSeries?.occurrenceDate ?? left.dueDate ?? "";
  const rightDate = right.recurrenceSeries?.occurrenceDate ?? right.dueDate ?? "";
  return leftDate.localeCompare(rightDate) || (left.createdAt ?? "").localeCompare(right.createdAt ?? "");
}

function compareActiveOccurrences(left: TodoItem, right: TodoItem): number {
  const leftDate = left.recurrenceSeries?.occurrenceDate ?? left.dueDate ?? "";
  const rightDate = right.recurrenceSeries?.occurrenceDate ?? right.dueDate ?? "";
  const dateComparison = leftDate.localeCompare(rightDate);
  if (dateComparison !== 0) return dateComparison;
  return (
    Number(isGeneratedScheduledTodo(left)) - Number(isGeneratedScheduledTodo(right)) ||
    (left.createdAt ?? "").localeCompare(right.createdAt ?? "") ||
    left.id.localeCompare(right.id)
  );
}

function createScheduledTodo(
  source: TodoItem,
  recurrence: TodoRecurrence & { weekdays: TodoWeekday[] },
  series: TodoRecurrenceSeries,
  occurrenceDate: string,
  timestamp: string,
  version?: number
): TodoItem {
  const todo: TodoItem = {
    id: createScheduledTodoId(series.id, occurrenceDate),
    priority: source.priority,
    text: source.text,
    completed: false,
    createdAt: timestamp,
    dueDate: occurrenceDate,
    ...(source.dueTime ? { dueTime: source.dueTime } : {}),
    recurrence,
    recurrenceSeries: {
      id: series.id,
      anchorDate: series.anchorDate,
      occurrenceDate
    },
    recurrenceKey: createScheduledRecurrenceKey(series.id, occurrenceDate)
  };
  if (source.parentId) todo.parentId = source.parentId;
  const reminder = normalizeTodoReminder(source.reminder);
  if (reminder) todo.reminder = reminder;
  if (version !== undefined) {
    todo.updatedAt = timestamp;
    todo.version = version;
  }
  return todo;
}

function createScheduledTodoId(seriesId: string, occurrenceDate: string): string {
  return `recurring-${seriesId}-${occurrenceDate.replaceAll("-", "")}`;
}

function isGeneratedScheduledTodo(todo: TodoItem): boolean {
  const series = normalizeTodoRecurrenceSeries(todo.recurrenceSeries);
  return Boolean(
    series &&
      (series.occurrenceDate !== series.anchorDate ||
        todo.id === createScheduledTodoId(series.id, series.occurrenceDate))
  );
}
