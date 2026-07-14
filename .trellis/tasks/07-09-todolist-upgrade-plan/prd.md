# brainstorm: TodoList upgrade plan

## Goal

Upgrade MarkdownTodoList with date-aware todo records, date-based AI review, nested subtasks, and a reliability fix for sync failures caused by rapid deletion.

## What I already know

* User wants todo items to record dates.
* User wants AI review/retrospective by date.
* User wants subtasks under todos.
* User wants to fix a bug where rapid deletion can cause sync failure.
* Existing app stores local todo lists as Markdown files and exposes the same `TodoApi` shape for desktop IPC and remote/mobile sync.
* Current `TodoItem` shape is flat: `id`, `priority`, `text`, `completed`, optional `updatedAt`, optional `version`.
* Current Markdown format is priority-heading based (`# P0`, `# P1`, `# P2`) with flat `- [ ]` task items.
* Remote sync applies optimistic local operations first, then posts pending operations to the server.
* Server-side `TodoStore.applyOperations` currently applies a whole batch atomically through `applySyncOperations`; a missing todo during `deleteTodo` throws and can reject the whole pending batch.
* Implemented first sync reliability fix: remote duplicate `deleteTodo` is tolerated as an idempotent retry, and the remote client continues flushing operations queued during an active flush.
* Implemented todo date metadata foundation: `createdAt`, `dueDate`, and `completedAt` are part of shared contracts and round-trip through Markdown, local files, remote sync, import/export, edit, delete, reorder, and completion flows.

## Assumptions (temporary)

* Date records should support date-based filtering, review, and future analytics.
* AI review should reuse existing todo data rather than require a separate journal format.
* Subtasks should remain compatible with markdown storage and sync.
* Sync deletion reliability should be prioritized before large data model changes.

## Open Questions

* Resolved: MVP supports created, due, and completed dates.
* Resolved: review always provides local aggregation and optionally calls an
  OpenAI-compatible provider configured by the user.

## Requirements (evolving)

* Add date metadata for todo records.
* Add date-based AI review.
* Support subtasks.
* Fix rapid-delete sync failures.
* Preserve Markdown import/export compatibility where possible.
* Keep desktop and mobile/remote behavior aligned.

## Acceptance Criteria (evolving)

* [x] Todos can retain date information through add, edit, import/export, sync, and undo flows.
* [x] AI review can summarize todos for a selected date or date range.
* [x] A todo can contain child todo items that persist correctly.
* [x] Rapid deletion no longer leaves local and remote sync in a broken state.
* [x] Existing undo continues to restore todos after data model changes.
* [x] Existing lint, typecheck, tests, and builds pass.

## Definition of Done (team quality bar)

* Tests added/updated where appropriate.
* Lint, typecheck, tests, and build pass.
* Sync edge cases and rollback behavior are considered.
* Specs/notes updated if storage or cross-layer contracts change.

## Out of Scope (explicit)

* Calendar UI, recurring todos, and natural-language scheduling are not included unless selected for MVP.
* Multi-user collaboration is not included.

## Technical Notes

* Initial PRD seeded from user request on 2026-07-09.
* Relevant files inspected:
  * `src/shared/todoTypes.ts`: shared cross-layer data contracts and sync operation payloads.
  * `src/shared/markdownFormat.ts`: shared Markdown parser/renderer for sync import/export.
  * `src/main/markdownTodo.ts`: desktop Markdown file mutation helpers.
  * `src/main/todoService.ts`: desktop persistence API behind IPC.
  * `src/shared/syncModel.ts`: remote sync model and operation reducer.
  * `src/server/store.ts`: sync server batch operation persistence.
  * `src/server/index.ts`: remote API endpoints.
  * `src/renderer/src/remoteTodoApi.ts`: mobile/remote client sync queue.
  * `src/renderer/src/App.tsx`: UI flows for add/toggle/edit/delete/reorder/undo.

## Research Notes

### Constraints from current project

* This is a cross-layer change: shared types, Markdown parsing/rendering, desktop persistence, remote sync model, server persistence, and renderer UI must agree on the same todo shape.
* Date metadata and subtasks need a Markdown representation that round-trips cleanly.
* AI review should be separated from core todo persistence so the data model can ship before the AI provider/API choice is finalized.
* Rapid-delete sync reliability should be fixed first because it protects all later model changes from getting stuck in pending operations.

### Feasible approaches here

**Approach A: Markdown-compatible metadata and nested tasks (Recommended)**

* How it works: keep Markdown as the source format, extend parser/renderer to support task metadata tokens and indented child tasks.
* Pros: preserves the app's identity, import/export remains inspectable, works with existing local files.
* Cons: parser complexity increases and migration/round-trip tests become important.

**Approach B: JSON-backed todo model with Markdown export only**

* How it works: store canonical todos as structured JSON and render Markdown for export/sharing.
* Pros: easiest for dates, subtasks, AI analytics, and future fields.
* Cons: breaks the current "real Markdown file is the backing store" premise and is a larger migration.

**Approach C: Hybrid sidecar metadata**

* How it works: keep Markdown for visible task text and store dates/subtasks/AI metadata in sidecar JSON.
* Pros: avoids overloading Markdown syntax.
* Cons: more sync surfaces, easier to lose metadata when users edit files outside the app.

## Suggested Implementation Plan

* PR1: Fix rapid-delete sync failure with regression tests. (Done)
* PR2: Add todo date metadata contracts and Markdown round-trip support. (Done)
* PR3: Add date UI and date-based filtering/grouping primitives. (Done)
* PR4: Add nested subtask model, parser/renderer support, and UI controls. (Done)
* PR5: Add date-based review data aggregation without AI provider coupling. (Done)
* PR6: Add AI review integration behind a provider boundary and settings UI. (Done)

## Implementation Notes

### PR1: Rapid-delete sync reliability

* Added `tolerateMissingDelete` sync model option so server-side sync batches can accept duplicate `deleteTodo` operations as idempotent retries without changing normal strict client behavior.
* Updated `TodoStore.applyOperations` to use the tolerant server mode.
* Updated `RemoteTodoApi.flushPendingOperations` to continue draining pending operations added while a flush is already in progress.
* Reapplies remaining pending operations over the accepted server snapshot so local optimistic state stays visible until those operations are confirmed.
* Added regression coverage in `src/server/store.test.ts` and `src/renderer/src/remoteTodoApi.test.ts`.
* Verified with lint, typecheck, tests, and build.

### PR2: Todo date metadata foundation

* Added optional `createdAt`, `dueDate`, and `completedAt` fields to shared todo contracts.
* Added Markdown metadata comments in the form `<!-- todo-meta: {...} -->` immediately after the todo block.
* Local app add flow now records `createdAt`; completion records `completedAt`; restoring a todo clears `completedAt` while keeping other date metadata.
* Remote sync add/toggle operations now apply the same date semantics.
* Markdown import/export preserves business date metadata while excluding sync-only `updatedAt` and `version`.
* Edit, delete, and reorder file operations preserve or remove metadata with the owning todo block.
* Added regression coverage in `src/shared/markdownFormat.test.ts`, `src/main/markdownTodo.test.ts`, and `src/shared/syncModel.test.ts`.
* Verified with lint, typecheck, tests, and build.

### PR3-PR6: Date UI, subtasks, and review

* Added due-date inputs for create and edit flows plus creation-date filters for
  `all`, `today`, `this week`, `this month`, and a custom calendar date range. Creation
  dates do not imply due dates.
* Todo rows display created, due, or completed timestamps and overdue state.
* Added `parentId` to shared todo and sync contracts. Two-space indented Markdown
  tasks round-trip as child todos; parent deletion cascades to descendants.
* Added inline child creation, child progress, and same-parent reorder rules.
* Added date-range aggregation and a deterministic local review that remains
  available without an AI provider.
* Added an OpenAI-compatible provider boundary and settings UI. Endpoint/model
  are persisted; API keys remain in memory for the current run only.
* Users can edit and permanently store the review prompt. Successful AI reviews
  are automatically persisted with their prompt snapshot in Markdown, survive
  remote sync/import/export/undo, and appear in a selectable history list.
* Verified desktop and 390px mobile layouts through the built Electron renderer;
  fixed long-path and subtask-form horizontal overflow found during preview.
* Added date review, AI provider, Markdown hierarchy, local file, and remote sync
  regression tests.

## Release

### v0.2.0 - 2026-07-14

* Passed lint, all TypeScript projects, 45 Vitest tests, and production build.
* Verified a real `gpt-5.5` review through the application, automatic Markdown
  persistence, history recovery after reload, and custom prompt recovery.
* Verified the Windows portable executable launches successfully.
* Produced matching Windows portable and VPS server release artifacts.
