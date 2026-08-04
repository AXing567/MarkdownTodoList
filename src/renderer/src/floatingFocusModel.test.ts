import { describe, expect, it } from "vitest";
import {
  createFloatingTodoProjection,
  reconcileFloatingProjection,
  reorderFloatingTodoReferences
} from "./floatingFocusModel";
import type { FloatingFocusPreferences } from "../../shared/floatingFocus";
import type { TodoListDocument, TodoListSummary } from "../../shared/todoTypes";

describe("floating focus projection", () => {
  it("keeps list-scoped identity when todo IDs match", () => {
    const refA = { listId: "list-a", todoId: "same" };
    const refB = { listId: "list-b", todoId: "same" };
    const preferences = createPreferences([refA, refB]);
    const documents = new Map([
      ["list-a", createDocument("list-a", "A", "same", "Alpha")],
      ["list-b", createDocument("list-b", "B", "same", "Beta")]
    ]);

    const result = reconcileFloatingProjection({
      preferences,
      summaries: [createSummary("list-a", "A"), createSummary("list-b", "B")],
      documents,
      failedListIds: new Set(),
      previousTodos: []
    });

    expect(result.todos.map((todo) => todo.text)).toEqual(["Alpha", "Beta"]);
  });

  it("projects only unfinished descendants with their hierarchy depth", () => {
    const document = createDocument("list-a", "A", "root", "Root");
    document.todos.push(
      { id: "done", parentId: "root", text: "Done", priority: "P0", completed: true },
      { id: "open", parentId: "root", text: "Open", priority: "P0", completed: false },
      { id: "nested", parentId: "open", text: "Nested", priority: "P0", completed: false }
    );

    expect(
      createFloatingTodoProjection(document, { listId: "list-a", todoId: "root" })?.subtodos
    ).toEqual([
      { id: "open", text: "Open", depth: 1 },
      { id: "nested", text: "Nested", depth: 2 }
    ]);
  });

  it("projects exact deadline reminders for the root and unfinished descendants", () => {
    const document = createDocument("list-a", "A", "root", "Root");
    document.todos[0] = {
      ...document.todos[0]!,
      dueDate: "2026-08-04",
      reminder: { offsetDays: 0, time: "15:30" }
    };
    document.todos.push({
      id: "child",
      parentId: "root",
      text: "Child",
      priority: "P0",
      completed: false,
      dueDate: "2026-08-04",
      reminder: { offsetDays: 0, time: "16:45" }
    });

    expect(
      createFloatingTodoProjection(document, { listId: "list-a", todoId: "root" })
    ).toMatchObject({
      dueDate: "2026-08-04",
      reminder: { offsetDays: 0, time: "15:30" },
      subtodos: [
        {
          id: "child",
          dueDate: "2026-08-04",
          reminder: { offsetDays: 0, time: "16:45" }
        }
      ]
    });
  });

  it("removes completed items but retains the last projection for a failed read", () => {
    const removedRef = { listId: "list-a", todoId: "done" };
    const retainedRef = { listId: "list-b", todoId: "open" };
    const previous = {
      ref: retainedRef,
      listName: "B",
      text: "Last known",
      priority: "P1" as const,
      subtodos: []
    };
    const completedDocument = createDocument("list-a", "A", "done", "Done");
    completedDocument.todos[0] = { ...completedDocument.todos[0]!, completed: true };

    const result = reconcileFloatingProjection({
      preferences: createPreferences([removedRef, retainedRef]),
      summaries: [createSummary("list-a", "A"), createSummary("list-b", "B")],
      documents: new Map([["list-a", completedDocument]]),
      failedListIds: new Set(["list-b"]),
      previousTodos: [previous]
    });

    expect(result.items).toEqual([retainedRef]);
    expect(result.todos).toEqual([previous]);
  });

  it("retains a temporarily missing list until the caller confirms removal", () => {
    const ref = { listId: "list-a", todoId: "todo-a" };
    const previous = {
      ref,
      listName: "A",
      text: "Last known",
      priority: "P0" as const,
      subtodos: []
    };

    const result = reconcileFloatingProjection({
      preferences: createPreferences([ref]),
      summaries: [],
      documents: new Map(),
      failedListIds: new Set(),
      retainedTodoKeys: new Set([JSON.stringify([ref.listId, ref.todoId])]),
      previousTodos: [previous]
    });

    expect(result).toEqual({ items: [ref], todos: [previous] });
  });

  it("reorders locally without changing the references", () => {
    const first = { listId: "list", todoId: "first" };
    const second = { listId: "list", todoId: "second" };
    const third = { listId: "list", todoId: "third" };
    expect(reorderFloatingTodoReferences([first, second, third], third, first)).toEqual([
      third,
      first,
      second
    ]);
  });
});

function createPreferences(
  items: FloatingFocusPreferences["items"]
): FloatingFocusPreferences {
  return { version: 1, items, expandedTodoKeys: [], opacity: 0.92 };
}

function createDocument(
  id: string,
  name: string,
  todoId: string,
  text: string
): TodoListDocument {
  return {
    id,
    name,
    storage: "remote",
    filePath: "",
    updatedAt: "2026-07-31T00:00:00.000Z",
    todos: [{ id: todoId, text, priority: "P0", completed: false }],
    reviews: []
  };
}

function createSummary(id: string, name: string): TodoListSummary {
  return {
    id,
    name,
    storage: "remote",
    filePath: "",
    updatedAt: "2026-07-31T00:00:00.000Z"
  };
}
