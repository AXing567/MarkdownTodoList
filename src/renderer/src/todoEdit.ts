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
