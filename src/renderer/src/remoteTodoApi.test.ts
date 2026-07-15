import { afterEach, describe, expect, it, vi } from "vitest";
import { applySyncOperations } from "../../shared/syncModel";
import {
  type SyncOperation,
  type SyncOperationRequest,
  type SyncServerConfig,
  type SyncServerSnapshot
} from "../../shared/todoTypes";
import { RemoteTodoApi } from "./remoteTodoApi";

const storageKey = "markdown-todolist.remote-state.v1";
const config: SyncServerConfig = {
  serverUrl: "http://localhost:43158",
  accessKey: "secret"
};

type PendingRequest = {
  init: RequestInit;
  resolve: (response: Response) => void;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RemoteTodoApi", () => {
  it("reports protocol diagnostics after a successful manual retry", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot([], 0),
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async (input: string | URL | Request) =>
      String(input).endsWith("/api/capabilities")
        ? createJsonResponse(createCapabilities())
        : createJsonResponse(createSnapshot(["todo"], 3))
    );
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    await api.retrySync();

    expect(api.getSyncStatus()).toEqual(
      expect.objectContaining({
        connected: true,
        clientVersion: "0.5.1",
        serverVersion: "0.5.0",
        protocolVersion: 4,
        lastSyncedAt: expect.any(String)
      })
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("lists, downloads, and restores remote backups", async () => {
    const summary = {
      id: "backup-1",
      createdAt: "2026-07-14T08:00:00.000Z",
      reason: "daily" as const,
      snapshotVersion: 2,
      size: 1024
    };
    const restoredSnapshot = createSnapshot(["restored"], 5);
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["old"], 2),
        pendingOperations: [],
        capabilities: createCapabilities()
      })
    });
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/backups")) return createJsonResponse([summary]);
      if (url.endsWith("/api/backups/backup-1/restore")) {
        expect(init?.method).toBe("POST");
        return createJsonResponse({
          snapshot: restoredSnapshot,
          restoredBackupId: "backup-1",
          safetyBackupId: "safety-1"
        });
      }
      return createJsonResponse({
        formatVersion: 1,
        ...summary,
        snapshot: createSnapshot([], 2)
      });
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    await expect(api.listBackups()).resolves.toEqual([summary]);
    await expect(api.downloadBackup("backup-1")).resolves.toEqual(
      expect.objectContaining({ id: "backup-1", formatVersion: 1 })
    );
    await expect(api.restoreBackup("backup-1")).resolves.toEqual(
      expect.objectContaining({ restoredBackupId: "backup-1" })
    );
    await expect(api.readTodoList("list-1")).resolves.toEqual(
      expect.objectContaining({ todos: [expect.objectContaining({ id: "restored" })] })
    );
  });

  it("loads server capabilities before listing backups when support is unknown", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot([], 0),
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async (input: string | URL | Request) =>
      String(input).endsWith("/api/capabilities")
        ? createJsonResponse(createCapabilities())
        : createJsonResponse([])
    );
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });

    await expect(api.listBackups()).resolves.toEqual([]);
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      "http://localhost:43158/api/capabilities",
      "http://localhost:43158/api/backups"
    ]);
  });

  it("blocks backup restore while local operations are pending", async () => {
    const pendingOperation: SyncOperation = {
      id: "pending",
      type: "addTodo",
      createdAt: "2026-07-14T08:00:00.000Z",
      payload: {
        listId: "list-1",
        todoId: "pending-todo",
        priority: "P0",
        text: "Pending"
      }
    };
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot([], 1),
        pendingOperations: [pendingOperation],
        capabilities: createCapabilities()
      })
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    await expect(api.restoreBackup("backup-1")).rejects.toThrow("尚未同步");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves parentId and generated createdAt after a remote child add", async () => {
    const initialSnapshot = createSnapshot(["todo-parent"], 1);
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: initialSnapshot,
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/api/capabilities")) {
        return createJsonResponse({
          protocolVersion: 2,
          features: { nestedTodos: true }
        });
      }

      const operations = readOperations({ init: init ?? {}, resolve: () => undefined });
      return createJsonResponse({
        acceptedOperationIds: operations.map((operation) => operation.id),
        snapshot: applySyncOperations(initialSnapshot, operations)
      });
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    const document = await api.addTodo({
      listId: "list-1",
      priority: "P0",
      parentId: "todo-parent",
      text: "Child"
    });

    expect(document.todos[1]).toEqual(
      expect.objectContaining({
        parentId: "todo-parent",
        text: "Child",
        createdAt: expect.any(String)
      })
    );
    expect(document.todos[1]).not.toHaveProperty("dueDate");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects child creation before mutation when the remote server is incompatible", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["todo-parent"], 1),
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async () =>
      createJsonResponse(
        { message: "接口不存在", code: "NOT_FOUND" },
        { ok: false, status: 404 }
      )
    );
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });

    await expect(
      api.addTodo({
        listId: "list-1",
        priority: "P0",
        parentId: "todo-parent",
        text: "Child"
      })
    ).rejects.toThrow("同步服务器版本过旧");
    await expect(api.readTodoList("list-1")).resolves.toEqual(
      expect.objectContaining({ todos: [expect.objectContaining({ id: "todo-parent" })] })
    );
    expect(api.getSyncStatus().pendingOperations).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects child creation when the server does not advertise nested todos", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["todo-parent"], 1),
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async () =>
      createJsonResponse({ protocolVersion: 2, features: { nestedTodos: false } })
    );
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });

    await expect(
      api.addTodo({
        listId: "list-1",
        priority: "P0",
        parentId: "todo-parent",
        text: "Child"
      })
    ).rejects.toThrow("同步服务器版本过旧");
    expect(api.getSyncStatus().pendingOperations).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects child creation when an old proxy returns HTML for capabilities", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["todo-parent"], 1),
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async () => new Response("<html>old proxy page</html>"));
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });

    await expect(
      api.addTodo({
        listId: "list-1",
        priority: "P0",
        parentId: "todo-parent",
        text: "Child"
      })
    ).rejects.toThrow("同步服务器版本过旧");
    expect(api.getSyncStatus().pendingOperations).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects recurrence edits before mutation when the server is incompatible", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["todo-1"], 1),
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        protocolVersion: 2,
        serverVersion: "0.2.1",
        features: { nestedTodos: true, backups: false, recurringTodos: false }
      })
    );
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });

    await expect(
      api.updateTodo({
        listId: "list-1",
        todoId: "todo-1",
        text: "Recurring",
        recurrence: { unit: "week", interval: 1 }
      })
    ).rejects.toThrow("不支持重复待办");
    expect(api.getSyncStatus().pendingOperations).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects reminder edits before mutation when the server is incompatible", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["todo-1"], 1),
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        protocolVersion: 3,
        serverVersion: "0.4.0",
        features: {
          nestedTodos: true,
          backups: true,
          recurringTodos: true,
          dueDateReminders: false
        }
      })
    );
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    await expect(
      api.updateTodo({
        listId: "list-1",
        todoId: "todo-1",
        text: "Reminder",
        reminder: { offsetDays: 0, time: "09:00" }
      })
    ).rejects.toThrow("不支持到期提醒");
    expect(api.getSyncStatus().pendingOperations).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("negotiates reminder support and preserves the rule in the response", async () => {
    const initialSnapshot = createSnapshot(["todo-1"], 1);
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: initialSnapshot,
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/api/capabilities")) {
        return createJsonResponse(createCapabilities());
      }
      const operations = readOperations({ init: init ?? {}, resolve: () => undefined });
      return createJsonResponse({
        acceptedOperationIds: operations.map((operation) => operation.id),
        snapshot: applySyncOperations(initialSnapshot, operations)
      });
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    const document = await api.updateTodo({
      listId: "list-1",
      todoId: "todo-1",
      text: "Task 1",
      dueDate: "2026-07-20",
      reminder: { offsetDays: 1, time: "09:30" }
    });

    expect(document.todos[0]?.reminder).toEqual({ offsetDays: 1, time: "09:30" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("negotiates recurrence support before completing a recurring todo", async () => {
    const initialSnapshot = createSnapshot(["todo-1"], 1);
    initialSnapshot.lists[0]!.todos[0]!.recurrence = { unit: "day", interval: 1 };
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: initialSnapshot,
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/api/capabilities")) {
        return createJsonResponse(createCapabilities());
      }
      const operations = readOperations({ init: init ?? {}, resolve: () => undefined });
      return createJsonResponse({
        acceptedOperationIds: operations.map((operation) => operation.id),
        snapshot: applySyncOperations(initialSnapshot, operations)
      });
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    const document = await api.toggleTodo({
      listId: "list-1",
      todoId: "todo-1",
      completed: true,
      completedAt: "2026-07-14T08:00:00.000Z"
    });

    expect(document.todos).toHaveLength(2);
    expect(document.todos[1]).toEqual(
      expect.objectContaining({
        completed: false,
        recurrenceKey: "todo-1:2026-07-14T08:00:00.000Z"
      })
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("queues a child optimistically when the server is offline", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["todo-parent"], 1),
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Network unavailable");
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    const document = await api.addTodo({
      listId: "list-1",
      priority: "P0",
      parentId: "todo-parent",
      text: "Offline child"
    });

    expect(document.todos[1]).toEqual(
      expect.objectContaining({ parentId: "todo-parent", text: "Offline child" })
    );
    expect(api.getSyncStatus().pendingOperations).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("continues flushing operations queued during an active flush", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["todo-1", "todo-2"], 1),
        pendingOperations: []
      })
    });
    const requests: PendingRequest[] = [];
    const fetchMock = vi.fn((_: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((resolve) => {
        requests.push({ init: init ?? {}, resolve });
      });
    });
    vi.stubGlobal("window", {
      localStorage,
      clearTimeout,
      setTimeout
    });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    const firstDelete = api.deleteTodo({ listId: "list-1", todoId: "todo-1" });

    expect(requests).toHaveLength(1);

    const secondDelete = api.deleteTodo({ listId: "list-1", todoId: "todo-2" });

    await expect(secondDelete).resolves.toEqual(
      expect.objectContaining({
        todos: []
      })
    );
    expect(requests).toHaveLength(1);

    const firstOperations = readOperations(requests[0]!);
    requests[0]!.resolve(
      createJsonResponse({
        acceptedOperationIds: [firstOperations[0]!.id],
        snapshot: createSnapshot(["todo-2"], 2)
      })
    );

    await firstDelete;

    expect(requests).toHaveLength(2);
    await expect(api.readTodoList("list-1")).resolves.toEqual(
      expect.objectContaining({
        todos: []
      })
    );

    const secondOperations = readOperations(requests[1]!);
    expect(secondOperations).toEqual([
      expect.objectContaining({
        type: "deleteTodo",
        payload: expect.objectContaining({ todoId: "todo-2" })
      })
    ]);
    requests[1]!.resolve(
      createJsonResponse({
        acceptedOperationIds: [secondOperations[0]!.id],
        snapshot: createSnapshot([], 3)
      })
    );

    await settlePromises();

    expect(api.getSyncStatus().pendingOperations).toBe(0);
  });
});

function createLocalStorage(initialValues: Record<string, string>): Pick<
  Storage,
  "clear" | "getItem" | "removeItem" | "setItem"
> {
  const values = new Map(Object.entries(initialValues));
  return {
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => values.delete(key),
    setItem: (key: string, value: string) => {
      values.set(key, value);
    }
  };
}

function readOperations(request: PendingRequest): SyncOperation[] {
  const body = JSON.parse(String(request.init.body)) as SyncOperationRequest;
  return body.operations;
}

function createJsonResponse(
  body: unknown,
  options: { ok?: boolean; status?: number } = {}
): Response {
  return {
    ok: options.ok ?? true,
    status: options.status ?? 200,
    json: async () => body
  } as Response;
}

function createSnapshot(todoIds: string[], version: number): SyncServerSnapshot {
  return {
    version,
    lists: [
      {
        id: "list-1",
        name: "Today",
        filePath: "remote://list-1",
        storage: "remote",
        updatedAt: "2026-06-15T00:00:00.000Z",
        version,
        todos: todoIds.map((todoId, index) => ({
          id: todoId,
          priority: "P0",
          text: `Task ${index + 1}`,
          completed: false,
          updatedAt: "2026-06-15T00:00:00.000Z",
          version
        }))
      }
    ]
  };
}

function createCapabilities() {
  return {
    protocolVersion: 4,
    serverVersion: "0.5.0",
    features: {
      nestedTodos: true,
      backups: true,
      recurringTodos: true,
      dueDateReminders: true
    }
  };
}

async function settlePromises(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
