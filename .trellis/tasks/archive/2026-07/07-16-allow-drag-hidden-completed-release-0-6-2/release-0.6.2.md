# Release 0.6.2 Record

## Hotfix

* Desktop dragging is enabled when search is inactive and the date filter is
  `all`, even when completed todos are hidden.
* Search and non-`all` date filters remain non-draggable to avoid ambiguous
  partial-view ordering.
* Reorder and cross-priority operations still use the complete active document.
  Hidden completed roots and descendants are preserved, and hidden descendants
  move atomically with their root family.
* Mobile behavior, long-press actions, and `移动到顶端` are unchanged.

## Verification

* `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` passed.
* 14 test files and 113 tests passed.
* Isolated desktop QA started with completed roots and children hidden. Every
  visible todo was draggable in the `all` view.
* Same-priority drag persisted a root and its hidden completed child before the
  first visible family.
* Cross-priority drag moved the root and hidden completed child from P1 to P2,
  preserving `parentId`, completion state, and family order.
* Revealing completed todos after the move showed the expected hierarchy.
  Switching to `today` disabled drag; switching back to `all` restored it.
* No production todo data was used or mutated.

## Windows Portable

* Artifact: `release/Markdown TodoList 0.6.2.exe`
* Size: `137026571` bytes
* SHA-256: `2093F98E8A3A0394E60C50E43282929F4508B51EA6894F6C2FD93C38D5C5D4A9`
* Product/file version: `0.6.2`
* Smoke: fully loaded the `Markdown TodoList` page with an isolated user-data
  directory in approximately 7.5 seconds. All smoke processes and temporary
  profile data were removed afterward.

## Android Debug APK

* Artifact: `release/MarkdownTodoList-android-debug-0.6.2.apk`
* Size: `4276464` bytes
* SHA-256: `300211A3B4210BC7D4CC84050C5B1E779EFE587D2D1C6D844DF3919EAA9DE698`
* Package: `local.markdown.todolist`
* Version: code `9`, name `0.6.2`
* Minimum SDK: 24; target SDK: 36
* APK Signature Scheme v2 verification passed.

## VPS

* No VPS deployment is required for this renderer-only hotfix.
* Production remains on compatible server `0.6.0`, protocol 5.
* No production data, backup, service, or configuration was read or changed.
