# Frontend Component Guidelines

## Scope / Trigger

Use this spec when building React UI in `src/renderer/src/`.

## Component Contract

* Components are TypeScript functions.
* Use `ReactElement` return types when an explicit return type is needed.
* Import domain types from `src/shared/todoTypes.ts`.
* Icon-only buttons must include `aria-label` and `title`.

## Styling Contract

Use `src/renderer/src/styles.css`. Keep repeated controls such as icon buttons,
priority columns, todo rows, and counters at stable sizes.

## Good / Bad Cases

Good:

```tsx
<button title="刷新" aria-label="刷新 TodoList">
  <RefreshCw size={18} />
</button>
```

Bad:

```tsx
<button>
  <RefreshCw size={18} />
</button>
```

## Scenario: Desktop Todo-Only Scrolling

### Scope / Trigger

Use this layout when the todo workspace is wider than the existing 980px
responsive breakpoint.

### Contracts

* The desktop app shell owns the viewport height and prevents document scrolling.
* The sidebar, workspace header, status, toolbar, search, priority headings, and
  quick-add forms remain visible.
* `.priority-grid` is the single vertical scroll owner for all priority columns.
  Do not add independent scrollbars to individual `.todo-list` elements.
* `.priority-controls` is sticky inside the shared scroll container. Grid rows
  use the longest column's max-content height so sticky controls are not cut off
  by a viewport-height parent.
* At 980px and below, remove fixed-height and sticky behavior and preserve the
  existing natural document scroll.
* Review content and modal dialogs keep their own bounded scroll containers.

### Validation Matrix

| State | Expected behavior |
|-------|-------------------|
| Desktop with many todos | Only `.priority-grid.scrollTop` changes |
| Desktop at list bottom | Last todos are visible and controls remain fixed |
| Empty or no-match search | Columns fill the remaining workspace without a scrollbar |
| Expanded edit or subtasks | Content expands inside the shared todo scroll area |
| Width 980px or 390px | Document scrolls and priority controls are not sticky |

### Wrong vs Correct

Wrong: give P0, P1, and P2 separate scrollbars or intercept wheel events in
JavaScript.

Correct: use one CSS overflow owner and sticky priority controls on desktop,
then let the existing responsive flow take over on narrow screens.
