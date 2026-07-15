import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { TodoStore } from "./store";

let tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs = [];
});

describe("TodoStore", () => {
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
});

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
