import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addTodoToFile,
  createEmptyMarkdown,
  deleteTodoFromFile,
  moveTodoInFile,
  parseMarkdown,
  reorderTodoInFile,
  readTodoFile,
  readCodexProjects,
  readCodexRuns,
  readTodoReviews,
  saveTodoReviewToFile,
  saveCodexProjectToFile,
  setTodoCompletedInFile,
  transitionCodexTaskInFile,
  updateTodoTextInFile
} from "./markdownTodo";

let tempDirs: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs = [];
});

describe("markdownTodo", () => {
  it("keeps one scheduled occurrence in Markdown and advances after deletion", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-16T00:00:00.000Z"));
    const filePath = await createTempTodoFile("# P0\n\n# P1\n\n# P2\n");

    const first = await addTodoToFile(filePath, "P1", "Submit report", {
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
      recurrenceKey: "series-report:2026-07-17",
      reminder: { offsetDays: 0, time: "09:00" }
    });
    const second = await readTodoFile(filePath);

    expect(first.map((todo) => todo.dueDate)).toEqual(["2026-07-17"]);
    expect(second).toHaveLength(first.length);
    await expect(readFile(filePath, "utf8")).resolves.toContain(
      '"recurrenceSeries":{"id":"series-report"'
    );

    const friday = second.find((todo) => todo.dueDate === "2026-07-17");
    if (!friday) throw new Error("Expected Friday occurrence");
    const afterDelete = await deleteTodoFromFile(filePath, friday.id);
    expect(afterDelete.some((todo) => todo.dueDate === "2026-07-17")).toBe(false);
    expect(afterDelete.map((todo) => todo.dueDate)).toEqual(["2026-07-22"]);
    expect(
      afterDelete.some((todo) => todo.recurrence?.skippedDates?.includes("2026-07-17"))
    ).toBe(true);

    const source = afterDelete.find((todo) => todo.dueDate === "2026-07-22");
    if (!source) throw new Error("Expected source occurrence");
    const stopped = await updateTodoTextInFile(
      filePath,
      source.id,
      source.text,
      undefined,
      null,
      undefined,
      null
    );
    expect(stopped).toHaveLength(1);
    expect(stopped[0]?.recurrenceSeries).toBeUndefined();
  });

  it("prunes surplus future occurrences already stored in Markdown", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-20T00:00:00.000Z"));
    const metadata = (occurrenceDate: string): string =>
      `<!-- todo-meta: ${JSON.stringify({
        dueDate: occurrenceDate,
        recurrence: {
          unit: "week",
          interval: 1,
          weekdays: [1, 3],
          timeZone: "Asia/Shanghai"
        },
        recurrenceSeries: {
          id: "series-monday",
          anchorDate: "2026-07-20",
          occurrenceDate
        },
        recurrenceKey: `series-monday:${occurrenceDate}`
      })} -->`;
    const filePath = await createTempTodoFile(
      `# P0\n\n# P1\n\n# P2\n- [ ] Fill report form\n${metadata("2026-07-20")}\n- [ ] Fill report form\n${metadata("2026-07-22")}\n- [ ] Fill report form\n${metadata("2026-07-27")}\n`
    );

    const todos = await readTodoFile(filePath);
    const content = await readFile(filePath, "utf8");

    expect(todos.map((todo) => todo.dueDate)).toEqual(["2026-07-20"]);
    expect(content).not.toContain("2026-07-22");
    expect(content).not.toContain("2026-07-27");
  });
  it("creates exactly one next occurrence when a recurring todo is completed", async () => {
    const filePath = await createTempTodoFile("# P0\n\n# P1\n\n# P2\n");
    const [todo] = await addTodoToFile(filePath, "P0", "Daily standup", {
      createdAt: "2026-07-01T08:00:00.000Z",
      dueDate: "2026-07-01",
      recurrence: { unit: "day", interval: 1 },
      reminder: { offsetDays: 0, time: "09:00" }
    });
    if (!todo) throw new Error("Expected recurring todo");

    const completedAt = "2026-07-14T08:00:00.000Z";
    const firstResult = await setTodoCompletedInFile(filePath, todo.id, true, completedAt);
    const secondResult = await setTodoCompletedInFile(filePath, todo.id, true, completedAt);

    expect(firstResult).toHaveLength(2);
    expect(secondResult).toHaveLength(2);
    expect(secondResult[1]).toEqual(
      expect.objectContaining({
        completed: false,
        dueDate: "2026-07-15",
        recurrence: { unit: "day", interval: 1 },
        recurrenceKey: `${todo.id}:${completedAt}`,
        reminder: { offsetDays: 0, time: "09:00" }
      })
    );
  });

  it("keeps a recurring child under its parent in Markdown", async () => {
    const filePath = await createTempTodoFile("# P0\n- [ ] Parent\n\n# P1\n\n# P2\n");
    const [parent] = parseMarkdown(await readFile(filePath, "utf8"));
    if (!parent) throw new Error("Expected parent todo");
    const todos = await addTodoToFile(
      filePath,
      "P0",
      "Weekly child",
      { recurrence: { unit: "week", interval: 1 } },
      parent.id
    );
    const child = todos.find((todo) => todo.parentId === parent.id);
    if (!child) throw new Error("Expected recurring child todo");

    const result = await setTodoCompletedInFile(
      filePath,
      child.id,
      true,
      "2026-07-14T08:00:00.000Z"
    );

    const nextChild = result.find((todo) => !todo.completed && todo.recurrenceKey);
    expect(nextChild).toEqual(
      expect.objectContaining({
        parentId: parent.id,
        priority: "P0",
        text: "Weekly child",
        recurrence: { unit: "week", interval: 1 }
      })
    );
    await expect(readFile(filePath, "utf8")).resolves.toContain("  - [ ] Weekly child");
  });

  it("rejects invalid recurrence metadata before writing Markdown", async () => {
    const filePath = await createTempTodoFile("# P0\n\n# P1\n\n# P2\n");

    await expect(
      addTodoToFile(filePath, "P0", "Invalid recurrence", {
        recurrence: { unit: "day", interval: 0 }
      })
    ).rejects.toMatchObject({ code: "INVALID_RECURRENCE" });
    await expect(readFile(filePath, "utf8")).resolves.toBe("# P0\n\n# P1\n\n# P2\n");
  });

  it("sets and clears reminder metadata while editing a todo", async () => {
    const filePath = await createTempTodoFile("# P0\n\n# P1\n\n# P2\n");
    const [todo] = await addTodoToFile(filePath, "P0", "Submit report", {
      dueDate: "2026-07-20"
    });
    if (!todo) throw new Error("Expected todo");

    const withReminder = await updateTodoTextInFile(
      filePath,
      todo.id,
      todo.text,
      undefined,
      undefined,
      { offsetDays: 1, time: "09:30" }
    );
    expect(withReminder[0]?.reminder).toEqual({ offsetDays: 1, time: "09:30" });

    const cleared = await updateTodoTextInFile(
      filePath,
      todo.id,
      todo.text,
      undefined,
      undefined,
      null
    );
    expect(cleared[0]).not.toHaveProperty("reminder");
  });

  it("rejects invalid reminder metadata before writing Markdown", async () => {
    const filePath = await createTempTodoFile("# P0\n\n# P1\n\n# P2\n");

    await expect(
      addTodoToFile(filePath, "P0", "Invalid reminder", {
        reminder: { offsetDays: 0, time: "25:00" }
      })
    ).rejects.toMatchObject({ code: "INVALID_REMINDER" });
    await expect(readFile(filePath, "utf8")).resolves.toBe("# P0\n\n# P1\n\n# P2\n");
  });

  it("requires a due date and clears its reminder when the due date is removed", async () => {
    const filePath = await createTempTodoFile("# P0\n\n# P1\n\n# P2\n");
    await expect(
      addTodoToFile(filePath, "P0", "Missing due date", {
        reminder: { offsetDays: 0, time: "09:00" }
      })
    ).rejects.toMatchObject({ code: "INVALID_REMINDER" });

    const [todo] = await addTodoToFile(filePath, "P0", "Remove due date", {
      dueDate: "2026-07-20",
      reminder: { offsetDays: 0, time: "09:00" }
    });
    if (!todo) throw new Error("Expected todo");
    const result = await updateTodoTextInFile(filePath, todo.id, todo.text, null);
    expect(result[0]).not.toHaveProperty("dueDate");
    expect(result[0]).not.toHaveProperty("reminder");
  });

  it("persists review records without losing them during todo mutations", async () => {
    const filePath = await createTempTodoFile("# P0\n\n# P1\n\n# P2\n");
    const review = {
      id: "review-1",
      kind: "ai" as const,
      startDate: "2026-07-01",
      endDate: "2026-07-13",
      content: "Review result",
      prompt: "Custom prompt",
      createdAt: "2026-07-13T08:00:00.000Z"
    };

    await saveTodoReviewToFile(filePath, review);
    const todos = await addTodoToFile(filePath, "P2", "Keep reviews");

    await expect(readTodoReviews(filePath)).resolves.toEqual([review]);
    await expect(readFile(filePath, "utf8")).resolves.toContain("<!-- todo-review:");
    expect(todos).toEqual([expect.objectContaining({ priority: "P2", text: "Keep reviews" })]);
  });

  it("adds and cascades deletion for child todos", async () => {
    const filePath = await createTempTodoFile("# P0\n- [ ] Parent\n\n# P1\n\n# P2\n");
    const [parent] = parseMarkdown(await readFile(filePath, "utf8"));
    if (!parent) throw new Error("Expected parent todo");

    const todos = await addTodoToFile(filePath, "P0", "Child", {}, parent.id);
    expect(todos[1]).toEqual(expect.objectContaining({ parentId: todos[0]?.id, text: "Child" }));
    await expect(readFile(filePath, "utf8")).resolves.toContain("  - [ ] Child");

    await deleteTodoFromFile(filePath, todos[0]!.id);
    expect(parseMarkdown(await readFile(filePath, "utf8"))).toEqual([]);
  });

  it("creates the required priority sections", () => {
    expect(createEmptyMarkdown()).toBe("# P0\n\n# P1\n\n# P2\n");
  });

  it("parses checkbox todos below priority headings", () => {
    const todos = parseMarkdown("# P0\n- [ ] 吃早餐\n- [x] 写代码\n\n# P1\n- [X] 复盘\n");

    expect(todos).toEqual([
      expect.objectContaining({ priority: "P0", text: "吃早餐", completed: false }),
      expect.objectContaining({ priority: "P0", text: "写代码", completed: true }),
      expect.objectContaining({ priority: "P1", text: "复盘", completed: true })
    ]);
  });

  it("parses indented continuation lines as multiline todo text", () => {
    const todos = parseMarkdown("# P0\n- [ ] 第一行\n  第二行\n  第三行\n\n# P1\n");

    expect(todos).toEqual([
      expect.objectContaining({
        priority: "P0",
        text: "第一行\n第二行\n第三行",
        completed: false
      })
    ]);
  });

  it("adds todos under the target priority and preserves markdown sections", async () => {
    const filePath = await createTempTodoFile("# P0\n\n# P1\n\n# P2\n");

    await addTodoToFile(filePath, "P1", "  处理 邮件  ");

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n\n# P1\n- [ ] 处理 邮件\n\n# P2\n"
    );
  });

  it("adds multiline todos using markdown continuation lines", async () => {
    const filePath = await createTempTodoFile("# P0\n\n# P1\n\n# P2\n");

    await addTodoToFile(filePath, "P1", "  第一行\n  第二行  \n\n第三行  ");

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n\n# P1\n- [ ] 第一行\n  第二行\n  \n  第三行\n\n# P2\n"
    );
  });

  it("adds todos with date metadata comments", async () => {
    const filePath = await createTempTodoFile("# P0\n\n# P1\n\n# P2\n");

    const todos = await addTodoToFile(filePath, "P1", "Ship date records", {
      createdAt: "2026-07-13T08:00:00.000Z",
      dueDate: "2026-07-14"
    });

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n\n# P1\n- [ ] Ship date records\n" +
        '<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z","dueDate":"2026-07-14"} -->\n\n# P2\n'
    );
    expect(todos[0]).toEqual(
      expect.objectContaining({
        createdAt: "2026-07-13T08:00:00.000Z",
        dueDate: "2026-07-14"
      })
    );
  });

  it("toggles the matching todo while leaving other lines unchanged", async () => {
    const filePath = await createTempTodoFile("# P0\n- [ ] 吃早餐\n\n# P1\n- [ ] 吃早餐\n");
    const [firstTodo] = parseMarkdown(await readFile(filePath, "utf8"));

    if (!firstTodo) {
      throw new Error("Expected test todo to exist");
    }

    await setTodoCompletedInFile(filePath, firstTodo.id, true);

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n- [x] 吃早餐\n\n# P1\n- [ ] 吃早餐\n"
    );
  });

  it("toggles multiline todos while preserving continuation lines", async () => {
    const filePath = await createTempTodoFile("# P0\n- [ ] 第一行\n  第二行\n  第三行\n");
    const [todo] = parseMarkdown(await readFile(filePath, "utf8"));

    if (!todo) {
      throw new Error("Expected test todo to exist");
    }

    await setTodoCompletedInFile(filePath, todo.id, true);

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n- [x] 第一行\n  第二行\n  第三行\n"
    );
  });

  it("updates completion metadata when toggling todos", async () => {
    const filePath = await createTempTodoFile(
      "# P0\n- [ ] Ship date records\n" +
        '<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z","dueDate":"2026-07-14"} -->\n'
    );
    const [todo] = parseMarkdown(await readFile(filePath, "utf8"));

    if (!todo) {
      throw new Error("Expected test todo to exist");
    }

    await setTodoCompletedInFile(filePath, todo.id, true, "2026-07-13T09:00:00.000Z");

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n- [x] Ship date records\n" +
        '<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z","dueDate":"2026-07-14","completedAt":"2026-07-13T09:00:00.000Z"} -->\n'
    );

    await setTodoCompletedInFile(filePath, todo.id, false, null);

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n- [ ] Ship date records\n" +
        '<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z","dueDate":"2026-07-14"} -->\n'
    );
  });

  it("updates todo text while preserving completion state", async () => {
    const filePath = await createTempTodoFile("# P0\n- [x] 旧内容\n");
    const [todo] = parseMarkdown(await readFile(filePath, "utf8"));

    if (!todo) {
      throw new Error("Expected test todo to exist");
    }

    await updateTodoTextInFile(filePath, todo.id, "  新 内容  ");

    await expect(readFile(filePath, "utf8")).resolves.toBe("# P0\n- [x] 新 内容\n");
  });

  it("updates multiline todo text while replacing old continuation lines", async () => {
    const filePath = await createTempTodoFile("# P0\n- [x] 旧内容\n  旧第二行\n\n# P1\n");
    const [todo] = parseMarkdown(await readFile(filePath, "utf8"));

    if (!todo) {
      throw new Error("Expected test todo to exist");
    }

    await updateTodoTextInFile(filePath, todo.id, "新第一行\n 新第二行 \n新第三行");

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n- [x] 新第一行\n  新第二行\n  新第三行\n\n# P1\n"
    );
  });

  it("updates todo text while preserving date metadata", async () => {
    const filePath = await createTempTodoFile(
      "# P0\n- [ ] Old text\n" +
        '<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z","dueDate":"2026-07-14"} -->\n'
    );
    const [todo] = parseMarkdown(await readFile(filePath, "utf8"));

    if (!todo) {
      throw new Error("Expected test todo to exist");
    }

    await updateTodoTextInFile(filePath, todo.id, "New text");

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n- [ ] New text\n" +
        '<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z","dueDate":"2026-07-14"} -->\n'
    );
  });

  it("deletes only the matching todo line", async () => {
    const filePath = await createTempTodoFile(
      "# P0\n- [ ] 吃早餐\n- [x] 写代码\n\n# P1\n- [ ] 复盘\n"
    );
    const [, secondTodo] = parseMarkdown(await readFile(filePath, "utf8"));

    if (!secondTodo) {
      throw new Error("Expected test todo to exist");
    }

    await deleteTodoFromFile(filePath, secondTodo.id);

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n- [ ] 吃早餐\n\n# P1\n- [ ] 复盘\n"
    );
  });

  it("deletes multiline todo continuation lines", async () => {
    const filePath = await createTempTodoFile(
      "# P0\n- [ ] 保留\n- [x] 删除第一行\n  删除第二行\n  删除第三行\n- [ ] 也保留\n"
    );
    const [, secondTodo] = parseMarkdown(await readFile(filePath, "utf8"));

    if (!secondTodo) {
      throw new Error("Expected test todo to exist");
    }

    await deleteTodoFromFile(filePath, secondTodo.id);

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n- [ ] 保留\n- [ ] 也保留\n"
    );
  });

  it("deletes todo date metadata with the matching todo", async () => {
    const filePath = await createTempTodoFile(
      "# P0\n- [ ] Keep\n- [ ] Delete\n" +
        '<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z"} -->\n- [ ] Keep too\n'
    );
    const [, todo] = parseMarkdown(await readFile(filePath, "utf8"));

    if (!todo) {
      throw new Error("Expected test todo to exist");
    }

    await deleteTodoFromFile(filePath, todo.id);

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n- [ ] Keep\n- [ ] Keep too\n"
    );
  });

  it("reorders todos within the same priority section", async () => {
    const filePath = await createTempTodoFile(
      "# P0\n- [ ] 第一项\n- [x] 第二项\n  第二项续行\n- [ ] 第三项\n\n# P1\n- [ ] 其他项\n"
    );
    const [firstTodo, , thirdTodo] = parseMarkdown(await readFile(filePath, "utf8"));

    if (!firstTodo || !thirdTodo) {
      throw new Error("Expected test todos to exist");
    }

    await reorderTodoInFile(filePath, thirdTodo.id, firstTodo.id);

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n- [ ] 第三项\n- [ ] 第一项\n- [x] 第二项\n  第二项续行\n\n# P1\n- [ ] 其他项\n"
    );
  });

  it("reorders todos with date metadata as one block", async () => {
    const filePath = await createTempTodoFile(
      "# P0\n- [ ] First\n- [ ] Second\n" +
        '<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z"} -->\n- [ ] Third\n'
    );
    const [firstTodo, secondTodo] = parseMarkdown(await readFile(filePath, "utf8"));

    if (!firstTodo || !secondTodo) {
      throw new Error("Expected test todos to exist");
    }

    await reorderTodoInFile(filePath, secondTodo.id, firstTodo.id);

    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n- [ ] Second\n" +
        '<!-- todo-meta: {"createdAt":"2026-07-13T08:00:00.000Z"} -->\n- [ ] First\n- [ ] Third\n'
    );
  });

  it("rejects reorder across priority sections", async () => {
    const filePath = await createTempTodoFile("# P0\n- [ ] 第一项\n\n# P1\n- [ ] 其他项\n");
    const [firstTodo, otherTodo] = parseMarkdown(await readFile(filePath, "utf8"));

    if (!firstTodo || !otherTodo) {
      throw new Error("Expected test todos to exist");
    }

    await expect(reorderTodoInFile(filePath, firstTodo.id, otherTodo.id)).rejects.toThrow(
      "没有找到对应的待办事项。"
    );
  });

  it("moves a root todo and all descendants across priority sections", async () => {
    const filePath = await createTempTodoFile(
      "# P0\n\n# P1\n- [ ] Parent\n" +
        '<!-- todo-meta: {"createdAt":"2026-07-15T08:00:00.000Z"} -->\n' +
        "  - [ ] Child\n    - [x] Grandchild\n- [ ] Stay P1\n\n" +
        "# P2\n- [ ] Target\n"
    );
    const [parent, , , , target] = parseMarkdown(await readFile(filePath, "utf8"));
    if (!parent || !target) throw new Error("Expected move test todos");

    const todos = await moveTodoInFile(filePath, parent.id, "P2", target.id);

    const movedTodos = todos.filter((todo) => todo.priority === "P2").slice(0, 3);
    expect(movedTodos).toEqual([
      expect.objectContaining({ text: "Parent", priority: "P2" }),
      expect.objectContaining({ text: "Child", priority: "P2" }),
      expect.objectContaining({ text: "Grandchild", priority: "P2" })
    ]);
    expect(movedTodos[1]?.parentId).toBe(movedTodos[0]?.id);
    expect(movedTodos[2]?.parentId).toBe(movedTodos[1]?.id);
    await expect(readFile(filePath, "utf8")).resolves.toBe(
      "# P0\n\n# P1\n- [ ] Stay P1\n\n# P2\n- [ ] Parent\n" +
        '<!-- todo-meta: {"createdAt":"2026-07-15T08:00:00.000Z"} -->\n' +
        "  - [ ] Child\n    - [x] Grandchild\n- [ ] Target\n"
    );
  });

  it("moves a root todo to an empty priority end before reviews", async () => {
    const filePath = await createTempTodoFile(
      "# P0\n- [ ] Move me\n  - [ ] Child\n\n# P1\n\n# P2\n\n# Reviews\n" +
        '<!-- todo-review: {"id":"review","startDate":"2026-07-15","endDate":"2026-07-15","content":"Done","prompt":"Review","createdAt":"2026-07-15T09:00:00.000Z"} -->\n'
    );
    const [parent] = parseMarkdown(await readFile(filePath, "utf8"));
    if (!parent) throw new Error("Expected parent todo");

    await moveTodoInFile(filePath, parent.id, "P2");

    const content = await readFile(filePath, "utf8");
    expect(content.indexOf("- [ ] Move me")).toBeGreaterThan(content.indexOf("# P2"));
    expect(content.indexOf("- [ ] Move me")).toBeLessThan(content.indexOf("# Reviews"));
    expect(parseMarkdown(content).map((todo) => todo.priority)).toEqual(["P2", "P2"]);
  });

  it("rejects moving a child independently or targeting another child", async () => {
    const filePath = await createTempTodoFile(
      "# P0\n- [ ] Parent\n  - [ ] Child\n\n# P1\n- [ ] Other\n  - [ ] Other child\n"
    );
    const [, child, parent, targetChild] = parseMarkdown(await readFile(filePath, "utf8"));
    if (!child || !parent || !targetChild) throw new Error("Expected nested todos");

    await expect(moveTodoInFile(filePath, child.id, "P1")).rejects.toThrow(
      "子待办需要跟随父待办移动"
    );
    await expect(moveTodoInFile(filePath, parent.id, "P1", targetChild.id)).rejects.toThrow(
      "目标位置不支持这次移动"
    );
  });

  it("saves Codex workflow metadata without rewriting user Markdown", async () => {
    const filePath = await createTempTodoFile(
      "# P0\n- [ ] Implement workflow\n" +
        "  keep this continuation\n" +
        "  <!-- custom-note: keep-me -->\n" +
        '<!-- todo-meta: {"createdAt":"2026-08-08T08:00:00.000Z"} -->\n\n' +
        "# Notes\nUser-authored project notes stay here.\n"
    );
    const [todo] = parseMarkdown(await readFile(filePath, "utf8"));
    if (!todo) throw new Error("Expected Codex test todo");

    await saveCodexProjectToFile(filePath, {
      id: "project-1",
      name: "Markdown TodoList",
      repository: "AXing567/MarkdownTodoList",
      createdAt: "2026-08-08T08:01:00.000Z",
      updatedAt: "2026-08-08T08:01:00.000Z"
    });
    await transitionCodexTaskInFile(filePath, todo.id, {
      action: "delegate",
      idempotencyKey: "delegate-file-1",
      expectedRevision: 0,
      at: "2026-08-08T08:02:00.000Z",
      taskId: "task-1",
      projectId: "project-1",
      acceptanceCriteria: ["Tests pass"]
    });

    const content = await readFile(filePath, "utf8");
    expect(content).toContain("  keep this continuation");
    expect(content).toContain("  <!-- custom-note: keep-me -->");
    expect(content).toContain("# Notes\nUser-authored project notes stay here.");
    expect(await readCodexProjects(filePath)).toEqual([
      expect.objectContaining({ id: "project-1", name: "Markdown TodoList" })
    ]);
    expect((await readTodoFile(filePath))[0]?.codex).toEqual(
      expect.objectContaining({
        taskId: "task-1",
        revision: 1,
        lastTransitionId: "delegate-file-1"
      })
    );
    expect(await readCodexRuns(filePath)).toEqual([]);
  });
});

async function createTempTodoFile(content: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "markdown-todolist-"));
  tempDirs.push(dir);
  const filePath = join(dir, "todos.md");
  await writeFile(filePath, content, "utf8");
  return filePath;
}
