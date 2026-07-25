import {
  matchesShortcut,
  type ShortcutEvent,
  type ShortcutSettings
} from "./shortcuts";

export type SubtaskSubmitMode = "close" | "continue";

export type OutsideSubtaskAction = "dismiss" | "submit";

export type SubtaskDraft = {
  parentId: string;
  text: string;
};

export function resolveSubtaskSubmitMode(
  event: ShortcutEvent,
  settings: ShortcutSettings
): SubtaskSubmitMode | null {
  if (
    event.key.toLowerCase() === "enter" &&
    event.shiftKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  ) {
    return null;
  }
  if (matchesShortcut(event, settings.bindings.submitSubtaskAndContinue)) return "continue";
  if (
    event.key.toLowerCase() === "enter" &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey
  ) {
    return "close";
  }
  return null;
}

export function getOutsideSubtaskAction(text: string): OutsideSubtaskAction {
  return text.trim() ? "submit" : "dismiss";
}

export function shouldPreventUnmatchedModifiedEnter(event: ShortcutEvent): boolean {
  return (
    event.key.toLowerCase() === "enter" &&
    (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) &&
    !(event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey)
  );
}

export function getSubtaskDraftAfterSuccess(
  current: SubtaskDraft | null,
  captured: SubtaskDraft,
  mode: SubtaskSubmitMode
): SubtaskDraft | null {
  if (current !== captured) return current;
  return mode === "continue" ? { parentId: captured.parentId, text: "" } : null;
}
