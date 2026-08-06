import {
  createFloatingTodoKey,
  type FloatingSubtodoProjection,
  type FloatingTodoProjection
} from "../shared/floatingFocus";
import { normalizeTodoReminder, normalizeTodoTime } from "../shared/reminder";
import { PRIORITIES, type TodoReminder } from "../shared/todoTypes";
import { normalizeFloatingTodoReference } from "./floatingFocusStore";

export function requireFloatingTodoProjections(value: unknown): FloatingTodoProjection[] {
  if (!Array.isArray(value) || value.length > 200) {
    throw new Error("INVALID_FLOATING_FOCUS_PROJECTION");
  }
  const projections: FloatingTodoProjection[] = [];
  const keys = new Set<string>();
  for (const candidate of value) {
    const projection = requireFloatingTodoProjection(candidate);
    const key = createFloatingTodoKey(projection.ref);
    if (keys.has(key)) continue;
    keys.add(key);
    projections.push(projection);
  }
  return projections;
}

function requireFloatingTodoProjection(value: unknown): FloatingTodoProjection {
  if (
    !isRecord(value) ||
    typeof value.listName !== "string" ||
    typeof value.text !== "string" ||
    value.listName.length > 512 ||
    value.text.length > 65_536 ||
    typeof value.priority !== "string" ||
    !PRIORITIES.includes(value.priority as (typeof PRIORITIES)[number]) ||
    !Array.isArray(value.subtodos) ||
    value.subtodos.length > 2_000 ||
    (value.dueDate !== undefined && typeof value.dueDate !== "string")
  ) {
    throw new Error("INVALID_FLOATING_FOCUS_PROJECTION");
  }
  const ref = normalizeFloatingTodoReference(value.ref);
  if (!ref) throw new Error("INVALID_FLOATING_TODO_REFERENCE");
  const reminder = requireOptionalReminder(value.reminder, "INVALID_FLOATING_FOCUS_PROJECTION");
  const dueTime = requireOptionalDueTime(value.dueTime, "INVALID_FLOATING_FOCUS_PROJECTION");
  return {
    ref,
    listName: value.listName,
    text: value.text,
    priority: value.priority as (typeof PRIORITIES)[number],
    subtodos: value.subtodos.map(requireFloatingSubtodoProjection),
    ...(typeof value.dueDate === "string" ? { dueDate: value.dueDate } : {}),
    ...(dueTime ? { dueTime } : {}),
    ...(reminder ? { reminder } : {})
  };
}

function requireFloatingSubtodoProjection(value: unknown): FloatingSubtodoProjection {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.text !== "string" ||
    !Number.isInteger(value.depth) ||
    (value.depth as number) < 1 ||
    (value.depth as number) > 32 ||
    value.id.length > 512 ||
    value.text.length > 65_536 ||
    (value.dueDate !== undefined && typeof value.dueDate !== "string")
  ) {
    throw new Error("INVALID_FLOATING_SUBTODO_PROJECTION");
  }
  const reminder = requireOptionalReminder(
    value.reminder,
    "INVALID_FLOATING_SUBTODO_PROJECTION"
  );
  const dueTime = requireOptionalDueTime(
    value.dueTime,
    "INVALID_FLOATING_SUBTODO_PROJECTION"
  );
  return {
    id: value.id,
    text: value.text,
    depth: value.depth as number,
    ...(typeof value.dueDate === "string" ? { dueDate: value.dueDate } : {}),
    ...(dueTime ? { dueTime } : {}),
    ...(reminder ? { reminder } : {})
  };
}

function requireOptionalReminder(value: unknown, errorCode: string): TodoReminder | undefined {
  if (value === undefined) return undefined;
  const reminder = normalizeTodoReminder(value);
  if (!reminder) throw new Error(errorCode);
  return reminder;
}

function requireOptionalDueTime(value: unknown, errorCode: string): string | undefined {
  if (value === undefined) return undefined;
  const dueTime = normalizeTodoTime(value);
  if (!dueTime) throw new Error(errorCode);
  return dueTime;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
