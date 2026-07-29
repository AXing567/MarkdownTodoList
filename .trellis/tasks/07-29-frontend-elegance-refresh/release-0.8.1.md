# Release 0.8.1

## Scope

- Apply the approved near-white, Apple-inspired visual hierarchy to the Windows
  desktop workspace.
- Collapse desktop date filtering and low-frequency list commands without
  removing any existing action.
- Present each priority as a continuous grouped list with quieter metadata and
  short, reduced-motion-aware feedback.
- Preserve the existing tablet/mobile layout, synchronization contracts, and
  server deployment.

## Version

- Application: `0.8.1`
- Android: `versionName 0.8.1`, `versionCode 18`
- Git tag: `v0.8.1`

## Validation

- User approved the isolated visual direction and the packaged Windows client.
- `npm run lint`
- `npm run typecheck`
- `npm test` (`22` files, `217` tests)
- `npm run verify:sync-server` (isolated temporary data)
- `npm run dist`
- `npm run build:pwa`
- `npm run android:sync`
- `npm run android:build`
- Windows package metadata: product/file version `0.8.1`
- Android package metadata: `versionName 0.8.1`, `versionCode 18`
- Android APK Signature Scheme v2 verification passed with one signer.
- Both packaged renderers contain the approved near-white workspace and desktop
  date-filter disclosure styles.

## Artifacts

| Artifact | Size | SHA-256 |
|----------|------|---------|
| `Markdown TodoList 0.8.1.exe` | 137,045,207 bytes | `F8175798D370B2C2E2BC3809489E1E3D775DC524F67BDFC3B29A943F759816E6` |
| `MarkdownTodoList-android-debug-0.8.1.apk` | 4,593,555 bytes | `4FF880CAFEEEC3EAA18691DA7D099C7CDA67C55EC76D7BC0525C5057926D45C1` |

The Windows portable executable is not Authenticode-signed. The Android
artifact uses the existing debug signing setup, matching previous releases.

## Infrastructure

- No protocol, persistence, or server runtime changes.
- No VPS deployment is required for this release.
