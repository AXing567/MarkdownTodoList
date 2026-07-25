# P0 Local Mirror And HTTPS VPS Migration

## Goal

Keep one independently readable local copy of the latest remote Todo state on
desktop and Android, then migrate the private sync service to the new VPS behind
TLS without disrupting the existing sub2api, Clash subscription, Xray, Caddy,
PostgreSQL, or Redis services.

## Requirements

### Local Mirror

- Persist `latest.json` plus one `previous.json` fallback on every durable local
  sync-state change; perform a startup/daily catch-up even if no mutation occurs.
- Desktop location:
  `Documents/Markdown TodoList Backup/{latest.json,previous.json}`.
- Android location: Capacitor Filesystem `Directory.Data` using the same names.
- The mirror contains `formatVersion`, `savedAt`, `snapshot`,
  `pendingOperations`, and a SHA-256 checksum. It never contains the server
  access key or other credentials.
- Writes are serialized, non-blocking for remote requests, and use latest to
  previous rotation before atomically replacing latest where the platform
  permits it.
- Invalid JSON, unsupported format, checksum mismatch, or an unsafe empty/older
  snapshot cannot replace an existing valid mirror.
- Startup attempts latest first and previous second when the existing
  localStorage state is missing/corrupt/older. Pending operations remain intact.
- Mirror failure is diagnostic only: it must never clear pending operations or
  block remote synchronization.
- Sync diagnostics show mirror source, saved time, path/platform, and error
  state without exposing mirror contents or credentials.

### VPS And TLS

- New VPS domain: `todo.guanxinxing.com`; credentials remain outside the repo.
- Bind the Todo Node service to `127.0.0.1:43158` in its own systemd unit,
  directory, environment file, user, and data path.
- Preserve existing services. Do not change Xray port 443, sub2api port 8080,
  PostgreSQL, Redis, the Clash subscription file/path, or its Caddy route.
- Add an isolated Caddy site for `https://todo.guanxinxing.com:8443` and proxy
  only to the local Todo service. Validate before reload and verify the existing
  subscription before and after.
- Copy the complete current store and backup directory from the old VPS only
  after producing local and remote pre-migration archives with hashes.
- Start and verify the new service on loopback before adding Caddy routing.
- Use only read-only production verification after migration. Synthetic writes
  run against a separate temporary data path/port.
- Keep the old VPS service and rollback assets unchanged until desktop and
  Android clients have been packaged and the user has confirmed the new route.

### Release

- Bump desktop/server to `0.7.5`; increment Android `versionCode` to 16 and
  `versionName` to `0.7.5`.
- Build Windows portable, Android debug APK, and a test/source-map-free VPS
  archive; record SHA-256 hashes and migration/rollback locations.

## Acceptance Criteria

- [ ] Desktop writes a valid latest mirror to the confirmed Documents path and
      rotates the old latest to previous.
- [ ] Android writes and reads the same mirror contract from app-private data.
- [ ] Corrupt latest falls back to previous; neither file contains access keys.
- [ ] Offline startup restores mirror state and preserves pending operations.
- [ ] Rapid updates produce one serialized final mirror without delaying HTTP.
- [ ] Unit tests cover checksum, validation, rotation, fallback, and failures.
- [ ] Existing full tests, lint, typecheck, production build, and isolated sync
      verification pass.
- [ ] New VPS loopback service reports 0.7.5 and reads the migrated snapshot.
- [ ] Existing sub2api, Xray, and Clash subscription checks remain unchanged.
- [ ] HTTPS/WSS succeeds at `todo.guanxinxing.com:8443` with a valid certificate.
- [ ] Production snapshot version/count/hash match the migration source before
      any legitimate client writes.
- [ ] Windows and Android artifacts are available with recorded hashes.

## Technical Contracts

```ts
type LocalMirrorPayload = {
  formatVersion: 1;
  savedAt: string;
  snapshot: SyncServerSnapshot;
  pendingOperations: SyncOperation[];
};

type LocalMirrorEnvelope = LocalMirrorPayload & {
  checksum: string;
};

type LocalMirrorReadResult = {
  source: "latest" | "previous";
  envelope: LocalMirrorEnvelope;
  location: string;
};

type LocalMirrorStore = {
  read(): Promise<LocalMirrorReadResult | null>;
  write(envelope: LocalMirrorEnvelope): Promise<{ location: string }>;
};
```

Validation matrix:

| Case | Behavior |
|------|----------|
| latest valid | Restore latest |
| latest invalid, previous valid | Restore previous and report fallback |
| checksum mismatch | Reject that slot |
| incoming snapshot version is older | Keep existing valid mirror |
| incoming snapshot is empty while existing is non-empty | Keep existing mirror |
| mirror write fails | Preserve runtime state/pending and report diagnostics |
| server unavailable | Load cached/mirrored state and queue local operations |

Good: serialize one credential-free payload, checksum it, rotate two validated
slots, and keep mirror I/O independent from the HTTP flush promise.

Base: first run has no mirror and starts from the existing localStorage state or
an empty snapshot.

Bad: write the access key into `latest.json`, await file I/O before completing a
todo action, or overwrite a valid mirror with an empty/error response.

## Files And Specs

- `.trellis/spec/backend/database-guidelines.md`: desktop atomic file and VPS
  migration contracts.
- `.trellis/spec/frontend/state-management.md`: mirror lifecycle and offline
  source selection.
- `.trellis/spec/frontend/type-safety.md`: payload/checksum validation and
  diagnostics.
- `.trellis/spec/frontend/component-guidelines.md`: settings diagnostics.
- `docs/sync-server.md`: isolated Caddy 8443 deployment and migration.
