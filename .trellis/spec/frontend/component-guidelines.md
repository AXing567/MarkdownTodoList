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

## Scenario: Collapsible Subtask Groups

### Scope / Trigger

Use this interaction when a TodoList contains root todos with descendants.

### Signatures

```ts
isSubtaskGroupExpanded(preferences, listId, parentId): boolean
setAllSubtaskGroupsCollapsed(preferences, listId, collapsed): SubtaskViewPreferences
setSubtaskGroupExpanded(preferences, listId, parentId, expanded): SubtaskViewPreferences
filterTodosByExpandedSubtaskGroups(todos, allTodos, expandedRootIds): TodoItem[]
```

Storage key: `markdown-todolist.subtask-view-preferences.v1`.

### Contracts

* Default to every group expanded. The current-list toolbar action collapses
  every group when any group is open, and expands every group when none are open.
* Every root with children keeps a stable `completed/total` disclosure beside
  its title. The control expands or collapses only that root's descendant family.
* Opening the child-creation form expands its parent before focusing the draft.
* Search temporarily reveals matching hidden children and required ancestors;
  it does not overwrite the saved collapse preference.
* The existing completed-child visibility action is available only while its
  parent group is expanded. It remains independent session state.
* Hidden descendants remain in the active document and in root-family drag,
  completion, deletion, Markdown, synchronization, and backup operations.
* Desktop controls remain visually quiet. At 980px and below, the per-parent
  disclosure has at least a 44px touch target and must not cause horizontal
  overflow.

### Validation Matrix

| Interaction | Expected behavior |
|-------------|-------------------|
| Collapse all across P0, P1, and P2 | Hide descendants while every root and progress count remains visible |
| Expand parent A | Reveal only A's visible descendant family; B and C stay collapsed |
| Restart or switch lists | Restore each list's device-local preference independently |
| Search for a hidden child | Show and navigate to the child without changing stored collapse state |
| Add a child to a collapsed parent | Expand the parent and keep the child input workflow active |
| Drag a collapsed root | Move or reorder the complete family, including hidden descendants |
| Malformed local storage | Fall back to fully expanded without throwing |
| Width 390px | Keep title wrapping, disclosure touch target, and viewport width stable |

### Tests Required

* `subtaskViewPreferences.test.ts` covers collapse-all, per-parent overrides,
  list isolation, valid round trips, malformed storage, write failure, and
  descendant filtering.
* Run lint, typecheck, the complete Vitest suite, and the production build.
* Use isolated synthetic data to verify desktop and 390px interactions. Never
  use production sync data for visual verification.

### Wrong vs Correct

Wrong: add `collapsed` to `TodoItem`, omit hidden children from family drag, or
persist a temporary search expansion.

Correct: store validated view preferences locally and filter only the renderer's
visible projection while domain operations continue to use the full document.

## Scenario: Independent Desktop Priority Scrolling

### Scope / Trigger

Use this layout when the todo workspace is wider than the existing 980px
responsive breakpoint.

### Contracts

* The desktop app shell owns the viewport height and prevents document scrolling.
* The sidebar, workspace header, status, toolbar, search, priority headings, and
  quick-add forms remain visible.
* `.priority-grid` fills the remaining workspace and clips overflow. Its single
  grid row and every `.priority-section` must use `min-height: 0` so content
  cannot expand the desktop viewport.
* Each `.todo-list` is an independent vertical scroll owner. Scrolling one list
  must not change sibling list positions or the workspace position.
* When a desktop list contains `.todo.editing`, switch that list from grid to a
  column flex layout. Keep ordinary rows at the established 70px compact minimum
  while allowing wrapped titles, metadata, and subtask forms to use intrinsic
  height. Make the editing row non-shrinking and max-content sized, and scroll it
  to the top of its list when editing opens. The containing `.todo-list` remains
  the scroll owner when the form is taller than the available column space.
* `.priority-controls` remains a non-scrolling flex sibling above `.todo-list`,
  keeping the heading and quick-add form visible without sticky positioning.
* Every `.todo` uses `height: max-content`. `overflow: hidden` otherwise lets a
  CSS Grid auto track collapse a multiline row to its 70px minimum while the
  descendants keep their larger scroll height, silently clipping titles and
  actions.
* Desktop list scrollbars use a thin neutral thumb, transparent track, and no
  arrow buttons. Hover and keyboard focus increase thumb contrast without
  changing the list width or hiding the scroll affordance completely.
* At 980px and below, remove fixed-height and sticky behavior and preserve the
  existing natural document scroll.
* Review content and modal dialogs keep their own bounded scroll containers.

### Validation Matrix

| State | Expected behavior |
|-------|-------------------|
| Desktop with many todos | Only the targeted `.todo-list.scrollTop` changes |
| Desktop at list bottom | Last todos are visible and controls remain fixed |
| Empty or no-match search | Columns fill the remaining workspace without a scrollbar |
| Expanded edit, wrapped row, or subtask form | Content expands inside that priority's scroll area without clipping siblings |
| Open a todo editor below the fold | Move the complete editor to the list top without overlapping the next row |
| Cross-priority drag | Source and destination lists remain usable scroll targets |
| Hover or keyboard focus | The scrollbar thumb becomes clearer without layout shift |
| Width 980px or 390px | Document scrolls and priority controls are not sticky |

### Wrong vs Correct

Wrong: let `.priority-grid` or the document become the desktop scroll owner, or
intercept wheel events in JavaScript.

Correct: use one CSS overflow owner per `.todo-list`, keep its controls as a
fixed flex sibling, then let the existing responsive flow take over on narrow
screens.

## Scenario: Desktop Calm Workspace Presentation

### Scope / Trigger

Use this presentation contract for the todo workspace above the existing 980px
responsive breakpoint.

### Contracts

* Apply the desktop visual layer only inside `@media (min-width: 981px)`.
  Tablet and mobile styles at 980px and below retain their existing layout,
  visible controls, natural document scrolling, and touch target sizes.
* Keep the workspace near-white and the sidebar lightly tinted. Todo content is
  the visual center; navigation, status text, and secondary commands remain
  quieter than task titles and due state.
* Render each priority as one continuous grouped-list surface: the quick-add
  form joins the todo list, rows use separators instead of individual card
  shadows, and priority colors appear only in small semantic indicators.
* Keep the date filter in one native `details` disclosure on desktop. Its
  summary displays the active date field and range; the popover must preserve
  both date fields, every range, custom start/end dates, and completed-item
  visibility. At 980px and below, hide the summary and keep the complete filter
  controls statically visible.
* Desktop `details` popovers close on an outside capture-phase `pointerdown` and
  on `Escape`. A pointer target inside one popover keeps it open while closing
  any other open popover. The always-visible mobile date controls are unchanged.
* Keep undo visible as an icon command and move export, upload, local sync, and
  file-location actions into the desktop more menu. The same commands remain
  inline on narrow layouts.
* Secondary todo metadata and copy/subtask actions are hidden at rest and reveal
  on `.todo:hover` and `.todo:focus-within`. A partially visible long row keeps
  its revealed metadata inside the priority-list scrollport without changing
  `scrollTop`. Due text and imminent/today/overdue markers stay fully visible
  without hover. Mobile keeps metadata visible because it has no persistent
  hover state.
* Preserve `.dragging`, `.dragging-family-member`, `.drag-target`,
  `.drag-available`, `.drag-hover`, `.search-current`, `.reminder-target`, and
  due-state overrides above ordinary row hover styling.
* Popover and disclosure motion is 120-220ms and must be disabled under
  `prefers-reduced-motion: reduce` without removing state color or focus cues.

### Validation Matrix

| State | Expected behavior |
|-------|-------------------|
| Width 1440px or 1280px | Near-white desktop workspace and three continuous priority surfaces |
| Width 981px | Desktop disclosure, independent column scrolling, and three-column layout remain intact |
| Width 980px or 390px | Original expanded filters and natural mobile flow remain visible |
| Date disclosure opened | Date field, range, custom dates, and completed toggle are all reachable |
| Todo at rest, hover, or keyboard focus | Secondary metadata is hidden at rest and fully visible on hover/focus without moving the row |
| Active drag/search/reminder/due state | State cue remains stronger than ordinary hover styling |
| Reduced motion | Popovers, arrows, list entry, and row transforms do not animate |

### Tests Required

* Run lint, typecheck, tests, and the production build.
* Use isolated synthetic data for desktop and narrow screenshots; never connect
  visual QA to production synchronization or local user Markdown files.
* Verify keyboard focus for both `details` summaries, every popover action, the
  completed toggle, and todo metadata actions.
* Verify independent column scrolling, cross-priority family drag, search, custom dates,
  hidden completed todos, due markers, and reduced motion.

### Wrong vs Correct

Wrong: apply global palette/card overrides that also flatten the mobile layout,
hide due state, or allow todo content to expand the desktop viewport.

Correct: contain the visual refresh at 981px and above, disclose secondary
commands progressively, and preserve the existing domain and responsive state
classes.

## Scenario: Save Todo Edits On Outside Click

### Scope / Trigger

Use this interaction for the existing todo edit form in `App.tsx`.

### Contracts

* A capture-phase document `pointerdown` outside `.todo-edit-fields` submits the
  current `EditingTodoState` through the same `saveTodoEdit` path as the save
  button and `Ctrl+Enter`.
* Text, date, recurrence, reminder, save, and cancel controls are all inside the
  edit container and must not trigger outside-click saving.
* `Escape` and the cancel button discard the draft without persistence.
* Validation failures keep the editor open and reuse the existing status error.
* Track in-flight todo IDs so rapid outside presses cannot submit the same edit
  twice.
* The persistence callback closes the editor only when its captured edit object
  is still current. It replaces the active document only when
  `activeListIdRef.current` still matches the saved document ID.

### Validation Matrix

| Interaction | Expected behavior |
|-------------|-------------------|
| Change text, press outside the editor | Persist trimmed text and close the editor |
| Change a date, then press outside | Persist metadata and close the editor |
| Press a control inside the editor | Keep editing until that control's own action runs |
| Press cancel or `Escape` | Close without saving the draft |
| Press outside with invalid data | Keep editing and show the validation error |
| Open another editor while a save resolves | Do not close the newer editor |
| Select another list while a save resolves | Do not replace the newly active document |

### Good / Bad Cases

Good: route all submit gestures through `saveTodoEdit(todo, edit)` and compare
the captured edit object before clearing state.

Bad: attach `onBlur` to each field, submit from every field independently, or
unconditionally clear `editingTodo` after an asynchronous update.

### Tests Required

* `todoEdit.test.ts` checks inside, outside, missing-container, and non-node
  pointer targets without requiring a browser DOM.
* Isolated app verification checks text persistence, date persistence, internal
  controls, cancel behavior, and invalid empty text.

## Scenario: Desktop Cross-Priority Family Drag

### Scope / Trigger

Use this interaction in the desktop todo workspace above the existing 980px
responsive breakpoint.

### Contracts

* Root todos can target any P0, P1, or P2 root or the fixed end-of-column drop
  zone. The root and all descendants are presented as one moving family.
* Children remain limited to same-priority, same-parent `reorderTodo`; dragging
  a child onto another root or priority is invalid.
* Enable drag only when search is inactive and the date filter is `all`.
  Hiding completed todos does not disable drag because reorder and move
  operations use the complete `activeList.todos` document, not visible rows.
  Hidden completed descendants remain part of the moving family.
* Use `.drag-available`, `.drag-hover`, `.drag-target`, `.dragging`, and
  `.dragging-family-member` for source and destination feedback. Keep the
  end-of-column zone at a stable height while drag is active.
* The custom drag image shows the root text and descendant count. Origin family
  rows reduce opacity; the target column and insertion row use that priority's
  semantic color.
* Drag polish and fixed drop zones are desktop-only. At 980px and below the
  existing natural mobile flow remains unchanged and the drop zone is hidden.
* `prefers-reduced-motion` removes lift, view-entry, and drop transforms while
  preserving color, border, and opacity state cues.

### Validation Matrix

| Interaction | Expected behavior |
|-------------|-------------------|
| Drag a P1 root with descendants onto a P2 root | One `moveTodo` call inserts the complete family before the target |
| Drag a root to a populated or empty column end | Family appends without resizing the columns |
| Drag a child over another priority | `dropEffect` is `none` and no success highlight appears |
| Completed todos are hidden in the `all` date view | Visible todos remain draggable and hidden family members persist |
| Search or a non-`all` date filter is active | Todo rows are not draggable |
| Drag leaves a priority section | Stale target and column highlights clear |
| Width is 390px | Document scroll remains natural and no desktop drop zone is visible |

### Good / Bad Cases

Good: keep the domain mutation in `TodoApi.moveTodo`, derive drag classes from
React state, and replace the active document with the mutation response.

Bad: optimistically splice visible filtered rows, independently move children,
or add fixed desktop chrome to the mobile breakpoint.

### Tests Required

* `todoMove.test.ts` checks complete-view eligibility, search rejection, and
  every partial date filter.
* Typecheck all `MoveTodoRequest` call sites with `exactOptionalPropertyTypes`.
* Isolated protocol-5 UI verification moves a parent family across columns,
  checks the persisted snapshot, and verifies undo restores hierarchy and order.
* Screenshot checks cover 1024, 1280, 1440, and 1920px desktop widths plus a
  390px mobile viewport with no horizontal overflow or incoherent overlap.

## Scenario: Todo Context Actions And Long Press

### Scope / Trigger

Use this interaction when adding an action to the existing todo context menu in
`src/renderer/src/App.tsx`.

### Signatures

```ts
findTodoMoveToTopTarget(todos: TodoItem[], todo: TodoItem): TodoItem | null
TodoApi.reorderTodo({ listId, todoId, targetTodoId }): Promise<TodoListDocument>
```

### Contracts

* Desktop right-click and non-mouse long press open the same menu and actions.
* A root todo targets the first root with the same priority. A child targets
  the first todo with the same `priority` and `parentId`; never promote a child
  to a root as a renderer-only shortcut.
* Moving a root uses the existing `reorderTodo` family behavior, so all
  descendants remain contiguous and move atomically.
* Disable `移动到顶端` when no earlier valid target exists. Resolve the todo
  against the current active document again before persistence so a stale menu
  cannot reorder another list.
* Start long press only for non-mouse pointers. Cancel when either axis moves
  more than 12px, and suppress the click generated after a successful long
  press so checkbox, edit, and other row controls do not activate.
* Menu geometry constants must include content, padding, and borders so clamped
  positioning stays inside desktop and mobile viewports.

### Validation Matrix

| Interaction | Expected behavior |
|-------------|-------------------|
| Right-click a non-first root with children | Menu opens and one reorder moves the complete family to the priority top |
| Long press a non-first mobile todo | Same menu opens without toggling or editing the todo |
| Move a child to top | Child and descendants move before siblings under the same parent |
| Invoke on the first valid todo | Move action is disabled and persistence is not called |
| Finger moves more than 12px | Long press cancels and natural scrolling continues |
| Active list changes while menu is open | Action resolves to no-op instead of mutating the new list |

### Good / Bad Cases

Good: calculate one hierarchy-valid target and route the action through the
existing `TodoApi.reorderTodo` mutation.

Bad: splice only visible filtered rows, send separate child operations, or use
a touch handler that prevents all pointer movement and blocks scrolling.

### Tests Required

* `todoMove.test.ts` checks root targeting, sibling targeting, top no-op, and
  long-press movement tolerance.
* Isolated UI verification checks right-click, long press, click suppression,
  persisted family order after reload, and 390px horizontal overflow.

## Scenario: Child Todo Quick Creation

### Scope / Trigger

Use this interaction for the child-todo form rendered inside a parent todo in
`src/renderer/src/App.tsx`.

### Signatures

```ts
type SubtaskSubmitMode = "close" | "continue";

addSubtask(
  parent: TodoItem,
  mode?: SubtaskSubmitMode,
  draft?: SubtaskDraftState | null
): Promise<void>

resolveSubtaskSubmitMode(event, shortcutSettings): SubtaskSubmitMode | null
getOutsideSubtaskAction(text): "dismiss" | "submit"
```

### Contracts

* Capture-phase document `pointerdown` outside `.subtask-form` submits a
  non-empty captured draft through the same `addSubtask` path as the form and
  keyboard. An empty outside draft closes without an API call or error.
* Plain Enter retains form submission. The configured submit shortcut creates
  and closes. The configured continue shortcut creates, clears the text, keeps
  the same parent draft open, and restores input focus. An unmatched Enter with
  any modifier is prevented so it cannot fall through to form submission.
* The child editor is an auto-sizing `textarea`: plain Enter creates and closes,
  `Ctrl/Cmd+Enter` uses the configurable continue action, and `Shift+Enter`
  inserts a newline. Shift+Enter is reserved for text entry and cannot be saved
  as the child continue shortcut, including through legacy settings.
* Add a synchronous per-parent ref lock before awaiting persistence. Reflect
  the same parent ID in React state to disable the input, submit, and cancel
  controls while the request is active.
* On success, replace the active document only when the returned list remains
  active. Clear or continue only when the current draft is the exact captured
  draft object; never close a newer draft opened while the request resolves.
* A failed request keeps the form, text, and parent ownership unchanged. The
  `finally` path always releases both the ref lock and visual busy state.

### Validation Matrix

| Interaction | Expected behavior |
|-------------|-------------------|
| Non-empty draft, press outside | Create once and close the captured draft |
| Empty draft, press outside | Close with no API request |
| Submit shortcut | Create once and close |
| Continue shortcut | Create once, clear, stay open, and remain focused |
| Plain Enter | Preserve existing form submission |
| Shift+Enter | Insert a newline without creating a child |
| Repeated shortcut or outside press while saving | One API request; controls stay disabled |
| API failure | Preserve text and allow retry |
| Open another parent while the old request resolves | Do not close the newer draft |

### Good / Bad Cases

Good: capture the draft object, persist the trimmed text, then conditionally
update the current draft by object identity.

Bad: save from `onBlur`, clear before persistence, or rely only on asynchronous
React state to prevent duplicate creation.

### Tests Required

* `subtaskCreate.test.ts` checks close/continue shortcut resolution, combined
  modifiers, and empty/non-empty outside actions.
* Isolated UI verification checks outside submission, both keyboard modes,
  repeated input protection, failure retention, focus, and persisted children.

## Scenario: Configurable Device-Local Shortcuts

### Scope / Trigger

Use this contract for the `快捷键` settings tab and every configurable keyboard
action in the renderer.

### Signatures

```ts
type ShortcutAction = "search" | "submitAdd" | "submitSubtaskAndContinue";
type ShortcutBinding = {
  key: string;
  primary: boolean;
  alt: boolean;
  shift: boolean;
};
type ShortcutSettings = {
  version: 2;
  bindings: Record<ShortcutAction, ShortcutBinding>;
};
```

Storage key: `markdown-todolist.shortcuts.v2`. Legacy read-only migration key:
`markdown-todolist.shortcuts.v1`.

### Contracts

* Defaults are `Ctrl/Cmd+F`, `Ctrl/Cmd+Enter`, and `Ctrl/Cmd+Enter`. Root add and
  child continue use separate input contexts, so they may share one binding.
  The primary modifier matches Ctrl or Cmd so external keyboards use one stored
  binding.
* `src/renderer/src/shortcuts.ts` owns event normalization, exact matching,
  display formatting, conflict/reserved validation, default construction, and
  guarded local-storage reads/writes. Do not duplicate key comparisons in JSX.
* Capturing starts from the action button, ignores repeat, cancels on Escape,
  and rejects modifier-only or unmodified keys, duplicate configured bindings,
  simultaneous Ctrl+Cmd, undo, browser navigation/window, print/save/open, and
  system-close bindings.
* A valid capture is written before React state changes. Storage failure keeps
  the old binding and shows an inline error. Changes apply immediately without
  reload; reset writes and activates a fresh default settings object.
* Malformed, incomplete, conflicting, or reserved persisted JSON falls back to
  a valid v1 migration when available, then to complete defaults. V1 migration
  preserves search/root add and copies the old submit binding to child continue;
  the old Shift+Enter continue behavior is discarded. Settings remain
  device/app local and never sync to the VPS or TodoList document.
* Conflict validation is context-aware: duplicate bindings are rejected only
  when their actions can fire in the same context. Child continue additionally
  rejects Shift+Enter so multiline entry cannot be configured away.
* Global shortcut listeners ignore already-prevented events and are disabled
  while settings are open, so a capture cannot trigger its configured action.

### Validation Matrix

| Case | Expected behavior |
|------|-------------------|
| Ctrl and Cmd versions of one binding | Match the same primary binding |
| Duplicate binding | Reject with the conflicting action label |
| Ctrl/Cmd+Z or browser/system reserved binding | Reject without persisting |
| Malformed local storage | Load all defaults |
| Malformed v2 with valid v1 | Migrate the v1 bindings into a valid v2 object |
| Shift+Enter captured for child continue | Reject without persisting |
| Valid new search binding | New key opens search immediately; old key stops |
| Reset defaults | Persist defaults and update action tooltips immediately |
| 390px settings dialog | Two-column tabs and stacked shortcut rows without overflow |

### Tests Required

* `shortcuts.test.ts` covers normalization, exact modifiers, display, invalid
  captures, conflicts, reserved combinations, persistence, malformed fallback,
  and storage exceptions.
* Isolated desktop/mobile UI verification covers capture, immediate action,
  persistence after reload, conflict messaging, reset, and responsive layout.

## Scenario: Grouped Cloud Backup Inventory

### Scope / Trigger

Use this layout for the cloud backup tab in desktop and mobile settings.

### Contracts

* Group records by `daily`, `pre-write`, and `pre-restore`; never mix reason
  quotas in a single count.
* Show each group count and its server-provided limit, plus total count and total
  limit. When an old server has no policy endpoint, show counts without limits.
* The collapsed view shows at most ten records: four daily, four pre-write, and
  two pre-restore. Expansion is independent per reason and renderer-only state.
* Download and restore buttons retain their existing actions and accessible
  names. Use chevron icon buttons for group expansion.
* Groups are unframed sections inside the settings tool; individual backup rows
  remain repeated record items. At 640px the summary becomes a two-column grid.

### Validation Matrix

| State | Expected behavior |
|-------|-------------------|
| 14/10/3 policy returned | Summary shows reason limits and total 27 |
| More than ten records | Collapsed rows total at most ten |
| Expand pre-write | Only pre-write reveals all rows |
| Policy endpoint returns 404 | Backup records remain usable and limits are omitted |
| 390px mobile | Summary uses two columns and actions do not overflow |

### Tests Required

* `backupView.test.ts` checks default row allocation, policy limits, and
  independent expansion.
* Isolated UI verification uses more than ten server backups and checks desktop
  plus 390px mobile layout without production data.

## Scenario: Multi-Weekday Recurrence Editor

### Scope / Trigger

Use this layout when an inline todo editor changes a weekly recurrence rule.

### Contracts

* Show the seven-day selector only for weekly recurrence. Initialize a legacy
  weekly todo from its due-date weekday and require at least one selected day.
* Selecting multiple weekdays updates the readable card summary, for example
  `每 1 周 · 周三、周五`, and saves one shared series rule.
* Desktop keeps the selector compact. At 640px and below it spans the complete
  editing todo grid as seven equal columns; every button is at least 42 by 42px.
* The selector must not create document-level horizontal scrolling at 390px.
  Selected buttons use `aria-pressed` and preserve a visible non-color cue.

### Validation Matrix

| State | Expected behavior |
|-------|-------------------|
| Switch a dated todo to weekly | Select the due-date weekday by default |
| Select Wednesday and Friday | Both buttons are pressed and the summary lists both days |
| Deselect the final weekday | Keep the editor open and report validation on save |
| 390px editor | Seven 42px touch targets fit without horizontal overflow |

### Tests Required

* Isolated desktop and 390px UI QA checks default selection, two-day selection,
  summary text, save/reload, and overflow geometry.

## Scenario: Local Mirror Diagnostics

### Scope / Trigger

Use this layout in the sync diagnostics panel when remote mode exposes local
mirror status.

### Contracts

* Show status, source, saved time, and location in the existing diagnostic grid.
  Source labels are `最新` and `上一份`; absent storage displays `未启用`.
* A mirror error is a separate diagnostic message and does not replace the
  network synchronization error.
* The desktop grid uses four equal columns and the mobile grid uses two. Long
  locations truncate visually and expose the complete value through `title`.
* Diagnostic exports may include mirror status fields, but never mirror content,
  remote access keys, or AI API keys.

### Validation Matrix

| State | Expected behavior |
|-------|-------------------|
| Latest write succeeded | Show normal status, latest source, time, and path |
| Previous was used | Show the recovery source until a later status replaces it |
| Write failed | Show mirror error while normal todo actions remain available |
| Mirror storage unavailable | Show `未创建`/`未启用` without claiming a backup exists |
| 390px settings dialog | Two columns with no text or action overlap |

### Tests Required

* Typecheck the optional `SyncStatus` fields and manually verify desktop plus
  390px layouts with a long Windows path and an Android app-data location.

## Scenario: Due Date Visibility

### Scope / Trigger

Use this presentation for todo rows with a valid `dueDate` in
`src/renderer/src/App.tsx`.

### Signatures

```ts
type TodoDueDateState =
  | "none"
  | "future"
  | "imminent"
  | "today"
  | "overdue"
  | "completed";

getTodoDueDatePresentation(
  todo: Pick<TodoItem, "completed" | "dueDate" | "dueTime" | "reminder">,
  today?: string,
  now?: Date
): TodoDueDatePresentation

getMillisecondsUntilNextLocalDay(now?: Date): number
getMillisecondsUntilNextLocalMinute(now?: Date): number
```

The imminent threshold is `TODO_DUE_IMMINENT_DAYS = 3` calendar days.

### Contracts

* Render due information on `.todo-due-date`, directly below the title and
  outside `.todo-meta-row`. Recurrence, reminder, completion, creation, and
  subtask information remain in the metadata row.
* Compare normalized `YYYY-MM-DD` calendar keys. Do not derive the countdown by
  dividing elapsed local milliseconds, because daylight-saving transitions can
  change a local day length. Only the same-day precise deadline distance uses
  elapsed milliseconds.
* More than three days away uses `截止 M月D日`. Three or two days away uses
  `剩 N 天 · M月D日`; tomorrow uses `明天截止 · M月D日`; today uses
  `今天截止 · M月D日`; overdue uses `已逾期 N 天 · M月D日`.
* An incomplete todo due today with `dueTime` uses that `HH:mm` as its
  precise deadline. Show `今天 HH:mm 截止` plus remaining hours/minutes before it,
  and overdue hours/minutes after it. A legacy same-day reminder is the fallback;
  a date-only todo keeps `今天截止` wording.
* The edit form shows one `截止` time input and one independent `到期提醒`
  checkbox. The time defaults to `09:00` and persists even when the checkbox is
  off. Enabling delivery writes `offsetDays: 0`; disabling it clears only the
  reminder side effect.
* Non-recurring todos retain the manual date input. Recurring todos hide it and
  show a read-only `下次截止` preview. Daily rules need no extra date control;
  weekly rules show the weekday selector; monthly rules show a 1..31 day input.
* Include the year in the date label when the due year differs from the current
  year.
* Only incomplete imminent, today, and overdue rows receive a three-pixel right
  edge marker. Use a positioned pseudo-element instead of replacing the todo
  border or box shadow, so child hierarchy, search, reminder-target, and drag
  feedback remain independent.
* Completed todos always use the muted completed due state and never retain an
  urgency marker, regardless of the original due date.
* Keep a renderer-local current time and today key. Refresh them on the next local
  minute boundary and when the app becomes visible or focused after background
  suspension. Recalculate the timeout after every tick; do not use a fixed
  24-hour interval.

### Validation Matrix

| State | Expected presentation |
|-------|-----------------------|
| No or invalid due date | No dedicated due line or edge marker |
| Due in four or more days | Neutral absolute date, no marker |
| Due in one through three days | Countdown wording and amber marker |
| Due today | `今天截止` wording and orange marker |
| Due today before a precise deadline | Remaining hours/minutes and orange marker |
| Due today after a precise deadline | Overdue hours/minutes and red marker |
| Precise deadline with reminder disabled | Keep the same countdown and hide platform delivery |
| Daily recurrence selected | Hide the date picker and preview the derived date/time |
| Weekly recurrence selected | Require at least one weekday and preview the nearest match |
| Monthly day 31 selected | Preview the current month's final day when necessary |
| Incomplete and past due | `已逾期 N 天` wording and red marker |
| Completed with any due date | Muted absolute date and no marker |
| Child todo is urgent | Keep the left hierarchy border; urgency stays on the right |
| Search/reminder/drag target is urgent | Preserve both independent visual states |
| App crosses a minute or local midnight in background | Refresh wording and marker after wake |
| 390px viewport | Date line wraps without document-level horizontal overflow |

### Good / Bad Cases

Good: calculate one reusable semantic state, render text that explains it, and
use a separate edge marker only for actionable urgency.

Bad: compare raw timestamps, show countdowns for distant dates, keep overdue
emphasis after completion, or reuse the todo border that already communicates
search, reminder, hierarchy, and drag states.

### Tests Required

* `dateReview.test.ts` covers every state, the three-day boundary, tomorrow,
  overdue days, same-day remaining/overdue time, completed precedence, invalid
  dates, reminder-independent `dueTime`, year crossing, and next-local-midnight/minute delays.
* `todoEdit.test.ts` asserts that enabled deadline times always create
  `offsetDays: 0` and invalid or disabled values create no reminder.
* Isolated UI verification covers daily/weekly/monthly editors, readable next
  deadline previews, desktop and 390px layouts, plus coexistence with completed,
  child, search, reminder-target, and drag states.

## Scenario: Bottom-Edge Progressive Todo Metadata

### Scope / Trigger

Use this behavior for desktop todo metadata and secondary actions inside an
independently scrolling `.todo-list`.

### Signatures

```ts
type RevealedTodoMetaState = {
  todoId: string;
  offsetY: number;
};

calculateTodoMetaOffset({
  naturalTop,
  naturalBottom,
  visibleTop,
  visibleBottom
}: TodoMetaVisibilityBounds): number;
```

### Contracts

* Above 980px, copy, created/completed dates, recurrence, reminder, subtask, and
  floating-focus actions have effective opacity zero and no pointer interaction
  at rest. Reveal them for row hover, focus-within, or the matching explicit
  reveal state. Due-date urgency remains visible at rest.
* At 980px and below, keep metadata visible because touch has no persistent
  hover state.
* When a partially visible row crosses the list bottom, measure the row, list,
  and metadata rectangles. Translate metadata upward so its bottom is inside
  the visible list and its top remains inside the visible part of its row when
  both constraints can fit. If the visible slice is shorter than the metadata,
  preserve the bottom edge because it contains the date and row actions.
* Align the title copy icon to the first text line. Centering it against an
  entire multiline title can put the icon below the scrollport even when the
  title's first lines are visible.
* Derive the natural metadata rectangle by subtracting the currently applied
  `translateY` from `getBoundingClientRect()`. Measuring the transformed rect as
  though it were natural creates an offset-zero feedback loop.
* Recalculate on the active row's pointer/focus reveal, ancestor scroll, window
  resize, and observed row/list/meta resize. Never write `scrollTop` and never
  change row height to reveal metadata.

### Validation Matrix

| State | Expected behavior |
|-------|-------------------|
| Desktop row at rest | Secondary icons and metadata are hidden and inert |
| Desktop hover or keyboard focus | All rendered secondary controls are visible and interactive |
| Long row partly below list bottom | Metadata is clamped above the bottom without a scroll jump |
| Pointer leaves while a child control remains focused | Metadata stays revealed |
| Mobile width | Metadata remains visible and no horizontal overflow appears |

### Good / Base / Bad Cases

* Good: keep layout space stable and apply one measured visual transform only
  while the row is revealed.
* Base: a fully visible row uses offset zero.
* Bad: use `position: sticky` inside the clipped row, call `scrollIntoView` on
  hover, or remeasure a transformed rect without removing its current offset.

### Tests Required

* Isolated Electron QA checks effective icon opacity at rest and after reveal,
  mobile visibility, metadata bounds, action hit targets, and unchanged
  `.todo-list.scrollTop` at 1180px and 1440px.
* Lint, typecheck, the complete Vitest suite, and the production build remain
  required after changes to the row or list layout.

### Wrong vs Correct

Wrong: let the metadata keep its natural off-screen position or scroll the list
when the pointer reaches a partially visible row.

Correct: calculate a bounded negative translation from natural geometry and
leave the scroll owner untouched.

## Scenario: Device-Local Desktop Sidebar Collapse

### Scope / Trigger

Use this behavior for the main app sidebar above the existing 980px responsive
breakpoint.

### Signatures

```ts
type SidebarPreferences = { version: 1; collapsed: boolean };
readSidebarPreferences(storageOrFactory): SidebarPreferences
writeSidebarPreferences(storageOrFactory, preferences): boolean
```

Storage key: `markdown-todolist.sidebar-preferences.v1`.

### Contracts

* Keep one icon-only sidebar toggle inside `.workspace-header`, before the list
  title. It uses `PanelLeftClose` while expanded and `PanelLeftOpen` while
  collapsed, with matching title, `aria-label`, `aria-controls`, and
  `aria-expanded` values.
* At 981px and above, `.app-shell.sidebar-collapsed` transitions the sidebar
  grid track from 252px to zero and expands `.workspace` to the complete width.
  The toggle stays visible at the workspace's left edge.
* Collapse through CSS visibility rather than conditionally unmounting the
  sidebar. Active list, editor drafts, filters, search, and priority-list scroll
  positions must survive both directions.
* Store the preference locally only after a successful storage write. Missing,
  malformed, or inaccessible storage defaults to expanded.
* At 980px and below, hide the desktop toggle and ignore the collapsed class.
  Keep the existing mobile top bar and horizontal list navigation unchanged.
* Use a 120-220ms neutral layout/fade transition. Disable it under
  `prefers-reduced-motion: reduce` without changing the final state.

### Validation Matrix

| State | Expected behavior |
|-------|-------------------|
| Desktop expanded | Sidebar is 252px and toggle says `收起侧边栏` |
| Desktop collapsed | Sidebar occupies zero width; workspace fills the viewport |
| Reload after collapse | Restore the collapsed state from local storage |
| Storage write fails | Keep the prior UI state and surface an error |
| Width 980px or 390px with stored collapse | Mobile navigation remains visible and the desktop toggle is hidden |
| Reduced motion | State changes immediately without layout or fade animation |

### Tests Required

* `sidebarPreferences.test.ts` covers defaults, valid round trips, malformed
  storage, read failures, and write failures.
* Isolated Electron QA covers desktop expand/collapse/reload, zero horizontal
  overflow, preserved edit state, and unchanged 980px/390px navigation.
* Run lint, typecheck, the complete Vitest suite, and the production build.

### Wrong vs Correct

Wrong: unmount the sidebar, put the only reopen control inside it, or apply the
stored desktop preference to mobile navigation.

Correct: keep one persistent workspace toggle, collapse only the desktop grid
track, and treat the preference as validated device-local presentation state.
