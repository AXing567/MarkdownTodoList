import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type SyncOperation,
  type SyncOperationRequest,
  type SyncOperationResponse,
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

function createJsonResponse(body: SyncOperationResponse): Response {
  return {
    ok: true,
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

async function settlePromises(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
