# Polish Windows Executable Icon

## Goal

Replace the default Electron executable icon with a polished Markdown TodoList
brand mark that remains recognizable in Windows Explorer and the taskbar.

## Requirements

- Preserve the existing deep blue, teal, warm yellow, and white brand palette.
- Simplify the current busy checklist/cloud composition for small icon sizes.
- Keep matching editable SVG and 512px PNG sources and generate a reproducible ICO.
- Include 16, 24, 32, 48, 64, 128, and 256 pixel images in the Windows ICO.
- Configure Electron Builder to embed the icon in unpacked and portable EXEs.
- Keep the existing portable startup optimizations and single-file artifact.
- Preserve all uncommitted todo-edit work already in the working tree.

## Acceptance Criteria

- [x] The source SVG is crisp, text-free, and uses transparent outer corners.
- [x] The generated PNG has alpha and is visually correct at 512px.
- [x] The generated ICO contains all required Windows sizes.
- [x] `win-unpacked/Markdown TodoList.exe` exposes the custom associated icon.
- [x] The portable `Markdown TodoList 0.5.1.exe` builds and launches successfully.
- [x] Portable startup remains close to the existing approximately three-second baseline.
- [x] Lint, typecheck, tests, and build pass.

## Technical Notes

- Keep `win.signAndEditExecutable` disabled so packaging does not require a
  global `winCodeSign` cache. The Windows-only `afterPack` hook uses the
  `rcedit.exe` already bundled under Electron Builder's dependency tree.
- Keep `win.compression = "normal"`, locale trimming, and `portable.useZip = true`.
- Use Electron's non-windowed `nativeImage` decoder to validate the 512px PNG,
  downsample each required size, and package PNG-compressed ICO layers.
