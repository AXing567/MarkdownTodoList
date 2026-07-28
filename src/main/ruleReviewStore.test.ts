import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { SaveRuleReviewRequest } from "../shared/todoTypes";
import { MAX_RULE_REVIEW_CONTENT_LENGTH } from "../shared/ruleReview";
import {
  readRuleReviewsFromFile,
  saveRuleReviewToFile
} from "./ruleReviewStore";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((directory) => rm(directory, { recursive: true, force: true })));
  tempDirs.length = 0;
});

describe("ruleReviewStore", () => {
  it("returns an empty collection for a missing store", async () => {
    const filePath = await createStorePath();
    await expect(readRuleReviewsFromFile(filePath)).resolves.toEqual([]);
  });

  it("atomically upserts one stable record per day", async () => {
    const filePath = await createStorePath();
    await saveRuleReviewToFile(filePath, request("2026-07-27", "第一版"));
    const reviews = await saveRuleReviewToFile(filePath, request("2026-07-27", "第二版"));

    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toEqual(expect.objectContaining({
      id: "rule:daily:2026-07-27",
      content: "第二版"
    }));
    const stored = JSON.parse(await readFile(filePath, "utf8")) as { formatVersion: number };
    expect(stored.formatVersion).toBe(1);
  });

  it("serializes concurrent writes without dropping different dates", async () => {
    const filePath = await createStorePath();
    await Promise.all([
      saveRuleReviewToFile(filePath, request("2026-07-26", "昨天")),
      saveRuleReviewToFile(filePath, request("2026-07-27", "今天"))
    ]);
    await expect(readRuleReviewsFromFile(filePath)).resolves.toEqual([
      expect.objectContaining({ date: "2026-07-27" }),
      expect.objectContaining({ date: "2026-07-26" })
    ]);
  });

  it("reports malformed history instead of overwriting it", async () => {
    const filePath = await createStorePath();
    await writeFile(filePath, "{broken", "utf8");

    await expect(readRuleReviewsFromFile(filePath)).rejects.toMatchObject({
      code: "INVALID_RULE_REVIEW_STORE"
    });
    await expect(saveRuleReviewToFile(filePath, request("2026-07-27", "复盘"))).rejects.toMatchObject({
      code: "INVALID_RULE_REVIEW_STORE"
    });
    await expect(readFile(filePath, "utf8")).resolves.toBe("{broken");
  });

  it("rejects oversized review content before creating the store", async () => {
    const filePath = await createStorePath();
    await expect(
      saveRuleReviewToFile(
        filePath,
        request("2026-07-27", "x".repeat(MAX_RULE_REVIEW_CONTENT_LENGTH + 1))
      )
    ).rejects.toMatchObject({ code: "INVALID_RULE_REVIEW" });
    await expect(readRuleReviewsFromFile(filePath)).resolves.toEqual([]);
  });
});

async function createStorePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "markdown-todo-rule-review-"));
  tempDirs.push(directory);
  return join(directory, "rule-reviews.json");
}

function request(date: string, content: string): SaveRuleReviewRequest {
  return {
    date,
    content,
    statistics: {
      completed: 1,
      rootCompleted: 1,
      childCompleted: 0,
      created: 1,
      due: 0,
      overdue: 0,
      open: 0,
      onTimeCompleted: 1,
      lateCompleted: 0,
      legacyCompletedWithoutDate: 0,
      completedByPriority: { P0: 1, P1: 0, P2: 0 }
    },
    ruleVersion: 1,
    generatedAt: `${date}T12:00:00.000Z`
  };
}
