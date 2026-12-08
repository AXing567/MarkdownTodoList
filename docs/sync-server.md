# Sync Server Deployment

This server provides the private sync API for Markdown TodoList and can
optionally serve the renderer as a PWA. It is designed for a small VPS and uses
a local JSON data file by default. The current production deployment exposes
only the API and WebSocket routes; its public `/todo` page remains disabled.

## Build

```bash
npm install
npm run build:pwa
```

The build creates:

* `out/renderer/` for the PWA static files
* `out/server/` for the Node sync server

The server build clears its previous output and excludes test files, preventing
stale compiled tests from entering a deployment package.

Before packaging or deploying, run the isolated reliability check:

```bash
npm run verify:sync-server
```

It starts the built server on a random loopback port with a temporary data path
and synthetic key, then verifies response-loss replay across a restart. It never
uses the configured production URL, key, or data file.

## Environment

Set these variables before starting the server:

```bash
TODO_ACCESS_KEY=change-this-long-random-secret
TODO_PORT=43158
TODO_HOST=0.0.0.0
TODO_DATA_PATH=/opt/markdown-todolist/data/sync-server.json
TODO_STATIC_DIR=/opt/markdown-todolist/out/renderer
TODO_DAILY_BACKUP_RETENTION=14
TODO_WRITE_BACKUP_RETENTION=10
TODO_RESTORE_BACKUP_RETENTION=3
```

`TODO_ACCESS_KEY` is required. Desktop and mobile clients use this value as the
access key when connecting.

Use a port that does not conflict with existing services on the VPS. The default
port is `43158`.

The three retention variables independently bound daily, pre-write, and
pre-restore backups. Their defaults keep at most 27 files: 14 daily, 10
pre-write, and 3 pre-restore. Backup JSON files are stored in a `backups/`
directory beside `TODO_DATA_PATH`.

## Start

```bash
node out/server/server/index.js
```

For a long-running VPS process, run it behind your existing process manager
such as `systemd`, `pm2`, or a container runtime. Put HTTPS and domain routing in
your reverse proxy if you already use one.

## API

* `GET /health` does not require authentication and reports the protocol version.
* `GET /api/capabilities` reports protocol 10 and the `nestedTodos`, `backups`,
  `recurringTodos`, `dueDateReminders`, `crossPriorityMoves`, and
  `multiWeekdayRecurrence`, `ruleBasedReviews`, `listRename`, and
  `automaticRecurrenceDeadlines`, and `codexTaskWorkflow` feature flags.
* `GET /api/snapshot` requires `Authorization: Bearer <TODO_ACCESS_KEY>`.
* `POST /api/operations` requires the same authorization header.
  Each operation ID is a durable idempotency key. The server persists an
  operation fingerprint with the snapshot; retrying the same ID and payload is
  acknowledged without applying it twice. Reusing an ID for different content
  returns `IDEMPOTENCY_CONFLICT` with HTTP 409.
  Protocol 5 accepts an atomic `moveTodo` payload with `listId`, `todoId`,
  `targetPriority`, and optional `targetTodoId` for root-family moves.
  Protocol 6 preserves multi-weekday `weekdays` and `skippedDates` rules,
  `recurrenceSeries` (`id`, `anchorDate`, and `occurrenceDate`), and deterministic
  occurrence `recurrenceKey` values. Clients reject an older server before
  queueing these fields.
  Protocol 7 accepts a system-level `saveRuleReview` operation. Its payload is
  one stable `rule:daily:YYYY-MM-DD` record containing deterministic text,
  structured statistics, a rule version, and a generated timestamp. Clients
  require a confirmed `ruleBasedReviews` capability before queueing this
  operation, so protocol-6 servers cannot silently discard review history.
  Protocol 10 accepts `saveCodexProject` and `transitionCodexTask`. Codex task
  transitions carry an expected workflow revision and a stable idempotency key,
  while active claims also carry a renewable lease. Clients require confirmed
  `codexTaskWorkflow` support before queueing either operation.
  Protocol 8 adds stable TodoList display-name renaming. Protocol 9 preserves
  recurrence `dayOfMonth` and independent `dueTime` fields so recurring
  deadlines can be derived without a manually selected date and without tying
  deadline time to notification delivery.
* `GET /api/backups` lists backup summaries.
* `GET /api/backup-policy` reports the effective per-reason retention limits.
* `GET /api/backups/:backupId` downloads one complete backup record.
* `POST /api/backups/:backupId/restore` creates a safety backup, restores the
  selected snapshot with a newer version, and notifies connected clients.
* `GET /api/lists/:listId/markdown` exports one list as Markdown.
* `GET /ws?token=<TODO_ACCESS_KEY>` opens the real-time sync channel. The server
  sends a protocol ping every 30 seconds and terminates a connection that misses
  the next pong window.

If a reverse proxy sits in front of the service, preserve WebSocket `Upgrade`
and `Connection` headers and configure its idle timeout above 60 seconds. The
heartbeat keeps healthy background clients active and removes half-open sockets.

## Client Setup

Open the Android or desktop app, then enter:

* Server URL: the public URL of this service
* Access key: `TODO_ACCESS_KEY`

The client stores this information locally and reuses it on future launches.
Reminder rules and the nearest current/future series occurrence for each
selected weekday are synchronized by the server, while Android schedules the
actual system notifications locally for each selected weekday or occurrence.
The VPS does not send reminder pushes.

If the app is published behind a reverse proxy subpath, enter that subpath as
the server URL, for example:

```text
http://your-vps-ip/todo
```

The client will derive API and WebSocket URLs from that base path.

## Client Reliability

Remote requests time out after 15 seconds. A disconnected client keeps pending
operations in local storage and retries the original operation IDs, so a lost
response cannot create a second todo. Reconnection uses bounded exponential
backoff; returning online or bringing the app to the foreground starts an
immediate recovery.

Recovery always refreshes capabilities, downloads the latest snapshot, reapplies
pending local operations for display, and then drains the pending queue. Keep
the client clock reasonably accurate because timestamps and recurrence dates
remain user-facing data, although idempotency itself depends on operation IDs.

## Local Client Mirror

Desktop and Android clients keep a credential-free mirror of the latest remote
snapshot and pending operation queue. It is updated after sync-state changes and
force-refreshed every 24 hours while the client remains active. This mirror is a
device-local fallback for server or network outages; it does not replace server
backups.

Desktop files:

```text
Documents/Markdown TodoList Backup/latest.json
Documents/Markdown TodoList Backup/previous.json
```

Android stores the same two files in the app-private `Directory.Data` area.
Each file has a canonical SHA-256 checksum and contains no server URL access key,
AI API key, password, secret, or token. The client reads latest first, falls back
to previous when needed, and refuses to let an older or unsafe empty state
overwrite a newer valid mirror. Mirror I/O failures appear in sync diagnostics
without clearing pending operations or blocking normal synchronization.

## Backup Behavior

The server creates a backup before every non-empty operation batch and ensures
one daily backup on startup and every hour thereafter. Retention is enforced at
startup and after each new backup. A restore is rejected by the client while
unsynchronized local operations are pending. Keep the backup directory together
with the data file when moving or restoring a deployment.

The main store file contains both the snapshot and durable operation receipts.
The snapshot contains list documents plus system-level rule-review history.
It is replaced through a same-directory temporary file and rename, so deployment
migrations must preserve the complete data file rather than extracting only its
snapshot field. Restore intentionally clears old receipts after creating its
pre-restore safety backup.
