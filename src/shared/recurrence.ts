import { addDays, addMonths, addWeeks, format, isValid, parseISO } from "date-fns";
import {
  type TodoDateMetadata,
  type TodoItem,
  type TodoRecurrence
} from "./todoTypes";
import { normalizeTodoReminder } from "./reminder";

const datePattern = /^\d{4}-\d{2}-\d{2}$/u;

export function normalizeTodoRecurrence(value: unknown): TodoRecurrence | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as { unit?: unknown; interval?: unknown };
  if (
    (candidate.unit !== "day" && candidate.unit !== "week" && candidate.unit !== "month") ||
    typeof candidate.interval !== "number" ||
    !Number.isInteger(candidate.interval) ||
    candidate.interval < 1 ||
    candidate.interval > 365
  ) {
    return undefined;
  }
  return { unit: candidate.unit, interval: candidate.interval };
}

export function createNextRecurringMetadata(
  todo: TodoItem,
  completedAt: string
): TodoDateMetadata | null {
  const recurrence = normalizeTodoRecurrence(todo.recurrence);
  if (!recurrence) return null;
  const metadata: TodoDateMetadata = {
    createdAt: completedAt,
    dueDate: calculateNextRecurrenceDate(todo.dueDate, completedAt, recurrence),
    recurrence,
    recurrenceKey: createRecurrenceKey(todo.id, completedAt)
  };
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
  const baseDate = dueDate && datePattern.test(dueDate) ? dueDate : completionDate;
  let next = advanceDate(parseISO(baseDate), recurrence);
  let attempts = 0;
  while (format(next, "yyyy-MM-dd") <= completionDate && attempts < 5000) {
    next = advanceDate(next, recurrence);
    attempts += 1;
  }
  return format(next, "yyyy-MM-dd");
}

export function createRecurrenceKey(todoId: string, completedAt: string): string {
  return `${todoId}:${completedAt}`;
}

export function createLocalCompletionTimestamp(date = new Date()): string {
  if (!isValid(date)) throw new Error("INVALID_COMPLETION_DATE");
  return format(date, "yyyy-MM-dd'T'HH:mm:ss.SSSxxx");
}

function advanceDate(date: Date, recurrence: TodoRecurrence): Date {
  if (!isValid(date)) throw new Error("INVALID_RECURRENCE_DATE");
  if (recurrence.unit === "day") return addDays(date, recurrence.interval);
  if (recurrence.unit === "week") return addWeeks(date, recurrence.interval);
  return addMonths(date, recurrence.interval);
}

function normalizeCompletionDate(completedAt: string): string {
  const date = completedAt.slice(0, 10);
  return datePattern.test(date) ? date : format(new Date(), "yyyy-MM-dd");
}
