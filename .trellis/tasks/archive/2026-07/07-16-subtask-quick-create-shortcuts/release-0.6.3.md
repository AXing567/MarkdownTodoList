# Release 0.6.3 Record

## Feature

* Non-empty child-todo drafts save when focus leaves the form; empty drafts
  close without a request.
* `Ctrl/Cmd+Enter` creates one child and closes the draft. `Shift+Enter`
  creates one child, clears the input, keeps the same parent draft open, and
  restores focus for the next child.
* Per-parent synchronous submission guards prevent duplicate creates. Failed
  requests preserve the draft, and completed requests cannot close a newer
  draft.
* The settings page now provides device-local shortcuts for search, submit,
  and submit-and-continue. Bindings apply immediately, persist under
  `markdown-todolist.shortcuts.v1`, reject conflicts and reserved combinations,
  and can be reset to defaults.

## Verification

* `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` passed.
* 16 test files and 128 tests passed.
* Isolated UI QA covered outside-press create and empty-close behavior,
  `Ctrl+Enter`, `Shift+Enter`, duplicate prevention, failure-safe draft state,
  shortcut capture, conflict validation, immediate use, persistence, and reset.
* Desktop and 390px mobile settings/subtask layouts had no horizontal overflow
  or incoherent overlap.
* No production todo data was used or mutated.

## Windows Portable

* Artifact: `release/Markdown TodoList 0.6.3.exe`
* Size: `137029805` bytes
* SHA-256: `9EF42CB0FC5DD927018A5FD4900D6FA5DBF732402570146CA6B856A5B9170DCA`
* Product/file version: `0.6.3`
* Smoke: launched with an isolated user-data directory and debugging port. Five
  owned processes were identified, and the Chrome 148 debugging endpoint
  responded. All owned processes and temporary profile data were removed.

## Android Debug APK

* Artifact: `release/MarkdownTodoList-android-debug-0.6.3.apk`
* Size: `4280572` bytes
* SHA-256: `9A034A35856B56F86148AFAACFA8CEB4852901563EE183251143EF142D0CBF71`
* Package: `local.markdown.todolist`
* Version: code `10`, name `0.6.3`
* Minimum SDK: 24; target SDK: 36
* APK Signature Scheme v2 verification passed.

## VPS

* No VPS deployment is required for this renderer-only feature.
* Production remains on compatible server `0.6.0`, protocol 5.
* No production data, backup, service, or configuration was read or changed.
