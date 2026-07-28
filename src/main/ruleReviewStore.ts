import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  createRuleReviewRecord,
  normalizeRuleReviewRecords
} from "../shared/ruleReview";
import type {
  RuleReviewRecord,
  SaveRuleReviewRequest
} from "../shared/todoTypes";
import { AppError } from "./errors";
import { getRuleReviewsPath } from "./paths";

type RuleReviewStoreFile = {
  formatVersion: 1;
  reviews: RuleReviewRecord[];
};

const maxStoreBytes = 16 * 1024 * 1024;
let writeQueue = Promise.resolve();

export function listRuleReviews(): Promise<RuleReviewRecord[]> {
  return readRuleReviewsFromFile(getRuleReviewsPath());
}

export function saveRuleReview(
  request: SaveRuleReviewRequest
): Promise<RuleReviewRecord[]> {
  return saveRuleReviewToFile(getRuleReviewsPath(), request);
}

export async function readRuleReviewsFromFile(filePath: string): Promise<RuleReviewRecord[]> {
  let content: string;
  try {
    content = await readFile(filePath, "utf8");
  } catch (error) {
    if (isMissingFileError(error)) return [];
    throw error;
  }
  if (!content || Buffer.byteLength(content, "utf8") > maxStoreBytes) {
    throw invalidStoreError();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw invalidStoreError();
  }
  if (!isRecord(parsed) || parsed.formatVersion !== 1) throw invalidStoreError();
  const reviews = normalizeRuleReviewRecords(parsed.reviews);
  if (!reviews) throw invalidStoreError();
  return reviews;
}

export async function saveRuleReviewToFile(
  filePath: string,
  request: SaveRuleReviewRequest
): Promise<RuleReviewRecord[]> {
  return enqueueWrite(() => writeRuleReviewToFile(filePath, request));
}

async function writeRuleReviewToFile(
  filePath: string,
  request: SaveRuleReviewRequest
): Promise<RuleReviewRecord[]> {
  let review: RuleReviewRecord;
  try {
    review = createRuleReviewRecord(request);
  } catch {
    throw new AppError("INVALID_RULE_REVIEW", "数据复盘记录无效");
  }
  const existing = await readRuleReviewsFromFile(filePath);
  const reviews = [review, ...existing.filter((item) => item.id !== review.id)];
  const store: RuleReviewStoreFile = { formatVersion: 1, reviews };
  const serialized = `${JSON.stringify(store, null, 2)}\n`;
  if (Buffer.byteLength(serialized, "utf8") > maxStoreBytes) {
    throw new AppError("RULE_REVIEW_STORE_FULL", "数据复盘历史已达到存储上限");
  }
  await mkdir(dirname(filePath), { recursive: true });
  await atomicWriteText(filePath, serialized);
  return reviews;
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

function invalidStoreError(): AppError {
  return new AppError("INVALID_RULE_REVIEW_STORE", "数据复盘历史文件损坏，未执行覆盖");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
