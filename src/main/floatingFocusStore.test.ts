import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FLOATING_FOCUS_DEFAULT_OPACITY,
  createFloatingTodoKey
} from "../shared/floatingFocus";
import {
  createDefaultFloatingFocusPreferences,
  createFloatingFocusStore,
  normalizeFloatingFocusPreferences
} from "./floatingFocusStore";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  );
});

describe("floating focus preferences", () => {
  it("uses fresh defaults for a missing file", async () => {
    const directory = await createTemporaryDirectory();
    const store = createFloatingFocusStore(join(directory, "floating-focus.json"));

    await expect(store.read()).resolves.toEqual(createDefaultFloatingFocusPreferences());
  });

  it("keeps the first duplicate reference and drops unrelated expansion keys", () => {
    const ref = { listId: "list-a", todoId: "todo-a" };
    const normalized = normalizeFloatingFocusPreferences({
      version: 1,
      items: [ref, ref],
      expandedTodoKeys: ["missing", createFloatingTodoKey(ref), createFloatingTodoKey(ref)],
      opacity: FLOATING_FOCUS_DEFAULT_OPACITY
    });

    expect(normalized).toEqual({
      version: 1,
      items: [ref],
      expandedTodoKeys: [createFloatingTodoKey(ref)],
      opacity: FLOATING_FOCUS_DEFAULT_OPACITY
    });
  });

  it("rejects an invalid opacity or non-finite position", () => {
    const base = createDefaultFloatingFocusPreferences();
    expect(normalizeFloatingFocusPreferences({ ...base, opacity: 0.54 })).toBeNull();
    expect(
      normalizeFloatingFocusPreferences({ ...base, position: { x: Number.NaN, y: 12 } })
    ).toBeNull();
  });

  it("serializes concurrent updates and atomically persists the latest state", async () => {
    const directory = await createTemporaryDirectory();
    const filePath = join(directory, "floating-focus.json");
    const store = createFloatingFocusStore(filePath);
    const first = { listId: "list-a", todoId: "todo-a" };
    const second = { listId: "list-b", todoId: "todo-b" };

    await Promise.all([
      store.update((current) => ({ ...current, items: [...current.items, first] })),
      store.update((current) => ({ ...current, items: [...current.items, second] }))
    ]);

    await expect(store.read()).resolves.toMatchObject({ items: [first, second] });
    const persisted = JSON.parse(await readFile(filePath, "utf8")) as unknown;
    expect(normalizeFloatingFocusPreferences(persisted)).toMatchObject({ items: [first, second] });
  });

  it("does not overwrite malformed JSON until a valid preference update occurs", async () => {
    const directory = await createTemporaryDirectory();
    const filePath = join(directory, "floating-focus.json");
    await import("node:fs/promises").then(({ writeFile }) => writeFile(filePath, "{broken", "utf8"));
    const store = createFloatingFocusStore(filePath);

    await expect(store.read()).resolves.toEqual(createDefaultFloatingFocusPreferences());
    expect(await readFile(filePath, "utf8")).toBe("{broken");
  });
});

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "markdown-todolist-floating-"));
  temporaryDirectories.push(directory);
  return directory;
}
