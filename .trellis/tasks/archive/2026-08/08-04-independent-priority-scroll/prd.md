# Independent Priority Column Scrolling

## Goal

Keep the desktop workspace stable while allowing each priority column to scroll
its own todo list independently.

## Requirements

- Apply the behavior only above the existing 980px responsive breakpoint.
- Keep the workspace header, toolbar, search, priority heading, and quick-add
  form visible while todos scroll.
- Give each priority todo list its own bounded vertical scroll area.
- Scrolling one priority must not move either sibling priority column.
- Preserve cross-priority drag and drop, expanded editors, subtasks, search
  highlighting, and empty states.
- Preserve the current natural document scrolling on mobile and tablet.
- Do not change todo data, synchronization, or server behavior.

## Acceptance Criteria

- [ ] A long desktop column scrolls without changing sibling `scrollTop` values.
- [ ] All three desktop columns remain equal height inside the available workspace.
- [ ] Priority headings and quick-add forms remain visible while their list scrolls.
- [ ] Empty and short columns do not stretch or shift the desktop layout.
- [ ] Cross-priority drag remains available between independently scrolling lists.
- [ ] At 980px and below, priority columns retain natural page scrolling.
- [ ] Lint, typecheck, tests, build, and isolated desktop UI verification pass.
