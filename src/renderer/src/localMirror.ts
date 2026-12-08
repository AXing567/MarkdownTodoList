import type {
  LocalMirrorEnvelope,
  LocalMirrorFileSlots,
  LocalMirrorPayload,
  LocalMirrorSource,
  LocalMirrorWriteResult,
  SyncOperation,
  SyncServerSnapshot,
  TodoItem,
  TodoListDocument,
  WriteLocalMirrorFileRequest
} from "../../shared/todoTypes";
import { canonicalJson } from "../../shared/canonicalJson";
import { normalizeRuleReviewRecords } from "../../shared/ruleReview";
import {
  normalizeCodexProject,
  normalizeCodexRunRecord,
  normalizeCodexTaskWorkflow
} from "../../shared/codexWorkflow";

export type LocalMirrorStorage = {
  readFiles: () => Promise<LocalMirrorFileSlots>;
  writeFile: (request: WriteLocalMirrorFileRequest) => Promise<LocalMirrorWriteResult>;
};

export type LocalMirrorStatus = {
  source?: LocalMirrorSource;
  savedAt?: string;
  location?: string;
  error?: string;
};

export type LocalMirrorSelection = {
  source: LocalMirrorSource;
  envelope: LocalMirrorEnvelope;
  raw: string;
  location: string;
  fallbackError?: string;
};

type PendingMirrorState = {
  snapshot: SyncServerSnapshot;
  pendingOperations: SyncOperation[];
  force: boolean;
};

const supportedOperationTypes = new Set<SyncOperation["type"]>([
  "createList",
  "removeList",
  "renameList",
  "addTodo",
  "toggleTodo",
  "updateTodo",
  "deleteTodo",
  "reorderTodo",
  "moveTodo",
  "saveReview",
  "saveRuleReview",
  "saveCodexProject",
  "transitionCodexTask",
  "importMarkdown"
]);
const forbiddenCredentialKeys = new Set([
  "accesskey",
  "apikey",
  "authorization",
  "config",
  "password",
  "serverurl",
  "secret",
  "token"
]);
const localMirrorEnvelopeKeys = new Set([
  "formatVersion",
  "savedAt",
  "snapshot",
  "pendingOperations",
  "checksum"
]);

export class LocalMirrorCoordinator {
  private activeEnvelope: LocalMirrorEnvelope | null = null;
  private activeRaw: string | null = null;
  private initializationPromise: Promise<LocalMirrorSelection | null> | null = null;
  private initializationFailed = false;
  private queuedState: PendingMirrorState | null = null;
  private drainPromise: Promise<void> | null = null;
  private status: LocalMirrorStatus = {};

  constructor(
    private readonly storage: LocalMirrorStorage,
    private readonly onStatusChange: (status: LocalMirrorStatus) => void = () => undefined
  ) {}

  initialize(): Promise<LocalMirrorSelection | null> {
    if (this.initializationPromise) return this.initializationPromise;
    this.initializationPromise = this.readInitialMirror();
    return this.initializationPromise;
  }

  scheduleWrite(
    snapshot: SyncServerSnapshot,
    pendingOperations: SyncOperation[],
    force = false
  ): void {
    this.queuedState = {
      snapshot: cloneJson(snapshot),
      pendingOperations: cloneJson(pendingOperations),
      force: force || this.queuedState?.force === true
    };
    if (!this.drainPromise) {
      const drain = this.drainWrites();
      this.drainPromise = drain;
      void drain.finally(() => {
        if (this.drainPromise === drain) this.drainPromise = null;
      });
    }
  }

  getStatus(): LocalMirrorStatus {
    return { ...this.status };
  }

  async waitForIdle(): Promise<void> {
    await this.initialize();
    while (this.drainPromise) await this.drainPromise;
  }

  private async readInitialMirror(): Promise<LocalMirrorSelection | null> {
    try {
      const selection = await selectLocalMirror(await this.storage.readFiles());
      if (!selection) return null;
      this.activeEnvelope = selection.envelope;
      this.activeRaw = selection.raw;
      this.updateStatus({
        source: selection.source,
        savedAt: selection.envelope.savedAt,
        location: selection.location,
        ...(selection.fallbackError ? { error: selection.fallbackError } : {})
      });
      return selection;
    } catch (error) {
      this.initializationFailed = true;
      this.updateStatus({ error: readErrorMessage(error) });
      return null;
    }
  }

  private async drainWrites(): Promise<void> {
    await this.initialize();
    while (this.queuedState) {
      const state = this.queuedState;
      this.queuedState = null;
      try {
        if (this.initializationFailed && state.snapshot.lists.length === 0) continue;
        const envelope = await createLocalMirrorEnvelope(
          state.snapshot,
          state.pendingOperations
        );
        if (!shouldReplaceMirror(this.activeEnvelope, envelope, state.force)) continue;
        const raw = JSON.stringify(envelope, null, 2);
        const result = await this.storage.writeFile({
          content: raw,
          ...(this.activeRaw ? { previousContent: this.activeRaw } : {})
        });
        this.activeEnvelope = envelope;
        this.activeRaw = raw;
        this.initializationFailed = false;
        this.updateStatus({
          source: "latest",
          savedAt: envelope.savedAt,
          location: result.location
        });
      } catch (error) {
        this.updateStatus({ ...this.status, error: readErrorMessage(error) });
      }
    }
  }

  private updateStatus(status: LocalMirrorStatus): void {
    this.status = status;
    this.onStatusChange(this.getStatus());
  }
}

export async function createLocalMirrorEnvelope(
  snapshot: SyncServerSnapshot,
  pendingOperations: SyncOperation[],
  savedAt = new Date().toISOString()
): Promise<LocalMirrorEnvelope> {
  const payload: LocalMirrorPayload = {
    formatVersion: 1,
    savedAt,
    snapshot: cloneJson(snapshot),
    pendingOperations: cloneJson(pendingOperations)
  };
  return { ...payload, checksum: await createPayloadChecksum(payload) };
}

export async function parseLocalMirrorEnvelope(raw: string): Promise<LocalMirrorEnvelope> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("本地镜像 JSON 已损坏");
  }
  if (!isLocalMirrorEnvelope(parsed) || containsCredentialKey(parsed)) {
    throw new Error("本地镜像结构无效");
  }
  const normalizedSnapshot = normalizeSyncSnapshot(parsed.snapshot);
  if (!normalizedSnapshot) throw new Error("本地镜像结构无效");
  const payload: LocalMirrorPayload = {
    formatVersion: parsed.formatVersion,
    savedAt: parsed.savedAt,
    snapshot: parsed.snapshot,
    pendingOperations: parsed.pendingOperations
  };
  if ((await createPayloadChecksum(payload)) !== parsed.checksum) {
    throw new Error("本地镜像校验失败");
  }
  return { ...parsed, snapshot: normalizedSnapshot };
}

export async function selectLocalMirror(
  files: LocalMirrorFileSlots
): Promise<LocalMirrorSelection | null> {
  let latestError: string | undefined;
  if (files.latest) {
    try {
      return {
        source: "latest",
        envelope: await parseLocalMirrorEnvelope(files.latest),
        raw: files.latest,
        location: files.location
      };
    } catch (error) {
      latestError = readErrorMessage(error);
    }
  }
  if (files.previous) {
    try {
      return {
        source: "previous",
        envelope: await parseLocalMirrorEnvelope(files.previous),
        raw: files.previous,
        location: files.location,
        ...(latestError ? { fallbackError: `${latestError}，已恢复上一份镜像` } : {})
      };
    } catch (error) {
      throw new Error(
        [latestError, readErrorMessage(error)].filter(Boolean).join("；") ||
          "本地镜像不可用",
        { cause: error }
      );
    }
  }
  if (latestError) throw new Error(latestError);
  return null;
}

function shouldReplaceMirror(
  current: LocalMirrorEnvelope | null,
  candidate: LocalMirrorEnvelope,
  force: boolean
): boolean {
  if (!current) return true;
  if (candidate.snapshot.version < current.snapshot.version) return false;
  if (
    current.snapshot.lists.length > 0 &&
    candidate.snapshot.lists.length === 0 &&
    candidate.snapshot.version <= current.snapshot.version
  ) {
    return false;
  }
  if (!force && mirrorStateEquals(current, candidate)) return false;
  return true;
}

function mirrorStateEquals(
  left: LocalMirrorEnvelope,
  right: LocalMirrorEnvelope
): boolean {
  return (
    canonicalJson(left.snapshot) === canonicalJson(right.snapshot) &&
    canonicalJson(left.pendingOperations) === canonicalJson(right.pendingOperations)
  );
}

async function createPayloadChecksum(payload: LocalMirrorPayload): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(payload));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

function isLocalMirrorEnvelope(value: unknown): value is LocalMirrorEnvelope {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<LocalMirrorEnvelope>;
  return (
    Object.keys(value).length === localMirrorEnvelopeKeys.size &&
    Object.keys(value).every((key) => localMirrorEnvelopeKeys.has(key)) &&
    candidate.formatVersion === 1 &&
    typeof candidate.savedAt === "string" &&
    Number.isFinite(Date.parse(candidate.savedAt)) &&
    typeof candidate.checksum === "string" &&
    /^[a-f0-9]{64}$/u.test(candidate.checksum) &&
    isValidSyncSnapshot(candidate.snapshot) &&
    Array.isArray(candidate.pendingOperations) &&
    candidate.pendingOperations.every(isSyncOperation)
  );
}

export function isValidSyncSnapshot(value: unknown): value is SyncServerSnapshot {
  return normalizeSyncSnapshot(value) !== null;
}

export function normalizeSyncSnapshot(value: unknown): SyncServerSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<SyncServerSnapshot>;
  if (
    typeof candidate.version !== "number" ||
    !Number.isInteger(candidate.version) ||
    candidate.version < 0 ||
    !Array.isArray(candidate.lists)
  ) return null;
  const lists = candidate.lists.map(normalizeMirrorList);
  if (lists.some((list) => !list)) return null;
  const ruleReviews = normalizeRuleReviewRecords(candidate.ruleReviews);
  if (!ruleReviews) return null;
  return {
    version: candidate.version,
    lists: lists as TodoListDocument[],
    ruleReviews
  };
}

function normalizeMirrorList(value: unknown): TodoListDocument | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const list = value as Partial<TodoListDocument>;
  if (
    typeof list.id !== "string" ||
    typeof list.name !== "string" ||
    typeof list.filePath !== "string" ||
    (list.storage !== "managed" && list.storage !== "external" && list.storage !== "remote") ||
    typeof list.updatedAt !== "string" ||
    typeof list.version !== "number" ||
    !Array.isArray(list.todos) ||
    (list.reviews !== undefined && !Array.isArray(list.reviews))
  ) return null;
  const todos = list.todos.map(normalizeMirrorTodo);
  if (todos.some((todo) => !todo)) return null;
  if (
    !Array.isArray(list.codexProjects ?? []) ||
    !Array.isArray(list.codexRuns ?? [])
  ) return null;
  const projects = (list.codexProjects ?? []).map(normalizeCodexProject);
  const runs = (list.codexRuns ?? []).map(normalizeCodexRunRecord);
  if (
    projects.some((project) => !project) ||
    runs.some((run) => !run)
  ) return null;
  return {
    ...list,
    id: list.id,
    name: list.name,
    filePath: list.filePath,
    storage: list.storage,
    updatedAt: list.updatedAt,
    version: list.version,
    todos: todos as TodoItem[],
    ...(list.reviews
      ? { reviews: list.reviews.map((review) => ({ ...review, kind: "ai" as const })) }
      : {}),
    ...(list.codexProjects
      ? {
          codexProjects: projects as NonNullable<TodoListDocument["codexProjects"]>
        }
      : {}),
    ...(list.codexRuns
      ? { codexRuns: runs as NonNullable<TodoListDocument["codexRuns"]> }
      : {})
  };
}

function normalizeMirrorTodo(value: unknown): TodoItem | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const todo = value as Partial<TodoItem>;
  if (
    typeof todo.id !== "string" ||
    typeof todo.text !== "string" ||
    typeof todo.completed !== "boolean" ||
    (todo.priority !== "P0" && todo.priority !== "P1" && todo.priority !== "P2")
  ) return null;
  const codex = todo.codex === undefined ? undefined : normalizeCodexTaskWorkflow(todo.codex);
  if (todo.codex !== undefined && !codex) return null;
  return codex ? { ...todo, id: todo.id, text: todo.text, completed: todo.completed, priority: todo.priority, codex } : {
    ...todo,
    id: todo.id,
    text: todo.text,
    completed: todo.completed,
    priority: todo.priority
  };
}

function isSyncOperation(value: unknown): value is SyncOperation {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<SyncOperation>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.type === "string" &&
    supportedOperationTypes.has(candidate.type as SyncOperation["type"]) &&
    typeof candidate.createdAt === "string" &&
    Boolean(candidate.payload && typeof candidate.payload === "object")
  );
}

function containsCredentialKey(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(containsCredentialKey);
  return Object.entries(value).some(
    ([key, nested]) =>
      forbiddenCredentialKeys.has(key.toLocaleLowerCase("en-US")) ||
      containsCredentialKey(nested)
  );
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function readErrorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "本地镜像操作失败";
}
