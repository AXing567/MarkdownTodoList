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

Current stable release: **v0.8.3**.

| Platform | File | Usage |
| --- | --- | --- |
| Windows | `Markdown TodoList <version>.exe` | Portable build; download and run without installation; use the exact filename shown in Releases |
| Android | `MarkdownTodoList-android-debug-<version>.apk` | Android 7.0 or later; sideloading permission may be required |
| Private sync server | `MarkdownTodoList-server-vps-<version>-<build>.tar.gz` | Optional; for syncing Windows and Android clients |

> The Windows portable executable is currently unsigned and may trigger a SmartScreen warning on first launch. The Android build is a debug APK intended for personal devices, not an app-store package.

> **v0.8.3 update:** Adds a desktop floating focus queue, independent P0/P1/P2 scrolling, and collapsible subtask groups. Precise deadlines now show a live same-day remaining or overdue countdown in both the main window and the floating queue. Desktop popovers and the full todo editor have also been corrected. The sync protocol and VPS server are unchanged and require no upgrade.

## Features

### Todo Management

- Separate lists with P0, P1, and P2 priorities
- Nested subtasks, completion state, and completed-item visibility controls
- Collapse every subtask group at once or expand an individual group
- Drag sorting, cross-priority moves, and one-click move to the top of a group
- Editing, rapid deletion, undo, and `Ctrl+F` search
- Created dates, completion timestamps, due dates, and date-range filters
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

# Android debug APK
npm run build:pwa
npm run android:sync
npm run android:build

# PWA static files and sync server
npm run build:pwa
```

The compiled sync server entry point is `out/server/server/index.js`; renderer assets are written to `out/renderer/`.

## Technology

- Electron, React, Vite, and TypeScript
- Capacitor and Android Local Notifications
- Node.js and WebSocket
- Markdown and JSON file persistence
