# Desktop Floating Focus Queue

## Goal

Add a Windows desktop floating focus queue that lets the user pull selected todos out of the main list into a compact, always-on-top window without copying or changing the underlying todo data.

## Requirements

- Add an inline float action to each desktop todo row.
- Add `悬浮` / `取消悬浮` to the desktop todo context menu.
- Use one shared floating window for all selected todos; adding another todo appends it to the queue without interrupting the current item.
- Keep the floating window visible when the main window is minimized.
- Keep the first queue item visually prominent as the current focus item.
- Allow queue reordering by drag and allow moving the window by dragging its header.
- Limit the window height and scroll the queue internally when necessary.
- Let the current focus item expand unfinished subtodos while keeping other items compact.
- Completing a todo or subtodo from the floating window updates the original data; a completed top-level todo fades out and the next item becomes current.
- Reflect todo edits, completion, deletion, and sync updates from the main application in the floating window.
- Removing a todo from the floating queue must not delete it or change its priority or source-list order.
- Do not show a `返回主程序` action.
- Persist only device-local floating preferences: todo IDs and order, window position, expanded state, and opacity.
- Provide an in-window opacity slider. It changes the floating surface background opacity while keeping text and controls crisp.
- Use a conservative opacity range of 55% to 100%, defaulting to 92%.
- Do not expose the desktop floating-window feature on mobile.

## Acceptance Criteria

- [ ] A todo can be floated and un-floated from both its inline action and context menu.
- [ ] Multiple floated todos appear in one always-on-top queue in stable insertion order.
- [ ] The queue remains visible when the main application is minimized and can be moved and reordered.
- [ ] Todo and subtodo completion from the queue uses the existing mutation/sync path without creating duplicate todo records.
- [ ] Remote or main-window todo changes are reflected without stale duplicate data.
- [ ] Queue membership, order, position, expansion, and opacity survive an application restart on the same computer.
- [ ] Queue preferences never enter Markdown, sync snapshots, or server data.
- [ ] The opacity slider affects only surface backgrounds and remains readable at the minimum value.
- [ ] Existing desktop and mobile todo behavior remains unchanged when no todos are floated.
- [ ] Automated checks pass and the packaged Windows client can open and use the floating queue.

## Technical Notes

- Prefer a single frameless, transparent, always-on-top, skip-taskbar Electron `BrowserWindow` with a dedicated renderer entry or route.
- Synchronize the main renderer and floating renderer through typed preload/IPC contracts owned by the Electron main process.
- Persist floating preferences under Electron `userData` or the project's existing device-local settings store.
- Do not use `BrowserWindow.setOpacity` for the user setting because it fades text and controls; expose the value as CSS background alpha instead.
- Treat the floating queue as a projection of canonical todo state, never as a second todo store.
