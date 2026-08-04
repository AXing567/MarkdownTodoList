import { describe, expect, it } from "vitest";
import {
  closeDetailsPopovers,
  closeDetailsPopoversOutsideTarget
} from "./detailsPopover";

describe("details popovers", () => {
  it("keeps the containing popover open and closes other open popovers", () => {
    const target = { nodeType: 1 } as Node;
    const containing = createDetailsPopover(true, (candidate) => candidate === target);
    const other = createDetailsPopover(true, () => false);

    closeDetailsPopoversOutsideTarget([containing, other], target);

    expect(containing.open).toBe(true);
    expect(other.open).toBe(false);
  });

  it("closes every open popover for an outside target or explicit dismissal", () => {
    const outsideTarget = { nodeType: 1 } as Node;
    const first = createDetailsPopover(true, () => false);
    const second = createDetailsPopover(true, () => false);

    closeDetailsPopoversOutsideTarget([first, second], outsideTarget);
    expect([first.open, second.open]).toEqual([false, false]);

    first.open = true;
    second.open = true;
    closeDetailsPopovers([first, second]);
    expect([first.open, second.open]).toEqual([false, false]);
  });
});

function createDetailsPopover(
  open: boolean,
  contains: (target: Node | null) => boolean
): Pick<HTMLDetailsElement, "contains" | "open"> {
  return { open, contains };
}
