import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  applySyncOperations,
  createEmptySnapshot,
  reconcileScheduledRecurringSnapshot,
  SyncModelError
} from "../shared/syncModel";
import { canonicalJson } from "../shared/canonicalJson";
import { cloneRuleReviewRecord, normalizeRuleReviewRecords } from "../shared/ruleReview";
import {
  normalizeCodexProject,
  normalizeCodexRunRecord,
  normalizeCodexTaskWorkflow
} from "../shared/codexWorkflow";
import {
  DEFAULT_SYNC_BACKUP_RETENTION,
  type SyncBackupPolicy,
  type SyncBackupReason,
  type SyncBackupRecord,
  type SyncBackupRetention,
  type SyncBackupRestoreResponse,
  type SyncBackupSummary,
  type SyncOperation,
  type SyncOperationResponse,
  type SyncServerSnapshot
} from "../shared/todoTypes";

type StoreFile = {
  snapshot: SyncServerSnapshot;
  operationReceipts: OperationReceipt[];
};

type OperationReceipt = {
  id: string;
  fingerprint: string;
};

type TodoStoreOptions = {
  backupRetention?: number | Partial<SyncBackupRetention>;
};

export type ScheduledRecurrenceReconcileResponse = {
  snapshot: SyncServerSnapshot;
  changed: boolean;
};

export class TodoStore {
  private writeQueue = Promise.resolve();
  private lastBackupCreatedAtMs = 0;
  private readonly backupDir: string;
  private readonly backupRetention: SyncBackupRetention;

  constructor(
    private readonly filePath: string,
    options: TodoStoreOptions = {}
  ) {
    this.backupDir = join(dirname(filePath), "backups");
    this.backupRetention = normalizeBackupRetention(options.backupRetention);
  }

  async readSnapshot(): Promise<SyncServerSnapshot> {
    return (await this.readStoreFile()).snapshot;
  }

  async applyOperations(operations: SyncOperation[]): Promise<SyncOperationResponse> {
    if (operations.length === 0) {
      return {
        snapshot: await this.readSnapshot(),
        acceptedOperationIds: []
      };
    }

    return this.enqueueWrite(async () => {
      const storeFile = await this.readStoreFile();
      const snapshot = storeFile.snapshot;
      const receiptById = new Map(
        storeFile.operationReceipts.map((receipt) => [receipt.id, receipt])
      );
      const operationsToApply: SyncOperation[] = [];
      for (const operation of operations) {
        const fingerprint = createOperationFingerprint(operation);
        const existingReceipt = receiptById.get(operation.id);
        if (existingReceipt) {
          if (existingReceipt.fingerprint !== fingerprint) {
            throw new SyncModelError(
              "IDEMPOTENCY_CONFLICT",
              "同步操作标识已被其他内容使用"
            );
          }
          continue;
        }
        receiptById.set(operation.id, { id: operation.id, fingerprint });
        operationsToApply.push(operation);
      }

      if (operationsToApply.length === 0) {
        return {
          snapshot,
          acceptedOperationIds: operations.map((operation) => operation.id)
        };
      }

      await this.createBackupFromSnapshot(snapshot, "pre-write");
      const nextSnapshot = applySyncOperations(snapshot, operationsToApply, {
        tolerateMissingDelete: true
      });
      await this.writeStoreFile({
        snapshot: nextSnapshot,
        operationReceipts: [...receiptById.values()]
      });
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

  async reconcileScheduledRecurrences(
    now = new Date()
  ): Promise<ScheduledRecurrenceReconcileResponse> {
    return this.enqueueWrite(async () => {
      const snapshot = await this.readSnapshot();
      const nextSnapshot = reconcileScheduledRecurringSnapshot(snapshot, now);
      if (nextSnapshot === snapshot) {
        return { snapshot, changed: false };
      }
      await this.createBackupFromSnapshot(snapshot, "pre-write");
      await this.writeSnapshot(nextSnapshot);
      return { snapshot: nextSnapshot, changed: true };
    });
  }

  async enforceBackupRetention(): Promise<void> {
    await this.enqueueWrite(async () => this.pruneBackups());
  }

  getBackupPolicy(): SyncBackupPolicy {
    return {
      ...this.backupRetention,
      total:
        this.backupRetention.daily +
        this.backupRetention.preWrite +
        this.backupRetention.preRestore
    };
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
        ruleReviews: backup.snapshot.ruleReviews.map(cloneRuleReviewRecord),
        lists: backup.snapshot.lists.map((list) => ({
          ...list,
          updatedAt: restoredAt,
          version,
          todos: list.todos.map((todo) => ({ ...todo })),
          reviews: (list.reviews ?? []).map((review) => ({ ...review }))
        }))
      };
      await this.writeStoreFile({ snapshot, operationReceipts: [] });
      return {
        snapshot,
        restoredBackupId: backupId,
        safetyBackupId: safetyBackup.id
      };
    });
  }

  private async writeSnapshot(snapshot: SyncServerSnapshot): Promise<void> {
    const current = await this.readStoreFile();
    await this.writeStoreFile({ ...current, snapshot });
  }

  private async readStoreFile(): Promise<StoreFile> {
    try {
      const content = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(content) as Partial<StoreFile>;
      const snapshot = normalizeSnapshot(parsed.snapshot);
      if (!snapshot) throw new Error("Invalid sync store snapshot");
      return {
        snapshot,
        operationReceipts: normalizeOperationReceipts(parsed.operationReceipts)
      };
    } catch (error) {
      if (isMissingFileError(error)) return createEmptyStoreFile();
      throw error;
    }
  }

  private async writeStoreFile(storeFile: StoreFile): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporaryPath, JSON.stringify(storeFile, null, 2), "utf8");
      await rename(temporaryPath, this.filePath);
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
  }

  private async createBackupFromSnapshot(
    snapshot: SyncServerSnapshot,
    reason: SyncBackupReason
  ): Promise<SyncBackupSummary> {
    const createdAtMs = Math.max(Date.now(), this.lastBackupCreatedAtMs + 1);
    this.lastBackupCreatedAtMs = createdAtMs;
    const createdAt = new Date(createdAtMs).toISOString();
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
    const preWrite = backups.filter((backup) => backup.reason === "pre-write");
    const preRestore = backups.filter((backup) => backup.reason === "pre-restore");
    const expired = [
      ...daily.slice(this.backupRetention.daily),
      ...preWrite.slice(this.backupRetention.preWrite),
      ...preRestore.slice(this.backupRetention.preRestore)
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
      !normalizeSnapshot(parsed.snapshot)
    ) {
      throw new Error("Invalid backup");
    }
    return { ...(parsed as SyncBackupRecord), snapshot: normalizeSnapshot(parsed.snapshot)! };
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

function createEmptyStoreFile(): StoreFile {
  return { snapshot: createEmptySnapshot(), operationReceipts: [] };
}

function normalizeOperationReceipts(value: unknown): OperationReceipt[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((receipt): receipt is OperationReceipt => {
      if (!receipt || typeof receipt !== "object") return false;
      const candidate = receipt as Partial<OperationReceipt>;
      return typeof candidate.id === "string" && typeof candidate.fingerprint === "string";
    });
}

function isMissingFileError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === "ENOENT"
  );
}

function createOperationFingerprint(operation: SyncOperation): string {
  return createHash("sha256").update(canonicalJson(operation)).digest("hex");
}

function normalizeBackupRetention(
  value: TodoStoreOptions["backupRetention"]
): SyncBackupRetention {
  if (typeof value === "number") {
    const retention = normalizePositiveInteger(value, 1);
    return { daily: retention, preWrite: retention, preRestore: retention };
  }

  return {
    daily: normalizePositiveInteger(value?.daily, DEFAULT_SYNC_BACKUP_RETENTION.daily),
    preWrite: normalizePositiveInteger(
      value?.preWrite,
      DEFAULT_SYNC_BACKUP_RETENTION.preWrite
    ),
    preRestore: normalizePositiveInteger(
      value?.preRestore,
      DEFAULT_SYNC_BACKUP_RETENTION.preRestore
    )
  };
}

function normalizePositiveInteger(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(1, Math.trunc(value))
    : fallback;
}

function isBackupReason(value: unknown): value is SyncBackupReason {
  return value === "pre-write" || value === "daily" || value === "pre-restore";
}

function cloneSnapshot(snapshot: SyncServerSnapshot): SyncServerSnapshot {
  return {
    version: snapshot.version,
    ruleReviews: snapshot.ruleReviews.map(cloneRuleReviewRecord),
    lists: snapshot.lists.map((list) => ({
      ...list,
      todos: list.todos.map((todo) => ({
        ...todo,
        ...(todo.codex
          ? {
              codex: {
                ...todo.codex,
                acceptanceCriteria: [...todo.codex.acceptanceCriteria],
                ...(todo.codex.lease ? { lease: { ...todo.codex.lease } } : {})
              }
            }
          : {})
      })),
      reviews: (list.reviews ?? []).map((review) => ({ ...review })),
      codexProjects: (list.codexProjects ?? []).map((project) => ({ ...project })),
      codexRuns: (list.codexRuns ?? []).map((run) => ({
        ...run,
        ...(run.changedFiles ? { changedFiles: [...run.changedFiles] } : {}),
        ...(run.checks ? { checks: run.checks.map((check) => ({ ...check })) } : {})
      }))
    }))
  };
}

function normalizeSnapshot(value: unknown): SyncServerSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<SyncServerSnapshot>;
  if (
    typeof candidate.version !== "number" ||
    !Number.isInteger(candidate.version) ||
    candidate.version < 0 ||
    !Array.isArray(candidate.lists) ||
    !candidate.lists.every(isValidSnapshotList)
  ) {
    return null;
  }
  const ruleReviews = normalizeRuleReviewRecords(candidate.ruleReviews);
  if (!ruleReviews) return null;
  return {
    version: candidate.version,
    lists: candidate.lists.map((list) => ({
      ...list,
      todos: list.todos.map((todo) => {
        const codex = todo.codex ? normalizeCodexTaskWorkflow(todo.codex) : null;
        return codex ? { ...todo, codex } : { ...todo };
      }),
      ...(Array.isArray(list.reviews)
        ? { reviews: list.reviews.map((review) => ({ ...review, kind: "ai" as const })) }
        : {}),
      codexProjects: (list.codexProjects ?? []).map((project) =>
        normalizeCodexProject(project)
      ) as NonNullable<typeof list.codexProjects>,
      codexRuns: (list.codexRuns ?? []).map((run) =>
        normalizeCodexRunRecord(run)
      ) as NonNullable<typeof list.codexRuns>
    })),
    ruleReviews
  };
}

function isValidSnapshotList(value: unknown): value is SyncServerSnapshot["lists"][number] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const list = value as Partial<SyncServerSnapshot["lists"][number]>;
  return (
    typeof list.id === "string" &&
    typeof list.name === "string" &&
    typeof list.filePath === "string" &&
    (list.storage === "managed" || list.storage === "external" || list.storage === "remote") &&
    typeof list.updatedAt === "string" &&
    (list.version === undefined ||
      (typeof list.version === "number" && Number.isInteger(list.version))) &&
    Array.isArray(list.todos) &&
    list.todos.every(isValidSnapshotTodo) &&
    (list.reviews === undefined || Array.isArray(list.reviews)) &&
    (list.codexProjects === undefined ||
      (Array.isArray(list.codexProjects) &&
        list.codexProjects.every((project) => Boolean(normalizeCodexProject(project))))) &&
    (list.codexRuns === undefined ||
      (Array.isArray(list.codexRuns) &&
        list.codexRuns.every((run) => Boolean(normalizeCodexRunRecord(run)))))
  );
}

function isValidSnapshotTodo(value: unknown): value is SyncServerSnapshot["lists"][number]["todos"][number] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const todo = value as Partial<SyncServerSnapshot["lists"][number]["todos"][number]>;
  return (
    typeof todo.id === "string" &&
    (todo.priority === "P0" || todo.priority === "P1" || todo.priority === "P2") &&
    typeof todo.text === "string" &&
    typeof todo.completed === "boolean" &&
    (todo.codex === undefined || Boolean(normalizeCodexTaskWorkflow(todo.codex)))
  );
}
