import { describe, expect, it } from "vitest";
import { createDeadlineReminder, isPointerTargetOutsideElement } from "./todoEdit";

describe("deadline reminder", () => {
  it("always creates a same-day reminder for a valid deadline time", () => {
    expect(createDeadlineReminder(true, "09:00")).toEqual({
      offsetDays: 0,
      time: "09:00"
    });
  });

  it("returns null when disabled or when the time is invalid", () => {
    expect(createDeadlineReminder(false, "09:00")).toBeNull();
    expect(createDeadlineReminder(true, "25:00")).toBeNull();
  });
});

describe("todoEdit", () => {
  it("distinguishes pointer targets inside and outside the edit container", () => {
    const insideTarget = { nodeType: 1 } as Node;
    const outsideTarget = { nodeType: 1 } as Node;
    const element: Pick<HTMLElement, "contains"> = {
      contains: (target) => target === insideTarget
    };

    expect(isPointerTargetOutsideElement(element, insideTarget)).toBe(false);
    expect(isPointerTargetOutsideElement(element, outsideTarget)).toBe(true);
  });

  it("ignores missing containers and non-node event targets", () => {
    const element: Pick<HTMLElement, "contains"> = {
      contains: () => false
    };

    expect(isPointerTargetOutsideElement(null, { nodeType: 1 } as Node)).toBe(false);
    expect(isPointerTargetOutsideElement(element, null)).toBe(false);
    expect(isPointerTargetOutsideElement(element, {} as EventTarget)).toBe(false);
  });
});
