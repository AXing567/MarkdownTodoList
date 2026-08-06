import { describe, expect, it } from "vitest";
import {
  createDefaultSidebarPreferences,
  readSidebarPreferences,
  sidebarPreferencesStorageKey,
  writeSidebarPreferences
} from "./sidebarPreferences";

describe("sidebar preferences", () => {
  it("defaults to an expanded sidebar", () => {
    expect(readSidebarPreferences(createStorage())).toEqual({
      version: 1,
      collapsed: false
    });
  });

  it("round-trips a collapsed preference", () => {
    const storage = createStorage();
    const preferences = { version: 1 as const, collapsed: true };

    expect(writeSidebarPreferences(storage, preferences)).toBe(true);
    expect(readSidebarPreferences(storage)).toEqual(preferences);
  });

  it("falls back when stored data is malformed", () => {
    const storage = createStorage();
    storage.setItem(sidebarPreferencesStorageKey, "broken");
    expect(readSidebarPreferences(storage)).toEqual(createDefaultSidebarPreferences());

    storage.setItem(
      sidebarPreferencesStorageKey,
      JSON.stringify({ version: 1, collapsed: "yes" })
    );
    expect(readSidebarPreferences(storage)).toEqual(createDefaultSidebarPreferences());
  });

  it("contains storage access failures", () => {
    const storage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      }
    };

    expect(readSidebarPreferences(storage)).toEqual(createDefaultSidebarPreferences());
    expect(writeSidebarPreferences(storage, { version: 1, collapsed: true })).toBe(false);
    expect(
      readSidebarPreferences(() => {
        throw new Error("getter blocked");
      })
    ).toEqual(createDefaultSidebarPreferences());
    expect(
      writeSidebarPreferences(
        () => {
          throw new Error("getter blocked");
        },
        { version: 1, collapsed: true }
      )
    ).toBe(false);
  });
});

function createStorage(): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value)
  };
}
