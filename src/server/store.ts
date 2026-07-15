import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  applySyncOperations,
  createEmptySnapshot,
  SyncModelError
} from "../shared/syncModel";
import {
  type SyncBackupReason,
  type SyncBackupRecord,
  type SyncBackupRestoreResponse,
  type SyncBackupSummary,
  type SyncOperation,
  type SyncOperationResponse,
  type SyncServerSnapshot
} from "../shared/todoTypes";

type StoreFile = {
  snapshot: SyncServerSnapshot;
};

type TodoStoreOptions = {
  backupRetention?: number;
};

export class TodoStore {
  private writeQueue = Promise.resolve();
  private readonly backupDir: string;
  private readonly backupRetention: number;

  constructor(
    private readonly filePath: string,
    options: TodoStoreOptions = {}
  ) {
    this.backupDir = join(dirname(filePath), "backups");
    this.backupRetention = Math.max(1, options.backupRetention ?? 30);
  }

  async readSnapshot(): Promise<SyncServerSnapshot> {
    try {
      const content = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(content) as StoreFile;
      if (!isSnapshot(parsed.snapshot)) {
        return createEmptySnapshot();
      }

      return parsed.snapshot;
    } catch {
      return createEmptySnapshot();
    }
  }

  async applyOperations(operations: SyncOperation[]): Promise<SyncOperationResponse> {
    if (operations.length === 0) {
      return {
        snapshot: await this.readSnapshot(),
        acceptedOperationIds: []
      };
    }

    return this.enqueueWrite(async () => {
      const snapshot = await this.readSnapshot();
      await this.createBackupFromSnapshot(snapshot, "pre-write");
      const nextSnapshot = applySyncOperations(snapshot, operations, {
        tolerateMissingDelete: true
      });
      await this.writeSnapshot(nextSnapshot);
      return {
        snapshot: nextSnapshot,
        acceptedOperationIds: operations.map((operation) => operation.id)
      };
    });
  }

  async ensureDailyBackup(): Promise<SyncBackupSummary> {
    return this.enqueueWrite(async () => {
      const today = new Date().toISOString().slice(0, 10);
      const existing = (await this.listBackups()).find(
        (backup) => backup.reason === "daily" && backup.createdAt.slice(0, 10) === today
      );
      if (existing) {
        return existing;
      }

      return this.createBackupFromSnapshot(await this.readSnapshot(), "daily");
    });
  }

  async listBackups(): Promise<SyncBackupSummary[]> {
    const entries = await readdir(this.backupDir, { withFileTypes: true }).catch(() => []);
    const backups = await Promise.all(
      entries
        .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
        .map(async (entry): Promise<SyncBackupSummary | null> => {
          try {
            const filePath = join(this.backupDir, entry.name);
            const [record, file] = await Promise.all([
              this.readBackupFile(filePath),
              stat(filePath)
            ]);
            return {
              id: record.id,
              createdAt: record.createdAt,
              reason: record.reason,
              snapshotVersion: record.snapshotVersion,
              size: file.size
            };
          } catch {
            return null;
          }
        })
    );

    return backups
      .filter((backup): backup is SyncBackupSummary => backup !== null)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async readBackup(backupId: string): Promise<SyncBackupRecord> {
    const filePath = this.getBackupPath(backupId);
    try {
      const record = await this.readBackupFile(filePath);
      if (record.id !== backupId) {
        throw new Error("Backup ID mismatch");
      }
      return record;
    } catch {
      throw new SyncModelError("BACKUP_NOT_FOUND", "备份不存在或无法读取");
    }
  }

  async restoreBackup(backupId: string): Promise<SyncBackupRestoreResponse> {
    return this.enqueueWrite(async () => {
      const backup = await this.readBackup(backupId);
      const currentSnapshot = await this.readSnapshot();
      const safetyBackup = await this.createBackupFromSnapshot(currentSnapshot, "pre-restore");
      const restoredAt = new Date().toISOString();
      const version = Math.max(currentSnapshot.version, backup.snapshot.version) + 1;
      const snapshot: SyncServerSnapshot = {
        version,
        lists: backup.snapshot.lists.map((list) => ({
          ...list,
          updatedAt: restoredAt,
          version,
          todos: list.todos.map((todo) => ({ ...todo })),
          reviews: (list.reviews ?? []).map((review) => ({ ...review }))
        }))
      };
      await this.writeSnapshot(snapshot);
      return {
        snapshot,
        restoredBackupId: backupId,
        safetyBackupId: safetyBackup.id
      };
    });
  }

  private async writeSnapshot(snapshot: SyncServerSnapshot): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify({ snapshot }, null, 2), "utf8");
  }

  private async createBackupFromSnapshot(
    snapshot: SyncServerSnapshot,
    reason: SyncBackupReason
  ): Promise<SyncBackupSummary> {
    const createdAt = new Date().toISOString();
    const id = `${createdAt.replace(/\D/g, "")}-${reason}-v${snapshot.version}-${randomUUID()}`;
    const record: SyncBackupRecord = {
      formatVersion: 1,
      id,
      createdAt,
      reason,
      snapshotVersion: snapshot.version,
      snapshot: cloneSnapshot(snapshot)
    };
    await mkdir(this.backupDir, { recursive: true });
    const filePath = this.getBackupPath(id);
    await writeFile(filePath, JSON.stringify(record, null, 2), "utf8");
    await this.pruneBackups();
    const file = await stat(filePath);
    return {
      id,
      createdAt,
      reason,
      snapshotVersion: snapshot.version,
      size: file.size
    };
  }

  private async pruneBackups(): Promise<void> {
    const backups = await this.listBackups();
    const daily = backups.filter((backup) => backup.reason === "daily");
    const safety = backups.filter((backup) => backup.reason !== "daily");
    const expired = [
      ...daily.slice(this.backupRetention),
      ...safety.slice(this.backupRetention)
    ];
    await Promise.all(
      expired.map((backup) => unlink(this.getBackupPath(backup.id)).catch(() => undefined))
    );
  }

  private async readBackupFile(filePath: string): Promise<SyncBackupRecord> {
    const parsed = JSON.parse(await readFile(filePath, "utf8")) as Partial<SyncBackupRecord>;
    if (
      parsed.formatVersion !== 1 ||
      typeof parsed.id !== "string" ||
      typeof parsed.createdAt !== "string" ||
      !isBackupReason(parsed.reason) ||
      typeof parsed.snapshotVersion !== "number" ||
      !isSnapshot(parsed.snapshot)
    ) {
      throw new Error("Invalid backup");
    }
    return parsed as SyncBackupRecord;
  }

  private getBackupPath(backupId: string): string {
    if (!/^[a-zA-Z0-9._-]+$/u.test(backupId)) {
      throw new SyncModelError("BACKUP_NOT_FOUND", "备份不存在或无法读取");
    }
    return join(this.backupDir, `${backupId}.json`);
  }

  private async enqueueWrite<T>(operation: () => Promise<T>): Promise<T> {
    const previousWrite = this.writeQueue;
    let releaseWrite: () => void = () => undefined;
    this.writeQueue = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });

    await previousWrite;
    try {
      return await operation();
    } finally {
      releaseWrite();
    }
  }
}

function isSnapshot(value: unknown): value is SyncServerSnapshot {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as { version?: unknown; lists?: unknown };
  return typeof candidate.version === "number" && Array.isArray(candidate.lists);
}

function isBackupReason(value: unknown): value is SyncBackupReason {
  return value === "pre-write" || value === "daily" || value === "pre-restore";
}

function cloneSnapshot(snapshot: SyncServerSnapshot): SyncServerSnapshot {
  return {
    version: snapshot.version,
    lists: snapshot.lists.map((list) => ({
      ...list,
      todos: list.todos.map((todo) => ({ ...todo })),
      reviews: (list.reviews ?? []).map((review) => ({ ...review }))
    }))
  };
}
