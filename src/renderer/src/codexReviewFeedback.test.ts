import { describe, expect, it } from "vitest";
import type { CodexReviewComment } from "../../shared/codexRunner";
import { buildCodexReviewFeedback } from "./codexReviewFeedback";

describe("Codex review feedback", () => {
  it("allows return feedback to contain only line comments", () => {
    expect(buildCodexReviewFeedback("", [createComment({ body: "Rename this value" })])).toBe(
      "代码批注：\n- src/a.ts:12 [新行] Rename this value"
    );
  });

  it("combines overall feedback with deterministically sorted line comments", () => {
    const feedback = buildCodexReviewFeedback("  Please address every note.  ", [
      createComment({ id: "b", filePath: "src/b.ts", line: 2, side: "old", body: " Remove this " }),
      createComment({ id: "a", filePath: "src/a.ts", line: 12, body: "Rename this value" })
    ]);

    expect(feedback).toBe([
      "总体反馈：",
      "Please address every note.",
      "",
      "代码批注：",
      "- src/a.ts:12 [新行] Rename this value",
      "- src/b.ts:2 [旧行] Remove this"
    ].join("\n"));
  });

  it("returns an empty value when the reviewer supplied no feedback", () => {
    expect(buildCodexReviewFeedback("   ", [])).toBe("");
  });
});

function createComment(
  changes: Partial<CodexReviewComment> = {}
): CodexReviewComment {
  return {
    id: "comment-a",
    filePath: "src/a.ts",
    side: "new",
    line: 12,
    body: "Review this line",
    createdAt: "2026-08-13T00:00:00.000Z",
    ...changes
  };
}
