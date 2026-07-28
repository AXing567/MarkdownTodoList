import { describe, expect, it } from "vitest";
import type { TodoItem, TodoListDocument } from "../../shared/todoTypes";
import { createRuleReviewDraft } from "./ruleReview";

describe("createRuleReviewDraft", () => {
  it("aggregates all lists with hierarchy, priority, timing, and legacy counts", () => {
    const firstRoot = todo("same-id", "P0", true, {
      createdAt: "2026-07-27T08:00:00",
      completedAt: "2026-07-27T10:00:00",
      dueDate: "2026-07-27"
    });
    const documents = [
      document("list-a", [
        firstRoot,
        { ...firstRoot },
        {
          ...todo("child", "P1", true, {
            completedAt: "2026-07-27T11:00:00",
            dueDate: "2026-07-26"
          }),
          parentId: "same-id"
        },
        todo("legacy", "P2", true),
        todo("open", "P2", false, {
          createdAt: "2026-07-27T12:00:00",
          dueDate: "2026-07-26"
        })
      ]),
      document("list-b", [
        todo("same-id", "P2", true, { completedAt: "2026-07-27T13:00:00" })
      ])
    ];

    const draft = createRuleReviewDraft(documents, "2026-07-27");

    expect(draft.id).toBe("rule:daily:2026-07-27");
    expect(draft.statistics).toEqual({
      completed: 3,
      rootCompleted: 2,
      childCompleted: 1,
      created: 2,
      due: 1,
      overdue: 1,
      open: 1,
      onTimeCompleted: 2,
      lateCompleted: 1,
      legacyCompletedWithoutDate: 1,
      completedByPriority: { P0: 1, P1: 1, P2: 1 }
    });
    expect(draft.content).toContain("主待办 2 项、子待办 1 项");
    expect(draft.content).toContain("1 项旧完成记录缺少完成时间");
  });

  it("returns a deterministic zero review and rejects impossible dates", () => {
    const first = createRuleReviewDraft([], "2026-07-27");
    const second = createRuleReviewDraft([], "2026-07-27");
    expect(first).toEqual(second);
    expect(first.statistics.completed).toBe(0);
    expect(first.content).toContain("暂未记录到完成事项");
    expect(() => createRuleReviewDraft([], "2026-02-31")).toThrow(
      "INVALID_RULE_REVIEW_DATE"
    );
  });
});

function document(id: string, todos: TodoItem[]): TodoListDocument {
  return {
    id,
    name: id,
    filePath: `remote://${id}`,
    storage: "remote",
    updatedAt: "2026-07-27T12:00:00.000Z",
    todos,
    reviews: []
  };
}

function todo(
  id: string,
  priority: TodoItem["priority"],
  completed: boolean,
  metadata: Partial<TodoItem> = {}
): TodoItem {
  return { id, priority, completed, text: id, ...metadata };
}
