import { describe, expect, it } from "vitest";
import {
  calculateFirstRecurrenceDate,
  calculateScheduledRecurrenceDates,
  calculateNextRecurrenceDate,
  createScheduledRecurrenceKey,
  createNextRecurringMetadata,
  createNextScheduledTodoAfterSkip,
  createLocalCompletionTimestamp,
  normalizeTodoRecurrence,
  reconcileScheduledRecurringTodos
} from "./recurrence";

describe("recurrence", () => {
  it("advances overdue schedules beyond the completion date", () => {
    expect(
      calculateNextRecurrenceDate(
        "2026-07-01",
        "2026-07-14T08:00:00.000Z",
        { unit: "day", interval: 1 }
      )
    ).toBe("2026-07-15");
  });

  it("uses calendar month behavior at month end", () => {
    expect(
      calculateNextRecurrenceDate(
        "2026-01-31",
        "2026-01-31T08:00:00.000Z",
        { unit: "month", interval: 1 }
      )
    ).toBe("2026-02-28");
  });

  it("restores the requested monthly day after a short month", () => {
    const recurrence = { unit: "month" as const, interval: 1, dayOfMonth: 31 };

    expect(
      calculateNextRecurrenceDate(
        "2026-01-31",
        "2026-01-31T08:00:00+08:00",
        recurrence
      )
    ).toBe("2026-02-28");
    expect(
      calculateNextRecurrenceDate(
        "2026-02-28",
        "2026-02-28T08:00:00+08:00",
        recurrence
      )
    ).toBe("2026-03-31");
  });

  it("derives the first daily deadline from whether today's time has passed", () => {
    const recurrence = { unit: "day" as const, interval: 1 };

    expect(calculateFirstRecurrenceDate(new Date(2026, 6, 15, 8, 30), recurrence, "09:00"))
      .toBe("2026-07-15");
    expect(calculateFirstRecurrenceDate(new Date(2026, 6, 15, 9, 30), recurrence, "09:00"))
      .toBe("2026-07-16");
  });

  it("derives the nearest selected weekly deadline without a manual date", () => {
    const recurrence = {
      unit: "week" as const,
      interval: 1,
      weekdays: [3, 5] as (3 | 5)[]
    };

    expect(calculateFirstRecurrenceDate(new Date(2026, 6, 15, 8, 30), recurrence, "09:00"))
      .toBe("2026-07-15");
    expect(calculateFirstRecurrenceDate(new Date(2026, 6, 15, 9, 30), recurrence, "09:00"))
      .toBe("2026-07-17");
  });

  it("derives monthly deadlines using the last available day", () => {
    const recurrence = { unit: "month" as const, interval: 1, dayOfMonth: 31 };

    expect(calculateFirstRecurrenceDate(new Date(2026, 1, 1, 8, 30), recurrence, "09:00"))
      .toBe("2026-02-28");
    expect(calculateFirstRecurrenceDate(new Date(2026, 1, 28, 9, 30), recurrence, "09:00"))
      .toBe("2026-03-31");
  });

  it("keeps the local calendar date in generated completion timestamps", () => {
    const completedAt = createLocalCompletionTimestamp(new Date(2026, 6, 15, 0, 30));

    expect(completedAt).toMatch(/^2026-07-15T00:30:00\.000[+-]\d{2}:\d{2}$/u);
    expect(
      calculateNextRecurrenceDate(undefined, completedAt, { unit: "day", interval: 1 })
    ).toBe("2026-07-16");
  });

  it("rejects invalid recurrence intervals", () => {
    expect(normalizeTodoRecurrence({ unit: "week", interval: 0 })).toBeUndefined();
    expect(normalizeTodoRecurrence({ unit: "week", interval: 2 })).toEqual({
      unit: "week",
      interval: 2
    });
  });

  it("normalizes monthly days and rejects them on other units", () => {
    expect(normalizeTodoRecurrence({ unit: "month", interval: 1, dayOfMonth: 31 })).toEqual({
      unit: "month",
      interval: 1,
      dayOfMonth: 31
    });
    expect(
      normalizeTodoRecurrence({ unit: "month", interval: 1, dayOfMonth: 32 })
    ).toBeUndefined();
    expect(
      normalizeTodoRecurrence({ unit: "day", interval: 1, dayOfMonth: 1 })
    ).toBeUndefined();
  });

  it("normalizes weekly weekday sets and rejects invalid combinations", () => {
    expect(
      normalizeTodoRecurrence({
        unit: "week",
        interval: 1,
        weekdays: [5, 3, 5],
        timeZone: "Asia/Shanghai",
        skippedDates: ["2026-07-17", "2026-07-15", "2026-07-17"]
      })
    ).toEqual({
      unit: "week",
      interval: 1,
      weekdays: [3, 5],
      timeZone: "Asia/Shanghai",
      skippedDates: ["2026-07-15", "2026-07-17"]
    });
    expect(
      normalizeTodoRecurrence({ unit: "day", interval: 1, weekdays: [3] })
    ).toBeUndefined();
    expect(
      normalizeTodoRecurrence({ unit: "week", interval: 1, weekdays: [] })
    ).toBeUndefined();
    expect(
      normalizeTodoRecurrence({ unit: "week", interval: 1, weekdays: [8] })
    ).toBeUndefined();
    expect(
      normalizeTodoRecurrence({
        unit: "week",
        interval: 1,
        weekdays: [3],
        skippedDates: ["not-a-date"]
      })
    ).toBeUndefined();
    expect(
      normalizeTodoRecurrence({
        unit: "week",
        interval: 1,
        weekdays: [3],
        skippedDates: ["2026-02-30"]
      })
    ).toBeUndefined();
  });

  it("calculates Wednesday and Friday dates in active weeks", () => {
    expect(
      calculateScheduledRecurrenceDates(
        "2026-07-15",
        "2026-07-15",
        "2026-07-24",
        { unit: "week", interval: 1, weekdays: [3, 5] }
      )
    ).toEqual(["2026-07-15", "2026-07-17", "2026-07-22", "2026-07-24"]);
  });

  it("skips inactive weeks for every-two-weeks schedules", () => {
    expect(
      calculateScheduledRecurrenceDates(
        "2026-07-15",
        "2026-07-15",
        "2026-08-01",
        { unit: "week", interval: 2, weekdays: [3, 5] }
      )
    ).toEqual(["2026-07-15", "2026-07-17", "2026-07-29", "2026-07-31"]);
  });

  it("keeps an overdue scheduled occurrence active without materializing another", () => {
    const recurrence = {
      unit: "week" as const,
      interval: 1,
      weekdays: [3, 5] as const,
      timeZone: "Asia/Shanghai"
    };
    const source = {
      id: "source",
      priority: "P1" as const,
      text: "Submit report",
      completed: false,
      createdAt: "2026-07-15T08:00:00+08:00",
      dueDate: "2026-07-15",
      recurrence: { ...recurrence, weekdays: [...recurrence.weekdays] },
      recurrenceSeries: {
        id: "series-report",
        anchorDate: "2026-07-15",
        occurrenceDate: "2026-07-15"
      },
      recurrenceKey: createScheduledRecurrenceKey("series-report", "2026-07-15"),
      reminder: { offsetDays: 0 as const, time: "09:00" }
    };

    const result = reconcileScheduledRecurringTodos(
      [source],
      new Date("2026-07-16T00:00:00.000Z"),
      8
    );

    expect(result.todos).toEqual([source]);
    expect(result.created).toEqual([]);
    expect(result.removedTodoIds).toEqual([]);
  });

  it("materializes only the nearest date across all selected weekdays", () => {
    const source = {
      id: "source",
      priority: "P1" as const,
      text: "Submit report",
      completed: true,
      completedAt: "2026-07-15T09:00:00+08:00",
      dueDate: "2026-07-15",
      recurrence: {
        unit: "week" as const,
        interval: 1,
        weekdays: [3 as const, 5 as const],
        timeZone: "Asia/Shanghai"
      },
      recurrenceSeries: {
        id: "series-report",
        anchorDate: "2026-07-15",
        occurrenceDate: "2026-07-15"
      },
      recurrenceKey: createScheduledRecurrenceKey("series-report", "2026-07-15"),
      reminder: { offsetDays: 0 as const, time: "09:00" }
    };

    const result = reconcileScheduledRecurringTodos(
      [source],
      new Date("2026-07-16T00:00:00.000Z"),
      8
    );

    expect(result.created.map((todo) => todo.dueDate)).toEqual(["2026-07-17"]);
    expect(result.created[0]).toEqual(
      expect.objectContaining({ completed: false, reminder: { offsetDays: 0, time: "09:00" } })
    );
  });

  it("keeps only the nearest unfinished occurrence for the entire series", () => {
    const recurrence = {
      unit: "week" as const,
      interval: 1,
      weekdays: [3, 5] as const,
      timeZone: "Asia/Shanghai"
    };
    const todos = ["2026-07-31", "2026-08-05", "2026-08-07"].map(
      (occurrenceDate, index) => ({
        id: index === 0 ? "source" : `recurring-series-report-${occurrenceDate.replaceAll("-", "")}`,
        priority: "P2" as const,
        text: "Submit report",
        completed: false,
        dueDate: occurrenceDate,
        recurrence: { ...recurrence, weekdays: [...recurrence.weekdays] },
        recurrenceSeries: {
          id: "series-report",
          anchorDate: "2026-07-31",
          occurrenceDate
        },
        recurrenceKey: createScheduledRecurrenceKey("series-report", occurrenceDate)
      })
    );

    const result = reconcileScheduledRecurringTodos(
      todos,
      new Date("2026-07-30T00:00:00.000Z")
    );

    expect(result.todos.map((todo) => todo.dueDate)).toEqual(["2026-07-31"]);
    expect(result.removedTodoIds).toEqual([
      "recurring-series-report-20260805",
      "recurring-series-report-20260807"
    ]);
    expect(result.created).toEqual([]);
  });

  it("converges duplicate anchor sources for the same occurrence date", () => {
    const source = {
      priority: "P1" as const,
      text: "Submit report",
      completed: false,
      dueDate: "2026-07-31",
      recurrence: {
        unit: "week" as const,
        interval: 1,
        weekdays: [3 as const, 5 as const],
        timeZone: "Asia/Shanghai"
      },
      recurrenceSeries: {
        id: "series-duplicate",
        anchorDate: "2026-07-31",
        occurrenceDate: "2026-07-31"
      },
      recurrenceKey: "series-duplicate:2026-07-31"
    };

    const result = reconcileScheduledRecurringTodos(
      [{ ...source, id: "source-a" }, { ...source, id: "source-b" }],
      new Date("2026-07-30T00:00:00.000Z")
    );

    expect(result.todos.map((todo) => todo.id)).toEqual(["source-a"]);
    expect(result.removedTodoIds).toEqual(["source-b"]);
  });

  it("does not accumulate scheduled occurrences while unused for a year", () => {
    const recurrence = {
      unit: "week" as const,
      interval: 1,
      weekdays: [3, 5] as const,
      timeZone: "Asia/Shanghai"
    };
    const occurrenceDates = [
      "2025-07-30",
      "2025-08-01",
      "2026-07-29",
      "2026-07-31"
    ];
    const todos = occurrenceDates.map((occurrenceDate, index) => ({
      id: index === 0
        ? "source"
        : `recurring-series-dormant-${occurrenceDate.replaceAll("-", "")}`,
      priority: "P2" as const,
      text: "Dormant report",
      completed: false,
      dueDate: occurrenceDate,
      recurrence: { ...recurrence, weekdays: [...recurrence.weekdays] },
      recurrenceSeries: {
        id: "series-dormant",
        anchorDate: "2025-07-30",
        occurrenceDate
      },
      recurrenceKey: createScheduledRecurrenceKey("series-dormant", occurrenceDate)
    }));

    const migrated = reconcileScheduledRecurringTodos(
      todos,
      new Date("2026-07-30T00:00:00.000Z")
    );
    const oneYearLater = reconcileScheduledRecurringTodos(
      migrated.todos,
      new Date("2027-07-30T00:00:00.000Z")
    );
    const dormantKeeper = migrated.todos[0];
    if (!dormantKeeper) throw new Error("Expected dormant series keeper");
    const resumed = reconcileScheduledRecurringTodos(
      [
        {
          ...dormantKeeper,
          completed: true,
          completedAt: "2026-07-30T09:00:00+08:00"
        }
      ],
      new Date("2026-07-30T01:00:00.000Z")
    );

    expect(migrated.todos.map((todo) => todo.dueDate)).toEqual(["2025-07-30"]);
    expect(migrated.removedTodoIds).toHaveLength(3);
    expect(migrated.todos[0]?.recurrence?.skippedDates).toBeUndefined();
    expect(oneYearLater.todos).toHaveLength(1);
    expect(oneYearLater.created).toEqual([]);
    expect(resumed.created.map((todo) => todo.dueDate)).toEqual(["2026-07-31"]);
  });

  it("preserves completed history and advances that weekday", () => {
    const source = {
      id: "source",
      priority: "P2" as const,
      text: "Fill report form",
      completed: true,
      completedAt: "2026-07-20T09:00:00+08:00",
      dueDate: "2026-07-20",
      recurrence: {
        unit: "week" as const,
        interval: 1,
        weekdays: [1 as const],
        timeZone: "Asia/Shanghai"
      },
      recurrenceSeries: {
        id: "series-monday",
        anchorDate: "2026-07-20",
        occurrenceDate: "2026-07-20"
      },
      recurrenceKey: createScheduledRecurrenceKey("series-monday", "2026-07-20")
    };

    const result = reconcileScheduledRecurringTodos(
      [source],
      new Date("2026-07-20T02:00:00.000Z")
    );

    expect(result.todos.map((todo) => todo.dueDate)).toEqual(["2026-07-20", "2026-07-27"]);
    expect(result.todos[0]?.completed).toBe(true);
    expect(result.created).toHaveLength(1);
  });

  it("reconciles the same series idempotently", () => {
    const source = {
      id: "source",
      priority: "P2" as const,
      text: "Submit report",
      completed: true,
      completedAt: "2026-07-15T09:00:00+08:00",
      dueDate: "2026-07-15",
      recurrence: {
        unit: "week" as const,
        interval: 1,
        weekdays: [3, 5] as const,
        timeZone: "Asia/Shanghai"
      },
      recurrenceSeries: {
        id: "series-report",
        anchorDate: "2026-07-15",
        occurrenceDate: "2026-07-15"
      },
      recurrenceKey: createScheduledRecurrenceKey("series-report", "2026-07-15")
    };
    const first = reconcileScheduledRecurringTodos(
      [{ ...source, recurrence: { ...source.recurrence, weekdays: [3, 5] } }],
      new Date("2026-07-16T00:00:00.000Z"),
      7
    );
    const second = reconcileScheduledRecurringTodos(
      first.todos,
      new Date("2026-07-16T00:00:00.000Z"),
      7
    );

    expect(first.created.length).toBeGreaterThan(0);
    expect(second.created).toEqual([]);
    expect(new Set(second.todos.map((todo) => todo.recurrenceKey)).size).toBe(
      second.todos.length
    );
  });

  it("advances a deleted single occurrence and records the skipped date", () => {
    const successor = createNextScheduledTodoAfterSkip(
      {
        id: "source",
        priority: "P1",
        text: "Submit report",
        completed: false,
        dueDate: "2026-07-31",
        recurrence: {
          unit: "week",
          interval: 1,
          weekdays: [3, 5],
          timeZone: "Asia/Shanghai"
        },
        recurrenceSeries: {
          id: "series-report",
          anchorDate: "2026-07-31",
          occurrenceDate: "2026-07-31"
        },
        recurrenceKey: "series-report:2026-07-31",
        reminder: { offsetDays: 0, time: "09:00" }
      },
      new Date("2026-07-30T00:00:00.000Z")
    );

    expect(successor).toEqual(
      expect.objectContaining({
        dueDate: "2026-08-05",
        recurrenceKey: "series-report:2026-08-05",
        reminder: { offsetDays: 0, time: "09:00" }
      })
    );
    expect(successor?.recurrence?.skippedDates).toEqual(["2026-07-31"]);
  });

  it("does not create a completion-driven successor for scheduled series", () => {
    expect(
      createNextRecurringMetadata(
        {
          id: "scheduled",
          priority: "P1",
          text: "Submit report",
          completed: false,
          dueDate: "2026-07-15",
          recurrence: { unit: "week", interval: 1, weekdays: [3, 5] }
        },
        "2026-07-15T10:00:00+08:00"
      )
    ).toBeNull();
  });

  it("inherits reminder rules for the next occurrence", () => {
    const metadata = createNextRecurringMetadata(
      {
        id: "source",
        priority: "P1",
        text: "Weekly review",
        completed: false,
        dueDate: "2026-07-20",
        recurrence: { unit: "week", interval: 1 },
        reminder: { offsetDays: 1, time: "08:30" }
      },
      "2026-07-20T10:00:00+08:00"
    );

    expect(metadata?.reminder).toEqual({ offsetDays: 1, time: "08:30" });
    expect(metadata?.dueDate).toBe("2026-07-27");
  });
});
