# Client Release Signing

## Scope / Trigger

Use this contract for Windows portable and Android release signing, signing-key
setup, release artifact verification, and versioned client packaging.

## Commands And Files

```text
npm run signing:setup
npm run signing:trust-windows
npm run dist:signed
npm run android:dist:signed
npm run signing:verify
```

The default vault is
`%USERPROFILE%\Documents\MarkdownTodoList-signing`. Override it only with
`MARKDOWN_TODOLIST_SIGNING_VAULT`. The resolved override must remain outside
the project repository; every signing command rejects an in-repository vault.

Repository scripts:

- `scripts/signing-common.ps1`: vault, DPAPI, tool discovery, and verification
- `scripts/setup-signing.ps1`: one-time key creation and current-user trust
- `scripts/trust-windows-publisher.ps1`: explicit current-user root trust step
- `scripts/build-windows-signed.ps1`: final portable EXE signing with Jsign
- `scripts/build-android-signed.ps1`: Gradle release build and APK verification
- `scripts/verify-signatures.ps1`: fail-closed two-platform verification

## Environment Contract

Wrappers decrypt passwords only in memory, expose them to one child process,
and clear them in `finally` blocks.

| Variable | Consumer | Value |
| --- | --- | --- |
| `MARKDOWN_TODOLIST_WINDOWS_PFX_PASSWORD` | Jsign | DPAPI-decrypted PFX password |
| `MARKDOWN_TODOLIST_ANDROID_KEYSTORE` | Gradle | Absolute JKS path |
| `MARKDOWN_TODOLIST_ANDROID_STORE_PASSWORD` | Gradle | DPAPI-decrypted store password |
| `MARKDOWN_TODOLIST_ANDROID_KEY_ALIAS` | Gradle | Stable release alias |
| `MARKDOWN_TODOLIST_ANDROID_KEY_PASSWORD` | Gradle | DPAPI-decrypted key password |

Private keys, passwords, DPAPI blobs, and recovery output never belong in Git,
`.trellis`, `release/`, a GitHub Release, a command-line argument, or a log.

## Contracts

- Setup refuses to overwrite an existing identity. Key replacement is an
  explicit migration, never an incidental rebuild side effect.
- The vault uses current-user DPAPI for passwords and an ACL limited to the
  current Windows identity plus `SYSTEM`. Setup adds the public Windows
  certificate only to the current user's `TrustedPeople` and
  `TrustedPublisher` stores. Promoting that exact public certificate to the
  current user's root store is a separate interactive command because Windows
  requires an explicit one-time security confirmation.
- The Jsign 7.5 JAR is downloaded from Maven Central and must match pinned
  SHA-256 `602A51C3545A6DC4FB99BD2EA7152B26D1345916D0C93DDFBD5936CB735AF91C`.
  `Read-SigningConfig` rechecks both the configured and on-disk hashes before
  every setup-dependent build, trust, recovery, or verification command.
- Keep Electron Builder `win.signAndEditExecutable` disabled. The existing
  `afterPack` icon mutation runs first; Jsign signs the completed portable EXE.
- Jsign reads the PFX password through `env:` and requires SHA-256 plus an
  RFC3161 timestamp. The signer fingerprint must match vault metadata.
- Gradle configures `signingConfigs.release` only when every required value is
  present. Any requested release task with incomplete values or a missing JKS
  fails during configuration.
- Debug builds remain available without a signing vault. Formal Android assets
  use `assembleRelease`, never `assembleDebug`.
- Android release identity is the pair `applicationId` plus certificate. A new
  release key cannot update the old debug-signed installation; the first
  migration requires a sync/backup and one uninstall/reinstall.
- Signed client releases do not change the sync protocol or require a VPS
  deployment.

## Validation And Error Matrix

| Case | Expected result |
| --- | --- |
| Vault/config/secrets missing | Stop with setup or restore guidance |
| Vault resolves inside the repository | Stop before reading or writing signing material |
| DPAPI file opened by another Windows user | Stop without revealing secrets |
| Existing keys present during setup | Refuse to overwrite |
| Jsign download hash differs | Stop before creating a release artifact |
| Timestamp request fails after retries | Signed Windows build fails |
| Authenticode status is not `Valid` | Verification fails |
| Signing is correct but current-user root trust is pending | Signed build reports `CurrentUserRootTrustRequired`; full verification still fails |
| Authenticode signer fingerprint differs | Verification fails |
| Gradle release variable is missing | Configuration fails before compilation |
| Keystore path is invalid | Configuration fails without printing passwords |
| APK lacks v2 signing or has a different signer | Verification fails |
| Ordinary debug/development build | Runs without signing configuration |

## Good / Base / Bad Cases

- Good: build, sign the final file, compare the expected certificate, then emit
  only version, size, SHA-256, signer fingerprint, and timestamp metadata.
- Base: development, tests, PWA output, and debug APK builds do not read the
  signing vault.
- Bad: pass a literal password on the command line, commit any private material,
  sign before `afterPack`, silently fall back to unsigned output, or reuse a new
  Android key while claiming the APK can cover the debug installation.

## Tests Required

- `scripts/build-android.test.mjs` covers debug/release normalization, invalid
  variants, and secret-free Gradle arguments.
- `scripts/signing-common.test.mjs` covers acceptance of an external vault and
  rejection of an in-repository vault.
- Parse every PowerShell signing script before running setup.
- Run Gradle debug/tasks without signing variables and require success.
- Run Gradle release without variables and require a clear non-zero failure.
- Verify the Windows result with `Get-AuthenticodeSignature` and the Android
  result with `apksigner --verbose --print-certs`.
- Compare local and uploaded sizes plus SHA-256 before declaring a release done.
