import { describe, expect, it } from "vitest";
import {
  calculateTodoReminderAt,
  createTodoReminderSignature,
  normalizeTodoReminder
} from "./reminder";

describe("reminder", () => {
  it("normalizes supported reminder rules", () => {
    expect(normalizeTodoReminder({ offsetDays: 1, time: "09:30" })).toEqual({
      offsetDays: 1,
      time: "09:30"
    });
    expect(normalizeTodoReminder({ offsetDays: 2, time: "09:30" })).toBeUndefined();
    expect(normalizeTodoReminder({ offsetDays: 0, time: "24:00" })).toBeUndefined();
  });

  it("calculates a local reminder time before the due date", () => {
    const reminderAt = calculateTodoReminderAt("2026-07-20", {
      offsetDays: 3,
      time: "08:15"
    });

    expect(reminderAt).not.toBeNull();
    expect(reminderAt?.getFullYear()).toBe(2026);
    expect(reminderAt?.getMonth()).toBe(6);
    expect(reminderAt?.getDate()).toBe(17);
    expect(reminderAt?.getHours()).toBe(8);
    expect(reminderAt?.getMinutes()).toBe(15);
  });

  it("rejects invalid dates and creates stable occurrence signatures", () => {
    expect(
      calculateTodoReminderAt("2026-02-30", { offsetDays: 0, time: "09:00" })
    ).toBeNull();
    expect(
      createTodoReminderSignature("2026-07-20", { offsetDays: 1, time: "09:00" })
    ).toBe("2026-07-20:1:09:00");
  });
});
