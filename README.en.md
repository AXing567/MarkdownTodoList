<div align="center">
  <img src="build/icon.png" width="96" alt="Markdown TodoList icon">
  <h1>Markdown TodoList</h1>
  <p>A personal todo app with local Markdown storage and private multi-device sync.</p>
  <p>
    <a href="README.md">简体中文</a> |
    <strong>English</strong>
  </p>
  <p>
    <a href="https://github.com/AXing567/MarkdownTodoList/releases/latest"><img src="https://img.shields.io/github/v/release/AXing567/MarkdownTodoList?label=release" alt="Latest release"></a>
    <img src="https://img.shields.io/badge/Windows-portable-2563eb" alt="Windows portable">
    <img src="https://img.shields.io/badge/Android-7.0%2B-15803d" alt="Android 7.0 or later">
    <img src="https://img.shields.io/badge/TypeScript-6-3178c6" alt="TypeScript 6">
  </p>
</div>

![Markdown TodoList desktop interface](docs/images/desktop-overview.png)

Markdown TodoList can use local Markdown files as its source of truth, or connect to a privately hosted sync service to share todos, reminders, and review history between Windows and Android. It is designed for long-term personal use without a public account system.

## Download and Use

Download the latest version from [GitHub Releases](https://github.com/AXing567/MarkdownTodoList/releases/latest).

Current stable release: **v0.9.0**.

| Platform | File | Usage |
| --- | --- | --- |
| Windows | `Markdown TodoList <version>.exe` | Portable build; download and run without installation; use the exact filename shown in Releases |
| Android | `MarkdownTodoList-android-release-<version>.apk` | Android 7.0 or later; sideloading permission may be required |
| Private sync server | `MarkdownTodoList-server-vps-<version>-<build>.tar.gz` | Optional; for syncing Windows and Android clients |

> The `v0.8.3` Windows portable executable remains unsigned and Android remains a debug APK. Starting with `v0.8.4`, the project supports a free local signing workflow: Windows uses a current-user-trusted self-signed certificate and Android uses a permanent release keystore. A Windows self-signed certificate does not gain public SmartScreen reputation, and a GitHub-sideloaded APK may still require unknown-source permission.

> **v0.9.0 update:** Codex project collaboration is now available. Only todos from an explicitly bound and manually authorized project enter the local Codex queue. Each task runs in its own Git worktree on a `codex/todo-*` branch and stops at a reviewable state, with per-line diff comments and return feedback. Projects, queue, run records, code review and feedback stay on the Windows machine and never enter Markdown files, sync snapshots or server backups. The same release ships a personal Codex plugin for querying, creating, editing and completing todos from a conversation. This feature requires sync protocol 10, so self-hosted servers must be upgraded with the clients.

> **v0.8.6 update:** Recurring todos no longer require a manually selected full date. Daily rules derive the next deadline from the current time, weekly rules accept one or more weekdays, and monthly rules accept a day of month. Days 29/30/31 clamp to the current month's last day and recover in later months. Deadline time is independent from the system-notification toggle, and unfinished recurring todos continue to remind without creating duplicate rows.

## Features

### Todo Management

- Separate lists with P0, P1, and P2 priorities
- Nested subtasks, completion state, and completed-item visibility controls
- Collapse every subtask group at once or expand an individual group
- Drag sorting, cross-priority moves, and one-click move to the top of a group
- Editing, rapid deletion, undo, and `Ctrl+F` search
- Created dates, completion timestamps, due dates, and date-range filters
- Automatic recurring deadlines by day, selected weekdays, or day of month
- Rename a sidebar list from its context menu without changing its ID or local Markdown path
- A draggable always-on-top Windows focus queue with adjustable transparency
- Independent desktop scrolling for P0, P1, and P2 with a complete expanding editor
- Markdown import, export, and direct file management for local lists

### Recurrence and Reminders

- Daily, weekly, and monthly recurrence with configurable intervals
- Multiple weekdays in one weekly rule, such as every Wednesday and Friday
- One active unfinished occurrence per series, with overdue work blocking later materialization
- Completion advances to the nearest valid date without backfilling a long inactive period
- Stop a series or delete and skip one occurrence; delete-this prepares the next occurrence while completed history remains intact
- Add a precise deadline time, show same-day remaining or overdue hours, and remind at the deadline
- Android system notifications that are cancelled when a todo is completed, deleted, or no longer needs a reminder

### Reviews

- **Data Review** aggregates every TodoList by date and reports completions, created items, due items, overdue items, root/subtask counts, and priority distribution
- Data Reviews are previewed before saving; saving the same date updates its existing record
- **AI Review** works per TodoList and date range, with a custom prompt and persistent history
- Data Review and AI Review are independent; AI is not required for deterministic statistics

### Codex Project Collaboration

- Only todos explicitly delegated to a registered project enter the local Codex queue; ordinary todos stay private by default
- The Windows client can run the next task with one click; each project asks for its local Git repository only once
- Projects, queues, execution records, code review, and feedback stay on the Windows device; the flow needs no Codex server capability and works offline
- Every task runs in a dedicated Git worktree and `codex/todo-*` branch without changing the user's main working tree
- Codex handles one task at a time, with local leases and revision checks preventing duplicate starts, then stops for review
- Self-check results, branch, commit, changed files, and check summaries enter a device-local pending-verification state
- Pending verification can inspect the local Git diff and attach or remove multiple line comments
- Return combines overall feedback with every line comment; the next run automatically receives the previous review
- Approval safely merges the code before completing the source todo through its ordinary sync path; return keeps the task branch and isolated workspace
- Android continues to manage ordinary todos and owns no Codex queue; stdio MCP and `$todo-work-next` remain legacy advanced compatibility paths
- See [Codex project task workflow](docs/codex-workflow.md) for configuration and security boundaries

### Personal Codex Plugin

- Open an embedded Todos / Review / Codex panel inside a Codex conversation, or ask Codex directly to search, create, edit, move, or complete todos
- The plugin covers nested todos, priority and ordering, deadlines, same-day reminders, recurrence, rule reviews, saved AI reviews, sync diagnostics, backups, and the local Codex queue
- The running Windows client remains the sole data writer; it may stay minimized, the plugin needs no VPS, and it never reads Markdown, credentials, backup files, or `codex-runner.json` directly
- List/todo deletion, backup restore, runner stop, and verification actions retain explicit confirmation boundaries; notifications, the floating window, and settings remain client-owned
- See [Codex project task workflow](docs/codex-workflow.md#personal-codex-plugin) for local development installation and troubleshooting

### Sync and Recovery

- Windows and Android connect to the same self-hosted sync service
- Near-real-time WebSocket updates with automatic reconnection
- Offline operation queue and durable idempotency IDs to reduce duplicate todos after unstable retries
- SHA-256-validated `latest` / `previous` local mirrors that retain pending operations
- Automatic daily, pre-write, and pre-restore server backups with download and restore support

## Two Data Modes

| | Local Markdown Mode | Private Sync Mode |
| --- | --- | --- |
| Source of truth | Local `.md` files | Self-hosted sync service |
| Best for | One-device use and direct Markdown editing | Multi-device Windows and Android use |
| Markdown | Live storage with managed or external files | Import, export, and explicit sync-to-local workflows |
| Offline protection | Original Markdown files | Local mirror + pending operation queue |
| Server required | No | Yes, self-hosted |

Local and synchronized lists can coexist in the same client. Sync mode never silently rewrites server data into an arbitrary local Markdown file.

## Android and System Reminders

<p align="center">
  <img src="docs/images/mobile-reminders.png" width="340" alt="Markdown TodoList Android recurring reminder interface">
</p>

Android is currently the complete system-notification platform. Reminders are scheduled locally on the phone; the VPS does not send push notifications. Desktop clients can edit and synchronize reminder rules, but they do not deliver Windows system notifications after the app is closed.

There is currently no public PWA endpoint. Use the Android APK from Releases for mobile access.

## Private Sync Server

The sync server is optional. If you do not need multi-device sync, the Windows portable app works on its own.

After deployment, configure the client with:

- A server URL exposed through HTTPS
- A random access key generated by you

Your reverse proxy must support WebSocket connections and an idle timeout longer than 60 seconds. See the [sync server documentation](docs/sync-server.md) for environment variables, backup policy, APIs, and deployment guidance. This README does not provide or depend on a public demo server.

## Data and Privacy

- Local mode stores data in Markdown files selected by you or managed by the app.
- Ordinary todos that have not been delegated are never returned by the Codex MCP tools.
- Codex projects, queues, review records, absolute repository paths, isolated worktrees, and full run logs remain on the Windows device and never enter Markdown, synchronized snapshots, or VPS backups.
- Sync mode stores data on your private server and keeps a credential-free recovery mirror on each client.
- Local mirrors never contain the server access key, AI API key, password, or token.
- The AI API key stays in the current device's client environment and is never written into review records or synchronized snapshots.
- Include the server backup directory alongside the main data file in your own VPS backup strategy.

## Development

Node.js and npm are required.

```bash
npm install
npm run dev
```

Development mode opens an Electron window and serves the renderer at `http://127.0.0.1:43157`.

### Quality Checks

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run verify:sync-server
```

`verify:sync-server` uses a temporary port, data directory, and synthetic key. It does not read a configured production server or real todo data.

### Build Artifacts

```bash
# Unpacked Windows directory
npm run package

# Windows portable executable in release/
npm run dist

# One-time signing vault setup outside the repository
npm run signing:setup

# One-time current-user Windows trust confirmation
npm run signing:trust-windows

# Signed Windows portable executable
npm run dist:signed

# Android debug APK
npm run build:pwa
npm run android:sync
npm run android:build

# Signed Android release APK
npm run android:dist:signed

# Verify both formal signed artifacts
npm run signing:verify

# PWA static files and sync server
npm run build:pwa

# Personal Codex plugin; also syncs to %USERPROFILE%\plugins\markdown-todolist
npm run plugin:build
```

The compiled sync server entry point is `out/server/server/index.js`; renderer assets are written to `out/renderer/`.

Signed builds additionally require PowerShell 7 (`pwsh.exe`), Java/`keytool`, and Android SDK Build Tools with `apksigner`.

The signing vault defaults to `%USERPROFILE%\Documents\MarkdownTodoList-signing`; private keys and DPAPI secret files never enter Git. The Windows root-trust command shows one system certificate warning; confirm only the SHA-256 fingerprint printed by the script. The first migration from the old debug APK to the release certificate requires confirming cloud sync and the local mirror, uninstalling the old app once, and installing the release APK. Later versions can update in place as long as the same keystore is retained. Run `npm run signing:show-recovery -- -AcknowledgeSecretOutput` only in a private terminal, then store the recovery values in a password manager.

## Technology

- Electron, React, Vite, and TypeScript
- Capacitor and Android Local Notifications
- Node.js, WebSocket, and Model Context Protocol
- Markdown and JSON file persistence
