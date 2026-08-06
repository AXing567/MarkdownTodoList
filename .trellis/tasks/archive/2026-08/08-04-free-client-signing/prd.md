# Free Windows and Android Client Signing

## Goal

Create a no-cost, long-lived signing workflow for the personal Windows and
Android clients so releases have stable publisher identities, private keys stay
outside Git, and unsigned or incorrectly signed artifacts cannot be published.

## Requirements

- Generate and retain a self-signed Windows Authenticode certificate for the
  current user's trusted machines.
- Generate and retain a dedicated Android release keystore.
- Keep all private keys and passwords outside the repository.
- Store build-time passwords with Windows DPAPI and keep plaintext secrets out
  of source, logs, task files, release assets, and Git history.
- Keep `win.signAndEditExecutable` disabled; sign the final portable executable
  with the pinned Jsign CLI only after all executable resource edits are
  complete.
- Build an Android release APK through Gradle environment variables and fail
  closed when required signing values are missing.
- Add explicit signature verification for Windows and Android artifacts.
- Bump preview client metadata to `0.8.4` and Android `versionCode` to `21`.
- Keep the sync protocol and VPS server unchanged.

## External Configuration Contract

Default vault: `%USERPROFILE%\Documents\MarkdownTodoList-signing`.

The vault contains private PFX/JKS material, DPAPI-encrypted secrets, public
certificate exports, and non-secret metadata. It must never be copied into the
repository or a GitHub Release.

Build wrappers expose secrets only for the lifetime of a child process:

- Windows Jsign: `MARKDOWN_TODOLIST_WINDOWS_PFX_PASSWORD`
- Android: `MARKDOWN_TODOLIST_ANDROID_KEYSTORE`,
  `MARKDOWN_TODOLIST_ANDROID_STORE_PASSWORD`,
  `MARKDOWN_TODOLIST_ANDROID_KEY_ALIAS`,
  `MARKDOWN_TODOLIST_ANDROID_KEY_PASSWORD`

## Validation And Error Matrix

| Case | Expected result |
| --- | --- |
| Signing vault is missing | Signed build stops with setup instructions |
| DPAPI secrets cannot be decrypted | Build stops without printing secrets |
| PFX or Android keystore is missing | Build stops before packaging |
| Windows signature is absent, invalid, or from another certificate | Verification fails and no release-ready result is reported |
| Android signing variables are incomplete | Gradle release configuration fails closed |
| APK certificate differs from the recorded release certificate | Verification fails |
| Timestamp service is unavailable | Windows signing fails rather than publishing an unsigned executable |
| A private-key extension is placed in the repository | Git ignore rules prevent accidental staging |

## Good / Base / Bad Cases

- Good: the wrapper decrypts secrets in memory, signs the final artifact,
  verifies the expected certificate fingerprint, and emits only safe artifact
  metadata and SHA-256.
- Base: ordinary lint, test, development, web, and unsigned preview workflows do
  not require access to the signing vault.
- Bad: commit a password or private key, place a signing password in
  `package.json` or Gradle source, publish a debug APK as the formal Android
  release, or continue after signature verification fails.

## Acceptance Criteria

- [x] A one-time local setup creates both signing identities outside the repo.
- [x] The Windows public certificate is trusted for the current user and the
      signed portable EXE verifies as `Valid` locally.
- [x] The Android release APK verifies with APK Signature Scheme v2 or newer and
      its certificate fingerprint matches the vault metadata.
- [x] A signed Windows build and signed Android release build can be produced by
      documented npm commands.
- [x] Missing or incorrect signing configuration produces a clear non-zero exit.
- [x] Signature verification, artifact size, version, and SHA-256 are reported
      without exposing secrets.
- [x] Lint, tests, typecheck, production build, and release builds pass.
- [x] Bilingual README files explain the free signing model, Android one-time
      reinstall boundary, and remaining SmartScreen/unknown-source limitations.
- [x] No server/VPS files or live data are modified.

## Technical Notes

- The current Android debug certificate cannot be replaced in-place by a new
  release key. The user must sync/backup, uninstall once, then install the first
  release-signed APK. Later releases must reuse the same keystore.
- A locally trusted self-signed Windows certificate removes the local
  `Unknown publisher` state, but it does not create public SmartScreen
  reputation. SignPath Foundation remains an optional later improvement.
- The public certificate and certificate fingerprints are not secrets; private
  keys and passwords are secrets.
