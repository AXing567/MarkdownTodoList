type TodoMetaVisibilityBounds = {
  naturalTop: number;
  naturalBottom: number;
  visibleTop: number;
  visibleBottom: number;
};

export function calculateTodoMetaOffset({
  naturalTop,
  naturalBottom,
  visibleTop,
  visibleBottom
}: TodoMetaVisibilityBounds): number {
  const topAlignedOffset = visibleTop - naturalTop;
  const bottomAlignedOffset = visibleBottom - naturalBottom;

  if (topAlignedOffset > bottomAlignedOffset) {
    return Math.round(bottomAlignedOffset);
  }

  return Math.round(Math.min(bottomAlignedOffset, Math.max(topAlignedOffset, 0)));
}
