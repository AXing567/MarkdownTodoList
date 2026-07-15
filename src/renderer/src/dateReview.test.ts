import { describe, expect, it } from "vitest";
import type { TodoItem } from "../../shared/todoTypes";
import {
  createTodoReviewSummary,
  filterTodoHierarchy,
  matchesDateFilter,
  searchTodoHierarchy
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

  it("reveals completed children for only the selected parent", () => {
    const nestedTodos: TodoItem[] = [
      { id: "parent-a", priority: "P0", text: "Parent A", completed: false },
      {
        id: "done-a",
        parentId: "parent-a",
        priority: "P0",
        text: "Done A",
        completed: true
      },
      { id: "parent-b", priority: "P0", text: "Parent B", completed: false },
      {
        id: "done-b",
        parentId: "parent-b",
        priority: "P0",
        text: "Done B",
        completed: true
      }
    ];

    expect(filterTodoHierarchy(nestedTodos, "all", false).map((todo) => todo.id)).toEqual([
      "parent-a",
      "parent-b"
    ]);
    expect(
      filterTodoHierarchy(
        nestedTodos,
        "all",
        false,
        new Set(),
        { start: "2026-07-15", end: "2026-07-15" },
        new Set(["parent-a"])
      ).map((todo) => todo.id)
    ).toEqual(["parent-a", "done-a", "parent-b"]);
  });

  it("searches all completion states and keeps parent context for child matches", () => {
    const searchableTodos: TodoItem[] = [
      { id: "parent", priority: "P0", text: "Release plan", completed: false },
      {
        id: "child",
        parentId: "parent",
        priority: "P0",
        text: "Verify PORTABLE build",
        completed: true
      },
      {
        id: "unrelated",
        priority: "P1",
        text: "Write weekly review",
        completed: false
      }
    ];

    const result = searchTodoHierarchy(searchableTodos, "portable");

    expect(result.todos.map((todo) => todo.id)).toEqual(["parent", "child"]);
    expect([...result.matchingIds]).toEqual(["child"]);
  });

  it("does not include unrelated descendants when only a parent matches", () => {
    const result = searchTodoHierarchy(
      [
        { id: "parent", priority: "P0", text: "Release plan", completed: false },
        {
          id: "child",
          parentId: "parent",
          priority: "P0",
          text: "Unrelated child",
          completed: false
        }
      ],
      "release"
    );

    expect(result.todos.map((todo) => todo.id)).toEqual(["parent"]);
    expect(searchTodoHierarchy(todos, "   ").todos).toEqual([]);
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
