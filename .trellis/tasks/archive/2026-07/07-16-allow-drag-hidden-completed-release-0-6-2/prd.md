# Allow Drag With Completed Todos Hidden And Release 0.6.2

## Goal

Allow desktop todo dragging when completed todos are hidden, while preserving
safe restrictions for search and date-filtered partial views, then publish the
hotfix as client version 0.6.2.

## Requirements

* Enable todo dragging when the date filter is `all`, search is inactive, and
  an active list exists, regardless of the completed-todo visibility toggle.
* Keep dragging disabled during active search or any non-`all` date filter.
* Continue applying reorder and cross-priority operations to the complete
  `activeList.todos` collection, including hidden completed descendants.
* Preserve hierarchy, hidden completed todos, and their metadata after a drag.
* Keep mobile layout, long-press actions, and `移动到顶端` unchanged.
* Verify with isolated data only; do not mutate production todo data.
* Release Windows and Android clients as 0.6.2 without redeploying the VPS.

## Acceptance Criteria

* [x] A visible incomplete todo is draggable while completed todos are hidden.
* [x] A root drags with hidden completed descendants as one family.
* [x] Same-priority and cross-priority moves persist and survive reload.
* [x] Showing completed todos after a move reveals preserved hierarchy/order.
* [x] Search and date-filtered views remain non-draggable.
* [x] Lint, typecheck, all tests, build, packaging, and artifact checks pass.

## Technical Notes

Replace the visible-count equality gate with an explicit ordering-view gate:
an active list, no active search, and `dateFilter === "all"`. Existing local
and remote reorder/move operations already mutate the full document, so no
shared API, sync protocol, Markdown contract, or VPS deployment is required.

## Release

Client release `0.6.2` was packaged for Windows and Android. See
`release-0.6.2.md` for artifact hashes and verification evidence.
