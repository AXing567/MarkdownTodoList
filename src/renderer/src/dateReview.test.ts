import { describe, expect, it } from "vitest";
import type { TodoItem } from "../../shared/todoTypes";
import {
  createTodoReviewSummary,
  filterTodoHierarchy,
  matchesDateFilter
} from "./dateReview";

const todos: TodoItem[] = [
  { id: "parent", priority: "P0", text: "Parent", completed: false, createdAt: "2026-07-01T01:00:00+08:00" },
  { id: "child", parentId: "parent", priority: "P0", text: "Child", completed: false, createdAt: "2026-07-13T08:00:00+08:00", dueDate: "2026-07-12" },
  { id: "done", priority: "P1", text: "Done", completed: true, completedAt: "2026-07-13T09:00:00+08:00" }
];

describe("dateReview", () => {
  it("matches creation dates for today, week, month, and custom filters", () => {
    expect(matchesDateFilter(todos[1]!, "today", "2026-07-13")).toBe(true);
    expect(matchesDateFilter(todos[1]!, "week", "2026-07-13")).toBe(true);
    expect(matchesDateFilter(todos[0]!, "month", "2026-07-13")).toBe(true);
    expect(
      matchesDateFilter(todos[0]!, "custom", "2026-07-13", {
        start: "2026-07-01",
        end: "2026-07-13"
      })
    ).toBe(true);
  });

  it("keeps a parent visible when its child matches", () => {
    expect(
      filterTodoHierarchy(todos, "custom", true, new Set(), {
        start: "2026-07-13",
        end: "2026-07-13"
      }).map((todo) => todo.id)
    ).toEqual(["parent", "child"]);
  });

  it("normalizes a reversed custom date range", () => {
    expect(
      matchesDateFilter(todos[0]!, "custom", "2026-07-13", {
        start: "2026-07-13",
        end: "2026-07-01"
      })
    ).toBe(true);
  });

  it("aggregates todos for a selected date", () => {
    const summary = createTodoReviewSummary(todos, { start: "2026-07-13", end: "2026-07-13" });
    expect(summary.created).toHaveLength(1);
    expect(summary.completed).toHaveLength(1);
    expect(summary.overdue).toHaveLength(1);
  });
});
