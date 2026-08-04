import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  FLOATING_FOCUS_DEFAULT_OPACITY,
  FLOATING_FOCUS_MAX_OPACITY,
  FLOATING_FOCUS_MIN_OPACITY,
  FLOATING_FOCUS_PREFERENCES_VERSION,
  createFloatingTodoKey,
  type FloatingFocusPreferences,
  type FloatingTodoReference
} from "../shared/floatingFocus";

const maxFloatingItems = 200;
const maxIdentifierLength = 512;
const preferenceKeys = new Set([
  "version",
  "items",
  "expandedTodoKeys",
  "opacity",
  "position"
]);
const referenceKeys = new Set(["listId", "todoId"]);
const positionKeys = new Set(["x", "y"]);

export type FloatingFocusStore = {
  read: () => Promise<FloatingFocusPreferences>;
  update: (
    updater: (current: FloatingFocusPreferences) => FloatingFocusPreferences
  ) => Promise<FloatingFocusPreferences>;
};

export function createDefaultFloatingFocusPreferences(): FloatingFocusPreferences {
  return {
    version: FLOATING_FOCUS_PREFERENCES_VERSION,
    items: [],
    expandedTodoKeys: [],
    opacity: FLOATING_FOCUS_DEFAULT_OPACITY
  };
}

export function normalizeFloatingFocusPreferences(
  value: unknown
): FloatingFocusPreferences | null {
  if (!isRecord(value) || !hasOnlyKeys(value, preferenceKeys)) return null;
  if (
    value.version !== FLOATING_FOCUS_PREFERENCES_VERSION ||
    !Array.isArray(value.items) ||
    value.items.length > maxFloatingItems ||
    !Array.isArray(value.expandedTodoKeys) ||
    typeof value.opacity !== "number" ||
    !Number.isFinite(value.opacity) ||
    value.opacity < FLOATING_FOCUS_MIN_OPACITY ||
    value.opacity > FLOATING_FOCUS_MAX_OPACITY
  ) {
    return null;
  }

  const items: FloatingTodoReference[] = [];
  const itemKeys = new Set<string>();
  for (const item of value.items) {
    const reference = normalizeFloatingTodoReference(item);
    if (!reference) return null;
    const key = createFloatingTodoKey(reference);
    if (itemKeys.has(key)) continue;
    itemKeys.add(key);
    items.push(reference);
  }

  const expandedTodoKeys: string[] = [];
  const seenExpandedKeys = new Set<string>();
  for (const key of value.expandedTodoKeys) {
    if (typeof key !== "string") return null;
    if (!itemKeys.has(key) || seenExpandedKeys.has(key)) continue;
    seenExpandedKeys.add(key);
    expandedTodoKeys.push(key);
  }

  const position = normalizeWindowPosition(value.position);
  if (value.position !== undefined && !position) return null;

  return {
    version: FLOATING_FOCUS_PREFERENCES_VERSION,
    items,
    expandedTodoKeys,
    opacity: value.opacity,
    ...(position ? { position } : {})
  };
}

export function normalizeFloatingTodoReference(value: unknown): FloatingTodoReference | null {
  if (!isRecord(value) || !hasOnlyKeys(value, referenceKeys)) return null;
  if (!isValidIdentifier(value.listId) || !isValidIdentifier(value.todoId)) return null;
  return { listId: value.listId, todoId: value.todoId };
}

export function createFloatingFocusStore(filePath: string): FloatingFocusStore {
  let cachedPreferences: FloatingFocusPreferences | null = null;
  let writeQueue = Promise.resolve();

  async function read(): Promise<FloatingFocusPreferences> {
    await writeQueue;
    if (!cachedPreferences) cachedPreferences = await readPreferencesFile(filePath);
    return clonePreferences(cachedPreferences);
  }

  async function update(
    updater: (current: FloatingFocusPreferences) => FloatingFocusPreferences
  ): Promise<FloatingFocusPreferences> {
    let result = createDefaultFloatingFocusPreferences();
    const operation = writeQueue.then(async () => {
      const current = cachedPreferences ?? (await readPreferencesFile(filePath));
      const next = normalizeFloatingFocusPreferences(updater(clonePreferences(current)));
      if (!next) throw new Error("INVALID_FLOATING_FOCUS_PREFERENCES");
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        await atomicWriteText(filePath, `${JSON.stringify(next, null, 2)}\n`);
      }
      cachedPreferences = next;
      result = clonePreferences(next);
    });
    writeQueue = operation.catch(() => undefined);
    await operation;
    return result;
  }

  return { read, update };
}

async function readPreferencesFile(filePath: string): Promise<FloatingFocusPreferences> {
  let content: string;
  try {
    content = await readFile(filePath, "utf8");
  } catch (error) {
    if (isMissingFileError(error)) return createDefaultFloatingFocusPreferences();
    throw error;
  }

  try {
    return (
      normalizeFloatingFocusPreferences(JSON.parse(content)) ??
      createDefaultFloatingFocusPreferences()
    );
  } catch {
    return createDefaultFloatingFocusPreferences();
  }
}

async function atomicWriteText(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, content, "utf8");
    await rename(temporaryPath, filePath);
  } finally {
    await unlink(temporaryPath).catch(() => undefined);
  }
}

function normalizeWindowPosition(value: unknown): { x: number; y: number } | null {
  if (value === undefined) return null;
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, positionKeys) ||
    typeof value.x !== "number" ||
    typeof value.y !== "number" ||
    !Number.isFinite(value.x) ||
    !Number.isFinite(value.y)
  ) {
    return null;
  }
  return { x: Math.round(value.x), y: Math.round(value.y) };
}

function isValidIdentifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= maxIdentifierLength
  );
}

function hasOnlyKeys(value: Record<string, unknown>, allowedKeys: Set<string>): boolean {
  return Object.keys(value).every((key) => allowedKeys.has(key));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function clonePreferences(preferences: FloatingFocusPreferences): FloatingFocusPreferences {
  return {
    version: FLOATING_FOCUS_PREFERENCES_VERSION,
    items: preferences.items.map((item) => ({ ...item })),
    expandedTodoKeys: [...preferences.expandedTodoKeys],
    opacity: preferences.opacity,
    ...(preferences.position ? { position: { ...preferences.position } } : {})
  };
}

function isMissingFileError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === "ENOENT"
  );
}
