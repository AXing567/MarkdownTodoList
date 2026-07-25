# Move Todo To Top

## Goal

Let a user move a todo to the first valid position in its current hierarchy
without manually dragging it.

## Requirements

* Add a `移动到顶端` action to the existing todo context menu.
* Open the menu with a desktop right-click or a mobile long press.
* Move a root todo and its complete descendant family to the top of its
  current priority.
* Move a child todo and its descendants to the top of its sibling group while
  preserving its parent and priority.
* Reuse the existing `reorderTodo` persistence and sync operation.
* Do nothing when the todo is already at the first valid position.
* Long pressing must not accidentally toggle, edit, or otherwise activate the
  todo, and normal touch scrolling must remain usable.

## Acceptance Criteria

* [x] Desktop right-click shows `移动到顶端` and the action persists locally
      and remotely.
* [x] Mobile long press opens the same menu without triggering the pressed
      control.
* [x] Root descendants move atomically with their root.
* [x] Child hierarchy is preserved and child moves stay within siblings.
* [x] The action is disabled when the todo is already at the top.
* [x] Focused tests, lint, typecheck, and the full test suite pass.

## Technical Notes

No shared API or server protocol change is required. The renderer selects the
first todo with the same `priority` and `parentId`, then calls the existing
`TodoApi.reorderTodo` operation.

## Release

Client release `0.6.1` was packaged for Windows and Android. See
`release-0.6.1.md` for artifact hashes and verification evidence. The VPS
remains on compatible protocol-5 server `0.6.0`.
