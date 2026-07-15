import { describe, expect, it } from "vitest";
import type { TodoListDocument } from "../../shared/todoTypes";
import {
  createTodoReminderNotificationId,
  persistTodoChangeWithReminderDelivery,
  reconcileTodoListReminders,
  type TodoReminderDriver,
  type TodoReminderNotification
} from "./reminderScheduler";

describe("reminderScheduler", () => {
  it("persists before permission checks and keeps delivery failures non-fatal", async () => {
    const calls: string[] = [];

    const result = await persistTodoChangeWithReminderDelivery({
      async persist() {
        calls.push("persist");
        return "saved-document";
      },
      onPersisted(document) {
        calls.push(`persisted:${document}`);
      },
      async requestPermission() {
        calls.push("permission");
        throw new Error("permission unavailable");
      },
      async reconcile(document) {
        calls.push(`reconcile:${document}`);
        throw new Error("scheduler unavailable");
      }
    });

    expect(calls).toEqual([
      "persist",
      "persisted:saved-document",
      "permission",
      "reconcile:saved-document"
    ]);
    expect(result).toEqual({
      document: "saved-document",
      permission: null,
      permissionFailed: true,
      schedulingFailed: true
    });
  });

  it("keeps persistence failures fatal and skips reminder delivery", async () => {
    const calls: string[] = [];

    await expect(
      persistTodoChangeWithReminderDelivery({
        async persist() {
          calls.push("persist");
          throw new Error("save failed");
        },
        onPersisted() {
          calls.push("persisted");
        },
        requestPermission: async () => {
          calls.push("permission");
          return { granted: true, exact: true };
        },
        async reconcile() {
          calls.push("reconcile");
        }
      })
    ).rejects.toThrow("save failed");

    expect(calls).toEqual(["persist"]);
  });

  it("schedules a future reminder once", async () => {
    const storage = createStorage();
    const driver = createDriver();
    const document = createDocument();
    const now = new Date(2026, 6, 15, 8, 0);

    await reconcileTodoListReminders(document, { driver, storage, now });
    await reconcileTodoListReminders(document, { driver, storage, now });

    expect(driver.scheduled).toHaveLength(1);
    expect(driver.scheduled[0]).toEqual(
      expect.objectContaining({ listId: "list", todoId: "todo", catchUp: false })
    );
  });

  it("catches up a past reminder only once", async () => {
    const storage = createStorage();
    const driver = createDriver({ retainScheduled: false });
    const document = createDocument({ dueDate: "2026-07-14" });
    const now = new Date(2026, 6, 15, 8, 0);

    await reconcileTodoListReminders(document, { driver, storage, now });
    await reconcileTodoListReminders(document, { driver, storage, now });

    expect(driver.scheduled).toHaveLength(1);
    expect(driver.scheduled[0]?.catchUp).toBe(true);
  });

  it("cancels pending reminders when a todo is completed", async () => {
    const storage = createStorage();
    const driver = createDriver();
    const document = createDocument();
    const now = new Date(2026, 6, 15, 8, 0);
    await reconcileTodoListReminders(document, { driver, storage, now });

    document.todos[0]!.completed = true;
    await reconcileTodoListReminders(document, { driver, storage, now });

    expect(driver.cancelled).toEqual([createTodoReminderNotificationId("list:todo")]);
  });

  it("reschedules when the due date changes", async () => {
    const storage = createStorage();
    const driver = createDriver();
    const document = createDocument();
    const now = new Date(2026, 6, 15, 8, 0);
    await reconcileTodoListReminders(document, { driver, storage, now });

    document.todos[0]!.dueDate = "2026-07-21";
    await reconcileTodoListReminders(document, { driver, storage, now });

    expect(driver.cancelled).toHaveLength(1);
    expect(driver.scheduled).toHaveLength(2);
    expect(driver.scheduled[1]?.at.getDate()).toBe(20);
  });
});

type FakeDriver = TodoReminderDriver & {
  scheduled: TodoReminderNotification[];
  cancelled: number[];
};

function createDriver(options: { retainScheduled?: boolean } = {}): FakeDriver {
  const pending = new Set<number>();
  const scheduled: TodoReminderNotification[] = [];
  const cancelled: number[] = [];
  return {
    scheduled,
    cancelled,
    async getPendingIds() {
      return new Set(pending);
    },
    async cancel(ids) {
      for (const id of ids) {
        pending.delete(id);
        cancelled.push(id);
      }
    },
    async schedule(notification) {
      scheduled.push(notification);
      if (options.retainScheduled ?? true) pending.add(notification.id);
    }
  };
}

function createStorage(): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  };
}

function createDocument(overrides: { dueDate?: string } = {}): TodoListDocument {
  return {
    id: "list",
    name: "Work",
    filePath: "remote://list",
    storage: "remote",
    updatedAt: "2026-07-15T00:00:00.000Z",
    todos: [
      {
        id: "todo",
        priority: "P0",
        text: "Submit report",
        completed: false,
        dueDate: overrides.dueDate ?? "2026-07-20",
        reminder: { offsetDays: 1, time: "09:00" }
      }
    ]
  };
}
