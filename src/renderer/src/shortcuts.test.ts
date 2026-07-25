import { describe, expect, it, vi } from "vitest";
import {
  createDefaultShortcutSettings,
  createShortcutBinding,
  formatShortcut,
  legacyShortcutStorageKey,
  matchesShortcut,
  readShortcutSettings,
  shortcutStorageKey,
  updateShortcutBinding,
  validateShortcutBinding,
  writeShortcutSettings,
  type ShortcutEvent
} from "./shortcuts";

function keyboardEvent(
  key: string,
  modifiers: Partial<Omit<ShortcutEvent, "key">> = {}
): ShortcutEvent {
  return {
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers
  };
}

describe("shortcut bindings", () => {
  it("normalizes Ctrl and Cmd into the same primary modifier", () => {
    const ctrl = createShortcutBinding(keyboardEvent("F", { ctrlKey: true }));
    const meta = createShortcutBinding(keyboardEvent("f", { metaKey: true }));

    expect(ctrl).toEqual(meta);
    expect(ctrl && formatShortcut(ctrl)).toBe("Ctrl/Cmd + F");
  });

  it("matches configured key and modifiers exactly", () => {
    const settings = createDefaultShortcutSettings();
    const binding = settings.bindings.submitAdd;

    expect(matchesShortcut(keyboardEvent("Enter", { ctrlKey: true }), binding)).toBe(true);
    expect(settings.bindings.submitSubtaskAndContinue).toEqual(binding);
    expect(
      matchesShortcut(keyboardEvent("Enter", { ctrlKey: true, shiftKey: true }), binding)
    ).toBe(false);
  });

  it("ignores modifier-only presses", () => {
    expect(createShortcutBinding(keyboardEvent("Control", { ctrlKey: true }))).toBeNull();
  });

  it("rejects simultaneous Ctrl and Cmd modifiers", () => {
    expect(
      createShortcutBinding(keyboardEvent("f", { ctrlKey: true, metaKey: true }))
    ).toBeNull();
  });

  it("rejects unmodified, reserved, and duplicate bindings", () => {
    const settings = createDefaultShortcutSettings();
    const unmodified = createShortcutBinding(keyboardEvent("k"));
    const reserved = createShortcutBinding(keyboardEvent("z", { ctrlKey: true }));
    const shiftedReserved = createShortcutBinding(
      keyboardEvent("s", { ctrlKey: true, shiftKey: true })
    );

    expect(unmodified && validateShortcutBinding(settings, "search", unmodified)).toEqual(
      expect.objectContaining({ valid: false })
    );
    expect(reserved && validateShortcutBinding(settings, "search", reserved)).toEqual(
      expect.objectContaining({ valid: false, message: expect.stringContaining("撤销") })
    );
    expect(
      shiftedReserved && validateShortcutBinding(settings, "search", shiftedReserved)
    ).toEqual(expect.objectContaining({ valid: false, message: expect.stringContaining("保存") }));
    expect(validateShortcutBinding(settings, "search", settings.bindings.submitAdd)).toEqual(
      expect.objectContaining({ valid: false, message: expect.stringContaining("冲突") })
    );
    const shiftEnter = createShortcutBinding(
      keyboardEvent("Enter", { shiftKey: true })
    );
    expect(
      shiftEnter &&
        validateShortcutBinding(settings, "submitSubtaskAndContinue", shiftEnter)
    ).toEqual(
      expect.objectContaining({ valid: false, message: expect.stringContaining("换行") })
    );
  });
});

describe("shortcut persistence", () => {
  it("round-trips valid settings", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value)
    };
    const binding = createShortcutBinding(keyboardEvent("k", { ctrlKey: true }));
    if (!binding) throw new Error("Expected a binding");
    const settings = updateShortcutBinding(createDefaultShortcutSettings(), "search", binding);

    expect(writeShortcutSettings(storage, settings)).toBe(true);
    expect(readShortcutSettings(storage)).toEqual(settings);
    expect(values.has(shortcutStorageKey)).toBe(true);
  });

  it("migrates v1 submit defaults without keeping Shift+Enter submission", () => {
    const values = new Map<string, string>([
      [
        legacyShortcutStorageKey,
        JSON.stringify({
          version: 1,
          bindings: {
            search: { key: "f", primary: true, alt: false, shift: false },
            submitAdd: { key: "enter", primary: true, alt: false, shift: false },
            submitAndContinue: {
              key: "enter",
              primary: false,
              alt: false,
              shift: true
            }
          }
        })
      ]
    ]);
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value)
    };

    const settings = readShortcutSettings(storage);

    expect(settings).toEqual(createDefaultShortcutSettings());
    expect(values.get(shortcutStorageKey)).toBe(JSON.stringify(settings));
  });

  it("falls back to a valid v1 configuration when v2 storage is malformed", () => {
    const values = new Map<string, string>([
      [shortcutStorageKey, "broken-v2"],
      [
        legacyShortcutStorageKey,
        JSON.stringify({
          version: 1,
          bindings: {
            search: { key: "g", primary: true, alt: false, shift: false },
            submitAdd: { key: "k", primary: true, alt: false, shift: false },
            submitAndContinue: { key: "enter", primary: false, alt: false, shift: true }
          }
        })
      ]
    ]);
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value)
    };

    const settings = readShortcutSettings(storage);

    expect(formatShortcut(settings.bindings.search)).toBe("Ctrl/Cmd + G");
    expect(formatShortcut(settings.bindings.submitAdd)).toBe("Ctrl/Cmd + K");
    expect(settings.bindings.submitSubtaskAndContinue).toEqual(
      settings.bindings.submitAdd
    );
  });

  it("falls back to defaults for malformed or conflicting storage", () => {
    const defaults = createDefaultShortcutSettings();
    const conflicting = {
      ...defaults,
      bindings: { ...defaults.bindings, search: defaults.bindings.submitAdd }
    };
    const getItem = vi
      .fn()
      .mockReturnValueOnce("not-json")
      .mockReturnValueOnce(JSON.stringify(conflicting));
    const storage = { getItem, setItem: vi.fn() };

    expect(readShortcutSettings(storage)).toEqual(defaults);
    expect(readShortcutSettings(storage)).toEqual(defaults);
  });

  it("survives storage access failures", () => {
    const storage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      }
    };

    expect(readShortcutSettings(storage)).toEqual(createDefaultShortcutSettings());
    expect(writeShortcutSettings(storage, createDefaultShortcutSettings())).toBe(false);
  });
});
