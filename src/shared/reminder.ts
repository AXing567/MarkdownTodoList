import {
  TODO_REMINDER_OFFSETS,
  type TodoReminder,
  type TodoReminderOffsetDays
} from "./todoTypes";

const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/u;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;

export const DEFAULT_TODO_REMINDER: TodoReminder = {
  offsetDays: 0,
  time: "09:00"
};

export function normalizeTodoReminder(value: unknown): TodoReminder | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as { offsetDays?: unknown; time?: unknown };
  if (
    !isTodoReminderOffsetDays(candidate.offsetDays) ||
    typeof candidate.time !== "string" ||
    !timePattern.test(candidate.time)
  ) {
    return undefined;
  }
  return { offsetDays: candidate.offsetDays, time: candidate.time };
}

export function calculateTodoReminderAt(
  dueDate: string | undefined,
  reminder: TodoReminder | undefined
): Date | null {
  const normalizedReminder = normalizeTodoReminder(reminder);
  const match = dueDate?.match(datePattern);
  if (!normalizedReminder || !match) return null;

  const year = Number.parseInt(match[1] ?? "", 10);
  const month = Number.parseInt(match[2] ?? "", 10);
  const day = Number.parseInt(match[3] ?? "", 10);
  const [hourText, minuteText] = normalizedReminder.time.split(":");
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
  reminderAt.setDate(reminderAt.getDate() - normalizedReminder.offsetDays);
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
