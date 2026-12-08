import type { CodexReviewComment } from "../../shared/codexRunner";

export function buildCodexReviewFeedback(
  overallFeedback: string,
  comments: CodexReviewComment[]
): string {
  const sections: string[] = [];
  const overall = overallFeedback.trim();
  if (overall) sections.push(`总体反馈：\n${overall}`);

  const sortedComments = [...comments].sort((left, right) =>
    left.filePath.localeCompare(right.filePath) ||
    left.line - right.line ||
    left.side.localeCompare(right.side) ||
    left.createdAt.localeCompare(right.createdAt) ||
    left.id.localeCompare(right.id)
  );
  if (sortedComments.length) {
    sections.push([
      "代码批注：",
      ...sortedComments.map((comment) =>
        `- ${comment.filePath}:${comment.line} [${comment.side === "new" ? "新行" : "旧行"}] ${comment.body.trim()}`
      )
    ].join("\n"));
  }

  return sections.join("\n\n");
}
