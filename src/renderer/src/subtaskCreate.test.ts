import { describe, expect, it } from "vitest";
import { createDefaultShortcutSettings, type ShortcutEvent } from "./shortcuts";
import {
  getOutsideSubtaskAction,
  getSubtaskDraftAfterSuccess,
  resolveSubtaskSubmitMode,
  shouldPreventUnmatchedModifiedEnter
} from "./subtaskCreate";

function keyboardEvent(
  key: string,
  modifiers: Partial<Omit<ShortcutEvent, "key">> = {}
): ShortcutEvent {
  return {
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers
  };
}

describe("resolveSubtaskSubmitMode", () => {
  const settings = createDefaultShortcutSettings();

  it("continues after the child submit shortcut", () => {
    expect(resolveSubtaskSubmitMode(keyboardEvent("Enter", { ctrlKey: true }), settings)).toBe(
      "continue"
    );
  });

  it("closes after plain Enter and leaves Shift+Enter for a newline", () => {
    expect(resolveSubtaskSubmitMode(keyboardEvent("Enter"), settings)).toBe("close");
    expect(
      resolveSubtaskSubmitMode(keyboardEvent("Enter", { shiftKey: true }), settings)
    ).toBeNull();
  });

  it("does not intercept combined Enter", () => {
    expect(
      resolveSubtaskSubmitMode(
        keyboardEvent("Enter", { ctrlKey: true, shiftKey: true }),
        settings
      )
    ).toBeNull();
  });

  it("keeps Shift+Enter as a newline even with a stale custom binding", () => {
    const staleSettings = {
      ...settings,
      bindings: {
        ...settings.bindings,
        submitSubtaskAndContinue: {
          key: "enter",
          primary: false,
          alt: false,
          shift: true
        }
      }
    };
    expect(
      resolveSubtaskSubmitMode(
        keyboardEvent("Enter", { shiftKey: true }),
        staleSettings
      )
    ).toBeNull();
  });
});

describe("getOutsideSubtaskAction", () => {
  it("submits text and dismisses an empty draft", () => {
    expect(getOutsideSubtaskAction("  next child  ")).toBe("submit");
    expect(getOutsideSubtaskAction("   ")).toBe("dismiss");
  });
});

describe("shouldPreventUnmatchedModifiedEnter", () => {
  it("blocks unrecognized modified Enter but preserves plain and Shift+Enter", () => {
    expect(
      shouldPreventUnmatchedModifiedEnter(
        keyboardEvent("Enter", { ctrlKey: true, shiftKey: true })
      )
    ).toBe(true);
    expect(shouldPreventUnmatchedModifiedEnter(keyboardEvent("Enter"))).toBe(false);
    expect(
      shouldPreventUnmatchedModifiedEnter(keyboardEvent("Enter", { shiftKey: true }))
    ).toBe(false);
    expect(shouldPreventUnmatchedModifiedEnter(keyboardEvent("k", { ctrlKey: true }))).toBe(
      false
    );
  });
});

describe("getSubtaskDraftAfterSuccess", () => {
  it("closes or clears the captured draft according to the submit mode", () => {
    const captured = { parentId: "parent", text: "Child" };

    expect(getSubtaskDraftAfterSuccess(captured, captured, "close")).toBeNull();
    expect(getSubtaskDraftAfterSuccess(captured, captured, "continue")).toEqual({
      parentId: "parent",
      text: ""
    });
  });

  it("preserves a newer draft that replaced the captured object", () => {
    const captured = { parentId: "old-parent", text: "Old child" };
    const newer = { parentId: "new-parent", text: "New child" };

    expect(getSubtaskDraftAfterSuccess(newer, captured, "close")).toBe(newer);
  });
});
