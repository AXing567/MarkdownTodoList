import { describe, expect, it } from "vitest";
import type {
  LocalMirrorFileSlots,
  LocalMirrorWriteResult,
  SyncServerSnapshot,
  WriteLocalMirrorFileRequest
} from "../../shared/todoTypes";
import {
  createLocalMirrorEnvelope,
  LocalMirrorCoordinator,
  parseLocalMirrorEnvelope,
  selectLocalMirror,
  type LocalMirrorStorage
} from "./localMirror";

describe("local mirror", () => {
  it("creates a credential-free envelope with a verifiable checksum", async () => {
    const envelope = await createLocalMirrorEnvelope(createSnapshot(2), []);
    const raw = JSON.stringify(envelope);

    expect(raw).not.toContain("accessKey");
    await expect(parseLocalMirrorEnvelope(raw)).resolves.toEqual(envelope);
  });

  it("rejects a mirror after checksum-protected data is changed", async () => {
    const envelope = await createLocalMirrorEnvelope(createSnapshot(2), []);
    envelope.snapshot.lists[0]!.todos[0]!.text = "Tampered";

    await expect(parseLocalMirrorEnvelope(JSON.stringify(envelope))).rejects.toThrow(
      "本地镜像校验失败"
    );
  });

  it("rejects extra configuration or credential fields", async () => {
    const envelope = await createLocalMirrorEnvelope(createSnapshot(2), []);

    await expect(
      parseLocalMirrorEnvelope(
        JSON.stringify({ ...envelope, config: { serverUrl: "https://example.invalid" } })
      )
    ).rejects.toThrow("本地镜像结构无效");
    await expect(
      parseLocalMirrorEnvelope(JSON.stringify({ ...envelope, Authorization: "Bearer value" }))
    ).rejects.toThrow("本地镜像结构无效");
  });

  it("falls back to previous when latest is corrupt", async () => {
    const previous = JSON.stringify(await createLocalMirrorEnvelope(createSnapshot(3), []));

    await expect(
      selectLocalMirror({
        latest: "{broken",
        previous,
        location: "test://mirror"
      })
    ).resolves.toEqual(
      expect.objectContaining({
        source: "previous",
        raw: previous,
        fallbackError: expect.stringContaining("已恢复上一份镜像")
      })
    );
  });

  it("does not replace a newer valid mirror with an older snapshot", async () => {
    const current = JSON.stringify(await createLocalMirrorEnvelope(createSnapshot(5), []));
    const storage = createMemoryStorage({
      latest: current,
      previous: null,
      location: "test://mirror"
    });
    const coordinator = new LocalMirrorCoordinator(storage);
    await coordinator.initialize();

    coordinator.scheduleWrite(createSnapshot(4), []);
    await coordinator.waitForIdle();

    expect(storage.writes).toHaveLength(0);
    expect(coordinator.getStatus()).toEqual(
      expect.objectContaining({ source: "latest", savedAt: expect.any(String) })
    );
  });

  it("serializes rapid writes and finishes with the newest state", async () => {
    const firstWriteStarted = createDeferred<void>();
    const releaseFirstWrite = createDeferred<void>();
    let activeWrites = 0;
    let maximumActiveWrites = 0;
    const writes: WriteLocalMirrorFileRequest[] = [];
    const storage: LocalMirrorStorage = {
      readFiles: async () => ({
        latest: null,
        previous: null,
        location: "test://mirror"
      }),
      writeFile: async (request): Promise<LocalMirrorWriteResult> => {
        activeWrites += 1;
        maximumActiveWrites = Math.max(maximumActiveWrites, activeWrites);
        writes.push(request);
        if (writes.length === 1) {
          firstWriteStarted.resolve();
          await releaseFirstWrite.promise;
        }
        activeWrites -= 1;
        return { location: "test://mirror" };
      }
    };
    const coordinator = new LocalMirrorCoordinator(storage);

    coordinator.scheduleWrite(createSnapshot(1), []);
    await firstWriteStarted.promise;
    coordinator.scheduleWrite(createSnapshot(2), []);
    coordinator.scheduleWrite(createSnapshot(3), []);
    releaseFirstWrite.resolve();
    await coordinator.waitForIdle();

    expect(maximumActiveWrites).toBe(1);
    expect(writes).toHaveLength(2);
    const finalEnvelope = await parseLocalMirrorEnvelope(writes[1]!.content);
    expect(finalEnvelope.snapshot.version).toBe(3);
    expect(writes[1]!.previousContent).toBe(writes[0]!.content);
  });

  it("reports write failure without losing the queued snapshot", async () => {
    const statuses: Array<{ error?: string }> = [];
    const coordinator = new LocalMirrorCoordinator(
      {
        readFiles: async () => ({
          latest: null,
          previous: null,
          location: "test://mirror"
        }),
        writeFile: async () => {
          throw new Error("Disk unavailable");
        }
      },
      (status) => statuses.push(status)
    );

    coordinator.scheduleWrite(createSnapshot(1), []);
    await coordinator.waitForIdle();

    expect(statuses.at(-1)).toEqual(expect.objectContaining({ error: "Disk unavailable" }));
  });

  it("does not overwrite unreadable mirrors with an empty snapshot", async () => {
    const storage = createMemoryStorage({
      latest: "{broken-latest",
      previous: "{broken-previous",
      location: "test://mirror"
    });
    const coordinator = new LocalMirrorCoordinator(storage);

    coordinator.scheduleWrite({ version: 0, lists: [] }, []);
    await coordinator.waitForIdle();

    expect(storage.writes).toHaveLength(0);
    expect(coordinator.getStatus().error).toContain("本地镜像");
  });

  it("repairs unreadable mirrors from a non-empty current snapshot", async () => {
    const storage = createMemoryStorage({
      latest: "{broken-latest",
      previous: "{broken-previous",
      location: "test://mirror"
    });
    const coordinator = new LocalMirrorCoordinator(storage);

    coordinator.scheduleWrite(createSnapshot(6), []);
    await coordinator.waitForIdle();

    expect(storage.writes).toHaveLength(1);
    await expect(parseLocalMirrorEnvelope(storage.writes[0]!.content)).resolves.toEqual(
      expect.objectContaining({ snapshot: expect.objectContaining({ version: 6 }) })
    );
  });
});

function createSnapshot(version: number): SyncServerSnapshot {
  return {
    version,
    lists: [
      {
        id: "list-1",
        name: "Mirror",
        filePath: "remote://list-1",
        storage: "remote",
        updatedAt: "2026-07-21T00:00:00.000Z",
        version,
        todos: [
          {
            id: "todo-1",
            priority: "P0",
            text: `Task ${version}`,
            completed: false,
            updatedAt: "2026-07-21T00:00:00.000Z",
            version
          }
        ]
      }
    ]
  };
}

function createMemoryStorage(initial: LocalMirrorFileSlots) {
  const writes: WriteLocalMirrorFileRequest[] = [];
  const storage: LocalMirrorStorage & { writes: WriteLocalMirrorFileRequest[] } = {
    writes,
    readFiles: async () => initial,
    writeFile: async (request) => {
      writes.push(request);
      return { location: initial.location };
    }
  };
  return storage;
}

function createDeferred<T>() {
  let resolvePromise: (value: T | PromiseLike<T>) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve: (value?: T) => resolvePromise(value as T)
  };
}
