import { describe, expect, it } from "vitest";
import {
  applySyncOperation,
  createEmptySnapshot,
  exportListToMarkdown,
  reconcileScheduledRecurringSnapshot,
  SyncModelError
} from "./syncModel";
import type { SyncOperation, SyncServerSnapshot, TodoItem } from "./todoTypes";

describe("syncModel", () => {
  it("renames a list while preserving its identity, path, and todos", () => {
    const created = applySyncOperation(createEmptySnapshot(), {
      id: "create-list-to-rename",
      type: "createList",
      createdAt: "2026-08-05T08:00:00.000Z",
      payload: { listId: "stable-list-id", name: "Original" }
    });
    const withTodo = applySyncOperation(created, {
      id: "add-before-rename",
      type: "addTodo",
      createdAt: "2026-08-05T08:01:00.000Z",
      payload: {
        listId: "stable-list-id",
        todoId: "stable-todo-id",
        priority: "P1",
        text: "Keep me"
      }
    });
    const renamed = applySyncOperation(withTodo, {
      id: "rename-list",
      type: "renameList",
      createdAt: "2026-08-05T08:02:00.000Z",
      payload: { listId: "stable-list-id", name: "  Renamed   list  " }
    });

    expect(renamed.lists[0]).toEqual(
      expect.objectContaining({
        id: "stable-list-id",
        name: "Renamed list",
        filePath: "remote://stable-list-id",
        updatedAt: "2026-08-05T08:02:00.000Z",
        version: renamed.version
      })
    );
    expect(renamed.lists[0]?.todos).toEqual(withTodo.lists[0]?.todos);
    expect(() =>
      applySyncOperation(renamed, {
        id: "rename-list-empty",
        type: "renameList",
        createdAt: "2026-08-05T08:03:00.000Z",
        payload: { listId: "stable-list-id", name: "   " }
      })
    ).toThrowError(expect.objectContaining({ code: "EMPTY_LIST_NAME" }));
  });

  it("treats a replayed add operation as idempotent", () => {
    const created = applySyncOperation(createEmptySnapshot(), {
      id: "create-idempotent-list",
      type: "createList",
      createdAt: "2026-07-21T00:00:00.000Z",
      payload: { listId: "idempotent-list", name: "Idempotent" }
    });
    const addTodo: SyncOperation = {
      id: "add-idempotent-todo",
      type: "addTodo",
      createdAt: "2026-07-21T00:01:00.000Z",
      payload: {
        listId: "idempotent-list",
        todoId: "same-todo-id",
        priority: "P0",
        text: "Only once"
      }
    };

    const added = applySyncOperation(created, addTodo);
    const replayed = applySyncOperation(added, {
      ...addTodo,
      id: "replay-with-different-operation-id",
      payload: { ...addTodo.payload, text: "Replay must not replace the first record" }
    });
    const updated = applySyncOperation(replayed, {
      id: "update-after-replay",
      type: "updateTodo",
      createdAt: "2026-07-21T00:02:00.000Z",
      payload: {
        listId: "idempotent-list",
        todoId: "same-todo-id",
        text: "Updated after replay"
      }
    });

    expect(replayed).toBe(added);
    expect(replayed.lists[0]?.todos).toEqual([
      expect.objectContaining({ id: "same-todo-id", text: "Only once" })
    ]);
    expect(updated.lists[0]?.todos).toEqual([
      expect.objectContaining({
        id: "same-todo-id",
        text: "Updated after replay",
        version: updated.version
      })
    ]);
  });

  it("rejects inconsistent scheduled occurrence identity", () => {
    const snapshot = applySyncOperation(createEmptySnapshot(), {
      id: "create-series-validation",
      type: "createList",
      createdAt: "2026-07-16T00:00:00.000Z",
      payload: { listId: "series-validation", name: "Reports" }
    });
    const operation: SyncOperation = {
      id: "add-invalid-series",
      type: "addTodo",
      createdAt: "2026-07-16T00:01:00.000Z",
      payload: {
        listId: "series-validation",
        todoId: "report-source",
        priority: "P1",
        text: "Submit report",
        dueDate: "2026-07-15",
        recurrence: { unit: "week", interval: 1, weekdays: [3, 5] },
        recurrenceSeries: {
          id: "series-report",
          anchorDate: "2026-07-15",
          occurrenceDate: "2026-07-15"
        },
        recurrenceKey: "series-report:2026-07-17"
      }
    };

    expect(() => applySyncOperation(snapshot, operation)).toThrowError(
      expect.objectContaining({ code: "INVALID_RECURRENCE" })
    );
    expect(() =>
      applySyncOperation(snapshot, {
        ...operation,
        id: "add-invalid-series-date",
        payload: {
          ...operation.payload,
          dueDate: "2026-07-16",
          recurrenceKey: "series-report:2026-07-15"
        }
      })
    ).toThrowError(expect.objectContaining({ code: "INVALID_RECURRENCE" }));

    const validSnapshot = applySyncOperation(snapshot, {
      ...operation,
      id: "add-valid-series",
      payload: {
        ...operation.payload,
        recurrenceKey: "series-report:2026-07-15"
      }
    });
    expect(() =>
      applySyncOperation(validSnapshot, {
        id: "update-invalid-series-date",
        type: "updateTodo",
        createdAt: "2026-07-16T00:02:00.000Z",
        payload: {
          listId: "series-validation",
          todoId: "report-source",
          text: "Submit report",
          dueDate: "2026-07-16"
        }
      })
    ).toThrowError(expect.objectContaining({ code: "INVALID_RECURRENCE" }));
  });

  it("keeps one scheduled occurrence and advances completion or deletion", () => {
    let snapshot = applySyncOperation(createEmptySnapshot(), {
      id: "create-multi-weekday",
      type: "createList",
      createdAt: "2026-07-16T00:00:00.000Z",
      payload: { listId: "multi", name: "Reports" }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "add-multi-weekday",
      type: "addTodo",
      createdAt: "2026-07-16T00:01:00.000Z",
      payload: {
        listId: "multi",
        todoId: "report-source",
        priority: "P1",
        text: "Submit report",
        dueDate: "2026-07-17",
        recurrence: {
          unit: "week",
          interval: 1,
          weekdays: [3, 5],
          timeZone: "Asia/Shanghai"
        },
        recurrenceSeries: {
          id: "series-report",
          anchorDate: "2026-07-17",
          occurrenceDate: "2026-07-17"
        },
        reminder: { offsetDays: 0, time: "09:00" }
      }
    });

    expect(snapshot.lists[0]?.todos.map((todo) => todo.dueDate)).toEqual(["2026-07-17"]);

    snapshot = applySyncOperation(snapshot, {
      id: "complete-wednesday",
      type: "toggleTodo",
      createdAt: "2026-07-17T00:02:00.000Z",
      payload: {
        listId: "multi",
        todoId: "report-source",
        completed: true,
        completedAt: "2026-07-17T08:02:00+08:00"
      }
    });

    expect(snapshot.lists[0]?.todos.find((todo) => todo.dueDate === "2026-07-22")).toEqual(
      expect.objectContaining({ completed: false, recurrenceKey: "series-report:2026-07-22" })
    );

    const wednesday = snapshot.lists[0]?.todos.find((todo) => todo.dueDate === "2026-07-22");
    if (!wednesday) throw new Error("Expected Wednesday occurrence");
    snapshot = applySyncOperation(snapshot, {
      id: "delete-wednesday",
      type: "deleteTodo",
      createdAt: "2026-07-17T00:03:00.000Z",
      payload: { listId: "multi", todoId: wednesday.id }
    });
    expect(snapshot.lists[0]?.todos.some((todo) => todo.dueDate === "2026-07-22")).toBe(false);
    expect(snapshot.lists[0]?.todos.some((todo) => todo.dueDate === "2026-07-24")).toBe(true);
    expect(
      snapshot.lists[0]?.todos.some((todo) =>
        todo.recurrence?.skippedDates?.includes("2026-07-22")
      )
    ).toBe(true);

    snapshot = applySyncOperation(snapshot, {
      id: "stop-series",
      type: "updateTodo",
      createdAt: "2026-07-16T00:04:00.000Z",
      payload: {
        listId: "multi",
        todoId: "report-source",
        text: "Submit report",
        recurrence: null,
        recurrenceSeries: null
      }
    });
    expect(snapshot.lists[0]?.todos).toHaveLength(1);
    expect(snapshot.lists[0]?.todos[0]?.recurrenceSeries).toBeUndefined();
  });

  it("converges old remote snapshots with surplus future occurrences", () => {
    const recurrence = {
      unit: "week" as const,
      interval: 1,
      weekdays: [1, 3] as const,
      timeZone: "Asia/Shanghai"
    };
    const todos: TodoItem[] = ["2026-07-20", "2026-07-22", "2026-07-27"].map(
      (occurrenceDate, index) => ({
        id: index === 0 ? "source" : `recurring-series-monday-${occurrenceDate.replaceAll("-", "")}`,
        priority: "P2",
        text: "Fill report form",
        completed: false,
        dueDate: occurrenceDate,
        recurrence: { ...recurrence, weekdays: [...recurrence.weekdays] },
        recurrenceSeries: {
          id: "series-monday",
          anchorDate: "2026-07-20",
          occurrenceDate
        },
        recurrenceKey: `series-monday:${occurrenceDate}`
      })
    );
    const snapshot: SyncServerSnapshot = {
      version: 8,
      ruleReviews: [],
      lists: [
        {
          id: "legacy-series",
          name: "Reports",
          filePath: "remote://legacy-series",
          storage: "remote",
          updatedAt: "2026-07-19T00:00:00.000Z",
          version: 8,
          todos
        }
      ]
    };

    const first = reconcileScheduledRecurringSnapshot(
      snapshot,
      new Date("2026-07-20T00:00:00.000Z")
    );
    const second = reconcileScheduledRecurringSnapshot(
      first,
      new Date("2026-07-20T00:00:00.000Z")
    );

    expect(first.version).toBe(9);
    expect(first.lists[0]?.todos.map((todo) => todo.dueDate)).toEqual(["2026-07-20"]);
    expect(second).toBe(first);
  });

  it("creates one next occurrence for repeated remote completion operations", () => {
    let snapshot = applySyncOperation(createEmptySnapshot(), {
      id: "create",
      type: "createList",
      createdAt: "2026-07-14T08:00:00.000Z",
      payload: { listId: "list", name: "Recurring" }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "add",
      type: "addTodo",
      createdAt: "2026-07-14T08:01:00.000Z",
      payload: {
        listId: "list",
        todoId: "source",
        priority: "P0",
        text: "Daily standup",
        dueDate: "2026-07-01",
        recurrence: { unit: "day", interval: 1 },
        reminder: { offsetDays: 0, time: "09:00" }
      }
    });
    const complete: SyncOperation = {
      id: "complete",
      type: "toggleTodo",
      createdAt: "2026-07-14T08:02:00.000Z",
      payload: {
        listId: "list",
        todoId: "source",
        completed: true,
        completedAt: "2026-07-14T08:02:00.000Z"
      }
    };

    snapshot = applySyncOperation(snapshot, complete);
    snapshot = applySyncOperation(snapshot, complete);

    expect(snapshot.lists[0]?.todos).toHaveLength(2);
    expect(snapshot.lists[0]?.todos[1]).toEqual(
      expect.objectContaining({
        id: "recurring-source-20260714080200000",
        completed: false,
        dueDate: "2026-07-15",
        recurrenceKey: "source:2026-07-14T08:02:00.000Z",
        reminder: { offsetDays: 0, time: "09:00" }
      })
    );
  });

  it("keeps a recurring child under its parent when creating the next occurrence", () => {
    let snapshot = applySyncOperation(createEmptySnapshot(), {
      id: "create",
      type: "createList",
      createdAt: "2026-07-14T08:00:00.000Z",
      payload: { listId: "list", name: "Recurring child" }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "parent",
      type: "addTodo",
      createdAt: "2026-07-14T08:01:00.000Z",
      payload: { listId: "list", todoId: "parent", priority: "P1", text: "Parent" }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "child",
      type: "addTodo",
      createdAt: "2026-07-14T08:02:00.000Z",
      payload: {
        listId: "list",
        todoId: "child",
        parentId: "parent",
        priority: "P1",
        text: "Weekly child",
        recurrence: { unit: "week", interval: 1 }
      }
    });

    snapshot = applySyncOperation(snapshot, {
      id: "complete-child",
      type: "toggleTodo",
      createdAt: "2026-07-14T08:03:00.000Z",
      payload: {
        listId: "list",
        todoId: "child",
        completed: true,
        completedAt: "2026-07-14T08:03:00.000Z"
      }
    });

    expect(snapshot.lists[0]?.todos[2]).toEqual(
      expect.objectContaining({
        parentId: "parent",
        priority: "P1",
        text: "Weekly child",
        completed: false,
        recurrence: { unit: "week", interval: 1 }
      })
    );
  });

  it("sets and clears reminder rules through remote updates", () => {
    let snapshot = applySyncOperation(createEmptySnapshot(), {
      id: "create-reminder-list",
      type: "createList",
      createdAt: "2026-07-15T08:00:00.000Z",
      payload: { listId: "list", name: "Reminders" }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "add-reminder-todo",
      type: "addTodo",
      createdAt: "2026-07-15T08:01:00.000Z",
      payload: {
        listId: "list",
        todoId: "todo",
        priority: "P0",
        text: "Submit report",
        dueDate: "2026-07-20"
      }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "set-reminder",
      type: "updateTodo",
      createdAt: "2026-07-15T08:02:00.000Z",
      payload: {
        listId: "list",
        todoId: "todo",
        text: "Submit report",
        reminder: { offsetDays: 3, time: "08:15" }
      }
    });
    expect(snapshot.lists[0]?.todos[0]?.reminder).toEqual({ offsetDays: 3, time: "08:15" });

    snapshot = applySyncOperation(snapshot, {
      id: "clear-reminder",
      type: "updateTodo",
      createdAt: "2026-07-15T08:03:00.000Z",
      payload: {
        listId: "list",
        todoId: "todo",
        text: "Submit report",
        reminder: null
      }
    });
    expect(snapshot.lists[0]?.todos[0]).not.toHaveProperty("reminder");
  });

  it("preserves monthly deadline time and restores the requested month-end day", () => {
    let snapshot = applySyncOperation(createEmptySnapshot(), {
      id: "create-monthly-list",
      type: "createList",
      createdAt: "2026-01-01T08:00:00.000Z",
      payload: { listId: "list", name: "Monthly" }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "add-monthly-todo",
      type: "addTodo",
      createdAt: "2026-01-01T08:01:00.000Z",
      payload: {
        listId: "list",
        todoId: "month-end",
        priority: "P0",
        text: "Close books",
        dueDate: "2026-01-31",
        dueTime: "18:30",
        recurrence: { unit: "month", interval: 1, dayOfMonth: 31 }
      }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "complete-january",
      type: "toggleTodo",
      createdAt: "2026-01-31T18:30:00+08:00",
      payload: {
        listId: "list",
        todoId: "month-end",
        completed: true,
        completedAt: "2026-01-31T18:30:00+08:00"
      }
    });
    const february = snapshot.lists[0]?.todos.find((todo) => todo.dueDate === "2026-02-28");
    expect(february).toEqual(
      expect.objectContaining({
        completed: false,
        dueTime: "18:30",
        recurrence: { unit: "month", interval: 1, dayOfMonth: 31 }
      })
    );
    if (!february) throw new Error("Expected February occurrence");

    snapshot = applySyncOperation(snapshot, {
      id: "complete-february",
      type: "toggleTodo",
      createdAt: "2026-02-28T18:30:00+08:00",
      payload: {
        listId: "list",
        todoId: february.id,
        completed: true,
        completedAt: "2026-02-28T18:30:00+08:00"
      }
    });

    expect(snapshot.lists[0]?.todos.filter((todo) => !todo.completed)).toEqual([
      expect.objectContaining({ dueDate: "2026-03-31", dueTime: "18:30" })
    ]);
  });

  it("persists review records through sync and markdown export", () => {
    let snapshot = applySyncOperation(createEmptySnapshot(), {
      id: "create",
      type: "createList",
      createdAt: "2026-07-13T08:00:00.000Z",
      payload: { listId: "list", name: "Reviews" }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "save-review",
      type: "saveReview",
      createdAt: "2026-07-13T09:00:00.000Z",
      payload: {
        listId: "list",
        reviewId: "review-1",
        startDate: "2026-07-01",
        endDate: "2026-07-13",
        content: "AI review result",
        prompt: "Custom prompt"
      }
    });

    expect(snapshot.lists[0]?.reviews?.[0]).toEqual(
      expect.objectContaining({ id: "review-1", prompt: "Custom prompt" })
    );
    expect(exportListToMarkdown(snapshot.lists[0]!).markdown).toContain("<!-- todo-review:");
  });

  it("upserts one system rule review per date and preserves legacy snapshots", () => {
    const legacySnapshot = { version: 0, lists: [] } as unknown as SyncServerSnapshot;
    const firstOperation: SyncOperation = {
      id: "save-rule-review-1",
      type: "saveRuleReview",
      createdAt: "2026-07-27T12:00:00.000Z",
      payload: createRuleReviewPayload("第一版", "2026-07-27T12:00:00.000Z")
    };
    const first = applySyncOperation(legacySnapshot, firstOperation);
    const second = applySyncOperation(first, {
      id: "save-rule-review-2",
      type: "saveRuleReview",
      createdAt: "2026-07-27T13:00:00.000Z",
      payload: createRuleReviewPayload("第二版", "2026-07-27T13:00:00.000Z")
    });

    expect(first.ruleReviews).toHaveLength(1);
    expect(second.ruleReviews).toEqual([
      expect.objectContaining({ id: "rule:daily:2026-07-27", content: "第二版" })
    ]);
  });

  it("rejects inconsistent system rule review statistics", () => {
    const payload = createRuleReviewPayload("复盘", "2026-07-27T12:00:00.000Z");
    expect(() =>
      applySyncOperation(createEmptySnapshot(), {
        id: "save-invalid-rule-review",
        type: "saveRuleReview",
        createdAt: "2026-07-27T12:00:00.000Z",
        payload: {
          ...payload,
          statistics: { ...payload.statistics, rootCompleted: 2 }
        }
      })
    ).toThrowError(expect.objectContaining({ code: "INVALID_RULE_REVIEW" }));
  });

  it("adds child todos and deletes them with their parent", () => {
    let snapshot = applySyncOperation(createEmptySnapshot(), {
      id: "create",
      type: "createList",
      createdAt: "2026-07-13T00:00:00.000Z",
      payload: { listId: "list", name: "Nested" }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "parent",
      type: "addTodo",
      createdAt: "2026-07-13T00:01:00.000Z",
      payload: { listId: "list", todoId: "todo-parent", priority: "P0", text: "Parent" }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "child",
      type: "addTodo",
      createdAt: "2026-07-13T00:02:00.000Z",
      payload: {
        listId: "list",
        todoId: "todo-child",
        parentId: "todo-parent",
        priority: "P0",
        text: "Child"
      }
    });
    expect(snapshot.lists[0]?.todos[1]?.parentId).toBe("todo-parent");

    snapshot = applySyncOperation(snapshot, {
      id: "delete",
      type: "deleteTodo",
      createdAt: "2026-07-13T00:03:00.000Z",
      payload: { listId: "list", todoId: "todo-parent" }
    });
    expect(snapshot.lists[0]?.todos).toEqual([]);
  });

  it("imports markdown into a remote list and exports it back", () => {
    const snapshot = applySyncOperation(createEmptySnapshot(), {
      id: "op-import",
      type: "importMarkdown",
      createdAt: "2026-06-15T00:00:00.000Z",
      payload: {
        listId: "list-1",
        name: "Work",
        markdown: "# P0\n- [ ] Ship sync\n\n# P1\n- [x] Review\n"
      }
    });

    expect(snapshot.version).toBe(1);
    expect(snapshot.lists[0]).toEqual(
      expect.objectContaining({
        id: "list-1",
        name: "Work",
        storage: "remote",
        version: 1
      })
    );
    expect(snapshot.lists[0]?.todos).toEqual([
      expect.objectContaining({ priority: "P0", text: "Ship sync", completed: false }),
      expect.objectContaining({ priority: "P1", text: "Review", completed: true })
    ]);

    expect(exportListToMarkdown(snapshot.lists[0]!).markdown).toContain("- [ ] Ship sync");
  });

  it("preserves todo date metadata through markdown import and export", () => {
    const snapshot = applySyncOperation(createEmptySnapshot(), {
      id: "op-import",
      type: "importMarkdown",
      createdAt: "2026-07-13T10:00:00.000Z",
      payload: {
        listId: "list-1",
        name: "Work",
        markdown:
          "# P0\n- [x] Ship date records\n" +
          '<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z","dueDate":"2026-07-14","completedAt":"2026-07-13T09:00:00.000Z"} -->\n'
      }
    });

    expect(snapshot.lists[0]?.todos[0]).toEqual(
      expect.objectContaining({
        createdAt: "2026-07-13T08:00:00.000Z",
        dueDate: "2026-07-14",
        completedAt: "2026-07-13T09:00:00.000Z",
        updatedAt: "2026-07-13T10:00:00.000Z",
        version: 1
      })
    );
    expect(exportListToMarkdown(snapshot.lists[0]!).markdown).toContain(
      '<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z","dueDate":"2026-07-14","completedAt":"2026-07-13T09:00:00.000Z"} -->'
    );
  });

  it("replaces an existing remote list when importing the same list id", () => {
    const imported = applySyncOperation(createEmptySnapshot(), {
      id: "op-import",
      type: "importMarkdown",
      createdAt: "2026-06-15T00:00:00.000Z",
      payload: {
        listId: "list-1",
        name: "Work",
        markdown: "# P0\n- [ ] Old item\n"
      }
    });

    const restored = applySyncOperation(imported, {
      id: "op-restore",
      type: "importMarkdown",
      createdAt: "2026-06-15T00:01:00.000Z",
      payload: {
        listId: "list-1",
        name: "Work",
        markdown: "# P0\n- [x] Restored item\n\n# P1\n\n# P2\n"
      }
    });

    expect(restored.lists).toHaveLength(1);
    expect(restored.lists[0]?.todos).toEqual([
      expect.objectContaining({ text: "Restored item", completed: true })
    ]);
    expect(exportListToMarkdown(restored.lists[0]!).markdown).not.toContain("Old item");
  });

  it("applies todo mutations with increasing versions", () => {
    const createList: SyncOperation = {
      id: "op-create",
      type: "createList",
      createdAt: "2026-06-15T00:00:00.000Z",
      payload: { listId: "list-1", name: "Today" }
    };
    const addTodo: SyncOperation = {
      id: "op-add",
      type: "addTodo",
      createdAt: "2026-06-15T00:01:00.000Z",
      payload: { listId: "list-1", todoId: "todo-1", priority: "P0", text: "Build" }
    };
    const updateTodo: SyncOperation = {
      id: "op-update",
      type: "updateTodo",
      createdAt: "2026-06-15T00:02:00.000Z",
      payload: { listId: "list-1", todoId: "todo-1", text: "Build sync" }
    };
    const toggleTodo: SyncOperation = {
      id: "op-toggle",
      type: "toggleTodo",
      createdAt: "2026-06-15T00:03:00.000Z",
      payload: { listId: "list-1", todoId: "todo-1", completed: true }
    };

    const snapshot = [createList, addTodo, updateTodo, toggleTodo].reduce(
      (currentSnapshot, operation) => applySyncOperation(currentSnapshot, operation),
      createEmptySnapshot()
    );

    expect(snapshot.version).toBe(4);
    expect(snapshot.lists[0]?.updatedAt).toBe("2026-06-15T00:03:00.000Z");
    expect(snapshot.lists[0]?.todos[0]).toEqual(
      expect.objectContaining({
        text: "Build sync",
        completed: true,
        version: 4
      })
    );
  });

  it("reorders todos only within the same priority", () => {
    let snapshot = createEmptySnapshot();
    for (const operation of [
      {
        id: "op-create",
        type: "createList",
        createdAt: "2026-06-15T00:00:00.000Z",
        payload: { listId: "list-1", name: "Today" }
      },
      {
        id: "op-add-1",
        type: "addTodo",
        createdAt: "2026-06-15T00:01:00.000Z",
        payload: { listId: "list-1", todoId: "todo-1", priority: "P0", text: "First" }
      },
      {
        id: "op-add-2",
        type: "addTodo",
        createdAt: "2026-06-15T00:02:00.000Z",
        payload: { listId: "list-1", todoId: "todo-2", priority: "P0", text: "Second" }
      },
      {
        id: "op-reorder",
        type: "reorderTodo",
        createdAt: "2026-06-15T00:03:00.000Z",
        payload: { listId: "list-1", todoId: "todo-2", targetTodoId: "todo-1" }
      }
    ] satisfies SyncOperation[]) {
      snapshot = applySyncOperation(snapshot, operation);
    }

    expect(snapshot.lists[0]?.todos.map((todo) => todo.id)).toEqual(["todo-2", "todo-1"]);
  });

  it("moves a root family atomically across priorities", () => {
    let snapshot = createEmptySnapshot();
    const operations: SyncOperation[] = [
      {
        id: "create",
        type: "createList",
        createdAt: "2026-07-15T08:00:00.000Z",
        payload: { listId: "list", name: "Move" }
      },
      {
        id: "parent",
        type: "addTodo",
        createdAt: "2026-07-15T08:01:00.000Z",
        payload: { listId: "list", todoId: "parent", priority: "P1", text: "Parent" }
      },
      {
        id: "child",
        type: "addTodo",
        createdAt: "2026-07-15T08:02:00.000Z",
        payload: {
          listId: "list",
          todoId: "child",
          parentId: "parent",
          priority: "P1",
          text: "Child"
        }
      },
      {
        id: "target",
        type: "addTodo",
        createdAt: "2026-07-15T08:03:00.000Z",
        payload: { listId: "list", todoId: "target", priority: "P2", text: "Target" }
      },
      {
        id: "move",
        type: "moveTodo",
        createdAt: "2026-07-15T08:04:00.000Z",
        payload: {
          listId: "list",
          todoId: "parent",
          targetPriority: "P2",
          targetTodoId: "target"
        }
      }
    ];
    for (const operation of operations) snapshot = applySyncOperation(snapshot, operation);

    expect(snapshot.lists[0]?.todos.map((todo) => todo.id)).toEqual([
      "parent",
      "child",
      "target"
    ]);
    expect(snapshot.lists[0]?.todos.map((todo) => todo.priority)).toEqual([
      "P2",
      "P2",
      "P2"
    ]);
    expect(snapshot.lists[0]?.todos[1]?.parentId).toBe("parent");
  });

  it("rejects independent child moves", () => {
    let snapshot = createEmptySnapshot();
    snapshot = applySyncOperation(snapshot, {
      id: "create",
      type: "createList",
      createdAt: "2026-07-15T08:00:00.000Z",
      payload: { listId: "list", name: "Move" }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "parent",
      type: "addTodo",
      createdAt: "2026-07-15T08:01:00.000Z",
      payload: { listId: "list", todoId: "parent", priority: "P0", text: "Parent" }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "child",
      type: "addTodo",
      createdAt: "2026-07-15T08:02:00.000Z",
      payload: {
        listId: "list",
        todoId: "child",
        parentId: "parent",
        priority: "P0",
        text: "Child"
      }
    });

    expect(() =>
      applySyncOperation(snapshot, {
        id: "move",
        type: "moveTodo",
        createdAt: "2026-07-15T08:03:00.000Z",
        payload: { listId: "list", todoId: "child", targetPriority: "P2" }
      })
    ).toThrow("子待办需要跟随父待办移动");
  });

  it("records created and completed dates for remote todo operations", () => {
    const created = applySyncOperation(createEmptySnapshot(), {
      id: "op-create",
      type: "createList",
      createdAt: "2026-07-13T08:00:00.000Z",
      payload: { listId: "list-1", name: "Today" }
    });
    const added = applySyncOperation(created, {
      id: "op-add",
      type: "addTodo",
      createdAt: "2026-07-13T08:01:00.000Z",
      payload: {
        listId: "list-1",
        todoId: "todo-1",
        priority: "P0",
        text: "Build date records",
        dueDate: "2026-07-14"
      }
    });
    const completed = applySyncOperation(added, {
      id: "op-toggle-done",
      type: "toggleTodo",
      createdAt: "2026-07-13T08:02:00.000Z",
      payload: { listId: "list-1", todoId: "todo-1", completed: true }
    });
    const reopened = applySyncOperation(completed, {
      id: "op-toggle-open",
      type: "toggleTodo",
      createdAt: "2026-07-13T08:03:00.000Z",
      payload: { listId: "list-1", todoId: "todo-1", completed: false }
    });

    expect(added.lists[0]?.todos[0]).toEqual(
      expect.objectContaining({
        createdAt: "2026-07-13T08:01:00.000Z",
        dueDate: "2026-07-14",
        completed: false
      })
    );
    expect(completed.lists[0]?.todos[0]).toEqual(
      expect.objectContaining({
        completed: true,
        completedAt: "2026-07-13T08:02:00.000Z"
      })
    );
    expect(reopened.lists[0]?.todos[0]).toEqual(
      expect.objectContaining({
        createdAt: "2026-07-13T08:01:00.000Z",
        dueDate: "2026-07-14",
        completed: false
      })
    );
    expect(reopened.lists[0]?.todos[0]?.completedAt).toBeUndefined();
  });

  it("records explicitly provided date metadata for remote todo operations", () => {
    let snapshot = createEmptySnapshot();
    for (const operation of [
      {
        id: "op-create",
        type: "createList",
        createdAt: "2026-07-13T08:00:00.000Z",
        payload: { listId: "list-1", name: "Today" }
      },
      {
        id: "op-add",
        type: "addTodo",
        createdAt: "2026-07-13T08:01:00.000Z",
        payload: {
          listId: "list-1",
          todoId: "todo-1",
          priority: "P0",
          text: "Build date records",
          dueDate: "2026-07-14"
        }
      },
      {
        id: "op-toggle-done",
        type: "toggleTodo",
        createdAt: "2026-07-13T08:02:00.000Z",
        payload: {
          listId: "list-1",
          todoId: "todo-1",
          completed: true,
          completedAt: "2026-07-13T09:00:00.000Z"
        }
      }
    ] satisfies SyncOperation[]) {
      snapshot = applySyncOperation(snapshot, operation);
    }

    expect(snapshot.lists[0]?.todos[0]).toEqual(
      expect.objectContaining({
        createdAt: "2026-07-13T08:01:00.000Z",
        dueDate: "2026-07-14",
        completed: true,
        completedAt: "2026-07-13T09:00:00.000Z"
      })
    );
  });

  it("throws model errors for missing lists and empty todo text", () => {
    expect(() =>
      applySyncOperation(createEmptySnapshot(), {
        id: "op-add",
        type: "addTodo",
        createdAt: "2026-06-15T00:00:00.000Z",
        payload: { listId: "missing", todoId: "todo-1", priority: "P0", text: "Build" }
      })
    ).toThrow(SyncModelError);

    const snapshot = applySyncOperation(createEmptySnapshot(), {
      id: "op-create",
      type: "createList",
      createdAt: "2026-06-15T00:00:00.000Z",
      payload: { listId: "list-1", name: "Today" }
    });

    expect(() =>
      applySyncOperation(snapshot, {
        id: "op-add-empty",
        type: "addTodo",
        createdAt: "2026-06-15T00:00:00.000Z",
        payload: { listId: "list-1", todoId: "todo-1", priority: "P0", text: "  " }
      })
    ).toThrow(SyncModelError);
  });

  it("persists Codex projects and replays a task transition without duplicating it", () => {
    let snapshot = applySyncOperation(createEmptySnapshot(), {
      id: "op-create-codex",
      type: "createList",
      createdAt: "2026-08-08T08:00:00.000Z",
      payload: { listId: "list-codex", name: "Codex project" }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "op-add-codex",
      type: "addTodo",
      createdAt: "2026-08-08T08:01:00.000Z",
      payload: {
        listId: "list-codex",
        todoId: "todo-codex",
        priority: "P0",
        text: "Implement the workflow"
      }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "op-project-1",
      type: "saveCodexProject",
      createdAt: "2026-08-08T08:02:00.000Z",
      payload: {
        listId: "list-codex",
        project: {
          id: "project-1",
          name: "Markdown TodoList",
          repository: "AXing567/MarkdownTodoList",
          createdAt: "2026-08-08T08:02:00.000Z",
          updatedAt: "2026-08-08T08:02:00.000Z"
        }
      }
    });
    const delegate = {
      id: "op-delegate-1",
      type: "transitionCodexTask" as const,
      createdAt: "2026-08-08T08:03:00.000Z",
      payload: {
        listId: "list-codex",
        todoId: "todo-codex",
        transition: {
          action: "delegate" as const,
          idempotencyKey: "op-delegate-1",
          expectedRevision: 0,
          at: "2026-08-08T08:03:00.000Z",
          taskId: "task-1",
          projectId: "project-1",
          acceptanceCriteria: ["Tests pass"]
        }
      }
    };

    snapshot = applySyncOperation(snapshot, delegate);
    const replayed = applySyncOperation(snapshot, delegate);

    expect(replayed.lists[0]?.codexProjects).toHaveLength(1);
    expect(replayed.lists[0]?.todos[0]?.codex).toEqual(
      expect.objectContaining({
        taskId: "task-1",
        status: "queued",
        revision: 1,
        lastTransitionId: "op-delegate-1"
      })
    );
    expect(replayed.lists[0]?.codexRuns).toEqual([]);
  });

  it("rejects missing Codex projects and stale task revisions", () => {
    let snapshot = applySyncOperation(createEmptySnapshot(), {
      id: "op-create-codex-errors",
      type: "createList",
      createdAt: "2026-08-08T08:00:00.000Z",
      payload: { listId: "list-codex", name: "Codex project" }
    });
    snapshot = applySyncOperation(snapshot, {
      id: "op-add-codex-errors",
      type: "addTodo",
      createdAt: "2026-08-08T08:01:00.000Z",
      payload: {
        listId: "list-codex",
        todoId: "todo-codex",
        priority: "P0",
        text: "Implement the workflow"
      }
    });

    expect(() =>
      applySyncOperation(snapshot, {
        id: "op-delegate-missing-project",
        type: "transitionCodexTask",
        createdAt: "2026-08-08T08:02:00.000Z",
        payload: {
          listId: "list-codex",
          todoId: "todo-codex",
          transition: {
            action: "delegate",
            idempotencyKey: "op-delegate-missing-project",
            expectedRevision: 0,
            at: "2026-08-08T08:02:00.000Z",
            taskId: "task-1",
            projectId: "missing",
            acceptanceCriteria: ["Tests pass"]
          }
        }
      })
    ).toThrowError(expect.objectContaining({ code: "INVALID_CODEX_TRANSITION" }));
  });
});

function createRuleReviewPayload(content: string, generatedAt: string) {
  return {
    id: "rule:daily:2026-07-27",
    kind: "rule" as const,
    date: "2026-07-27",
    content,
    statistics: {
      completed: 1,
      rootCompleted: 1,
      childCompleted: 0,
      created: 1,
      due: 0,
      overdue: 0,
      open: 0,
      onTimeCompleted: 1,
      lateCompleted: 0,
      legacyCompletedWithoutDate: 0,
      completedByPriority: { P0: 1, P1: 0, P2: 0 }
    },
    ruleVersion: 1,
    generatedAt
  };
}
