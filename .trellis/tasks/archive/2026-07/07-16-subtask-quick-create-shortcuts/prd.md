# Subtask Quick Create And Configurable Shortcuts

## Goal

Make child-todo entry fast with mouse and keyboard workflows, and add a
device-local settings surface for configuring the related shortcuts.

## Requirements

* A non-empty child-todo draft is created when the user presses outside its
  form. An empty draft closes without creating a todo.
* The configured `submitAdd` shortcut defaults to `Ctrl/Cmd+Enter`, creates the
  child todo, and closes the draft.
* The configured `submitAndContinue` shortcut defaults to `Shift+Enter`, creates
  the child todo, clears the input, keeps the same parent draft open, and keeps
  keyboard focus ready for the next child.
* Preserve the existing plain Enter form submission behavior.
* Failed requests keep the draft and text. A synchronous per-parent guard
  prevents duplicate submissions from rapid outside presses or repeated keys.
* Re-resolve list/draft identity before clearing state so a completed request
  cannot close a newer draft or overwrite another active list.
* Add a `快捷键` settings tab for `search`, `submitAdd`, and
  `submitAndContinue`.
* Capture key combinations from the keyboard, reject modifier-only, unmodified,
  duplicate, and reserved combinations, and allow Escape to cancel capture.
* Changes apply immediately, persist in current-device local storage, and can
  be reset to defaults.
* Use primary-modifier semantics so Ctrl on Windows/Android and Cmd on macOS
  match the same binding.

## Shortcut Contract

```ts
type ShortcutAction = "search" | "submitAdd" | "submitAndContinue";

type ShortcutBinding = {
  key: string;
  primary: boolean;
  alt: boolean;
  shift: boolean;
};

type ShortcutSettings = {
  version: 1;
  bindings: Record<ShortcutAction, ShortcutBinding>;
};
```

Storage key: `markdown-todolist.shortcuts.v1`.

## Acceptance Criteria

* [x] Outside press creates one non-empty child and closes the draft.
* [x] Outside press on an empty draft closes without an API request.
* [x] Submit shortcut creates once and closes.
* [x] Continue shortcut creates once, clears, stays open, and remains focused.
* [x] Failure and rapid repeat cases preserve text and avoid duplicates.
* [x] Shortcut capture, conflicts, reserved keys, persistence, immediate use,
      and reset defaults work.
* [x] Search tooltip reflects the configured binding.
* [x] Desktop and 390px settings/subtask layouts have no overflow or overlap.
* [x] Lint, typecheck, all tests, production build, and isolated UI QA pass.

## Out Of Scope

* Syncing shortcut settings through the VPS.
* Making undo or todo-edit save configurable in this first shortcut panel.
* Changing mobile touch interactions or the existing plain Enter behavior.
