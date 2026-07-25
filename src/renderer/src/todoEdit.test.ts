import { describe, expect, it } from "vitest";
import { isPointerTargetOutsideElement } from "./todoEdit";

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
