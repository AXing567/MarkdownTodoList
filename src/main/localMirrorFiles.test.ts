import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalJson } from "../shared/canonicalJson";
import {
  readLocalMirrorFilesFromDirectory,
  writeLocalMirrorFileToDirectory
} from "./localMirrorFiles";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  );
});

describe("local mirror files", () => {
  it("returns empty slots before the first mirror write", async () => {
    const directory = await createTemporaryDirectory();

    await expect(readLocalMirrorFilesFromDirectory(directory)).resolves.toEqual({
      latest: null,
      previous: null,
      location: directory
    });
  });

  it("writes latest and preserves the validated previous content", async () => {
    const directory = await createTemporaryDirectory();
    const first = createMirrorContent(1, "first");
    const second = createMirrorContent(2, "second");

    await writeLocalMirrorFileToDirectory(directory, { content: first });
    await writeLocalMirrorFileToDirectory(directory, {
      content: second,
      previousContent: first
    });

    await expect(readLocalMirrorFilesFromDirectory(directory)).resolves.toEqual({
      latest: second,
      previous: first,
      location: directory
    });
    expect(await readdir(directory)).toEqual(
      expect.arrayContaining(["latest.json", "previous.json"])
    );
    expect((await readdir(directory)).some((name) => name.endsWith(".tmp"))).toBe(false);
  });

  it("rejects credentials without replacing an existing latest file", async () => {
    const directory = await createTemporaryDirectory();
    const valid = createMirrorContent(1, "valid");
    await writeLocalMirrorFileToDirectory(directory, { content: valid });

    await expect(
      writeLocalMirrorFileToDirectory(directory, {
        content: JSON.stringify({
          ...JSON.parse(valid),
          config: { accessKey: "must-not-persist" }
        })
      })
    ).rejects.toThrow("本地镜像包含无效或敏感字段");

    await expect(readFile(join(directory, "latest.json"), "utf8")).resolves.toBe(valid);
  });

  it("rejects extra server configuration without replacing latest", async () => {
    const directory = await createTemporaryDirectory();
    const valid = createMirrorContent(1, "valid");
    await writeLocalMirrorFileToDirectory(directory, { content: valid });

    await expect(
      writeLocalMirrorFileToDirectory(directory, {
        content: JSON.stringify({
          ...JSON.parse(valid),
          config: { serverUrl: "https://example.invalid" }
        })
      })
    ).rejects.toThrow("本地镜像包含无效或敏感字段");

    await expect(readFile(join(directory, "latest.json"), "utf8")).resolves.toBe(valid);
  });

  it("rejects malformed JSON without replacing an existing latest file", async () => {
    const directory = await createTemporaryDirectory();
    const valid = createMirrorContent(1, "valid");
    await writeLocalMirrorFileToDirectory(directory, { content: valid });

    await expect(
      writeLocalMirrorFileToDirectory(directory, { content: "{broken" })
    ).rejects.toThrow("本地镜像 JSON 格式无效");

    await expect(readFile(join(directory, "latest.json"), "utf8")).resolves.toBe(valid);
  });

  it("rejects a checksum mismatch without replacing an existing latest file", async () => {
    const directory = await createTemporaryDirectory();
    const valid = createMirrorContent(1, "valid");
    await writeLocalMirrorFileToDirectory(directory, { content: valid });
    const tampered = JSON.stringify({ ...JSON.parse(valid), checksum: "0".repeat(64) });

    await expect(
      writeLocalMirrorFileToDirectory(directory, { content: tampered })
    ).rejects.toThrow("本地镜像校验失败");

    await expect(readFile(join(directory, "latest.json"), "utf8")).resolves.toBe(valid);
  });

  it("rejects content larger than the mirror size limit", async () => {
    const directory = await createTemporaryDirectory();
    const oversized = "x".repeat(64 * 1024 * 1024 + 1);

    await expect(
      writeLocalMirrorFileToDirectory(directory, { content: oversized })
    ).rejects.toThrow("本地镜像文件大小无效");

    await expect(readdir(directory)).resolves.toEqual([]);
  });
});

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "markdown-todolist-mirror-"));
  temporaryDirectories.push(directory);
  return directory;
}

function createMirrorContent(version: number, text: string): string {
  const payload = {
    formatVersion: 1,
    savedAt: "2026-07-21T00:00:00.000Z",
    snapshot: {
      version,
      lists: [
        {
          id: "list-1",
          name: "Mirror",
          filePath: "remote://list-1",
          storage: "remote",
          updatedAt: "2026-07-21T00:00:00.000Z",
          version,
          todos: [{ id: "todo-1", priority: "P0", text, completed: false }]
        }
      ]
    },
    pendingOperations: []
  };
  const checksum = createHash("sha256").update(canonicalJson(payload)).digest("hex");
  return JSON.stringify({ ...payload, checksum });
}
import { createHash } from "node:crypto";
