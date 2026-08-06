# Frontend Quality Guidelines

## Required Checks

Run these before handing off app changes:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

## Forbidden Patterns

* Direct filesystem or Electron main-process access from renderer components.
* `any` in TypeScript source.
* Hidden file-write failures caused by optimistic UI updates.

### Common Mistake: Calendar tests depend on the wall clock

**Symptom**: A recurrence or reminder test passes when written, then fails after
its hard-coded occurrence dates move into the past.

**Cause**: Production materialization intentionally starts at the current local
date, but the test fixes expected `YYYY-MM-DD` values without fixing `Date.now()`.

**Fix**: In Vitest, call `vi.useFakeTimers()` and
`vi.setSystemTime(new Date(<fixed ISO timestamp>))` before invoking code that
materializes occurrences. The shared `afterEach` must restore real timers.

**Prevention**: Every test that combines hard-coded due or occurrence dates with
`new Date()`, operation timestamps, or timezone-aware materialization must pin
the clock and choose a timestamp whose expected horizon is explicit. See
`src/renderer/src/remoteTodoApi.test.ts` for the protocol-6 round-trip case.

## Review Checklist

* Does the renderer depend only on shared contracts and preload APIs?
* Are IPC errors surfaced to the user?
* Does the UI work for no lists, no active list, and no visible todos?
* Do icon-only buttons have labels?
* Are optional `TodoApi` methods invoked through their owning API object instead
  of being detached into standalone function variables? Remote API methods rely
  on their class instance `this` binding.

## Scenario: Windows Executable Icon Packaging

### Scope / Trigger

Use this contract when changing the Windows app icon or portable build settings.

### Contracts

* `src/renderer/public/icon.svg` is the matching scalable PWA mark.
* `build/icon.png` is the 512px Windows master with transparent corners.
* `npm run icons:generate` validates the PNG and writes `build/icon.ico` with
  16, 24, 32, 48, 64, 128, and 256px PNG-compressed layers.
* `build.win.icon` points to `build/icon.ico` so portable targets use the mark.
* Keep `build.win.signAndEditExecutable` disabled. The Windows-only
  `scripts/after-pack.cjs` hook applies the icon to the unpacked app with the
  `rcedit.exe` already installed through Electron Builder's dependency tree.
* A signed release uses `scripts/build-windows-signed.ps1` after Electron
  Builder has produced the final portable executable. Do not sign before the
  `afterPack` icon mutation and do not enable `signAndEditExecutable` for this
  external signing workflow.
* Keep locale trimming, normal compression, and `portable.useZip` unchanged so
  icon work does not regress the existing portable startup optimization.
* Release artifacts stay under ignored `release/`; source PNG/ICO assets and
  generation hooks are versioned.

### Validation Matrix

| Check | Expected result |
|-------|-----------------|
| Run `npm run icons:generate` | Transparent 512px PNG validates and seven ICO sizes are reported |
| Build `electron-builder --dir` | `afterPack` exits successfully without downloading `winCodeSign` |
| Extract the unpacked EXE icon | The custom checklist mark is returned |
| Build and inspect the portable EXE | The outer executable also exposes the custom mark |
| Run `npm run dist:signed` | Final EXE is timestamped and Authenticode status is `Valid` for the trusted current user |
| Launch with isolated user data | Window opens and warm startup remains near the prior baseline |

### Good / Bad Cases

Good: use the tracked master PNG, generated multi-size ICO, and local `rcedit`
hook so Explorer and taskbar icons remain crisp without network-dependent tools.

Bad: enable `signAndEditExecutable` solely for the icon, rely on Electron's
default icon, or ship a single low-resolution ICO frame.

### Tests Required

* Parse the ICO directory and assert all seven configured sizes.
* Extract the associated icon from both unpacked and portable EXEs.
* Launch the portable artifact with an isolated `--user-data-dir` and record
  cold and warm window-visible timing.

## Scenario: Multi-Weekday Recurrence Release

### Required Verification

* Run lint, typecheck, the complete test suite, and the production build.
* Use only an isolated protocol-6 server and synthetic lists for UI QA. Verify
  single-active Wednesday/Friday materialization, overdue blocking, delete-this
  advancement, stop-series, and persistence after refresh.
* At 390px, assert no document overflow and seven weekday controls measuring at
  least 42 by 42px. Capture desktop and mobile screenshots.
* Verify Android creates one weekly notification per selected weekday, falls
  back to one-off notifications around skipped dates, and removes those
  one-offs when the repeating schedule resumes.
* Inspect Windows and Android artifact versions, signatures, sizes, and SHA-256
  hashes. Smoke-launch the portable executable with isolated user data.
* Before VPS deployment, copy the production snapshot and adjacent `backups/`
  directory without reading their contents. After restart, query only `/health`
  and `/api/capabilities` and require protocol 6 plus
  `multiWeekdayRecurrence: true`.
