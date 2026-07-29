# Refresh Bilingual README

## Goal

Replace the obsolete project README with accurate, user-first Chinese and
English documentation for Markdown TodoList 0.8.0.

## Requirements

- Keep `README.md` as the default Chinese document.
- Add `README.en.md` with matching English content.
- Add a language switch at the top of both documents.
- Link ordinary users to the latest GitHub Release for Windows and Android.
- Explain local Markdown mode and private sync mode without conflating their
  sources of truth.
- Cover the currently released desktop, Android, recurrence, reminder, review,
  offline recovery, mirror, and backup features without overstating support.
- Keep private hostnames, addresses, credentials, paths, data counts, and
  co-hosted service topology out of public documentation.
- Keep detailed server operations in `docs/sync-server.md` and link to it.
- Add versioned public screenshots only when they use synthetic data and
  represent the current application.
- Document current limitations: unsigned Windows portable executable, Android
  debug APK, Android-only system notifications, and no public PWA endpoint.

## Acceptance Criteria

- [x] Chinese and English READMEs have equivalent structure and facts.
- [x] Both documents link to one another and to the latest GitHub Release.
- [x] User installation information appears before development commands.
- [x] Local and sync data ownership are explained accurately.
- [x] No real production infrastructure or credential is present.
- [x] Every command exists in `package.json` and matches current build behavior.
- [x] All Markdown links and referenced image paths resolve.
- [x] `git diff --check` passes.

## Technical Notes

- Prefer concise product documentation over exhaustive API documentation.
- Store README images under `docs/images/` rather than linking into Trellis task
  archives.
- Do not add a license claim while the repository has no `LICENSE` file.
