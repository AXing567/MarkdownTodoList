import { describe, expect, it } from "vitest";
import {
  calculateNextRecurrenceDate,
  createNextRecurringMetadata,
  createLocalCompletionTimestamp,
  normalizeTodoRecurrence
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
