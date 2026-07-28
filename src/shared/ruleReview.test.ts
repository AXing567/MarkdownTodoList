import { describe, expect, it } from "vitest";
import {
  MAX_RULE_REVIEW_CONTENT_LENGTH,
  RULE_REVIEW_VERSION,
  createRuleReviewRecord,
  normalizeRuleReviewRecord,
  normalizeRuleReviewRecords
} from "./ruleReview";
import type { RuleReviewStatistics } from "./todoTypes";

const statistics: RuleReviewStatistics = {
  completed: 2,
  rootCompleted: 1,
  childCompleted: 1,
  created: 3,
  due: 1,
  overdue: 1,
  open: 4,
  onTimeCompleted: 1,
  lateCompleted: 1,
  legacyCompletedWithoutDate: 0,
  completedByPriority: { P0: 1, P1: 1, P2: 0 }
};

describe("ruleReview contract", () => {
  it("creates a normalized record with a stable daily id", () => {
    expect(
      createRuleReviewRecord(
        {
          date: "2026-07-27",
          content: "  今日复盘  ",
          statistics,
          ruleVersion: RULE_REVIEW_VERSION
        },
        "2026-07-27T12:00:00.000Z"
      )
    ).toEqual({
      id: "rule:daily:2026-07-27",
      kind: "rule",
      date: "2026-07-27",
      content: "今日复盘",
      statistics,
      ruleVersion: 1,
      generatedAt: "2026-07-27T12:00:00.000Z"
    });
  });

  it("rejects invalid dates and inconsistent statistics", () => {
    expect(() =>
      createRuleReviewRecord({
        date: "2026-02-31",
        content: "复盘",
        statistics,
        ruleVersion: 1
      })
    ).toThrow("INVALID_RULE_REVIEW_DATE");
    expect(
      normalizeRuleReviewRecord({
        id: "rule:daily:2026-07-27",
        kind: "rule",
        date: "2026-07-27",
        content: "复盘",
        statistics: { ...statistics, rootCompleted: 2 },
        ruleVersion: 1,
        generatedAt: "2026-07-27T12:00:00.000Z"
      })
    ).toBeNull();
  });

  it("rejects content beyond the shared record limit", () => {
    const record = createRuleReviewRecord(
      {
        date: "2026-07-27",
        content: "x".repeat(MAX_RULE_REVIEW_CONTENT_LENGTH),
        statistics,
        ruleVersion: 1
      },
      "2026-07-27T12:00:00.000Z"
    );
    expect(record.content).toHaveLength(MAX_RULE_REVIEW_CONTENT_LENGTH);
    expect(
      normalizeRuleReviewRecord({
        ...record,
        content: "x".repeat(MAX_RULE_REVIEW_CONTENT_LENGTH + 1)
      })
    ).toBeNull();
  });

  it("normalizes missing legacy collections and rejects duplicate records", () => {
    expect(normalizeRuleReviewRecords(undefined)).toEqual([]);
    const record = createRuleReviewRecord(
      { date: "2026-07-27", content: "复盘", statistics, ruleVersion: 1 },
      "2026-07-27T12:00:00.000Z"
    );
    expect(normalizeRuleReviewRecords([record, record])).toBeNull();
  });
});
