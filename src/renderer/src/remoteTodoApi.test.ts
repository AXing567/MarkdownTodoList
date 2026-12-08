import { afterEach, describe, expect, it, vi } from "vitest";
import { applySyncOperations } from "../../shared/syncModel";
import {
  APP_VERSION,
  type SyncOperation,
  type SyncOperationRequest,
  type SyncServerConfig,
  type SyncServerSnapshot,
  type WriteLocalMirrorFileRequest
} from "../../shared/todoTypes";
import {
  createLocalMirrorEnvelope,
  parseLocalMirrorEnvelope,
  type LocalMirrorStorage
} from "./localMirror";
import { calculateReconnectDelay, RemoteTodoApi } from "./remoteTodoApi";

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("RemoteTodoApi", () => {
  it("uses capped reconnect backoff with bounded jitter", () => {
    expect(calculateReconnectDelay(0, 0)).toBe(800);
    expect(calculateReconnectDelay(0, 1)).toBe(1200);
    expect(calculateReconnectDelay(5, 0.5)).toBe(30_000);
    expect(calculateReconnectDelay(50, 1)).toBe(30_000);
  });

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
        clientVersion: APP_VERSION,
        serverVersion: "0.8.6",
        protocolVersion: 10,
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
      if (url.endsWith("/api/backup-policy")) {
        return createJsonResponse({ daily: 14, preWrite: 10, preRestore: 3, total: 27 });
      }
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
    await expect(api.getBackupPolicy()).resolves.toEqual({
      daily: 14,
      preWrite: 10,
      preRestore: 3,
      total: 27
    });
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

  it("falls back when an old server has no backup policy endpoint", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot([], 0),
        pendingOperations: [],
        capabilities: createCapabilities()
      })
    });
    const fetchMock = vi.fn(async () =>
      createJsonResponse(
        { message: "Not found", code: "NOT_FOUND" },
        { ok: false, status: 404 }
      )
    );
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    await expect(api.getBackupPolicy()).resolves.toBeNull();
  });

  it("ignores a malformed backup policy response", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot([], 0),
        pendingOperations: [],
        capabilities: createCapabilities()
      })
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", vi.fn(async () => createJsonResponse({ daily: 14, preWrite: 0 })));

    const api = new RemoteTodoApi(config, { autoStart: false });
    await expect(api.getBackupPolicy()).resolves.toBeNull();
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

  it("rejects multi-weekday edits against a protocol 5 server", async () => {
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
        ...createCapabilities(),
        protocolVersion: 5,
        features: {
          ...createCapabilities().features,
          multiWeekdayRecurrence: false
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
          anchorDate: "2026-07-15",
          occurrenceDate: "2026-07-17"
        }
      })
    ).rejects.toThrow("不支持多星期重复");
    expect(api.getSyncStatus().pendingOperations).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("preserves multi-weekday series through a protocol 7 server", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-16T00:00:00.000Z"));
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
        anchorDate: "2026-07-15",
        occurrenceDate: "2026-07-17"
      }
    });

    expect(document.todos[0]?.recurrence?.weekdays).toEqual([3, 5]);
    expect(document.todos[0]?.recurrenceSeries).toEqual({
      id: "series-report",
      anchorDate: "2026-07-15",
      occurrenceDate: "2026-07-17"
    });
    expect(document.todos.filter((todo) => !todo.completed)).toHaveLength(1);
    expect(document.todos.some((todo) => todo.dueDate === "2026-07-22")).toBe(false);
  });

  it("rejects rule review saves against a protocol 6 server before queueing", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot([], 1),
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        ...createCapabilities(),
        protocolVersion: 6,
        features: { ...createCapabilities().features, ruleBasedReviews: false }
      })
    );
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    await expect(api.saveRuleReview(createRuleReviewRequest())).rejects.toThrow(
      "不支持数据复盘"
    );
    expect(api.getSyncStatus().pendingOperations).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("saves one system rule review through a protocol 7 server", async () => {
    let serverSnapshot = createSnapshot([], 1);
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: serverSnapshot,
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/api/capabilities")) {
        return createJsonResponse(createCapabilities());
      }
      const operations = readOperations({ init: init ?? {}, resolve: () => undefined });
      serverSnapshot = applySyncOperations(serverSnapshot, operations);
      return createJsonResponse({
        acceptedOperationIds: operations.map((operation) => operation.id),
        snapshot: serverSnapshot
      });
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    await expect(api.saveRuleReview(createRuleReviewRequest())).resolves.toEqual([
      expect.objectContaining({ id: "rule:daily:2026-07-27", content: "今日复盘" })
    ]);
    await settlePromises();
    expect(api.getSyncStatus().pendingOperations).toBe(0);
    await expect(api.listRuleReviews()).resolves.toHaveLength(1);
  });

  it("queues a rule review offline only after protocol 7 support was cached", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot([], 1),
        pendingOperations: [],
        capabilities: createCapabilities()
      })
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));

    const api = new RemoteTodoApi(config, { autoStart: false });
    const reviews = await api.saveRuleReview(createRuleReviewRequest());

    expect(reviews).toHaveLength(1);
    expect(api.getSyncStatus().pendingOperations).toBe(1);
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? "{}") as {
      pendingOperations?: SyncOperation[];
    };
    expect(stored.pendingOperations?.[0]?.type).toBe("saveRuleReview");
  });

  it("rejects list rename against a protocol 7 server before queueing", async () => {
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
        ...createCapabilities(),
        protocolVersion: 7,
        features: { ...createCapabilities().features, listRename: false }
      })
    );
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    await expect(api.renameTodoList({ listId: "list-1", name: "Renamed" })).rejects.toThrow(
      "不支持列表重命名"
    );
    expect(api.getSyncStatus().pendingOperations).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("renames a list through a compatible server", async () => {
    let serverSnapshot = createSnapshot(["todo-1"], 1);
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: serverSnapshot,
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/api/capabilities")) {
        return createJsonResponse(createCapabilities());
      }
      const operations = readOperations({ init: init ?? {}, resolve: () => undefined });
      serverSnapshot = applySyncOperations(serverSnapshot, operations);
      return createJsonResponse({
        acceptedOperationIds: operations.map((operation) => operation.id),
        snapshot: serverSnapshot
      });
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    const document = await api.renameTodoList({ listId: "list-1", name: "Renamed" });

    expect(document).toEqual(
      expect.objectContaining({
        id: "list-1",
        name: "Renamed",
        filePath: "remote://list-1"
      })
    );
    expect(document.todos).toHaveLength(1);
    await settlePromises();
    expect(api.getSyncStatus().pendingOperations).toBe(0);
  });

  it("rejects Codex project writes against a protocol 9 server before queueing", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["todo-codex"], 1),
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        ...createCapabilities(),
        protocolVersion: 9,
        features: { ...createCapabilities().features, codexTaskWorkflow: false }
      })
    );
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    await expect(
      api.saveCodexProject({
        listId: "list-1",
        project: createCodexProject()
      })
    ).rejects.toThrow("不支持 Codex 项目任务");
    expect(api.getSyncStatus().pendingOperations).toBe(0);
  });

  it("saves and delegates one Codex task through a protocol 10 server", async () => {
    let serverSnapshot = createSnapshot(["todo-codex"], 1);
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: serverSnapshot,
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/api/capabilities")) {
        return createJsonResponse(createCapabilities());
      }
      const operations = readOperations({ init: init ?? {}, resolve: () => undefined });
      serverSnapshot = applySyncOperations(serverSnapshot, operations);
      return createJsonResponse({
        acceptedOperationIds: operations.map((operation) => operation.id),
        snapshot: serverSnapshot
      });
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    await api.saveCodexProject({ listId: "list-1", project: createCodexProject() });
    const document = await api.transitionCodexTask({
      listId: "list-1",
      todoId: "todo-codex",
      transition: {
        action: "delegate",
        idempotencyKey: "delegate-remote-1",
        expectedRevision: 0,
        at: "2026-08-08T08:02:00.000Z",
        taskId: "task-remote-1",
        projectId: "project-1",
        acceptanceCriteria: ["Tests pass"]
      }
    });

    expect(document.codexProjects).toEqual([
      expect.objectContaining({ id: "project-1" })
    ]);
    expect(document.todos[0]?.codex).toEqual(
      expect.objectContaining({
        taskId: "task-remote-1",
        status: "queued",
        revision: 1
      })
    );
    expect(api.getSyncStatus().pendingOperations).toBe(0);
  });

  it("queues list rename offline after protocol 8 support was cached", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot([], 1),
        pendingOperations: [],
        capabilities: createCapabilities()
      })
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));

    const api = new RemoteTodoApi(config, { autoStart: false });
    const document = await api.renameTodoList({ listId: "list-1", name: "Offline name" });

    expect(document.name).toBe("Offline name");
    expect(api.getSyncStatus().pendingOperations).toBe(1);
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? "{}") as {
      pendingOperations?: SyncOperation[];
    };
    expect(stored.pendingOperations?.[0]).toEqual(
      expect.objectContaining({ type: "renameList", payload: { listId: "list-1", name: "Offline name" } })
    );
  });

  it("rejects automatic recurring deadlines against a protocol 8 server", async () => {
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
        ...createCapabilities(),
        protocolVersion: 8,
        serverVersion: "0.8.5",
        features: {
          ...createCapabilities().features,
          automaticRecurrenceDeadlines: false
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
        text: "Month end",
        dueDate: "2026-08-31",
        dueTime: "18:30",
        recurrence: { unit: "month", interval: 1, dayOfMonth: 31 }
      })
    ).rejects.toThrow("不支持自动周期截止日期");
    expect(api.getSyncStatus().pendingOperations).toBe(0);
  });

  it("round-trips automatic recurring deadlines through protocol 9", async () => {
    let serverSnapshot = createSnapshot(["todo-1"], 1);
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: serverSnapshot,
        pendingOperations: [],
        capabilities: createCapabilities()
      })
    });
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const operations = readOperations({ init: init ?? {}, resolve: () => undefined });
      serverSnapshot = applySyncOperations(serverSnapshot, operations);
      return createJsonResponse({
        acceptedOperationIds: operations.map((operation) => operation.id),
        snapshot: serverSnapshot
      });
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    const document = await api.updateTodo({
      listId: "list-1",
      todoId: "todo-1",
      text: "Month end",
      dueDate: "2026-08-31",
      dueTime: "18:30",
      recurrence: { unit: "month", interval: 1, dayOfMonth: 31 }
    });

    expect(document.todos[0]).toEqual(
      expect.objectContaining({
        dueDate: "2026-08-31",
        dueTime: "18:30",
        recurrence: { unit: "month", interval: 1, dayOfMonth: 31 }
      })
    );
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
    initialSnapshot.lists[0]!.todos[0]!.dueDate = "2026-07-31";
    initialSnapshot.lists[0]!.todos[0]!.dueTime = "18:30";
    initialSnapshot.lists[0]!.todos[0]!.recurrence = {
      unit: "month",
      interval: 1,
      dayOfMonth: 31
    };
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
        dueDate: "2026-08-31",
        dueTime: "18:30",
        recurrence: { unit: "month", interval: 1, dayOfMonth: 31 },
        recurrenceKey: "todo-1:2026-07-14T08:00:00.000Z"
      })
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects completing an automatic recurring deadline against protocol 8", async () => {
    const initialSnapshot = createSnapshot(["todo-1"], 1);
    initialSnapshot.lists[0]!.todos[0]!.dueDate = "2026-07-31";
    initialSnapshot.lists[0]!.todos[0]!.dueTime = "18:30";
    initialSnapshot.lists[0]!.todos[0]!.recurrence = {
      unit: "month",
      interval: 1,
      dayOfMonth: 31
    };
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: initialSnapshot,
        pendingOperations: []
      })
    });
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        ...createCapabilities(),
        protocolVersion: 8,
        serverVersion: "0.8.5",
        features: {
          ...createCapabilities().features,
          automaticRecurrenceDeadlines: false
        }
      })
    );
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    await expect(
      api.toggleTodo({
        listId: "list-1",
        todoId: "todo-1",
        completed: true,
        completedAt: "2026-07-14T08:00:00.000Z"
      })
    ).rejects.toThrow("不支持自动周期截止日期");

    expect(api.getSyncStatus().pendingOperations).toBe(0);
    expect((await api.readTodoList("list-1")).todos).toEqual([
      expect.objectContaining({ id: "todo-1", completed: false })
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("negotiates cross-priority moves and preserves the whole family", async () => {
    const initialSnapshot = createSnapshot(["parent", "target"], 1);
    const list = initialSnapshot.lists[0]!;
    list.todos[0]!.priority = "P1";
    list.todos[1]!.priority = "P2";
    list.todos.splice(1, 0, {
      id: "child",
      parentId: "parent",
      priority: "P1",
      text: "Child",
      completed: false
    });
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
    const document = await api.moveTodo({
      listId: "list-1",
      todoId: "parent",
      targetPriority: "P2",
      targetTodoId: "target"
    });

    expect(document.todos.map((todo) => [todo.id, todo.priority])).toEqual([
      ["parent", "P2"],
      ["child", "P2"],
      ["target", "P2"]
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects cross-priority moves before queueing on protocol 4", async () => {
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
        protocolVersion: 4,
        serverVersion: "0.5.1",
        features: {
          nestedTodos: true,
          backups: true,
          recurringTodos: true,
          dueDateReminders: true,
          crossPriorityMoves: true
        }
      })
    );
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    await expect(
      api.moveTodo({ listId: "list-1", todoId: "todo-1", targetPriority: "P2" })
    ).rejects.toThrow("不支持跨优先级移动");
    expect(api.getSyncStatus().pendingOperations).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("queues a family move offline after protocol 5 support was cached", async () => {
    const initialSnapshot = createSnapshot(["parent", "target"], 1);
    const list = initialSnapshot.lists[0]!;
    list.todos[0]!.priority = "P1";
    list.todos[1]!.priority = "P2";
    list.todos.splice(1, 0, {
      id: "child",
      parentId: "parent",
      priority: "P1",
      text: "Child",
      completed: false
    });
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: initialSnapshot,
        pendingOperations: [],
        capabilities: createCapabilities()
      })
    });
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Network unavailable");
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    const document = await api.moveTodo({
      listId: "list-1",
      todoId: "parent",
      targetPriority: "P2",
      targetTodoId: "target"
    });

    expect(document.todos.map((todo) => [todo.id, todo.priority])).toEqual([
      ["parent", "P2"],
      ["child", "P2"],
      ["target", "P2"]
    ]);
    expect(api.getSyncStatus().pendingOperations).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a move response that leaves a descendant behind", async () => {
    const initialSnapshot = createSnapshot(["parent", "target"], 1);
    const list = initialSnapshot.lists[0]!;
    list.todos[0]!.priority = "P1";
    list.todos[1]!.priority = "P2";
    list.todos.splice(1, 0, {
      id: "child",
      parentId: "parent",
      priority: "P1",
      text: "Child",
      completed: false
    });
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: initialSnapshot,
        pendingOperations: []
      })
    });
    const partialSnapshot = structuredClone(initialSnapshot);
    partialSnapshot.version = 2;
    partialSnapshot.lists[0]!.version = 2;
    partialSnapshot.lists[0]!.todos[0]!.priority = "P2";
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/api/capabilities")) {
        return createJsonResponse(createCapabilities());
      }
      const operations = readOperations({ init: init ?? {}, resolve: () => undefined });
      return createJsonResponse({
        acceptedOperationIds: operations.map((operation) => operation.id),
        snapshot: partialSnapshot
      });
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config, { autoStart: false });
    await expect(
      api.moveTodo({ listId: "list-1", todoId: "parent", targetPriority: "P2" })
    ).rejects.toThrow("不支持跨优先级移动");
    expect(api.getSyncStatus().pendingOperations).toBe(0);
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

  it("returns a plain root add after durable local queueing", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot([], 1),
        pendingOperations: []
      })
    });
    const requests: PendingRequest[] = [];
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal(
      "fetch",
      vi.fn((_: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((resolve) => requests.push({ init: init ?? {}, resolve }))
      )
    );
    const api = new RemoteTodoApi(config, { autoStart: false });

    const document = await api.addTodo({
      listId: "list-1",
      priority: "P0",
      text: "Queued immediately"
    });

    expect(document.todos).toEqual([
      expect.objectContaining({ text: "Queued immediately" })
    ]);
    expect(api.getSyncStatus().pendingOperations).toBe(1);
    expect(requests).toHaveLength(1);

    const operations = readOperations(requests[0]!);
    requests[0]!.resolve(
      createJsonResponse({
        acceptedOperationIds: [operations[0]!.id],
        snapshot: applySyncOperations(createSnapshot([], 1), operations)
      })
    );
    await settlePromises();
    expect(api.getSyncStatus().pendingOperations).toBe(0);
  });

  it("reconnects after a socket close and recovers the remote snapshot", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const lifecycle = installLifecycleEnvironment(createLocalStorage({}));
    const fetchMock = vi.fn(async (input: string | URL | Request) =>
      String(input).endsWith("/api/capabilities")
        ? createJsonResponse(createCapabilities())
        : createJsonResponse(createSnapshot(["todo-1"], 2))
    );
    vi.stubGlobal("fetch", fetchMock);

    const api = new RemoteTodoApi(config);
    await flushMicrotasks();
    expect(FakeWebSocket.instances).toHaveLength(1);
    FakeWebSocket.instances[0]!.open();
    await flushMicrotasks();

    FakeWebSocket.instances[0]!.serverClose();
    expect(api.getSyncStatus().connected).toBe(false);
    await vi.advanceTimersByTimeAsync(999);
    expect(FakeWebSocket.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWebSocket.instances).toHaveLength(2);

    FakeWebSocket.instances[1]!.open();
    await flushMicrotasks();
    expect(api.getSyncStatus().connected).toBe(true);
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(lifecycle.windowTarget.listenerCount("online")).toBe(1);
    api.dispose();
  });

  it("stays offline without reconnecting until the browser is online", async () => {
    vi.useFakeTimers();
    const lifecycle = installLifecycleEnvironment(createLocalStorage({}));
    vi.stubGlobal("fetch", createRecoveryFetch());
    const api = new RemoteTodoApi(config);
    await flushMicrotasks();

    lifecycle.navigatorState.onLine = false;
    lifecycle.windowTarget.emit("offline");
    expect(api.getSyncStatus().connected).toBe(false);
    expect(FakeWebSocket.instances[0]!.closeCount).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeWebSocket.instances).toHaveLength(1);

    lifecycle.navigatorState.onLine = true;
    lifecycle.windowTarget.emit("online");
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWebSocket.instances).toHaveLength(2);
    api.dispose();
  });

  it("reconnects immediately when the app becomes visible again", async () => {
    vi.useFakeTimers();
    const lifecycle = installLifecycleEnvironment(createLocalStorage({}));
    vi.stubGlobal("fetch", createRecoveryFetch());
    const api = new RemoteTodoApi(config);
    await flushMicrotasks();

    lifecycle.setVisibility("hidden");
    lifecycle.documentTarget.emit("visibilitychange");
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWebSocket.instances).toHaveLength(1);

    lifecycle.setVisibility("visible");
    lifecycle.documentTarget.emit("visibilitychange");
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[0]!.closeCount).toBe(1);
    api.dispose();
  });

  it("disposes lifecycle listeners, reconnect timers, and active requests", async () => {
    vi.useFakeTimers();
    const lifecycle = installLifecycleEnvironment(createLocalStorage({}));
    let abortedRequests = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((_: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => {
            abortedRequests += 1;
            reject(new DOMException("Aborted", "AbortError"));
          });
        })
      )
    );
    const api = new RemoteTodoApi(config);
    expect(FakeWebSocket.instances).toHaveLength(1);

    api.dispose();
    await flushMicrotasks();
    expect(abortedRequests).toBe(1);
    expect(lifecycle.windowTarget.listenerCount("online")).toBe(0);
    expect(lifecycle.documentTarget.listenerCount("visibilitychange")).toBe(0);

    lifecycle.windowTarget.emit("online");
    lifecycle.documentTarget.emit("visibilitychange");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    await expect(api.retrySync()).rejects.toMatchObject({ name: "AbortError" });
  });

  it("lets recovery await an active flush without sending an operation twice", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["todo-1"], 1),
        pendingOperations: [],
        capabilities: createCapabilities()
      })
    });
    const operationRequests: PendingRequest[] = [];
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/capabilities")) {
        return Promise.resolve(createJsonResponse(createCapabilities()));
      }
      if (url.endsWith("/api/snapshot")) {
        return Promise.resolve(createJsonResponse(createSnapshot(["todo-1"], 1)));
      }
      return new Promise<Response>((resolve) => {
        operationRequests.push({ init: init ?? {}, resolve });
      });
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);
    const api = new RemoteTodoApi(config, { autoStart: false });

    const deletion = api.deleteTodo({ listId: "list-1", todoId: "todo-1" });
    const recovery = api.retrySync();
    await flushMicrotasks();

    expect(operationRequests).toHaveLength(1);
    await expect(api.readTodoList("list-1")).resolves.toEqual(
      expect.objectContaining({ todos: [] })
    );
    const operations = readOperations(operationRequests[0]!);
    operationRequests[0]!.resolve(
      createJsonResponse({
        acceptedOperationIds: [operations[0]!.id],
        snapshot: createSnapshot([], 2)
      })
    );

    await Promise.all([deletion, recovery]);
    expect(operationRequests).toHaveLength(1);
    expect(api.getSyncStatus().pendingOperations).toBe(0);
  });

  it("keeps pending operations when a response acknowledges an unknown ID", async () => {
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
        acceptedOperationIds: ["op-not-in-request"],
        snapshot: createSnapshot([], 2)
      })
    );
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("fetch", fetchMock);
    const api = new RemoteTodoApi(config, { autoStart: false });

    await expect(
      api.deleteTodo({ listId: "list-1", todoId: "todo-1" })
    ).resolves.toEqual(expect.objectContaining({ todos: [] }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(api.getSyncStatus().pendingOperations).toBe(1);
  });

  it("times out a blocked manual retry and keeps a reconnecting state", async () => {
    vi.useFakeTimers();
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot([], 0),
        pendingOperations: []
      })
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal(
      "fetch",
      vi.fn((_: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Timed out", "AbortError"));
          });
        })
      )
    );
    const api = new RemoteTodoApi(config, { autoStart: false });
    const retry = expect(api.retrySync()).rejects.toMatchObject({ name: "AbortError" });

    await vi.advanceTimersByTimeAsync(15_000);

    await retry;
    expect(api.getSyncStatus()).toEqual(
      expect.objectContaining({
        connected: false,
        message: "连接中断，正在自动重连"
      })
    );
    api.dispose();
  });

  it("restores a newer latest mirror when browser storage is missing", async () => {
    const localStorage = createLocalStorage({});
    const envelope = await createLocalMirrorEnvelope(createSnapshot(["mirror-todo"], 5), []);
    const mirrorStorage = createMirrorStorage({ latest: JSON.stringify(envelope) });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });

    const api = new RemoteTodoApi(config, { autoStart: false, mirrorStorage });
    await api.waitForLocalMirrorIdle();

    await expect(api.readTodoList("list-1")).resolves.toEqual(
      expect.objectContaining({ todos: [expect.objectContaining({ id: "mirror-todo" })] })
    );
    expect(api.getSyncStatus()).toEqual(
      expect.objectContaining({
        localMirrorSource: "latest",
        localMirrorLocation: "test://mirror",
        pendingOperations: 0
      })
    );
    expect(mirrorStorage.writes).toHaveLength(0);
  });

  it("keeps a newer browser snapshot and refreshes an older mirror", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["browser-todo"], 6),
        pendingOperations: []
      })
    });
    const mirrorStorage = createMirrorStorage({
      latest: JSON.stringify(
        await createLocalMirrorEnvelope(createSnapshot(["older-mirror-todo"], 5), [])
      )
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });

    const api = new RemoteTodoApi(config, { autoStart: false, mirrorStorage });
    await api.waitForLocalMirrorIdle();

    await expect(api.readTodoList("list-1")).resolves.toEqual(
      expect.objectContaining({ todos: [expect.objectContaining({ id: "browser-todo" })] })
    );
    expect(mirrorStorage.writes).toHaveLength(1);
    const refreshed = await parseLocalMirrorEnvelope(mirrorStorage.writes[0]!.content);
    expect(refreshed.snapshot.version).toBe(6);
  });

  it("restores pending operations from previous and repairs latest", async () => {
    const localStorage = createLocalStorage({});
    const pendingOperation: SyncOperation = {
      id: "op-mirror-1",
      type: "addTodo",
      createdAt: "2026-07-21T00:00:00.000Z",
      payload: {
        listId: "list-1",
        todoId: "pending-todo",
        priority: "P0",
        text: "Pending task",
        createdAt: "2026-07-21T00:00:00.000Z"
      }
    };
    const previous = JSON.stringify(
      await createLocalMirrorEnvelope(createSnapshot(["pending-todo"], 4), [pendingOperation])
    );
    const mirrorStorage = createMirrorStorage({ latest: "{broken", previous });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });

    const api = new RemoteTodoApi(config, { autoStart: false, mirrorStorage });
    await api.waitForLocalMirrorIdle();

    expect(api.getSyncStatus().pendingOperations).toBe(1);
    expect(mirrorStorage.writes).toHaveLength(1);
    expect(mirrorStorage.writes[0]!.previousContent).toBe(previous);
    const repaired = await parseLocalMirrorEnvelope(mirrorStorage.writes[0]!.content);
    expect(repaired.pendingOperations).toEqual([pendingOperation]);
  });

  it("restores a strict pending-operation superset for the same snapshot", async () => {
    const snapshot = createSnapshot(["pending-todo"], 4);
    const pendingOperation: SyncOperation = {
      id: "op-mirror-1",
      type: "addTodo",
      createdAt: "2026-07-21T00:00:00.000Z",
      payload: {
        listId: "list-1",
        todoId: "pending-todo",
        priority: "P0",
        text: "Pending task",
        createdAt: "2026-07-21T00:00:00.000Z"
      }
    };
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot,
        pendingOperations: []
      })
    });
    const mirrorStorage = createMirrorStorage({
      latest: JSON.stringify(await createLocalMirrorEnvelope(snapshot, [pendingOperation]))
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });

    const api = new RemoteTodoApi(config, { autoStart: false, mirrorStorage });
    await api.waitForLocalMirrorIdle();

    expect(api.getSyncStatus().pendingOperations).toBe(1);
    expect(mirrorStorage.writes).toHaveLength(0);
  });

  it("does not let a newer mirror discard browser pending operations", async () => {
    const pendingOperation: SyncOperation = {
      id: "op-browser-pending",
      type: "addTodo",
      createdAt: "2026-07-21T00:00:00.000Z",
      payload: {
        listId: "list-1",
        todoId: "browser-pending-todo",
        priority: "P0",
        text: "Browser pending task",
        createdAt: "2026-07-21T00:00:00.000Z"
      }
    };
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["browser-pending-todo"], 4),
        pendingOperations: [pendingOperation]
      })
    });
    const mirrorStorage = createMirrorStorage({
      latest: JSON.stringify(
        await createLocalMirrorEnvelope(createSnapshot(["mirror-only-todo"], 5), [])
      )
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });

    const api = new RemoteTodoApi(config, { autoStart: false, mirrorStorage });
    await api.waitForLocalMirrorIdle();

    await expect(api.readTodoList("list-1")).resolves.toEqual(
      expect.objectContaining({
        todos: [expect.objectContaining({ id: "browser-pending-todo" })]
      })
    );
    expect(api.getSyncStatus().pendingOperations).toBe(1);
  });

  it("restores a newer mirror only when it retains every browser pending operation", async () => {
    const pendingOperation: SyncOperation = {
      id: "op-shared-pending",
      type: "addTodo",
      createdAt: "2026-07-21T00:00:00.000Z",
      payload: {
        listId: "list-1",
        todoId: "shared-pending-todo",
        priority: "P0",
        text: "Shared pending task",
        createdAt: "2026-07-21T00:00:00.000Z"
      }
    };
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["shared-pending-todo"], 4),
        pendingOperations: [pendingOperation]
      })
    });
    const mirrorStorage = createMirrorStorage({
      latest: JSON.stringify(
        await createLocalMirrorEnvelope(
          createSnapshot(["shared-pending-todo", "newer-mirror-todo"], 5),
          [pendingOperation]
        )
      )
    });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });

    const api = new RemoteTodoApi(config, { autoStart: false, mirrorStorage });
    await api.waitForLocalMirrorIdle();

    await expect(api.readTodoList("list-1")).resolves.toEqual(
      expect.objectContaining({
        todos: expect.arrayContaining([
          expect.objectContaining({ id: "shared-pending-todo" }),
          expect.objectContaining({ id: "newer-mirror-todo" })
        ])
      })
    );
    expect(api.getSyncStatus().pendingOperations).toBe(1);
  });

  it("reports mirror write failures without blocking local state", async () => {
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["local-todo"], 2),
        pendingOperations: []
      })
    });
    const mirrorStorage = createMirrorStorage({ writeError: new Error("Disk unavailable") });
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });

    const api = new RemoteTodoApi(config, { autoStart: false, mirrorStorage });
    await expect(api.waitForLocalMirrorIdle()).resolves.toBeUndefined();

    await expect(api.readTodoList("list-1")).resolves.toEqual(
      expect.objectContaining({ todos: [expect.objectContaining({ id: "local-todo" })] })
    );
    expect(api.getSyncStatus().localMirrorError).toBe("Disk unavailable");
  });

  it("stops the daily mirror refresh after disposal", async () => {
    vi.useFakeTimers();
    const localStorage = createLocalStorage({
      [storageKey]: JSON.stringify({
        config,
        remoteModeEnabled: true,
        snapshot: createSnapshot(["local-todo"], 2),
        pendingOperations: []
      })
    });
    const mirrorStorage = createMirrorStorage({});
    vi.stubGlobal("window", { localStorage, clearTimeout, setTimeout });

    const api = new RemoteTodoApi(config, { autoStart: false, mirrorStorage });
    await api.waitForLocalMirrorIdle();
    expect(mirrorStorage.writes).toHaveLength(1);

    api.dispose();
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);

    expect(mirrorStorage.writes).toHaveLength(1);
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

function createMirrorStorage(options: {
  latest?: string;
  previous?: string;
  writeError?: Error;
}): LocalMirrorStorage & { writes: WriteLocalMirrorFileRequest[] } {
  const writes: WriteLocalMirrorFileRequest[] = [];
  return {
    writes,
    readFiles: async () => ({
      latest: options.latest ?? null,
      previous: options.previous ?? null,
      location: "test://mirror"
    }),
    writeFile: async (request) => {
      writes.push(request);
      if (options.writeError) throw options.writeError;
      return { location: "test://mirror" };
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
    ruleReviews: [],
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
    protocolVersion: 10,
    serverVersion: "0.8.6",
    features: {
      nestedTodos: true,
      backups: true,
      recurringTodos: true,
      multiWeekdayRecurrence: true,
      dueDateReminders: true,
      crossPriorityMoves: true,
      ruleBasedReviews: true,
      listRename: true,
      automaticRecurrenceDeadlines: true,
      codexTaskWorkflow: true
    }
  };
}

function createCodexProject() {
  return {
    id: "project-1",
    name: "Markdown TodoList",
    repository: "AXing567/MarkdownTodoList",
    createdAt: "2026-08-08T08:01:00.000Z",
    updatedAt: "2026-08-08T08:01:00.000Z"
  };
}

function createRuleReviewRequest() {
  return {
    date: "2026-07-27",
    content: "今日复盘",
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
    generatedAt: "2026-07-27T12:00:00.000Z"
  };
}

async function settlePromises(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

type TestListener = EventListenerOrEventListenerObject;

class TestEventTarget {
  private listeners = new Map<string, Set<TestListener>>();

  addEventListener(type: string, listener: TestListener): void {
    const listeners = this.listeners.get(type) ?? new Set<TestListener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: TestListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string, event: Record<string, unknown> = {}): void {
    for (const listener of this.listeners.get(type) ?? []) {
      const value = { type, ...event } as unknown as Event;
      if (typeof listener === "function") listener(value);
      else listener.handleEvent(value);
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeWebSocket extends TestEventTarget {
  static instances: FakeWebSocket[] = [];
  closeCount = 0;
  private closed = false;

  constructor(readonly url: string) {
    super();
    FakeWebSocket.instances.push(this);
  }

  open(): void {
    if (!this.closed) this.emit("open");
  }

  close(): void {
    this.finishClose();
  }

  serverClose(): void {
    this.finishClose();
  }

  private finishClose(): void {
    if (this.closed) return;
    this.closed = true;
    this.closeCount += 1;
    this.emit("close");
  }
}

function installLifecycleEnvironment(localStorage: Pick<Storage, "getItem" | "setItem">) {
  FakeWebSocket.instances = [];
  const windowTarget = new TestEventTarget();
  const documentTarget = new TestEventTarget();
  const navigatorState = { onLine: true };
  let visibilityState: DocumentVisibilityState = "visible";
  vi.stubGlobal("window", {
    localStorage,
    clearTimeout,
    setTimeout,
    addEventListener: windowTarget.addEventListener.bind(windowTarget),
    removeEventListener: windowTarget.removeEventListener.bind(windowTarget)
  });
  vi.stubGlobal("document", {
    get visibilityState() {
      return visibilityState;
    },
    addEventListener: documentTarget.addEventListener.bind(documentTarget),
    removeEventListener: documentTarget.removeEventListener.bind(documentTarget)
  });
  vi.stubGlobal("navigator", navigatorState);
  vi.stubGlobal("WebSocket", FakeWebSocket);
  return {
    documentTarget,
    navigatorState,
    setVisibility: (value: DocumentVisibilityState) => {
      visibilityState = value;
    },
    windowTarget
  };
}

function createRecoveryFetch() {
  return vi.fn(async (input: string | URL | Request) =>
    String(input).endsWith("/api/capabilities")
      ? createJsonResponse(createCapabilities())
      : createJsonResponse(createSnapshot([], 0))
  );
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}
