export const sidebarPreferencesStorageKey =
  "markdown-todolist.sidebar-preferences.v1";

export type SidebarPreferences = {
  version: 1;
  collapsed: boolean;
};

type SidebarPreferencesStorage = Pick<Storage, "getItem" | "setItem">;
type SidebarPreferencesStorageSource =
  | SidebarPreferencesStorage
  | (() => SidebarPreferencesStorage);

export function createDefaultSidebarPreferences(): SidebarPreferences {
  return { version: 1, collapsed: false };
}

export function readSidebarPreferences(
  storageSource: SidebarPreferencesStorageSource
): SidebarPreferences {
  try {
    const storage = resolveStorage(storageSource);
    const raw = storage.getItem(sidebarPreferencesStorageKey);
    if (!raw) return createDefaultSidebarPreferences();
    const parsed: unknown = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed) ||
      (parsed as { version?: unknown }).version !== 1 ||
      typeof (parsed as { collapsed?: unknown }).collapsed !== "boolean"
    ) {
      return createDefaultSidebarPreferences();
    }
    return parsed as SidebarPreferences;
  } catch {
    return createDefaultSidebarPreferences();
  }
}

export function writeSidebarPreferences(
  storageSource: SidebarPreferencesStorageSource,
  preferences: SidebarPreferences
): boolean {
  try {
    const storage = resolveStorage(storageSource);
    storage.setItem(sidebarPreferencesStorageKey, JSON.stringify(preferences));
    return true;
  } catch {
    return false;
  }
}

function resolveStorage(
  source: SidebarPreferencesStorageSource
): SidebarPreferencesStorage {
  return typeof source === "function" ? source() : source;
}
