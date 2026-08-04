import { isPointerTargetOutsideElement } from "./todoEdit";

type DetailsPopoverElement = Pick<HTMLDetailsElement, "contains" | "open">;

export function closeDetailsPopoversOutsideTarget(
  elements: readonly (DetailsPopoverElement | null)[],
  target: EventTarget | null
): void {
  for (const element of elements) {
    if (element?.open && isPointerTargetOutsideElement(element, target)) {
      element.open = false;
    }
  }
}

export function closeDetailsPopovers(
  elements: readonly (DetailsPopoverElement | null)[]
): void {
  for (const element of elements) {
    if (element?.open) element.open = false;
  }
}
