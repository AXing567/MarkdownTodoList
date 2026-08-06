# Todo Row Layout Resilience

## Goal

Make todo rows size to their real content so titles, due metadata, actions,
subtask creation, and edit controls never overlap or become clipped while the
desktop priority columns retain independent scrolling.

## Requirements

- Keep the compact desktop row as a minimum presentation, never a fixed height.
- Let multiline root and child titles expand the owning row naturally.
- Keep due text, created/completed metadata, recurrence/reminder labels, and
  every available row action visible below a wrapped title.
- Keep due state visible at rest. On desktop, reveal copy, subtask,
  floating-focus, created/completed, recurrence, and reminder affordances on
  row hover or keyboard focus; keep them visible on touch layouts.
- Opening the child-todo form must expand only its parent row and keep the next
  row below it with a visible separator.
- A multiline child draft must grow within its existing maximum and then scroll
  internally without covering its parent or sibling rows.
- Editing one todo must not force non-editing siblings to a clipping height.
- Preserve desktop per-priority scrolling, editor scroll-to-top behavior,
  hierarchy indentation, drag states, and mobile natural document scrolling.
- Use isolated synthetic data for every visual and geometry check. Do not read
  or modify production sync data or the user's Markdown files.

## Layout Contract

- `.todo` owns all of its rendered grid rows and uses intrinsic block sizing.
- `.todo` explicitly uses `height: max-content`; `overflow: hidden` must not
  reduce a CSS Grid row to its minimum while descendants overflow internally.
- `70px` is the desktop ordinary-row minimum, not an explicit `height`.
- A todo containing `.subtask-form` exposes that form inside normal document
  flow; no descendant may escape into the next list item.
- `.todo-list` remains the only desktop vertical scroll owner for todo rows.
- Intentional single-line drag previews and bounded textareas may still clip or
  scroll their own content; normal todo content may not.

## Validation Matrix

| State | Expected result |
| --- | --- |
| Single-line todo with no metadata | Retains the compact desktop row rhythm |
| Three-line root or child title | Row expands and following row starts below it |
| Wrapped title plus due/meta/actions | Every block is visible inside the same row |
| Wrapped and ordinary non-editing rows | Every rendered icon has non-zero effective opacity, remains inside its row, and its button remains interactive |
| Open child form | Parent expands; form and both icon buttons are visible |
| Multiline child draft | Textarea grows up to its bound, then scrolls internally |
| Another todo is editing | Non-editing long rows and open child forms remain intrinsic-height |
| Long list in one priority | Only that `.todo-list` scroll position changes |
| Width 390px | Natural document scrolling and touch targets remain intact |

## Acceptance Criteria

- [x] No todo content, metadata, action, or subtask form is clipped by a fixed
      row height or the row overflow rule.
- [x] Sibling list items never overlap in the validation matrix.
- [x] Desktop independent scrolling and editor scroll-to-top still work.
- [x] Mobile width has no horizontal overflow or new overlap.
- [x] Isolated screenshots and geometry assertions cover desktop and mobile.
- [x] Per-icon visibility and interactivity assertions cover all rendered
      non-editing rows at desktop and mobile widths.
- [x] Lint, tests, typecheck, and production build pass.
- [x] No server, VPS, signing vault, or real todo data is modified.
