import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  LocalMirrorPayload,
  LocalMirrorFileSlots,
  LocalMirrorWriteResult,
  WriteLocalMirrorFileRequest
} from "../shared/todoTypes";
import { canonicalJson } from "../shared/canonicalJson";
import { AppError } from "./errors";
import { getLocalMirrorDir } from "./paths";

const latestFileName = "latest.json";
const previousFileName = "previous.json";
const maxMirrorBytes = 64 * 1024 * 1024;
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

let writeQueue = Promise.resolve();

export function readLocalMirrorFiles(): Promise<LocalMirrorFileSlots> {
  return readLocalMirrorFilesFromDirectory(getLocalMirrorDir());
}

export function writeLocalMirrorFile(
  request: WriteLocalMirrorFileRequest
): Promise<LocalMirrorWriteResult> {
  return enqueueWrite(() => writeLocalMirrorFileToDirectory(getLocalMirrorDir(), request));
}

export async function readLocalMirrorFilesFromDirectory(
  directory: string
): Promise<LocalMirrorFileSlots> {
  const [latest, previous] = await Promise.all([
    readOptionalText(join(directory, latestFileName)),
    readOptionalText(join(directory, previousFileName))
  ]);
  return { latest, previous, location: directory };
}

export async function writeLocalMirrorFileToDirectory(
  directory: string,
  request: WriteLocalMirrorFileRequest
): Promise<LocalMirrorWriteResult> {
  validateMirrorContent(request.content);
  if (request.previousContent !== undefined) validateMirrorContent(request.previousContent);
  await mkdir(directory, { recursive: true });
  if (request.previousContent !== undefined) {
    await atomicWriteText(join(directory, previousFileName), request.previousContent);
  }
  await atomicWriteText(join(directory, latestFileName), request.content);
  return { location: directory };
}

async function atomicWriteText(filePath: string, content: string): Promise<void> {
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, content, "utf8");
    await rename(temporaryPath, filePath);
  } finally {
    await unlink(temporaryPath).catch(() => undefined);
  }
}

async function readOptionalText(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if (isMissingFileError(error)) return null;
    throw error;
  }
}

function validateMirrorContent(content: string): void {
  if (!content || Buffer.byteLength(content, "utf8") > maxMirrorBytes) {
    throw new AppError("INVALID_LOCAL_MIRROR", "本地镜像文件大小无效");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new AppError("INVALID_LOCAL_MIRROR", "本地镜像 JSON 格式无效");
  }
  if (!parsed || typeof parsed !== "object" || containsCredentialKey(parsed)) {
    throw new AppError("INVALID_LOCAL_MIRROR", "本地镜像包含无效或敏感字段");
  }
  const candidate = parsed as Record<string, unknown>;
  if (
    Object.keys(candidate).length !== localMirrorEnvelopeKeys.size ||
    !Object.keys(candidate).every((key) => localMirrorEnvelopeKeys.has(key)) ||
    candidate.formatVersion !== 1 ||
    typeof candidate.savedAt !== "string" ||
    !Number.isFinite(Date.parse(candidate.savedAt)) ||
    typeof candidate.checksum !== "string" ||
    !/^[a-f0-9]{64}$/u.test(candidate.checksum) ||
    !candidate.snapshot ||
    typeof candidate.snapshot !== "object" ||
    !Array.isArray(candidate.pendingOperations)
  ) {
    throw new AppError("INVALID_LOCAL_MIRROR", "本地镜像结构无效");
  }
  const payload: LocalMirrorPayload = {
    formatVersion: 1,
    savedAt: candidate.savedAt,
    snapshot: candidate.snapshot as LocalMirrorPayload["snapshot"],
    pendingOperations: candidate.pendingOperations as LocalMirrorPayload["pendingOperations"]
  };
  const checksum = createHash("sha256").update(canonicalJson(payload)).digest("hex");
  if (checksum !== candidate.checksum) {
    throw new AppError("INVALID_LOCAL_MIRROR", "本地镜像校验失败");
  }
}

function containsCredentialKey(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(containsCredentialKey);
  for (const [key, nested] of Object.entries(value)) {
    if (
      forbiddenCredentialKeys.has(key.toLocaleLowerCase("en-US")) ||
      containsCredentialKey(nested)
    ) {
      return true;
    }
  }
  return false;
}

function isMissingFileError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === "ENOENT"
  );
}

async function enqueueWrite<T>(operation: () => Promise<T>): Promise<T> {
  const previousWrite = writeQueue;
  let releaseWrite: () => void = () => undefined;
  writeQueue = new Promise<void>((resolve) => {
    releaseWrite = resolve;
  });
  await previousWrite;
  try {
    return await operation();
  } finally {
    releaseWrite();
  }
}
