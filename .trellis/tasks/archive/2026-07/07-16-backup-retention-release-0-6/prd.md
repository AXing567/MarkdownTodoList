# Backup Retention And 0.6.0 Release

## Goal

Reduce cloud backup clutter for a single-user desktop/mobile setup, expose the
effective server policy in the client, and safely close the current work into a
0.6.0 release without mutating production todo data during deployment checks.

## Requirements

* Keep 14 daily, 10 pre-write, and 3 pre-restore backups by default.
* Prune each backup reason independently so frequent writes cannot evict daily
  or pre-restore recovery points.
* Enforce retention during server startup as well as after backup creation.
* Preserve compatibility with the legacy single-number store option and old
  servers that do not expose backup policy metadata.
* Add a read-only authenticated backup-policy endpoint.
* Group the backup UI by reason, show count versus limit, display no more than
  ten rows initially, and allow each group to expand or collapse.
* Keep download and restore behavior unchanged.
* Bump desktop, shared, and Android versions to 0.6.0.
* Verify all changes with isolated snapshots before touching the VPS.
* Before deployment, archive the current VPS snapshot, backups, service config,
  and deployed application. Do not send production todo mutations as a test.

## Contracts

```ts
type SyncBackupPolicy = {
  daily: number;
  preWrite: number;
  preRestore: number;
  total: number;
};

new TodoStore(dataPath, {
  backupRetention: {
    daily: 14,
    preWrite: 10,
    preRestore: 3
  }
});

GET /api/backup-policy -> SyncBackupPolicy
```

Environment:

```text
TODO_DAILY_BACKUP_RETENTION=14
TODO_WRITE_BACKUP_RETENTION=10
TODO_RESTORE_BACKUP_RETENTION=3
```

## Validation Matrix

| Case | Expected behavior |
|------|-------------------|
| More than 14 daily backups | Keep newest 14 |
| More than 10 pre-write backups | Keep newest 10 |
| More than 3 pre-restore backups | Keep newest 3 |
| Server restarts with excess files | Prune before normal service startup |
| Old server returns policy 404 | List and restore backups without limits UI |
| Policy payload is malformed | Ignore policy and preserve the backup list |
| Backup list has more than ten rows | Show grouped first ten until expanded |
| VPS deployment | Archive first, then perform read-only health/policy checks |

## Acceptance Criteria

* [x] Default total automated backup limit is 27.
* [x] Each reason is independently bounded and restart pruning is tested.
* [x] Backup UI groups and collapses records without changing restore actions.
* [x] Old-server fallback works.
* [x] Version is 0.6.0 across desktop/shared/Android metadata.
* [x] Lint, typecheck, all tests, production build, packaging, and isolated UI
      verification pass.
* [x] VPS archive succeeds before deployment and post-deploy checks are read-only.

## Verification Evidence

See `release-0.6.0.md` for artifact hashes, isolated UI evidence, frozen VPS
data identity, rollback locations, and post-deployment read-only checks.

## Out Of Scope

* Collaboration, conflict history, and batch todo operations.
* Manual bulk deletion of backups.
* Automatic deletion of the one-time deployment archive.
