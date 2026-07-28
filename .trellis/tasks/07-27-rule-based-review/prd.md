# System-wide Rule-based Daily Review

## Goal

Add a deterministic, non-AI daily review that aggregates every TodoList,
persists one historical snapshot per local calendar day, and remains available
across desktop, Android, offline recovery, server backups, and future rule
changes.

## Requirements

- Add a distinct Data Review view beside the existing AI review experience.
- Default to today and allow selecting another local calendar date.
- Aggregate all registered/remote TodoLists, deduplicating todos by list ID and
  todo ID.
- Report completed, root/child completed, created, due, overdue, open,
  on-time/late completed, and completed counts by P0/P1/P2.
- Count root and child completions in the total while showing the breakdown.
- Exclude completed legacy todos without a valid `completedAt` from daily
  completion totals and expose their count as a data-quality note.
- Generate deterministic Chinese summary text without an AI request.
- Preview automatically; persist only after an explicit Save/Update action.
- Use one stable record per day. Saving the same date updates that record.
- Persist structured statistics, rendered content, rule version, generated
  timestamp, and selected date so history does not change after todo edits or
  deletion.
- Keep rule reviews system-level rather than attaching them to an arbitrary
  TodoList.
- Preserve existing list-level AI reviews and treat legacy review records as AI
  reviews during normalization.
- Support offline save and later sync without duplicate reviews.
- Include system reviews in remote snapshots, local mirrors, Markdown-independent
  local desktop storage, and server backups.
- Keep AI API keys device-memory-only. Existing AI settings behavior remains
  unchanged in this task.

## Acceptance Criteria

- [x] Desktop and Android display the same aggregate for the same snapshot/date.
- [x] Data Review and AI Review are visually and semantically distinct.
- [x] Today is selected by default; another date can be selected.
- [x] Preview reads data only and does not create a history record.
- [x] Save creates `rule:daily:<YYYY-MM-DD>` and Update replaces that record.
- [x] Saved history survives restart, offline recovery, server sync, and backup
      round trips.
- [x] A disconnected remote client can save one pending operation and reconcile
      it after reconnect without duplicates.
- [x] Protocol/capability negotiation rejects system-review writes against an
      older server before silently losing fields.
- [x] Legacy snapshots without system reviews normalize to an empty collection.
- [x] Legacy Markdown AI review metadata without `kind` remains readable.
- [x] Empty lists, child todos, invalid timestamps, old completed todos, due
      dates, late completions, and reversed/other dates have regression tests.
- [x] Lint, typecheck, full tests, production build, and isolated sync-server
      verification pass.

## Technical Notes

- Add protocol 7 capability `ruleBasedReviews` before clients send a new
  `saveRuleReview` operation.
- Extend `SyncServerSnapshot` with a normalized `ruleReviews` collection.
- Use a versioned `RuleReviewRecord` with structured statistics and stable IDs.
- Add dedicated desktop storage under Electron `userData/data/` using serialized
  writes and temporary-file atomic replacement; do not place a system-wide
  review into one TodoList Markdown file.
- Reuse the existing operation queue, idempotency receipts, mirror envelope,
  backup snapshots, and WebSocket version notifications.
- Update backend/frontend code-specs with signatures, validation/error matrix,
  Good/Base/Bad cases, and required assertion points before completion.
