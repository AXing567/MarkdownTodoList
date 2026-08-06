import { describe, expect, it } from "vitest";
import { parseMarkdown, parseTodoReviews, renderMarkdown } from "./markdownFormat";

describe("markdownFormat metadata", () => {
  it("round-trips due-date reminder metadata", () => {
    const markdown = renderMarkdown([
      {
        id: "reminder",
        priority: "P0",
        text: "Submit report",
        completed: false,
        dueDate: "2026-07-20",
        reminder: { offsetDays: 1, time: "09:30" }
      }
    ]);

    expect(markdown).toContain('"reminder":{"offsetDays":1,"time":"09:30"}');
    expect(parseMarkdown(markdown)[0]?.reminder).toEqual({ offsetDays: 1, time: "09:30" });
  });

  it("round-trips recurrence metadata", () => {
    const markdown = renderMarkdown([
      {
        id: "recurring",
        priority: "P0",
        text: "Weekly review",
        completed: false,
        createdAt: "2026-07-14T08:00:00.000Z",
        dueDate: "2026-07-20",
        recurrence: { unit: "week", interval: 2 },
        recurrenceKey: "source:2026-07-14T08:00:00.000Z"
      }
    ]);

    expect(markdown).toContain('"recurrence":{"unit":"week","interval":2}');
    expect(parseMarkdown(markdown)[0]).toEqual(
      expect.objectContaining({
        recurrence: { unit: "week", interval: 2 },
        recurrenceKey: "source:2026-07-14T08:00:00.000Z"
      })
    );
  });

  it("round-trips automatic monthly deadlines independently of reminders", () => {
    const markdown = renderMarkdown([
      {
        id: "monthly",
        priority: "P1",
        text: "Close the books",
        completed: false,
        dueDate: "2026-02-28",
        dueTime: "18:30",
        recurrence: { unit: "month", interval: 1, dayOfMonth: 31 }
      }
    ]);

    expect(parseMarkdown(markdown)[0]).toEqual(
      expect.objectContaining({
        dueDate: "2026-02-28",
        dueTime: "18:30",
        recurrence: { unit: "month", interval: 1, dayOfMonth: 31 }
      })
    );
    expect(parseMarkdown(markdown)[0]).not.toHaveProperty("reminder");
  });

  it("round-trips multi-weekday series metadata", () => {
    const markdown = renderMarkdown([
      {
        id: "wednesday",
        priority: "P1",
        text: "Submit report",
        completed: false,
        dueDate: "2026-07-15",
        recurrence: {
          unit: "week",
          interval: 1,
          weekdays: [3, 5],
          timeZone: "Asia/Shanghai"
        },
        recurrenceSeries: {
          id: "series-report",
          anchorDate: "2026-07-15",
          occurrenceDate: "2026-07-15"
        },
        recurrenceKey: "series-report:2026-07-15"
      }
    ]);

    expect(parseMarkdown(markdown)[0]).toEqual(
      expect.objectContaining({
        recurrence: {
          unit: "week",
          interval: 1,
          weekdays: [3, 5],
          timeZone: "Asia/Shanghai"
        },
        recurrenceSeries: {
          id: "series-report",
          anchorDate: "2026-07-15",
          occurrenceDate: "2026-07-15"
        },
        recurrenceKey: "series-report:2026-07-15"
      })
    );
  });

  it("round-trips persisted review records", () => {
    const review = {
      id: "review-1",
      kind: "ai" as const,
      startDate: "2026-07-01",
      endDate: "2026-07-13",
      content: "做得不错。\n下一步处理逾期事项。",
      prompt: "自定义复盘提示词",
      createdAt: "2026-07-13T08:00:00.000Z"
    };
    const markdown = renderMarkdown([], [review]);

    expect(markdown).toContain("# Reviews");
    expect(markdown).toContain("<!-- todo-review:");
    expect(parseTodoReviews(markdown)).toEqual([review]);
    expect(parseMarkdown(markdown)).toEqual([]);
  });

  it("round-trips indented child todos", () => {
    const markdown = [
      "# P0",
      "- [ ] Parent",
      "  - [x] Child",
      '  <!-- todo-meta: {"dueDate":"2026-07-14"} -->',
      ""
    ].join("\n");
    const todos = parseMarkdown(markdown);

    expect(todos).toHaveLength(2);
    expect(todos[1]).toEqual(
      expect.objectContaining({ parentId: todos[0]?.id, text: "Child", completed: true })
    );
    expect(renderMarkdown(todos)).toContain("  - [x] Child\n  <!-- todo-meta:");
  });

  it("parses todo date metadata without including it in text", () => {
    const todos = parseMarkdown(
      [
        "# P0",
        "- [x] Ship date records",
        "  Keep markdown compatible",
        '<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z","dueDate":"2026-07-14","completedAt":"2026-07-13T09:00:00.000Z"} -->',
        "",
        "# P1",
        ""
      ].join("\n")
    );

    expect(todos).toEqual([
      expect.objectContaining({
        priority: "P0",
        text: "Ship date records\nKeep markdown compatible",
        completed: true,
        createdAt: "2026-07-13T08:00:00.000Z",
        dueDate: "2026-07-14",
        completedAt: "2026-07-13T09:00:00.000Z"
      })
    ]);
  });

  it("renders todo date metadata in a stable markdown comment", () => {
    const markdown = renderMarkdown([
      {
        id: "todo-1",
        priority: "P0",
        text: "Ship date records",
        completed: true,
        createdAt: "2026-07-13T08:00:00.000Z",
        dueDate: "2026-07-14",
        completedAt: "2026-07-13T09:00:00.000Z",
        updatedAt: "2026-07-13T10:00:00.000Z",
        version: 4
      }
    ]);

    expect(markdown).toContain("- [x] Ship date records");
    expect(markdown).toContain(
      '<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z","dueDate":"2026-07-14","completedAt":"2026-07-13T09:00:00.000Z"} -->'
    );
    expect(markdown).not.toContain("updatedAt");
    expect(markdown).not.toContain("version");
  });
});
