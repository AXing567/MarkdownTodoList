import { describe, expect, it } from "vitest";
import type { TodoItem } from "../../shared/todoTypes";
import {
  createTodoReviewSummary,
  deduplicateTodosById,
  DEFAULT_TODO_DATE_FILTER_FIELD,
  filterTodoHierarchy,
  getMillisecondsUntilNextLocalDay,
  getMillisecondsUntilNextLocalMinute,
  getTodoDueDatePresentation,
  matchesDateFilter,
  searchTodoHierarchy
} from "./dateReview";

const todos: TodoItem[] = [
  { id: "parent", priority: "P0", text: "Parent", completed: false, createdAt: "2026-07-01T01:00:00+08:00" },
  { id: "child", parentId: "parent", priority: "P0", text: "Child", completed: false, createdAt: "2026-07-13T08:00:00+08:00", dueDate: "2026-07-12" },
  { id: "done", priority: "P1", text: "Done", completed: true, completedAt: "2026-07-13T09:00:00+08:00" }
];

describe("dateReview", () => {
  it("defaults the UI filter field to completion date", () => {
    expect(DEFAULT_TODO_DATE_FILTER_FIELD).toBe("completedAt");
  });

  it("formats due dates across neutral, imminent, today, overdue, and completed states", () => {
    const today = "2026-07-27";

    expect(getTodoDueDatePresentation({ completed: false }, today)).toEqual({
      state: "none",
      label: "",
      daysFromToday: null
    });
    expect(
      getTodoDueDatePresentation({ completed: false, dueDate: "2026-08-08" }, today)
    ).toMatchObject({ state: "future", label: "截止 8月8日", daysFromToday: 12 });
    expect(
      getTodoDueDatePresentation({ completed: false, dueDate: "2026-07-30" }, today)
    ).toMatchObject({ state: "imminent", label: "剩 3 天 · 7月30日", daysFromToday: 3 });
    expect(
      getTodoDueDatePresentation({ completed: false, dueDate: "2026-07-28" }, today)
    ).toMatchObject({ state: "imminent", label: "明天截止 · 7月28日", daysFromToday: 1 });
    expect(
      getTodoDueDatePresentation({ completed: false, dueDate: today }, today)
    ).toMatchObject({ state: "today", label: "今天截止 · 7月27日", daysFromToday: 0 });
    expect(
      getTodoDueDatePresentation({ completed: false, dueDate: "2026-07-24" }, today)
    ).toMatchObject({ state: "overdue", label: "已逾期 3 天 · 7月24日", daysFromToday: -3 });
    expect(
      getTodoDueDatePresentation({ completed: true, dueDate: "2026-07-24" }, today)
    ).toMatchObject({ state: "completed", label: "截止 7月24日", daysFromToday: -3 });
  });

  it("keeps calendar-day wording stable across year boundaries and local midnight", () => {
    expect(
      getTodoDueDatePresentation(
        { completed: false, dueDate: "2027-01-01" },
        "2026-12-29"
      )
    ).toMatchObject({ state: "imminent", label: "剩 3 天 · 2027年1月1日" });
    expect(getMillisecondsUntilNextLocalDay(new Date(2026, 6, 27, 23, 59, 30))).toBe(
      30_000
    );
    expect(getMillisecondsUntilNextLocalMinute(new Date(2026, 6, 27, 12, 34, 59, 250))).toBe(
      750
    );
  });

  it("shows a same-day deadline countdown and switches to hourly overdue wording", () => {
    const todo: TodoItem = {
      id: "deadline",
      priority: "P0",
      text: "Deadline",
      completed: false,
      dueDate: "2026-07-27",
      reminder: { offsetDays: 0, time: "09:00" }
    };

    expect(
      getTodoDueDatePresentation(todo, todo.dueDate, new Date(2026, 6, 27, 7, 0))
    ).toMatchObject({ state: "today", label: "今天 09:00 截止 · 剩余 2 小时" });
    expect(
      getTodoDueDatePresentation(todo, todo.dueDate, new Date(2026, 6, 27, 8, 42))
    ).toMatchObject({ state: "today", label: "今天 09:00 截止 · 剩余 18 分钟" });
    expect(
      getTodoDueDatePresentation(todo, todo.dueDate, new Date(2026, 6, 27, 9, 0))
    ).toMatchObject({ state: "today", label: "今天 09:00 截止 · 已到截止时间" });
    expect(
      getTodoDueDatePresentation(todo, todo.dueDate, new Date(2026, 6, 27, 9, 18))
    ).toMatchObject({ state: "overdue", label: "今天 09:00 截止 · 已逾期 18 分钟" });
    expect(
      getTodoDueDatePresentation(todo, todo.dueDate, new Date(2026, 6, 27, 11, 0))
    ).toMatchObject({ state: "overdue", label: "今天 09:00 截止 · 已逾期 2 小时" });
  });

  it("keeps the same-day countdown when system notifications are disabled", () => {
    expect(
      getTodoDueDatePresentation(
        {
          completed: false,
          dueDate: "2026-07-27",
          dueTime: "09:00"
        },
        "2026-07-27",
        new Date(2026, 6, 27, 8, 30)
      )
    ).toMatchObject({ state: "today", label: "今天 09:00 截止 · 剩余 30 分钟" });
  });

  it("does not show a deadline countdown after the todo is completed", () => {
    expect(
      getTodoDueDatePresentation(
        {
          completed: true,
          dueDate: "2026-07-27",
          reminder: { offsetDays: 0, time: "09:00" }
        },
        "2026-07-27",
        new Date(2026, 6, 27, 8, 0)
      )
    ).toMatchObject({ state: "completed", label: "截止 7月27日" });
  });

  it("matches creation dates for today, week, month, and custom filters", () => {
    expect(matchesDateFilter(todos[1]!, "createdAt", "today", "2026-07-13")).toBe(true);
    expect(matchesDateFilter(todos[1]!, "createdAt", "week", "2026-07-13")).toBe(true);
    expect(matchesDateFilter(todos[0]!, "createdAt", "month", "2026-07-13")).toBe(true);
    expect(
      matchesDateFilter(todos[0]!, "createdAt", "custom", "2026-07-13", {
        start: "2026-07-01",
        end: "2026-07-13"
      })
    ).toBe(true);
  });

  it("matches completion dates independently from creation dates", () => {
    const todo: TodoItem = {
      id: "completed-later",
      priority: "P1",
      text: "Completed later",
      completed: true,
      createdAt: "2026-07-01T08:00:00+08:00",
      completedAt: "2026-07-13T21:30:00+08:00"
    };

    expect(matchesDateFilter(todo, "completedAt", "today", "2026-07-13")).toBe(true);
    expect(matchesDateFilter(todo, "createdAt", "today", "2026-07-13")).toBe(false);
    expect(matchesDateFilter(todo, "createdAt", "month", "2026-07-13")).toBe(true);
  });

  it("keeps all mode unrestricted and respects completed visibility", () => {
    const completionTodos: TodoItem[] = [
      { id: "parent", priority: "P0", text: "Parent", completed: false },
      {
        id: "child",
        parentId: "parent",
        priority: "P0",
        text: "Completed child",
        completed: true,
        completedAt: "2026-07-13T09:00:00+08:00"
      },
      { id: "legacy", priority: "P1", text: "Legacy completion", completed: true },
      {
        id: "invalid-open",
        priority: "P2",
        text: "Open with stale metadata",
        completed: false,
        completedAt: "2026-07-13T10:00:00+08:00"
      }
    ];

    expect(
      filterTodoHierarchy(completionTodos, "completedAt", "all", false).map(
        (todo) => todo.id
      )
    ).toEqual(["parent", "invalid-open"]);
    expect(
      filterTodoHierarchy(completionTodos, "completedAt", "all", true).map(
        (todo) => todo.id
      )
    ).toEqual(["parent", "child", "legacy", "invalid-open"]);
    expect(
      filterTodoHierarchy(
        completionTodos,
        "completedAt",
        "custom",
        false,
        new Set(),
        { start: "2026-07-13", end: "2026-07-13" }
      )
    ).toEqual([]);
    expect(
      filterTodoHierarchy(
        completionTodos,
        "completedAt",
        "custom",
        true,
        new Set(),
        { start: "2026-07-13", end: "2026-07-13" }
      ).map((todo) => todo.id)
    ).toEqual(["parent", "child"]);
  });

  it("keeps the first record when a remote snapshot repeats a todo id", () => {
    const completedRecord: TodoItem = {
      id: "duplicate",
      priority: "P0",
      text: "Production duplicate",
      completed: true,
      completedAt: "2026-07-21T09:18:12.421+08:00"
    };
    const openReplay: TodoItem = {
      ...completedRecord,
      completed: false
    };
    delete openReplay.completedAt;
    const duplicateTodos = [completedRecord, openReplay];

    expect(deduplicateTodosById(duplicateTodos)).toEqual([completedRecord]);
    expect(
      filterTodoHierarchy(duplicateTodos, "completedAt", "all", false)
    ).toEqual([]);
    expect(
      filterTodoHierarchy(duplicateTodos, "completedAt", "all", true)
    ).toEqual([completedRecord]);
    expect(searchTodoHierarchy(duplicateTodos, "production").todos).toEqual([
      completedRecord
    ]);
    expect(
      createTodoReviewSummary(duplicateTodos, {
        start: "2026-07-21",
        end: "2026-07-21"
      }).completed
    ).toEqual([completedRecord]);
  });

  it("rejects impossible completion dates", () => {
    const todo: TodoItem = {
      id: "invalid-date",
      priority: "P1",
      text: "Invalid completion date",
      completed: true,
      completedAt: "2026-02-31"
    };

    expect(matchesDateFilter(todo, "completedAt", "today", "2026-02-28")).toBe(false);
  });

  it("keeps a parent visible when its child matches", () => {
    expect(
      filterTodoHierarchy(todos, "createdAt", "custom", true, new Set(), {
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

    expect(filterTodoHierarchy(nestedTodos, "createdAt", "all", false).map((todo) => todo.id)).toEqual([
      "parent-a",
      "parent-b"
    ]);
    expect(
      filterTodoHierarchy(
        nestedTodos,
        "createdAt",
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
      matchesDateFilter(todos[0]!, "createdAt", "custom", "2026-07-13", {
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
