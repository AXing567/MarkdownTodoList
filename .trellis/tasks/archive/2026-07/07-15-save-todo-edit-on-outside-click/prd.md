# Save Todo Edits On Outside Click

## Goal

Persist changes to an existing todo when the user clicks outside its edit form,
without requiring the explicit save button.

## Requirements

- Keep the existing save button and `Ctrl+Enter` save behavior.
- Save the current edit when a pointer press occurs outside the complete edit form.
- Treat the text, due date, recurrence, reminder, save, and cancel controls as inside the form.
- Reuse the existing validation, persistence, reminder delivery, and status paths.
- Prevent repeated outside clicks from submitting the same todo edit more than once.
- Do not let a completed save close a newer todo editor or replace a newly selected list.
- Keep `Escape` and the cancel button as non-saving cancellation paths.

## Acceptance Criteria

- [x] Editing text and clicking blank workspace saves the trimmed text.
- [x] Editing metadata and clicking elsewhere saves through the existing update request.
- [x] Clicking any control inside the edit form does not auto-save.
- [x] Empty text or invalid reminder/recurrence data stays in edit mode and shows an error.
- [x] A delayed save cannot close a different todo editor or replace another active list.
- [x] Rapid outside clicks do not issue duplicate updates for the same todo.
- [x] Existing explicit save and cancel controls still behave as before.
- [x] Lint, typecheck, tests, and build pass.

## Technical Notes

- Implement the interaction in the renderer only; no persistence contract changes are required.
- Use a container ref plus a document-level pointer listener so non-focusable outside targets work.
- Keep DOM target classification in a small testable helper because the Vitest suite runs without a browser DOM.
