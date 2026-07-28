# Release 0.8.0

## Scope

- Added deterministic system-wide daily data reviews with explicit persistence.
- Added protocol 7 rule-review synchronization, offline replay, mirrors, and backups.
- Improved due-date visibility with dedicated labels, countdown states, and urgency markers.
- Added local-midnight and foreground refresh for date-sensitive presentation.
- Hardened snapshot shape validation and bounded rule-review content and store sizes.

## Version

- Desktop/client/server: `0.8.0`
- Android metadata: `versionCode 17`, `versionName 0.8.0`
- Android APK: `versionCode 17`, `versionName 0.8.0`.

## Verification

- `npm run lint`: passed.
- `npm test`: 22 files and 217 tests passed.
- `npm run build`: passed, including all TypeScript projects.
- `npm run verify:sync-server`: passed protocol-7 restart and replay verification.
- `npm run dist`: passed with the configured multi-size Windows icon.
- Portable smoke launch created a window using an isolated user-data directory.
- `npm run android:sync` and `npm run android:build`: passed.
- Android package metadata reports versionCode 17 and versionName 0.8.0.
- `apksigner` verified the APK Signature Scheme v2 signature with one Android
  debug signer (certificate SHA-256
  `172835868E10808250528687E9E763135BD4AB2A93C4D84FD59CBEF67444842E`).

## Artifact

| File | Bytes | SHA-256 |
|------|------:|---------|
| `release/Markdown TodoList 0.8.0.exe` | 137042036 | `B6164C0E2AF7DFBF0F28B4CB3623B5D0339D3E0CB6F70418F6F876A76BDBEB76` |
| `release/MarkdownTodoList-android-debug-0.8.0.apk` | 4584482 | `9E4FD5CAE667554A9895EC4000B32DA841731E8A4986F8B301310E2A32AD81EE` |
| `release/MarkdownTodoList-server-vps-0.8.0-20260728-104458.tar.gz` | 23060 | `DF344D74C1604FFA7D1792D58F330C4FDC348828AE733378ECB61627643DF7EF` |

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
