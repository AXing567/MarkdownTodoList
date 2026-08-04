import { describe, expect, it } from "vitest";
import { requireFloatingTodoProjections } from "./floatingFocusProjection";

describe("floating focus IPC projection", () => {
  it("preserves exact deadline reminders for roots and subtodos", () => {
    expect(
      requireFloatingTodoProjections([
        {
          ref: { listId: "list-a", todoId: "root" },
          listName: "Work",
          text: "Root",
          priority: "P0",
          dueDate: "2026-08-04",
          reminder: { offsetDays: 0, time: "15:30" },
          subtodos: [
            {
              id: "child",
              text: "Child",
              depth: 1,
              dueDate: "2026-08-04",
              reminder: { offsetDays: 0, time: "16:45" }
            }
          ]
        }
      ])
    ).toMatchObject([
      {
        reminder: { offsetDays: 0, time: "15:30" },
        subtodos: [{ reminder: { offsetDays: 0, time: "16:45" } }]
      }
    ]);
  });

  it("rejects malformed deadline reminders at the IPC boundary", () => {
    expect(() =>
      requireFloatingTodoProjections([
        {
          ref: { listId: "list-a", todoId: "root" },
          listName: "Work",
          text: "Root",
          priority: "P0",
          reminder: { offsetDays: 0, time: "25:00" },
          subtodos: []
        }
      ])
    ).toThrowError("INVALID_FLOATING_FOCUS_PROJECTION");
  });
});
