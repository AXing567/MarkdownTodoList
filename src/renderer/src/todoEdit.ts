import { normalizeTodoReminder } from "../../shared/reminder";
import type { TodoReminder } from "../../shared/todoTypes";

type ElementWithContains = Pick<HTMLElement, "contains">;

function isNodeTarget(target: EventTarget | null): target is Node {
  return typeof target === "object" && target !== null && "nodeType" in target;
}

export function isPointerTargetOutsideElement(
  element: ElementWithContains | null,
  target: EventTarget | null
): boolean {
  return element !== null && isNodeTarget(target) && !element.contains(target);
}

export function createDeadlineReminder(enabled: boolean, time: string): TodoReminder | null {
  if (!enabled) return null;
  return normalizeTodoReminder({ offsetDays: 0, time }) ?? null;
}
