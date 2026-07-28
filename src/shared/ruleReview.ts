import { format, isValid, parseISO } from "date-fns";
import {
  PRIORITIES,
  type Priority,
  type RuleReviewRecord,
  type RuleReviewStatistics,
  type SaveRuleReviewRequest
} from "./todoTypes";

export const RULE_REVIEW_VERSION = 1;
export const RULE_REVIEW_ID_PREFIX = "rule:daily:";
export const MAX_RULE_REVIEW_CONTENT_LENGTH = 64 * 1024;

export function createRuleReviewId(date: string): string {
  if (!isValidRuleReviewDate(date)) throw new Error("INVALID_RULE_REVIEW_DATE");
  return `${RULE_REVIEW_ID_PREFIX}${date}`;
}

export function createRuleReviewRecord(
  request: SaveRuleReviewRequest,
  fallbackGeneratedAt = new Date().toISOString()
): RuleReviewRecord {
  const date = request.date.trim();
  const generatedAt = request.generatedAt ?? fallbackGeneratedAt;
  const record = normalizeRuleReviewRecord({
    id: createRuleReviewId(date),
    kind: "rule",
    date,
    content: request.content,
    statistics: request.statistics,
    ruleVersion: request.ruleVersion,
    generatedAt
  });
  if (!record) throw new Error("INVALID_RULE_REVIEW");
  return record;
}

export function normalizeRuleReviewRecords(value: unknown): RuleReviewRecord[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const records: RuleReviewRecord[] = [];
  const seen = new Set<string>();
  for (const candidate of value) {
    const record = normalizeRuleReviewRecord(candidate);
    if (!record || seen.has(record.id)) return null;
    seen.add(record.id);
    records.push(record);
  }
  return records;
}

export function normalizeRuleReviewRecord(value: unknown): RuleReviewRecord | null {
  if (!isRecord(value) || value.kind !== "rule") return null;
  const date = normalizeString(value.date);
  const id = normalizeString(value.id);
  const content = normalizeString(value.content);
  const generatedAt = normalizeDateTime(value.generatedAt);
  const statistics = normalizeRuleReviewStatistics(value.statistics);
  const ruleVersion = value.ruleVersion;
  if (
    !date ||
    !isValidRuleReviewDate(date) ||
    id !== createRuleReviewId(date) ||
    !content ||
    content.length > MAX_RULE_REVIEW_CONTENT_LENGTH ||
    !generatedAt ||
    !statistics ||
    !Number.isInteger(ruleVersion) ||
    typeof ruleVersion !== "number" ||
    ruleVersion < 1
  ) {
    return null;
  }
  return {
    id,
    kind: "rule",
    date,
    content,
    statistics,
    ruleVersion,
    generatedAt
  };
}

export function cloneRuleReviewRecord(record: RuleReviewRecord): RuleReviewRecord {
  return {
    ...record,
    statistics: {
      ...record.statistics,
      completedByPriority: { ...record.statistics.completedByPriority }
    }
  };
}

export function isValidRuleReviewDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = parseISO(value);
  return isValid(parsed) && format(parsed, "yyyy-MM-dd") === value;
}

function normalizeRuleReviewStatistics(value: unknown): RuleReviewStatistics | null {
  if (!isRecord(value) || !isRecord(value.completedByPriority)) return null;
  const fields = [
    "completed",
    "rootCompleted",
    "childCompleted",
    "created",
    "due",
    "overdue",
    "open",
    "onTimeCompleted",
    "lateCompleted",
    "legacyCompletedWithoutDate"
  ] as const satisfies ReadonlyArray<keyof RuleReviewStatistics>;
  const values = Object.fromEntries(fields.map((field) => [field, value[field]]));
  if (fields.some((field) => !isNonNegativeInteger(values[field]))) return null;

  const completedByPriority = {} as Record<Priority, number>;
  for (const priority of PRIORITIES) {
    const count = value.completedByPriority[priority];
    if (!isNonNegativeInteger(count)) return null;
    completedByPriority[priority] = count;
  }

  const statistics: RuleReviewStatistics = {
    completed: values.completed as number,
    rootCompleted: values.rootCompleted as number,
    childCompleted: values.childCompleted as number,
    created: values.created as number,
    due: values.due as number,
    overdue: values.overdue as number,
    open: values.open as number,
    onTimeCompleted: values.onTimeCompleted as number,
    lateCompleted: values.lateCompleted as number,
    legacyCompletedWithoutDate: values.legacyCompletedWithoutDate as number,
    completedByPriority
  };
  if (statistics.rootCompleted + statistics.childCompleted !== statistics.completed) return null;
  if (statistics.onTimeCompleted + statistics.lateCompleted !== statistics.completed) return null;
  if (
    PRIORITIES.reduce((total, priority) => total + completedByPriority[priority], 0) !==
    statistics.completed
  ) {
    return null;
  }
  return statistics;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function normalizeDateTime(value: unknown): string | null {
  const normalized = normalizeString(value);
  return normalized && Number.isFinite(Date.parse(normalized)) ? normalized : null;
}

function normalizeString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized || null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
