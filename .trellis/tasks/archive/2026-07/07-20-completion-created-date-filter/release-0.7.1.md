# Release 0.7.1

Date: 2026-07-20

## Scope

- Default the todo date filter to completion date.
- Allow switching between completion date and creation date.
- Keep all/today/week/month/custom range modes for both fields.
- Show timestamped completed matches even when the global completed toggle is off.
- Preserve required parent context for matching completed children.
- Reject impossible calendar dates such as `2026-02-31`.
- Reuse the existing durable `completedAt` Markdown and remote-sync contract.

## Verification

- `npm run lint`: passed.
- `npm run typecheck`: passed.
- `npm test`: 16 files, 148 tests passed.
- `npm run build`: passed through the Windows distribution build.
- Isolated protocol-6 PWA QA used synthetic local-only data.
- Desktop screenshot: `qa-desktop-1280.png`.
- Mobile screenshot: `qa-mobile-390.png`.
- Portable executable launched with an isolated temporary user-data directory.
- Android APK alignment check passed.
- Android APK signature verification passed with v2 signing.

## Artifacts

### Windows portable

- Path: `release/Markdown TodoList 0.7.1.exe`
- Product version: `0.7.1`
- Size: `137047928` bytes
- SHA-256: `EBCAF2DCACA07BDCB5F88D57B63B059D9FBF37A2B81D26DD4FCED5C9D028FB19`

### Android debug APK

- Path: `release/MarkdownTodoList-android-debug-0.7.1.apk`
- Package: `local.markdown.todolist`
- Version name: `0.7.1`
- Version code: `12`
- Size: `4288632` bytes
- SHA-256: `77BC7AD04029303AE7797F26FA218525A1D14C94EDBA50F540F28D566F9FA38B`
- Signing: APK Signature Scheme v2
- Certificate SHA-256: `172835868e10808250528687e9e763135bd4ab2a93c4d84fd59cbef67444842e`

## Server

No VPS bundle was produced or deployed. This release changes client-side
filtering only and keeps the existing protocol-6 persistence contract.
