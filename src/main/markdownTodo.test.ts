import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import {
  addTodoToFile,
  createEmptyMarkdown,
  deleteTodoFromFile,
  parseMarkdown,
  reorderTodoInFile,
  readTodoReviews,
  saveTodoReviewToFile,
  setTodoCompletedInFile,
  updateTodoTextInFile
} from "./markdownTodo";

let tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs = [];
});

describe("markdownTodo", () => {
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
});

async function createTempTodoFile(content: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "markdown-todolist-"));
  tempDirs.push(dir);
  const filePath = join(dir, "todos.md");
  await writeFile(filePath, content, "utf8");
  return filePath;
}
