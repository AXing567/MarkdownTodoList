# Desktop Floating Focus Queue

## Scope / Trigger

Use this contract for the Electron-only always-on-top focus queue, its renderer
projection, cross-window actions, and device-local preferences.

## Signatures

```ts
type FloatingTodoReference = {
  listId: string;
  todoId: string;
};

type FloatingFocusPreferences = {
  version: 1;
  items: FloatingTodoReference[];
  expandedTodoKeys: string[];
  opacity: number;
  position?: { x: number; y: number };
};

type FloatingFocusSnapshot = {
  preferences: FloatingFocusPreferences;
  todos: FloatingTodoProjection[];
};

type FloatingTodoProjection = {
  // Existing identity, title, priority, list, and descendants omitted here.
  dueDate?: string;
  reminder?: TodoReminder;
};
```

Preference path: `<userData>/floating-focus.json`. Opacity range: `0.55` through
`1`; default: `0.92`.

## Contracts

* A reference is identified by the pair `listId` and `todoId`. Todo IDs are not
  assumed to be globally unique across TodoLists.
* The main renderer owns the only `TodoApi` instance and the only remote pending
  operation queue. The floating renderer never constructs `RemoteTodoApi`, reads
  Markdown, writes a mirror, or calls todo mutations directly.
* The main renderer publishes a read-only projection of canonical documents.
  Toggle requests from the floating renderer return through main-process IPC to
  the main renderer, use the existing desired-state mutation path, then publish
  the persisted document result.
* The main-process IPC boundary validates and preserves exact normalized
  `TodoReminder` values for root and descendant projections. Malformed reminder
  metadata rejects the projection instead of being dropped or displayed.
* The main process owns one frameless, transparent, always-on-top, skip-taskbar
  `BrowserWindow`. Minimizing the main window does not hide the floating window;
  closing the main window closes the floating window without clearing its queue.
* Queue membership, order, expanded todo keys, opacity, and window position are
  device-local UI preferences. They never enter `TodoItem`, Markdown metadata,
  sync snapshots, local mirrors, backups, Android storage, or server APIs.
* Preference writes are serialized and use a same-directory temporary file plus
  rename. Missing or malformed preference files fall back to fresh defaults and
  do not block application startup.
* Preference normalization keeps the first occurrence of a duplicate reference,
  drops expansion keys that do not belong to the queue, and rejects non-finite
  positions. Restored positions are clamped to a current display work area.
* Adding an existing reference is idempotent and shows the existing floating
  window. Completing, deleting, or remotely removing a referenced todo removes
  it from the queue without changing source-list ordering or priority.
* Multiple todos share one queue. New references append, queue drag changes only
  the local reference order, and the first item is the current focus item.
* Only the current item may expose unfinished descendants. Other queue rows stay
  compact. Missing projections may show a bounded loading state while the main
  renderer refreshes canonical documents.
* The projection copies `dueDate` and `reminder` for roots and descendants. The
  floating renderer reuses `getTodoDueDatePresentation` and the shared
  minute-boundary clock, so same-day deadline wording stays identical to the
  main renderer without persisting or publishing the derived countdown.
* The opacity control changes CSS surface alpha only. Do not use
  `BrowserWindow.setOpacity`, because text, icons, focus rings, and controls must
  remain fully opaque and readable.
* The feature is exposed only when Electron preload provides `floatingFocusApi`.
  PWA and Android layouts retain their existing behavior and controls.

## Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| Add the same reference twice | Keep one queue row and show the existing window |
| Two lists contain the same todo ID | Keep two independent references by list ID |
| Preference JSON is missing or malformed | Load defaults and keep the app usable |
| Saved position is outside current monitors | Clamp the window into a visible work area |
| Opacity is below 0.55 or above 1 | Clamp an interactive update; reject malformed persisted shape to defaults |
| Main window is minimized | Keep the floating queue visible and interactive |
| Main renderer is unavailable during an action | Keep the item and report a retryable action error |
| Toggle response is lost or repeated | Apply the desired completion state at most once |
| Todo is completed or deleted on another device | Fade the stale row, remove its reference, promote the next row |
| TodoList read temporarily fails | Retain the last projection and queue reference |
| Queue becomes empty | Close the floating window but preserve the other preference defaults |
| App restarts with queued items | Restore order, expansion, opacity, and visible window position |

## Good / Base / Bad Cases

Good: the floating renderer requests `{ listId, todoId, completed: true }`; the
main renderer applies that desired state through its existing `TodoApi`, then
publishes a fresh projection and action result.

Base: no queued items creates no floating window and changes nothing in the
desktop, PWA, Android, Markdown, or server data paths.

Bad: instantiate a second `RemoteTodoApi` inside the floating renderer, clone a
todo into a second store, use CSS `position: fixed` inside the main window, or
serialize floating fields into Markdown metadata.

## Tests Required

* Preference-store tests cover defaults, strict normalization, duplicate
  references, opacity bounds, atomic rewrite, and concurrent update ordering.
* Projection tests cover list-scoped identity, incomplete descendant projection,
  exact deadline metadata, completed/missing removal, failed-read retention,
  and stable queue order.
* `floatingFocusProjection.test.ts` covers exact reminder retention and malformed
  reminder rejection across the renderer-to-main projection boundary.
* IPC/preload typecheck proves every request, event, snapshot, and action result
  uses the shared contract without `any`.
* UI verification uses isolated synthetic data and checks one/many items, queue
  reorder, current-item expansion, completion fade, long text, 55% and 100%
  surfaces, reduced motion, and no overlap at the minimum window size.
* Package verification launches the portable Windows artifact with isolated
  `userData`, minimizes the main window, restarts the app, and confirms the
  floating window restores without touching production sync data.
