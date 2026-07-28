# Release 0.8.0

## Scope

- Added deterministic system-wide daily data reviews with explicit persistence.
- Added protocol 7 rule-review synchronization, offline replay, mirrors, and backups.
- Improved due-date visibility with dedicated labels, countdown states, and urgency markers.
- Added local-midnight and foreground refresh for date-sensitive presentation.

## Version

- Desktop/client/server: `0.8.0`
- Android metadata: `versionCode 17`, `versionName 0.8.0`
- Android APK: `versionCode 17`, `versionName 0.8.0`.

## Verification

- `npm run lint`: passed.
- `npm test`: 22 files and 213 tests passed.
- `npm run build`: passed, including all TypeScript projects.
- `npm run verify:sync-server`: passed protocol-7 restart and replay verification.
- `npm run dist`: passed with the configured multi-size Windows icon.
- Portable smoke launch created a window using an isolated user-data directory.
- `npm run android:sync` and `npm run android:build`: passed.
- Android package metadata and debug signature verification passed.

## Artifact

| File | Bytes | SHA-256 |
|------|------:|---------|
| `release/Markdown TodoList 0.8.0.exe` | 137041595 | `2F6A7B748A55173B2A11CCD83CED1C2265A447F0ED61F3F390E1CCFB444300DF` |
| `release/MarkdownTodoList-android-debug-0.8.0.apk` | 4584815 | `0EED1412413705049BAAEB011413ABF59FE328AF5E0EBFA8606017FE6BAE3360` |
| `release/MarkdownTodoList-server-vps-0.8.0-20260728-100904.tar.gz` | 22758 | `FCE511A3BB6526D4E6E1A912F2A61BD827F7BCC4D59909775DBE013B88BB3439` |

The executable reports file and product version `0.8.0`.

## Server Deployment

- Upgraded the private sync service from protocol 6 to protocol 7 after taking
  a complete private recovery copy.
- An isolated sidecar check used a production-data copy and passed health,
  capabilities, authenticated snapshot, and WebSocket verification without
  changing the copied snapshot.
- The production snapshot summary was unchanged across the atomic cutover.
- Public HTTPS and WSS checks passed, the disabled public app route remained
  unavailable, and co-hosted services were unchanged.
- Detailed host paths, data counts, service topology, and recovery instructions
  remain in the private operations record rather than this public release note.
