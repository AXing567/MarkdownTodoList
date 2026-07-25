# Brainstorm: Background Connection Reliability And Subtask Shortcuts

## Goal

Keep desktop and mobile clients reliably synchronized while the app remains
open or minimized for long periods, prevent retry-related duplicate todo
creation, and revise child-todo keyboard behavior for faster continuous entry.

## What I Already Know

- The app is commonly left running in the background with its window minimized.
- The client appears offline often enough to disrupt normal use.
- Unstable connections have occasionally resulted in duplicate new todos.
- Child-todo `Ctrl/Cmd+Enter` should create the current child and immediately
  focus a cleared input for the next child.
- Child-todo `Shift+Enter` should insert a newline instead of submitting.
- The existing project has a remote operation queue, WebSocket change events,
  configurable device-local shortcuts, and duplicate todo-ID recovery logic.

## Assumptions (Temporary)

- Normal Enter continues to submit and close the child-todo form.
- The shortcut behavior should remain configurable, but defaults and labels
  will change to match the new interaction.
- Production data must not be used for destructive connection testing.

## Open Questions

- None.

## Requirements (Evolving)

- Reconnect automatically after background timer throttling, sleep/wake,
  network changes, server restarts, and short outages.
- Preserve pending operations across reconnects and apply them exactly once
  from the user's perspective.
- Make server-side operation handling idempotent so response loss and retries do
  not duplicate todo creation.
- Change child-todo keyboard defaults as described by the user.
- Keep desktop and mobile behavior consistent where the platform supports an
  external keyboard.
- Keep plain Enter as child-todo submit-and-close.
- Clear a root-todo draft as soon as its operation is durably queued locally;
  network delivery continues in the background.
- Prevent repeated root-todo submissions while the same draft is being queued.
- Migrate stored shortcut settings so old defaults do not preserve the previous
  Shift+Enter submit behavior.

## Acceptance Criteria (Evolving)

- [ ] A minimized client recovers synchronization without a restart or manual
      refresh after the connection becomes available.
- [ ] Replaying an acknowledged or response-lost add operation creates one todo.
- [ ] Pending edits survive temporary disconnection and flush in order.
- [ ] Child `Ctrl/Cmd+Enter` creates once, clears, stays open, and restores focus.
- [ ] Child `Shift+Enter` inserts a newline and sends no request.
- [ ] Plain Enter creates once and closes the child form.
- [ ] The sync status distinguishes connected, reconnecting, offline with
      pending work, and recovered states without noisy transient alerts.

## Definition Of Done

- Tests cover reconnection, heartbeat, retry idempotency, and shortcut behavior.
- Lint, typecheck, full tests, desktop build, and Android build pass.
- Connection and shortcut contracts are captured in `.trellis/spec/`.
- VPS rollout is isolated from production-data mutation during QA.

## Out Of Scope (Explicit)

- Multi-user collaboration or conflict-resolution UI.
- Silent cleanup of existing production duplicate records.
- Replacing the current HTTP/WebSocket protocol with a third-party sync service.

## Technical Notes

- Inspect `src/renderer/src/remoteTodoApi.ts`, `src/server/index.ts`,
  `src/shared/syncModel.ts`, `src/renderer/src/subtaskCreate.ts`,
  `src/renderer/src/shortcuts.ts`, and their tests before choosing the design.

## Research Notes

### Current Connection Behavior

- `RemoteTodoApi` treats WebSocket `close` as the only authoritative disconnect
  signal and retries after a fixed 2.5 seconds.
- There is no WebSocket heartbeat, HTTP timeout, `online`/`offline` handling,
  visibility recovery, or sleep/wake recovery.
- A stale non-null socket blocks `connect()`, so a half-open connection can look
  connected indefinitely.
- Pending operations are persisted and replayed, but `flushPendingOperations`
  can remain blocked by a fetch with no timeout.
- The server sends only snapshot/change versions and has no ping/pong liveness
  sweep or dead-connection termination.

### Duplicate Creation Failure Mode

- A user add is optimistically applied and persisted before network delivery.
- The UI currently waits for the flush path before clearing a root draft, and
  root add has no synchronous per-priority submit lock.
- A delayed response can therefore leave the same draft visible long enough for
  another click/shortcut to create a second operation with a new todo ID.
- Workspace version 0.7.3 makes `addTodo` idempotent by todo ID, but the VPS was
  intentionally not upgraded during the previous read-only investigation.
- The server does not yet keep a durable operation receipt ledger, so transport
  retries are not protocol-level exactly-once.

### Shortcut Constraints

- The child editor is currently a single-line input; Shift+Enter cannot create
  a newline until it becomes a textarea.
- The current persisted v1 defaults map Ctrl/Cmd+Enter to close and Shift+Enter
  to continue. A versioned migration is required.
- Root and child contexts need separate shortcut semantics even if both default
  to Ctrl/Cmd+Enter.

## Technical Approach

### Server Reliability

- Add a 30-second WebSocket protocol ping/pong sweep. Browsers respond at the
  protocol layer even while renderer timers are throttled. Terminate connections
  that miss the configured liveness window so clients receive a real close.
- Persist a bounded operation receipt ledger beside the snapshot. The same
  operation ID and payload fingerprint is acknowledged without reapplying; a
  reused ID with a different payload returns an idempotency conflict.
- Keep todo-ID business idempotency as a second guard.
- Document proxy Upgrade headers and idle timeouts longer than the heartbeat
  window.

### Client Recovery

- Introduce explicit connection phases: connecting, connected, reconnecting,
  offline, and disposed.
- Add HTTP timeouts so a blocked flush releases its lock while keeping queued
  operations durable.
- Use capped exponential reconnect backoff with jitter; reset it after a healthy
  connection.
- On browser `online`, visible/focus recovery, and Electron resume, invalidate a
  stale socket and immediately run one serialized recovery flow: reconnect,
  refresh snapshot, then flush pending operations.
- Keep mutations offline-first: once an operation is locally applied and stored,
  return the local document immediately and flush in the background.
- Add a synchronous root-draft lock so click and keyboard submission cannot
  enqueue the same visible draft twice.

### Child Todo Interaction

- Replace the child input with an autosizing textarea.
- Plain Enter submits and closes, Ctrl/Cmd+Enter submits in continue mode, and
  Shift+Enter inserts a native newline without an API call.
- Separate root-submit and child-submit shortcut actions by context. Migrate v1
  stored defaults to v2 so the new behavior applies without a manual reset.
- Continue mode keeps the existing in-flight lock, clears the successful draft,
  and restores focus on the next animation frame.

## Implementation Plan

1. Server safety: heartbeat, dead-socket cleanup, durable operation receipts,
   idempotency conflict handling, and response-loss tests.
2. Client transport: request timeout, connection state machine, backoff, online/
   visibility/resume recovery, serialized refresh/flush, and WebSocket tests.
3. Mutation UX: offline-first return, root per-priority submit lock, pending
   status wording, and duplicate-submit regression tests.
4. Child editing: textarea, Enter/Ctrl+Enter/Shift+Enter behavior, shortcut v2
   migration, settings labels, focus tests, and responsive layout checks.
5. Rollout: synthetic isolated-server soak tests, sleep/wake and network-cut
   desktop tests, Android background/external-keyboard checks, server backup,
   server-first deployment, then client packaging.

## Decision (ADR-lite)

**Context**: Long-idle connections can become half-open, and an HTTP response
can be lost after the server commits a mutation.

**Decision**: Use at-least-once transport with durable idempotency, explicit
connection recovery, and immediate local queue acknowledgement.

**Consequences**: The app remains usable offline and retries safely. The server
store gains a durable receipt ledger and requires a server-first rollout, but no
third-party synchronization service or multi-user conflict system is introduced.
