import type { TodoItem } from "../../shared/todoTypes";
import type { TodoDateFilter } from "./dateReview";

export const todoLongPressMoveTolerance = 12;

export function canDragTodosInView(
  isSearchActive: boolean,
  dateFilter: TodoDateFilter
): boolean {
  return !isSearchActive && dateFilter === "all";
}

export function findTodoMoveToTopTarget(todos: TodoItem[], todo: TodoItem): TodoItem | null {
  const target = todos.find(
    (item) => item.priority === todo.priority && item.parentId === todo.parentId
  );
  return target && target.id !== todo.id ? target : null;
}

export function hasLongPressMoved(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number
): boolean {
  return (
    Math.abs(currentX - startX) > todoLongPressMoveTolerance ||
    Math.abs(currentY - startY) > todoLongPressMoveTolerance
  );
}
