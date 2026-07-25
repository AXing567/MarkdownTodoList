import { describe, expect, it } from "vitest";
import type { Priority, TodoItem } from "../../shared/todoTypes";
import type { TodoDateFilter } from "./dateReview";
import {
  canDragTodosInView,
  findTodoMoveToTopTarget,
  hasLongPressMoved
} from "./todoMove";

function createTodo(id: string, priority: Priority, parentId?: string): TodoItem {
  const todo: TodoItem = {
    id,
    priority,
    text: id,
    completed: false,
    createdAt: "2026-07-16T08:00:00+08:00"
  };
  return parentId ? { ...todo, parentId } : todo;
}

describe("findTodoMoveToTopTarget", () => {
  it("selects the first root in the current priority", () => {
    const firstRoot = createTodo("first-root", "P1");
    const firstChild = createTodo("first-child", "P1", firstRoot.id);
    const secondRoot = createTodo("second-root", "P1");
    const secondChild = createTodo("second-child", "P1", secondRoot.id);

    expect(
      findTodoMoveToTopTarget([firstRoot, firstChild, secondRoot, secondChild], secondRoot)
    ).toBe(firstRoot);
  });

  it("keeps child moves inside their sibling group", () => {
    const parent = createTodo("parent", "P0");
    const firstChild = createTodo("first-child", "P0", parent.id);
    const otherParentChild = createTodo("other-child", "P0", "other-parent");
    const secondChild = createTodo("second-child", "P0", parent.id);

    expect(
      findTodoMoveToTopTarget(
        [parent, firstChild, otherParentChild, secondChild],
        secondChild
      )
    ).toBe(firstChild);
  });

  it("returns null when the todo is already first in its group", () => {
    const first = createTodo("first", "P2");
    const second = createTodo("second", "P2");

    expect(findTodoMoveToTopTarget([first, second], first)).toBeNull();
  });
});

describe("canDragTodosInView", () => {
  it("allows drag in the complete date view regardless of completed visibility", () => {
    expect(canDragTodosInView(false, "all")).toBe(true);
  });

  it("disables drag while search is active", () => {
    expect(canDragTodosInView(true, "all")).toBe(false);
  });

  it("disables drag for every partial date view", () => {
    const partialFilters: TodoDateFilter[] = ["today", "week", "month", "custom"];
    for (const filter of partialFilters) {
      expect(canDragTodosInView(false, filter)).toBe(false);
    }
  });
});

describe("hasLongPressMoved", () => {
  it("allows small finger movement but cancels an intentional scroll", () => {
    expect(hasLongPressMoved(20, 30, 31, 40)).toBe(false);
    expect(hasLongPressMoved(20, 30, 33, 40)).toBe(true);
  });
});
