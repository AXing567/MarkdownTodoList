# Release 0.8.5

Date: 2026-08-05

## Scope

- Desktop secondary todo icons and created/completed metadata reveal on hover
  or keyboard focus; touch layouts keep them visible.
- Multiline todo rows use intrinsic height. A partially visible bottom row
  keeps its copy icon and metadata inside the independent priority scrollport
  without changing `scrollTop`.
- Sidebar TodoLists support context-menu rename with local registry persistence
  or an idempotent protocol-8 remote operation.
- Windows and Android release artifacts use the configured durable local
  signing identities.

## Verification

- ESLint, TypeScript, and production builds passed.
- Vitest: 30 files and 259 tests passed.
- Isolated sync restart/replay verification passed at protocol 8.
- Synthetic UI checks passed at 1440px, 1180px, and 390px. At 1440px the
  partially visible metadata moved upward 80px while list `scrollTop` remained
  400; all 27 visible desktop rows had zero secondary icon opacity at rest.
- Rename UI verification covered right-click, Enter save, Escape cancel,
  refresh persistence, stable list ID, and stable todo count.
- Windows Authenticode and Android APK signature verification passed.

## Artifacts

| Artifact | Bytes | SHA-256 |
|---|---:|---|
| `release/Markdown TodoList 0.8.5.exe` | 137073424 | `B5EE9D3B481DE8BE868E821E0BC65BE7F2EC5F908892B0D0AE041BD019A2026F` |
| `release/MarkdownTodoList-android-release-0.8.5.apk` | 3542650 | `2C7472733ED7CB9ED015A4DB4F31B63426DBB7D3FD6CF80B70E784BFD67E2E0C` |
| `release/MarkdownTodoList-server-vps-0.8.5-20260805-183107.tar.gz` | 1702550 | `5F479360C64B74291966A3E1441F4DB23F91AD91E4961DA40A35D9383DC839A2` |

## VPS Deployment

- Service: `markdown-todolist-sync.service` only.
- Active release:
  `/opt/markdown-todolist-sync/releases/server-vps-0.8.5-20260805-183107`.
- Deployment backup:
  `/opt/markdown-todolist-sync/deploy-backups/pre-0.8.5-20260805-183107.tar.gz`.
- Production data copy:
  `/opt/markdown-todolist-sync/deploy-backups/sync-server-pre-0.8.5-20260805-183107.json`.
- Data SHA-256 remained
  `99688fb38c502e6d15b41b7f9f3cbffac3a1931e17c83abe9cc7d4679bbae9fa`
  before and after deployment. The snapshot stayed at version 1087 with two
  lists and 214 todos.
- Public health reports server `0.8.5`, protocol 8, and `listRename: true`.
  The public root remains HTTP 404.
- Caddy, Xray, sub2api, PostgreSQL, and Redis remained active with unchanged
  PIDs. sub2api remained HTTP 200. The protected Clash subscription remained
  634 bytes with SHA-256
  `597FF5629F8AB104806A0A83AAFA82E31C48CE0E2D843E8E7A0002F2ADE8F6F1`.
