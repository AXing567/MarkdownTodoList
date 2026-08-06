import {
  TODO_REMINDER_OFFSETS,
  type TodoReminder,
  type TodoReminderOffsetDays
} from "./todoTypes";

const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/u;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;

export const DEFAULT_TODO_DUE_TIME = "09:00";

export const DEFAULT_TODO_REMINDER: TodoReminder = {
  offsetDays: 0,
  time: DEFAULT_TODO_DUE_TIME
};

export function normalizeTodoTime(value: unknown): string | undefined {
  return typeof value === "string" && timePattern.test(value) ? value : undefined;
}

export function normalizeTodoReminder(value: unknown): TodoReminder | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as { offsetDays?: unknown; time?: unknown };
  const time = normalizeTodoTime(candidate.time);
  if (
    !isTodoReminderOffsetDays(candidate.offsetDays) ||
    !time
  ) {
    return undefined;
  }
  return { offsetDays: candidate.offsetDays, time };
}

export function calculateTodoReminderAt(
  dueDate: string | undefined,
  reminder: TodoReminder | undefined
): Date | null {
  const normalizedReminder = normalizeTodoReminder(reminder);
  if (!normalizedReminder) return null;
  const deadlineAt = calculateTodoDeadlineAt(dueDate, normalizedReminder.time);
  if (!deadlineAt) return null;

  deadlineAt.setDate(deadlineAt.getDate() - normalizedReminder.offsetDays);
  return deadlineAt;
}

export function calculateTodoDeadlineAt(
  dueDate: string | undefined,
  dueTime: string | undefined
): Date | null {
  const match = dueDate?.match(datePattern);
  const normalizedTime = normalizeTodoTime(dueTime);
  if (!match || !normalizedTime) return null;

  const year = Number.parseInt(match[1] ?? "", 10);
  const month = Number.parseInt(match[2] ?? "", 10);
  const day = Number.parseInt(match[3] ?? "", 10);
  const [hourText, minuteText] = normalizedTime.split(":");
  const hour = Number.parseInt(hourText ?? "", 10);
  const minute = Number.parseInt(minuteText ?? "", 10);
  const reminderAt = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    reminderAt.getFullYear() !== year ||
    reminderAt.getMonth() !== month - 1 ||
    reminderAt.getDate() !== day
  ) {
    return null;
  }
  return reminderAt;
}

export function createTodoReminderSignature(
  dueDate: string,
  reminder: TodoReminder
): string {
  return `${dueDate}:${reminder.offsetDays}:${reminder.time}`;
}

function isTodoReminderOffsetDays(value: unknown): value is TodoReminderOffsetDays {
  return TODO_REMINDER_OFFSETS.some((offset) => offset === value);
}
