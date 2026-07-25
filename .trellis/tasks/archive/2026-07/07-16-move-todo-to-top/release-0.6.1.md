# Release 0.6.1 Record

## Feature

* Desktop right-click and mobile long press open the existing todo action menu.
* `移动到顶端` moves a root todo and its full descendant family to the first
  root position in the current priority.
* Child todos move only to the first sibling position under the same parent.
* The action is disabled at the first valid position. Touch movement beyond
  the long-press tolerance cancels the menu so normal mobile scrolling remains
  available.
* The feature reuses `reorderTodo`; no sync protocol or VPS data contract
  changed.

## Verification

* `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` passed.
* 14 test files and 110 tests passed before packaging.
* Isolated desktop QA verified right-click, atomic family movement, persistence,
  and reload order.
* Isolated 390px mobile QA verified long press, click suppression, disabled
  top action, scroll cancellation, and no horizontal overflow.

## Windows Portable

* Artifact: `release/Markdown TodoList 0.6.1.exe`
* Size: `137026594` bytes
* SHA-256: `FA5E4F70ED9FF2D2F64BB4C694354242CB8320030888580619BB15FE2E694C43`
* Product/file version: `0.6.1`
* Smoke: launched with an isolated user-data directory and fully loaded the
  `Markdown TodoList` page in approximately 4.4 seconds. All smoke processes
  and temporary profile data were removed afterward.

## Android Debug APK

* Artifact: `release/MarkdownTodoList-android-debug-0.6.1.apk`
* Size: `4276488` bytes
* SHA-256: `41D3F4D50EA6E34476577FE3B3BA58163C3A1FD67BBEEB93313A33473C0C8643`
* Package: `local.markdown.todolist`
* Version: code `8`, name `0.6.1`
* Minimum SDK: 24; target SDK: 36
* APK Signature Scheme v2 verification passed.
* The packaged Android web assets contain the `移动到顶端` action.

## VPS

* No VPS deployment is required for this client-only release.
* Production remains on server `0.6.0`, protocol 5, which already supports the
  reused `reorderTodo` operation.
* No production todo or backup data was read, written, or modified during this
  release.
