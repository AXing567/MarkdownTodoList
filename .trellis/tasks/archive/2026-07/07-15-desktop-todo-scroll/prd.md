# Desktop Todo-Only Scrolling

## Goal

Keep the desktop application frame and task controls stable while vertical
scrolling moves only the todo item area. Preserve the current natural page
scrolling behavior on phone and narrow tablet layouts.

## Requirements

- Apply the fixed-frame layout only above the existing 980px breakpoint.
- Keep the sidebar, list header, actions, workspace tabs, search/date filters,
  priority headings, and quick-add controls visible while todos scroll.
- Use one shared vertical todo scroll position across the priority columns so
  their rows continue to move together.
- Keep edit forms, subtasks, completed-item expansion, search results, and drag
  behavior inside the todo scroll area.
- Preserve current whole-page scrolling at widths of 980px and below.
- Settings, create sheets, and other overlays retain their own scrolling.

## Acceptance Criteria

- [x] At desktop width, the document itself does not vertically scroll while
      the todo item region can scroll to its last row.
- [x] Desktop fixed controls do not overlap or resize the todo region.
- [x] At 980px and 390px widths, the page retains its current natural scroll.
- [x] Empty, short, long, editing, nested, completed, and search states remain usable.
- [x] Lint, typecheck, tests, build, and responsive layout checks pass.

## Technical Notes

- Prefer CSS layout and overflow ownership over wheel-event interception.
- Avoid independent scrollbars per priority column.
- Do not modify persistence, synchronization, or mobile behavior.
