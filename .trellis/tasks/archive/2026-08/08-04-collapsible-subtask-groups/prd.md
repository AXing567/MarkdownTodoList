# Collapsible Subtask Groups

## Goal

Let the user collapse every subtask group for a quiet overview, then expand only
the parent task currently being worked on.

## Requirements

- Keep the existing fully expanded presentation as the default.
- Add one current-list action that collapses all subtask groups; when none are
  open, the same action expands all groups.
- Give every root todo with children a persistent progress/disclosure control.
- Allow each parent group to be expanded or collapsed independently.
- Automatically expand a parent when opening its child creation form.
- Search must reveal matching children and required ancestors regardless of the
  saved collapse state.
- Hidden descendants must remain part of family drag, completion, deletion,
  synchronization, and Markdown persistence.
- Persist view preferences per TodoList in validated device-local storage only.
- Preserve the existing completed-child visibility control inside expanded groups.
- Support desktop and mobile without horizontal overflow or undersized controls.

## Acceptance Criteria

- [ ] Collapse all hides descendants across P0, P1, and P2 while roots remain visible.
- [ ] Expanding one parent reveals only that complete descendant family.
- [ ] Parent progress remains visible while its descendants are collapsed.
- [ ] Adding a child expands the target group and keeps the input workflow intact.
- [ ] Search reveals matching hidden children and navigates to them.
- [ ] Root-family drag still includes hidden descendants.
- [ ] Per-list expansion state survives restart and never enters todo data or sync.
- [ ] Desktop and 390px mobile layouts remain usable.
- [ ] Lint, typecheck, tests, build, and isolated UI verification pass.
