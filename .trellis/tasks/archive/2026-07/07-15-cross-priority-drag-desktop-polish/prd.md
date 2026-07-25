# Cross-Priority Dragging And Desktop Polish

## Goal

Allow desktop users to move a root todo and its complete subtask family between
P0, P1, and P2, then refine the desktop workspace into a clearer, more tactile,
and more polished productivity surface without changing the mobile layout.

## What I Already Know

* The user wants a P1 todo to move to P2 together with all of its subtasks.
* Existing drag-and-drop allows only the same priority and the same `parentId`.
* Markdown reorder already moves a parent block with every descendant, but it
  rejects cross-priority targets and cannot drop into an empty column.
* Remote `reorderTodo` contains only `todoId` and `targetTodoId`; protocol 4 has
  no capability for cross-priority moves.
* Search disables drag, but other partial date/completion views currently do not.
* The current desktop UI already has neutral design tokens, semantic priority
  colors, shared todo scrolling, and reduced-motion handling.
* Mobile should preserve its current compact, naturally scrolling behavior.

## Confirmed Scope

* Cross-priority movement applies to root todos. Their full descendant tree
  moves atomically and retains hierarchy and relative order.
* A child cannot independently leave its parent in this MVP; that would be a
  separate re-parenting interaction.
* Desktop polish should be incremental and work-focused, not a full visual reset
  or a new component framework.
* Production VPS data will not be used for feature tests; deployment follows
  isolated protocol verification and backup checks.

## Requirements (Evolving)

### Cross-Priority Dragging

* Move a root todo between any two priority columns with all descendants.
* Update the priority of the root and every moved descendant atomically.
* Support insertion before a visible root todo and dropping at the end of an
  empty or populated target column.
* Preserve text, completion, date, recurrence, reminder, hierarchy, and order.
* Keep undo, Markdown import/export, local mode, remote mode, offline queue,
  backup, and restore behavior consistent.
* Reject unsupported remote servers before queueing a cross-priority move.
* Keep same-parent child reordering; do not silently detach or re-parent children.
* Disable drag in search and any view where hidden items make the final order
  ambiguous, unless a later product decision explicitly allows it.

### Drag Experience

* Show a compact drag preview with todo text and descendant count.
* Lift and slightly scale the dragged row while reducing opacity at its origin.
* Highlight valid destination columns with their priority color.
* Show a clear insertion line before a target and an end-of-column drop zone.
* Never resize columns or cause the shared desktop scroll area to jump.
* Invalid destinations use `dropEffect = none` and do not display a success cue.

### Desktop Visual Polish

* Keep the desktop shell dense, calm, and optimized for repeated work.
* Improve hierarchy among sidebar, workspace header, toolbar, column headers,
  quick add, todo rows, metadata, subtasks, and status feedback.
* Refine spacing, borders, focus states, semantic colors, and typography using
  the existing token system.
* Make priority columns easier to scan without turning each section into a
  decorative floating card.
* Improve subtask indentation and parent-child visual connection.
* Add restrained hover, press, drag, drop, completion, panel, and view-change
  transitions, with full `prefers-reduced-motion` coverage.
* Keep the current mobile layout and natural scrolling behavior unchanged.

## Research Notes

### Feasible Cross-Priority Approaches

**Approach A: New atomic `moveTodo` operation (Recommended)**

* Payload: `listId`, `todoId`, `targetPriority`, optional `targetTodoId`, and
  placement.
* One operation updates priority and position for the whole family locally and
  remotely.
* Requires protocol 5 plus a `crossPriorityMoves` capability.
* Clearest validation, rollback, offline, and compatibility behavior.

**Approach B: Extend `reorderTodo` with optional priority fields**

* Fewer new names and methods.
* Mixes same-priority sorting and family migration in one legacy contract.
* Easier for an older server to accept but mishandle without careful negotiation.

**Approach C: Update priority, then reorder**

* Reuses existing APIs but creates two writes and two sync operations.
* Can leave a family moved but incorrectly ordered after failure or reconnect.
* Rejected because it is not atomic.

### Feasible Visual Approaches

**Approach A: Incremental CSS and interaction polish (Recommended)**

* Keep `App.tsx`, existing tokens, and current responsive breakpoints.
* Add only small extracted helpers/components where drag complexity requires it.
* Lowest regression risk and keeps the existing product recognizable.

**Approach B: Component refactor before visual work**

* Split sidebar, toolbar, priority column, and todo row first.
* Improves long-term maintainability but expands the delivery and test surface.

**Approach C: Adopt a component/design framework**

* Faster access to primitives but would conflict with the established custom UI
  and add unnecessary dependency and migration cost.
* Rejected for this release.

## Acceptance Criteria (Evolving)

* [x] Moving a P1 parent to P2 moves every descendant and preserves their order.
* [x] P0/P1/P2 all accept moves in both directions.
* [x] Empty columns and end-of-column drops work.
* [x] Child-only drag never breaks hierarchy or produces mixed family priorities.
* [x] Local Markdown round trip preserves the moved family exactly.
* [x] Remote online and offline moves are atomic and protocol-gated.
* [x] Undo restores the original priority, hierarchy, and order.
* [x] Drag preview, valid column highlight, insertion line, and invalid states are clear.
* [x] Desktop UI has no overlap or layout shift at 1024, 1280, 1440, and 1920px.
* [x] Mobile at 390px retains the current layout and scrolling behavior.
* [x] Reduced-motion mode removes nonessential motion without hiding state changes.
* [x] Lint, typecheck, 100 tests, production build, and isolated protocol checks pass.
* [ ] Portable smoke runs when the next release artifact is approved.

## Implementation Plan (Small PRs)

1. **PR1 - Atomic move contract and local persistence**
   Add `MoveTodoRequest`, Markdown family movement, empty-column/end placement,
   undo integration, and focused main/shared tests.
2. **PR2 - Remote protocol and compatibility**
   Add protocol 5 capability negotiation, `moveTodo` sync operation, store/server
   tests, offline queue coverage, docs, and an isolated server migration check.
3. **PR3 - Desktop drag interaction**
   Add column drop zones, insertion targets, custom family preview, keyboard-safe
   invalid states, and renderer integration tests/manual verification.
4. **PR4 - Desktop visual foundation**
   Refine tokens, shell hierarchy, header/toolbar density, priority columns,
   todo rows, metadata, subtask connectors, empty/loading/error states, and focus.
5. **PR5 - Motion and visual QA**
   Add restrained hover/press/drop/panel/view transitions, reduced-motion rules,
   responsive screenshot checks, portable verification, and final regression pass.

## Definition Of Done

* Cross-layer contracts and protocol behavior are documented with validation matrices.
* Local, remote-online, and remote-offline regression tests cover family moves.
* Desktop screenshots and interaction checks cover standard and long-list states.
* No production data is used during implementation or deployment verification.
* Release artifact and rollback/deployment notes are produced only after approval.

## Out Of Scope

* Independent cross-priority re-parenting of a child todo.
* Dragging between different TodoLists.
* Replacing native HTML drag-and-drop with a third-party drag library.
* A mobile visual redesign or fixed mobile workspace chrome.
* Themes, dark mode, tags, calendar views, or a new component framework.

## Decision (ADR-lite)

**Context**: Cross-priority movement must preserve nested ownership, work
offline, and remain safe when client and VPS versions differ.

**Decision**: Add an atomic `moveTodo` operation with `listId`, `todoId`,
`targetPriority`, and optional `targetTodoId`. Root families may move between
priorities; children remain attached and use the existing same-parent reorder.
Use protocol 5 capability negotiation before remote clients queue the new
operation. Apply desktop polish incrementally without a new component library.

**Consequences**: Empty-column and end drops are unambiguous, undo records one
mutation, and old servers reject the action before data changes. Independent
child re-parenting remains a separate future feature.

## Technical Notes

* Primary files: `App.tsx`, `styles.css`, `todoTypes.ts`, `syncModel.ts`,
  `markdownTodo.ts`, `todoService.ts`, `remoteTodoApi.ts`, server capabilities,
  and their tests.
* Recommended capability: protocol 5 `features.crossPriorityMoves = true`.
* The existing protocol 4 VPS must be upgraded only after isolated tests and a
  verified backup; older servers should receive no unsupported move operation.

## Verification Evidence

* Isolated protocol-5 server used a temporary snapshot and 12 dedicated todos;
  no production VPS data or endpoint participated.
* Renderer-driven drag moved a P1 parent and two children to P2 in one operation;
  the returned server snapshot gave all three P2 priority and undo restored the
  family hierarchy and order under P1.
* Protocol 4 rejection, cached-capability offline queueing, partial-family
  response rejection, and store reload persistence have automated coverage.
* Screenshots under `qa-screenshots/` cover 1024, 1280, 1440, and 1920px desktop,
  390px mobile, and the final family drag state.
* Final commands: `npm run lint`, `npm run typecheck`, `npm test`, and
  `npm run build` all passed on 2026-07-15.
