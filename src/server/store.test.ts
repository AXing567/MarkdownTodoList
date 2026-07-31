import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TodoStore } from "./store";

let tempDirs: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs = [];
});

describe("TodoStore", () => {
  it.each([
    { version: 1, lists: [null], ruleReviews: [] },
    {
      version: 1,
      lists: [{ id: "broken", name: "Broken", filePath: "remote://broken", storage: "remote", updatedAt: "2026-07-28T00:00:00.000Z", todos: null }],
      ruleReviews: []
    }
  ])("rejects malformed snapshot lists without throwing a shape TypeError", async (snapshot) => {
    const filePath = await createTempStorePath();
    await writeFile(filePath, JSON.stringify({ snapshot, operationReceipts: [] }), "utf8");

    await expect(new TodoStore(filePath).readSnapshot()).rejects.toThrow(
      "Invalid sync store snapshot"
    );
  });

  it("keeps a dormant scheduled series bounded and advances once completed", async () => {
    const store = new TodoStore(await createTempStorePath());
    const initial = await store.applyOperations([
      {
        id: "create-series-list",
        type: "createList",
        createdAt: "2026-07-16T00:00:00.000Z",
        payload: { listId: "series-list", name: "Reports" }
      },
      {
        id: "add-series-source",
        type: "addTodo",
        createdAt: "2026-07-16T00:01:00.000Z",
        payload: {
          listId: "series-list",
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
          }
        }
      }
    ]);

    expect(initial.snapshot.lists[0]?.todos.map((todo) => todo.dueDate)).toEqual(["2026-07-17"]);

    const first = await store.reconcileScheduledRecurrences(
      new Date("2027-08-01T00:00:00.000Z")
    );
    expect(first.changed).toBe(false);
    expect(first.snapshot.lists[0]?.todos.map((todo) => todo.dueDate)).toEqual(["2026-07-17"]);

    const completed = await store.applyOperations([
      {
        id: "complete-dormant-source",
        type: "toggleTodo",
        createdAt: "2027-08-01T00:01:00.000Z",
        payload: {
          listId: "series-list",
          todoId: "report-source",
          completed: true,
          completedAt: "2027-08-01T08:01:00+08:00"
        }
      }
    ]);
    expect(completed.snapshot.lists[0]?.todos.map((todo) => todo.dueDate)).toEqual([
      "2026-07-17",
      "2027-08-04"
    ]);

    const second = await store.reconcileScheduledRecurrences(
      new Date("2027-08-01T00:01:00.000Z")
    );
    expect(second.changed).toBe(false);
    expect(second.snapshot.version).toBe(completed.snapshot.version);

    const reloadedStore = new TodoStore(await reuseLastStorePath());
    await expect(reloadedStore.readSnapshot()).resolves.toEqual(completed.snapshot);
  });

  it("persists applied operations", async () => {
    const store = new TodoStore(await createTempStorePath());

    const result = await store.applyOperations([
      {
        id: "op-create",
        type: "createList",
        createdAt: "2026-06-15T00:00:00.000Z",
        payload: { listId: "list-1", name: "Today" }
      },
      {
        id: "op-add",
        type: "addTodo",
        createdAt: "2026-06-15T00:01:00.000Z",
        payload: { listId: "list-1", todoId: "todo-1", priority: "P0", text: "Sync" }
      },
      {
        id: "op-add-child",
        type: "addTodo",
        createdAt: "2026-06-15T00:02:00.000Z",
        payload: {
          listId: "list-1",
          todoId: "todo-child",
          parentId: "todo-1",
          priority: "P0",
          text: "Child"
        }
      }
    ]);

    expect(result.acceptedOperationIds).toEqual(["op-create", "op-add", "op-add-child"]);
    expect(result.snapshot.version).toBe(3);
    expect(result.snapshot.lists[0]?.todos[1]).toEqual(
      expect.objectContaining({
        parentId: "todo-1",
        createdAt: "2026-06-15T00:02:00.000Z"
      })
    );

    const reloadedStore = new TodoStore(await reuseLastStorePath());
    await expect(reloadedStore.readSnapshot()).resolves.toEqual(result.snapshot);
  });

  it("persists, replays, backs up, and restores system rule reviews", async () => {
    const filePath = await createTempStorePath();
    const store = new TodoStore(filePath);
    const operation = createRuleReviewOperation("save-rule-review", "第一版", "12:00:00.000Z");
    const first = await store.applyOperations([operation]);
    const replay = await new TodoStore(filePath).applyOperations([operation]);

    expect(first.snapshot.ruleReviews).toEqual([
      expect.objectContaining({ id: "rule:daily:2026-07-27", content: "第一版" })
    ]);
    expect(replay.snapshot).toEqual(first.snapshot);

    const daily = await store.ensureDailyBackup();
    await store.applyOperations([
      createRuleReviewOperation("update-rule-review", "第二版", "13:00:00.000Z")
    ]);
    const restored = await store.restoreBackup(daily.id);
    expect(restored.snapshot.ruleReviews).toEqual([
      expect.objectContaining({ content: "第一版" })
    ]);
    await expect(new TodoStore(filePath).readSnapshot()).resolves.toEqual(restored.snapshot);
  });

  it("acknowledges an operation replay after restart without rewriting", async () => {
    const filePath = await createTempStorePath();
    const operations = [
      {
        id: "op-create-idempotent",
        type: "createList" as const,
        createdAt: "2026-07-21T00:00:00.000Z",
        payload: { listId: "list-idempotent", name: "Idempotent" }
      },
      {
        id: "op-add-idempotent",
        type: "addTodo" as const,
        createdAt: "2026-07-21T00:01:00.000Z",
        payload: {
          listId: "list-idempotent",
          todoId: "todo-idempotent",
          priority: "P0" as const,
          text: "Created once"
        }
      }
    ];
    const firstStore = new TodoStore(filePath);
    const first = await firstStore.applyOperations(operations);
    const backupCount = (await firstStore.listBackups()).length;

    const restartedStore = new TodoStore(filePath);
    const replay = await restartedStore.applyOperations(operations);

    expect(replay.snapshot).toEqual(first.snapshot);
    expect(replay.acceptedOperationIds).toEqual([
      "op-create-idempotent",
      "op-add-idempotent"
    ]);
    expect(replay.snapshot.lists[0]?.todos).toHaveLength(1);
    expect(await restartedStore.listBackups()).toHaveLength(backupCount);
  });

  it("rejects reuse of an operation id with a different payload", async () => {
    const store = new TodoStore(await createTempStorePath());
    await store.applyOperations([
      {
        id: "op-conflict",
        type: "createList",
        createdAt: "2026-07-21T00:00:00.000Z",
        payload: { listId: "list-one", name: "One" }
      }
    ]);

    await expect(
      store.applyOperations([
        {
          id: "op-conflict",
          type: "createList",
          createdAt: "2026-07-21T00:00:00.000Z",
          payload: { listId: "list-two", name: "Two" }
        }
      ])
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    await expect(store.readSnapshot()).resolves.toEqual(
      expect.objectContaining({
        version: 1,
        lists: [expect.objectContaining({ id: "list-one" })]
      })
    );
  });

  it("persists an atomic cross-priority family move", async () => {
    const store = new TodoStore(await createTempStorePath());

    const result = await store.applyOperations([
      {
        id: "op-create",
        type: "createList",
        createdAt: "2026-07-15T00:00:00.000Z",
        payload: { listId: "list-1", name: "Roadmap" }
      },
      {
        id: "op-add-parent",
        type: "addTodo",
        createdAt: "2026-07-15T00:01:00.000Z",
        payload: { listId: "list-1", todoId: "parent", priority: "P1", text: "Parent" }
      },
      {
        id: "op-add-child",
        type: "addTodo",
        createdAt: "2026-07-15T00:02:00.000Z",
        payload: {
          listId: "list-1",
          todoId: "child",
          parentId: "parent",
          priority: "P1",
          text: "Child"
        }
      },
      {
        id: "op-add-grandchild",
        type: "addTodo",
        createdAt: "2026-07-15T00:03:00.000Z",
        payload: {
          listId: "list-1",
          todoId: "grandchild",
          parentId: "child",
          priority: "P1",
          text: "Grandchild"
        }
      },
      {
        id: "op-add-target",
        type: "addTodo",
        createdAt: "2026-07-15T00:04:00.000Z",
        payload: { listId: "list-1", todoId: "target", priority: "P2", text: "Target" }
      },
      {
        id: "op-move-family",
        type: "moveTodo",
        createdAt: "2026-07-15T00:05:00.000Z",
        payload: {
          listId: "list-1",
          todoId: "parent",
          targetPriority: "P2",
          targetTodoId: "target"
        }
      }
    ]);

    expect(result.snapshot.lists[0]?.todos).toEqual([
      expect.objectContaining({ id: "parent", priority: "P2" }),
      expect.objectContaining({ id: "child", parentId: "parent", priority: "P2" }),
      expect.objectContaining({ id: "grandchild", parentId: "child", priority: "P2" }),
      expect.objectContaining({ id: "target", priority: "P2" })
    ]);

    const reloadedStore = new TodoStore(await reuseLastStorePath());
    await expect(reloadedStore.readSnapshot()).resolves.toEqual(result.snapshot);
  });

  it("accepts duplicate delete operations as idempotent sync retries", async () => {
    const store = new TodoStore(await createTempStorePath());

    const result = await store.applyOperations([
      {
        id: "op-create",
        type: "createList",
        createdAt: "2026-06-15T00:00:00.000Z",
        payload: { listId: "list-1", name: "Today" }
      },
      {
        id: "op-add",
        type: "addTodo",
        createdAt: "2026-06-15T00:01:00.000Z",
        payload: { listId: "list-1", todoId: "todo-1", priority: "P0", text: "Sync" }
      },
      {
        id: "op-delete",
        type: "deleteTodo",
        createdAt: "2026-06-15T00:02:00.000Z",
        payload: { listId: "list-1", todoId: "todo-1" }
      },
      {
        id: "op-delete-retry",
        type: "deleteTodo",
        createdAt: "2026-06-15T00:03:00.000Z",
        payload: { listId: "list-1", todoId: "todo-1" }
      }
    ]);

    expect(result.acceptedOperationIds).toEqual([
      "op-create",
      "op-add",
      "op-delete",
      "op-delete-retry"
    ]);
    expect(result.snapshot.lists[0]?.todos).toEqual([]);
  });

  it("creates bounded pre-write backups and one daily backup", async () => {
    const store = new TodoStore(await createTempStorePath(), { backupRetention: 2 });

    await store.applyOperations([
      {
        id: "create",
        type: "createList",
        createdAt: "2026-07-14T00:00:00.000Z",
        payload: { listId: "list", name: "Backup" }
      }
    ]);
    const firstDaily = await store.ensureDailyBackup();
    const secondDaily = await store.ensureDailyBackup();
    expect(secondDaily.id).toBe(firstDaily.id);

    await store.applyOperations([
      {
        id: "add-1",
        type: "addTodo",
        createdAt: "2026-07-14T00:01:00.000Z",
        payload: { listId: "list", todoId: "todo-1", priority: "P0", text: "One" }
      }
    ]);
    await store.applyOperations([
      {
        id: "add-2",
        type: "addTodo",
        createdAt: "2026-07-14T00:02:00.000Z",
        payload: { listId: "list", todoId: "todo-2", priority: "P0", text: "Two" }
      }
    ]);

    const backups = await store.listBackups();
    expect(backups.filter((backup) => backup.reason === "pre-write")).toHaveLength(2);
    expect(backups.filter((backup) => backup.reason === "daily")).toHaveLength(1);
    await expect(store.readBackup("../sync-server")).rejects.toMatchObject({
      code: "BACKUP_NOT_FOUND"
    });
  });

  it("bounds daily, pre-write, and pre-restore backups independently", async () => {
    vi.useFakeTimers();
    const store = new TodoStore(await createTempStorePath(), {
      backupRetention: { daily: 2, preWrite: 2, preRestore: 1 }
    });

    vi.setSystemTime(new Date("2026-07-14T08:00:00.000Z"));
    await store.ensureDailyBackup();
    vi.setSystemTime(new Date("2026-07-15T08:00:00.000Z"));
    await store.ensureDailyBackup();
    vi.setSystemTime(new Date("2026-07-16T08:00:00.000Z"));
    await store.ensureDailyBackup();

    await store.applyOperations([
      {
        id: "create",
        type: "createList",
        createdAt: "2026-07-16T08:01:00.000Z",
        payload: { listId: "list", name: "Retention" }
      }
    ]);
    await store.applyOperations([
      {
        id: "add-1",
        type: "addTodo",
        createdAt: "2026-07-16T08:02:00.000Z",
        payload: { listId: "list", todoId: "one", priority: "P0", text: "One" }
      }
    ]);
    await store.applyOperations([
      {
        id: "add-2",
        type: "addTodo",
        createdAt: "2026-07-16T08:03:00.000Z",
        payload: { listId: "list", todoId: "two", priority: "P1", text: "Two" }
      }
    ]);

    const restoreTarget = (await store.listBackups()).find(
      (backup) => backup.reason === "daily"
    );
    if (!restoreTarget) throw new Error("Expected a daily backup");
    await store.restoreBackup(restoreTarget.id);
    await store.restoreBackup(restoreTarget.id);

    const backups = await store.listBackups();
    expect(backups.filter((backup) => backup.reason === "daily")).toHaveLength(2);
    expect(backups.filter((backup) => backup.reason === "pre-write")).toHaveLength(2);
    expect(backups.filter((backup) => backup.reason === "pre-restore")).toHaveLength(1);
    expect(store.getBackupPolicy()).toEqual({
      daily: 2,
      preWrite: 2,
      preRestore: 1,
      total: 5
    });
  });

  it("enforces a lower retention policy when a store restarts", async () => {
    const filePath = await createTempStorePath();
    const initialStore = new TodoStore(filePath, { backupRetention: 5 });
    await initialStore.applyOperations([
      {
        id: "create",
        type: "createList",
        createdAt: "2026-07-16T08:00:00.000Z",
        payload: { listId: "list", name: "Restart" }
      }
    ]);
    for (let index = 0; index < 3; index += 1) {
      await initialStore.applyOperations([
        {
          id: `add-${index}`,
          type: "addTodo",
          createdAt: `2026-07-16T08:0${index + 1}:00.000Z`,
          payload: {
            listId: "list",
            todoId: `todo-${index}`,
            priority: "P0",
            text: `Todo ${index}`
          }
        }
      ]);
    }
    expect(
      (await initialStore.listBackups()).filter((backup) => backup.reason === "pre-write")
    ).toHaveLength(4);

    const restartedStore = new TodoStore(filePath, {
      backupRetention: { daily: 14, preWrite: 1, preRestore: 3 }
    });
    await restartedStore.enforceBackupRetention();

    expect(
      (await restartedStore.listBackups()).filter((backup) => backup.reason === "pre-write")
    ).toHaveLength(1);
  });

  it("restores a backup with a new version and creates a safety backup", async () => {
    const store = new TodoStore(await createTempStorePath());
    await store.applyOperations([
      {
        id: "create",
        type: "createList",
        createdAt: "2026-07-14T00:00:00.000Z",
        payload: { listId: "list", name: "Restore" }
      }
    ]);
    await store.applyOperations([
      {
        id: "add",
        type: "addTodo",
        createdAt: "2026-07-14T00:01:00.000Z",
        payload: { listId: "list", todoId: "todo", priority: "P0", text: "Later" }
      }
    ]);
    const target = (await store.listBackups()).find(
      (backup) => backup.reason === "pre-write" && backup.snapshotVersion === 1
    );
    if (!target) throw new Error("Expected version 1 backup");

    const restored = await store.restoreBackup(target.id);

    expect(restored.restoredBackupId).toBe(target.id);
    expect(restored.snapshot).toEqual(
      expect.objectContaining({
        version: 3,
        lists: [expect.objectContaining({ version: 3, todos: [] })]
      })
    );
    expect(await store.readSnapshot()).toEqual(restored.snapshot);
    expect(await store.readBackup(restored.safetyBackupId)).toEqual(
      expect.objectContaining({ reason: "pre-restore", snapshotVersion: 2 })
    );
  });

  it("clears operation receipts when restoring an older snapshot", async () => {
    const store = new TodoStore(await createTempStorePath());
    const createOperation = {
      id: "restore-receipt-create",
      type: "createList" as const,
      createdAt: "2026-07-21T00:00:00.000Z",
      payload: { listId: "restore-receipt-list", name: "Restore receipt" }
    };
    const addOperation = {
      id: "restore-receipt-add",
      type: "addTodo" as const,
      createdAt: "2026-07-21T00:01:00.000Z",
      payload: {
        listId: "restore-receipt-list",
        todoId: "restore-receipt-todo",
        priority: "P0" as const,
        text: "Replay after restore"
      }
    };
    await store.applyOperations([createOperation]);
    await store.applyOperations([addOperation]);
    const target = (await store.listBackups()).find(
      (backup) => backup.reason === "pre-write" && backup.snapshotVersion === 1
    );
    if (!target) throw new Error("Expected pre-add backup");

    const restored = await store.restoreBackup(target.id);
    expect(restored.snapshot.lists[0]?.todos).toEqual([]);

    const replayed = await store.applyOperations([addOperation]);
    expect(replayed.snapshot.lists[0]?.todos).toEqual([
      expect.objectContaining({ id: "restore-receipt-todo" })
    ]);
  });
});

function createRuleReviewOperation(id: string, content: string, time: string) {
  const generatedAt = `2026-07-27T${time}`;
  return {
    id,
    type: "saveRuleReview" as const,
    createdAt: generatedAt,
    payload: {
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
    }
  };
}

async function createTempStorePath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "markdown-todolist-sync-store-"));
  tempDirs.push(dir);
  return join(dir, "sync.json");
}

async function reuseLastStorePath(): Promise<string> {
  const dir = tempDirs.at(-1);
  if (!dir) {
    throw new Error("Expected temp dir");
  }

  return join(dir, "sync.json");
}
