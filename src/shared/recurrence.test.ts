import { describe, expect, it } from "vitest";
import {
  calculateScheduledRecurrenceDates,
  calculateNextRecurrenceDate,
  createScheduledRecurrenceKey,
  createNextRecurringMetadata,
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

  it("materializes independent occurrences without waiting for completion", () => {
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

    expect(result.created.map((todo) => todo.dueDate)).toEqual([
      "2026-07-17",
      "2026-07-22"
    ]);
    expect(result.created.every((todo) => todo.reminder?.time === "09:00")).toBe(true);
    expect(result.created.every((todo) => todo.completed === false)).toBe(true);
  });

  it("keeps only the nearest current or future occurrence for each weekday", () => {
    const recurrence = {
      unit: "week" as const,
      interval: 1,
      weekdays: [1] as const,
      timeZone: "Asia/Shanghai"
    };
    const todos = ["2026-07-20", "2026-07-27", "2026-08-03"].map(
      (occurrenceDate, index) => ({
        id: index === 0 ? "source" : `recurring-series-monday-${occurrenceDate.replaceAll("-", "")}`,
        priority: "P2" as const,
        text: "Fill report form",
        completed: false,
        dueDate: occurrenceDate,
        recurrence: { ...recurrence, weekdays: [...recurrence.weekdays] },
        recurrenceSeries: {
          id: "series-monday",
          anchorDate: "2026-07-20",
          occurrenceDate
        },
        recurrenceKey: createScheduledRecurrenceKey("series-monday", occurrenceDate)
      })
    );

    const result = reconcileScheduledRecurringTodos(
      todos,
      new Date("2026-07-20T00:00:00.000Z")
    );

    expect(result.todos.map((todo) => todo.dueDate)).toEqual(["2026-07-20"]);
    expect(result.removedTodoIds).toEqual([
      "recurring-series-monday-20260727",
      "recurring-series-monday-20260803"
    ]);
    expect(result.created).toEqual([]);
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
      completed: false,
      dueDate: "2026-07-17",
      recurrence: {
        unit: "week" as const,
        interval: 1,
        weekdays: [3, 5] as const,
        timeZone: "Asia/Shanghai"
      },
      recurrenceSeries: {
        id: "series-report",
        anchorDate: "2026-07-15",
        occurrenceDate: "2026-07-17"
      },
      recurrenceKey: createScheduledRecurrenceKey("series-report", "2026-07-17")
    };
    const first = reconcileScheduledRecurringTodos(
      [{ ...source, recurrence: { ...source.recurrence, weekdays: [3, 5] } }],
      new Date("2026-07-17T00:00:00.000Z"),
      7
    );
    const second = reconcileScheduledRecurringTodos(
      first.todos,
      new Date("2026-07-17T00:00:00.000Z"),
      7
    );

    expect(first.created.length).toBeGreaterThan(0);
    expect(second.created).toEqual([]);
    expect(new Set(second.todos.map((todo) => todo.recurrenceKey)).size).toBe(
      second.todos.length
    );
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
