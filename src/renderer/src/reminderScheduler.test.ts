import { describe, expect, it } from "vitest";
import { Weekday } from "@capacitor/local-notifications";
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

  it("uses one Android repeat for an unfinished daily todo", async () => {
    const storage = createStorage();
    const driver = createDriver();
    const document = createDocument({ dueDate: "2026-07-15" });
    document.todos[0]!.recurrence = { unit: "day", interval: 1 };
    document.todos[0]!.reminder = { offsetDays: 0, time: "09:00" };
    const now = new Date(2026, 6, 15, 8, 0);

    await reconcileTodoListReminders(document, { driver, storage, now });
    await reconcileTodoListReminders(document, { driver, storage, now });

    expect(driver.scheduled).toHaveLength(1);
    expect(driver.scheduled[0]?.repeat).toEqual({ hour: 9, minute: 0 });
  });

  it("uses a monthly repeat for stable days and rolling month-end dates", async () => {
    const stableStorage = createStorage();
    const stableDriver = createDriver();
    const stable = createDocument({ dueDate: "2026-07-15" });
    stable.todos[0]!.recurrence = { unit: "month", interval: 1, dayOfMonth: 15 };
    stable.todos[0]!.reminder = { offsetDays: 0, time: "18:30" };

    await reconcileTodoListReminders(stable, {
      driver: stableDriver,
      storage: stableStorage,
      now: new Date(2026, 6, 1, 8, 0)
    });
    expect(stableDriver.scheduled[0]?.repeat).toEqual({ day: 15, hour: 18, minute: 30 });

    const monthEndStorage = createStorage();
    const monthEndDriver = createDriver();
    const monthEnd = createDocument({ dueDate: "2026-02-28" });
    monthEnd.todos[0]!.recurrence = { unit: "month", interval: 1, dayOfMonth: 31 };
    monthEnd.todos[0]!.reminder = { offsetDays: 0, time: "09:00" };
    const now = new Date(2026, 1, 1, 8, 0);

    await reconcileTodoListReminders(monthEnd, {
      driver: monthEndDriver,
      storage: monthEndStorage,
      now
    });
    await reconcileTodoListReminders(monthEnd, {
      driver: monthEndDriver,
      storage: monthEndStorage,
      now
    });

    expect(monthEndDriver.scheduled).toHaveLength(18);
    expect(monthEndDriver.scheduled.slice(0, 3).map((notification) => [
      notification.at.getMonth() + 1,
      notification.at.getDate()
    ])).toEqual([[2, 28], [3, 31], [4, 30]]);
    expect(monthEndDriver.scheduled.every((notification) => !notification.repeat)).toBe(true);
  });

  it("uses rolling monthly reminders for legacy advance offsets", async () => {
    const storage = createStorage();
    const driver = createDriver();
    const document = createDocument({ dueDate: "2026-07-15" });
    document.todos[0]!.recurrence = { unit: "month", interval: 1, dayOfMonth: 15 };
    document.todos[0]!.reminder = { offsetDays: 1, time: "09:00" };

    await reconcileTodoListReminders(document, {
      driver,
      storage,
      now: new Date(2026, 6, 1, 8, 0)
    });

    expect(driver.scheduled).toHaveLength(18);
    expect(driver.scheduled[0]?.at).toEqual(new Date(2026, 6, 14, 9, 0));
    expect(driver.scheduled.every((notification) => !notification.repeat)).toBe(true);
  });

  it("schedules independent weekly series reminders once", async () => {
    const storage = createStorage();
    const driver = createDriver();
    const document = createSeriesDocument();
    const now = new Date(2026, 6, 16, 8, 0);

    await reconcileTodoListReminders(document, { driver, storage, now });
    await reconcileTodoListReminders(document, { driver, storage, now });

    expect(driver.scheduled).toHaveLength(2);
    expect(driver.scheduled.map((notification) => notification.repeat)).toEqual([
      { weekday: Weekday.Wednesday, hour: 9, minute: 0 },
      { weekday: Weekday.Friday, hour: 9, minute: 0 }
    ]);
  });

  it("does not point a repeating reminder at another weekday or completed item", async () => {
    const storage = createStorage();
    const driver = createDriver();
    const document = createSeriesDocument();
    const friday = document.todos.find((todo) => todo.id === "friday");
    if (!friday) throw new Error("Expected Friday occurrence");

    await reconcileTodoListReminders(document, {
      driver,
      storage,
      now: new Date(2026, 6, 16, 8, 0)
    });
    friday.completed = true;
    friday.completedAt = "2026-07-17T09:00:00+08:00";

    await reconcileTodoListReminders(document, {
      driver,
      storage,
      now: new Date(2026, 6, 16, 8, 0)
    });

    expect(driver.scheduled.filter((notification) => notification.repeat)).toHaveLength(2);
    expect(driver.cancelled).toContain(
      createTodoReminderNotificationId("list:series:series-report:5")
    );
  });

  it("uses one-off reminders for an exception and removes them when repeating resumes", async () => {
    const storage = createStorage();
    const driver = createDriver();
    const document = createSeriesDocument();
    const beforeException = new Date(2026, 6, 16, 8, 0);

    await reconcileTodoListReminders(document, {
      driver,
      storage,
      now: beforeException
    });

    for (const todo of document.todos) {
      if (todo.recurrence) todo.recurrence.skippedDates = ["2026-07-17"];
    }
    const friday = document.todos.find((todo) => todo.id === "friday");
    if (!friday?.recurrenceSeries) throw new Error("Expected Friday occurrence");
    friday.dueDate = "2026-07-24";
    friday.recurrenceSeries.occurrenceDate = "2026-07-24";
    friday.recurrenceKey = "series-report:2026-07-24";

    await reconcileTodoListReminders(document, {
      driver,
      storage,
      now: beforeException
    });
    await reconcileTodoListReminders(document, {
      driver,
      storage,
      now: beforeException
    });

    expect(driver.cancelled).toContain(
      createTodoReminderNotificationId("list:series:series-report:5")
    );
    expect(driver.scheduled.find((notification) => !notification.repeat)?.todoId).toBe("friday");

    await reconcileTodoListReminders(document, {
      driver,
      storage,
      now: new Date(2026, 6, 18, 8, 0)
    });

    expect(driver.scheduled.filter((notification) => notification.repeat)).toHaveLength(3);
    expect(driver.cancelled).toContain(createTodoReminderNotificationId("list:friday"));
  });

  it("merges skipped dates across a series and ignores stale skipped occurrences", async () => {
    const storage = createStorage();
    const driver = createDriver();
    const document = createSeriesDocument();
    const wednesday = document.todos.find((todo) => todo.id === "wednesday");
    const staleFriday = document.todos.find((todo) => todo.id === "friday");
    if (!wednesday?.recurrence) throw new Error("Expected Wednesday occurrence");
    if (!staleFriday) throw new Error("Expected Friday occurrence");
    wednesday.recurrence.skippedDates = ["2026-07-17"];
    document.todos.push({
      ...staleFriday,
      id: "friday-next",
      dueDate: "2026-07-24",
      recurrenceSeries: {
        id: "series-report",
        anchorDate: "2026-07-15",
        occurrenceDate: "2026-07-24"
      },
      recurrenceKey: "series-report:2026-07-24"
    });

    await reconcileTodoListReminders(document, {
      driver,
      storage,
      now: new Date(2026, 6, 16, 8, 0)
    });

    expect(driver.scheduled.filter((notification) => notification.repeat)).toHaveLength(1);
    expect(driver.scheduled.find((notification) => !notification.repeat)?.todoId).toBe(
      "friday-next"
    );
    expect(driver.scheduled.some((notification) => notification.todoId === "friday")).toBe(false);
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

function createSeriesDocument(): TodoListDocument {
  const recurrence = {
    unit: "week" as const,
    interval: 1,
    weekdays: [3, 5] as const,
    timeZone: "Asia/Shanghai"
  };
  return {
    id: "list",
    name: "Work",
    filePath: "remote://list",
    storage: "remote",
    updatedAt: "2026-07-16T00:00:00.000Z",
    todos: [
      {
        id: "wednesday",
        priority: "P1",
        text: "Submit report",
        completed: false,
        dueDate: "2026-07-15",
        recurrence: { ...recurrence, weekdays: [...recurrence.weekdays] },
        recurrenceSeries: {
          id: "series-report",
          anchorDate: "2026-07-15",
          occurrenceDate: "2026-07-15"
        },
        recurrenceKey: "series-report:2026-07-15",
        reminder: { offsetDays: 0, time: "09:00" }
      },
      {
        id: "friday",
        priority: "P1",
        text: "Submit report",
        completed: false,
        dueDate: "2026-07-17",
        recurrence: { ...recurrence, weekdays: [...recurrence.weekdays] },
        recurrenceSeries: {
          id: "series-report",
          anchorDate: "2026-07-15",
          occurrenceDate: "2026-07-17"
        },
        recurrenceKey: "series-report:2026-07-17",
        reminder: { offsetDays: 0, time: "09:00" }
      }
    ]
  };
}
