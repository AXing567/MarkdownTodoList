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

## Environment

Set these variables before starting the server:

```bash
TODO_ACCESS_KEY=change-this-long-random-secret
TODO_PORT=43158
TODO_HOST=0.0.0.0
TODO_DATA_PATH=/opt/markdown-todolist/data/sync-server.json
TODO_STATIC_DIR=/opt/markdown-todolist/out/renderer
TODO_BACKUP_RETENTION=30
```

`TODO_ACCESS_KEY` is required. Desktop and mobile clients use this value as the
access key when connecting.

Use a port that does not conflict with existing services on the VPS. The default
port is `43158`.

`TODO_BACKUP_RETENTION` keeps that many daily backups and that many safety
backups. Backup JSON files are stored in a `backups/` directory beside
`TODO_DATA_PATH`.

## Start

```bash
node out/server/server/index.js
```

For a long-running VPS process, run it behind your existing process manager
such as `systemd`, `pm2`, or a container runtime. Put HTTPS and domain routing in
your reverse proxy if you already use one.

## API

* `GET /health` does not require authentication and reports the protocol version.
* `GET /api/capabilities` reports protocol 4 and the `nestedTodos`, `backups`,
  `recurringTodos`, and `dueDateReminders` feature flags.
* `GET /api/snapshot` requires `Authorization: Bearer <TODO_ACCESS_KEY>`.
* `POST /api/operations` requires the same authorization header.
* `GET /api/backups` lists backup summaries.
* `GET /api/backups/:backupId` downloads one complete backup record.
* `POST /api/backups/:backupId/restore` creates a safety backup, restores the
  selected snapshot with a newer version, and notifies connected clients.
* `GET /api/lists/:listId/markdown` exports one list as Markdown.
* `GET /ws?token=<TODO_ACCESS_KEY>` opens the real-time sync channel.

## Client Setup

Open the Android or desktop app, then enter:

* Server URL: the public URL of this service
* Access key: `TODO_ACCESS_KEY`

The client stores this information locally and reuses it on future launches.
Reminder rules are synchronized by the server, while Android schedules the
actual system notifications locally. The VPS does not send reminder pushes.

If the app is published behind a reverse proxy subpath, enter that subpath as
the server URL, for example:

```text
http://your-vps-ip/todo
```

The client will derive API and WebSocket URLs from that base path.

## Backup Behavior

The server creates a backup before every non-empty operation batch and ensures
one daily backup on startup and every hour thereafter. A restore is rejected by
the client while unsynchronized local operations are pending. Keep the backup
directory together with the data file when moving or restoring a deployment.
