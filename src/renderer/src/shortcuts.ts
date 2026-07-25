export const shortcutStorageKey = "markdown-todolist.shortcuts.v2";
export const legacyShortcutStorageKey = "markdown-todolist.shortcuts.v1";

export const shortcutActions = [
  "search",
  "submitAdd",
  "submitSubtaskAndContinue"
] as const;

export type ShortcutAction = (typeof shortcutActions)[number];

export type ShortcutBinding = {
  key: string;
  primary: boolean;
  alt: boolean;
  shift: boolean;
};

export type ShortcutSettings = {
  version: 2;
  bindings: Record<ShortcutAction, ShortcutBinding>;
};

export type ShortcutEvent = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
>;

export type ShortcutValidation =
  | { valid: true }
  | { valid: false; message: string };

type ShortcutStorage = Pick<Storage, "getItem" | "setItem">;

const reservedPrimaryKeys = new Map([
  ["z", "Ctrl/Cmd+Z 已用于撤销"],
  ["l", "该组合键通常用于定位地址栏"],
  ["r", "该组合键通常用于刷新页面"],
  ["w", "该组合键通常用于关闭窗口"],
  ["t", "该组合键通常用于新建标签页"],
  ["n", "该组合键通常用于新建窗口"],
  ["q", "该组合键通常用于退出程序"],
  ["p", "该组合键通常用于打印"],
  ["s", "该组合键通常用于保存页面"],
  ["o", "该组合键通常用于打开文件"]
]);

export function createDefaultShortcutSettings(): ShortcutSettings {
  return {
    version: 2,
    bindings: {
      search: createBinding("f", true, false, false),
      submitAdd: createBinding("enter", true, false, false),
      submitSubtaskAndContinue: createBinding("enter", true, false, false)
    }
  };
}

export function createShortcutBinding(event: ShortcutEvent): ShortcutBinding | null {
  if (event.ctrlKey && event.metaKey) return null;
  const key = normalizeShortcutKey(event.key);
  if (!key || isModifierKey(key)) return null;
  return createBinding(key, event.ctrlKey || event.metaKey, event.altKey, event.shiftKey);
}

export function matchesShortcut(event: ShortcutEvent, binding: ShortcutBinding): boolean {
  const candidate = createShortcutBinding(event);
  return candidate ? areShortcutBindingsEqual(candidate, binding) : false;
}

export function formatShortcut(binding: ShortcutBinding): string {
  const parts: string[] = [];
  if (binding.primary) parts.push("Ctrl/Cmd");
  if (binding.alt) parts.push("Alt");
  if (binding.shift) parts.push("Shift");
  parts.push(formatShortcutKey(binding.key));
  return parts.join(" + ");
}

export function validateShortcutBinding(
  settings: ShortcutSettings,
  action: ShortcutAction,
  binding: ShortcutBinding
): ShortcutValidation {
  if (!binding.primary && !binding.alt && !binding.shift) {
    return { valid: false, message: "快捷键至少需要 Ctrl、Cmd、Alt 或 Shift 修饰键" };
  }
  if (
    action === "submitSubtaskAndContinue" &&
    binding.key === "enter" &&
    binding.shift &&
    !binding.primary &&
    !binding.alt
  ) {
    return { valid: false, message: "Shift+Enter 已用于子待办换行" };
  }

  const reservedMessage = getReservedShortcutMessage(binding);
  if (reservedMessage) return { valid: false, message: reservedMessage };

  const conflict = shortcutActions.find(
    (candidate) =>
      candidate !== action &&
      shortcutActionsCanConflict(action, candidate) &&
      areShortcutBindingsEqual(settings.bindings[candidate], binding)
  );
  if (conflict) {
    return { valid: false, message: `与“${getShortcutActionLabel(conflict)}”快捷键冲突` };
  }

  return { valid: true };
}

export function updateShortcutBinding(
  settings: ShortcutSettings,
  action: ShortcutAction,
  binding: ShortcutBinding
): ShortcutSettings {
  return {
    version: 2,
    bindings: {
      ...settings.bindings,
      [action]: { ...binding }
    }
  };
}

export function readShortcutSettings(storage: ShortcutStorage): ShortcutSettings {
  try {
    const raw = storage.getItem(shortcutStorageKey);
    if (raw) {
      const parsed = parseShortcutSettings(raw);
      if (parsed) return parsed;
    }

    const legacyRaw = storage.getItem(legacyShortcutStorageKey);
    const migrated = legacyRaw ? migrateLegacyShortcutSettings(legacyRaw) : null;
    if (!migrated) return createDefaultShortcutSettings();
    writeShortcutSettings(storage, migrated);
    return migrated;
  } catch {
    return createDefaultShortcutSettings();
  }
}

export function writeShortcutSettings(
  storage: ShortcutStorage,
  settings: ShortcutSettings
): boolean {
  try {
    storage.setItem(shortcutStorageKey, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

export function areShortcutBindingsEqual(
  left: ShortcutBinding,
  right: ShortcutBinding
): boolean {
  return (
    left.key === right.key &&
    left.primary === right.primary &&
    left.alt === right.alt &&
    left.shift === right.shift
  );
}

function parseShortcutSettings(raw: string): ShortcutSettings | null {
  try {
    const parsed = JSON.parse(raw) as {
      version?: unknown;
      bindings?: Record<string, unknown>;
    };
    if (parsed.version !== 2 || !parsed.bindings) return null;

    const search = parseShortcutBinding(parsed.bindings.search);
    const submitAdd = parseShortcutBinding(parsed.bindings.submitAdd);
    const submitSubtaskAndContinue = parseShortcutBinding(
      parsed.bindings.submitSubtaskAndContinue
    );
    if (!search || !submitAdd || !submitSubtaskAndContinue) return null;

    const settings: ShortcutSettings = {
      version: 2,
      bindings: { search, submitAdd, submitSubtaskAndContinue }
    };
    for (const action of shortcutActions) {
      if (!validateShortcutBinding(settings, action, settings.bindings[action]).valid) {
        return null;
      }
    }
    return settings;
  } catch {
    return null;
  }
}

function migrateLegacyShortcutSettings(raw: string): ShortcutSettings | null {
  try {
    const parsed = JSON.parse(raw) as {
      version?: unknown;
      bindings?: Record<string, unknown>;
    };
    if (parsed.version !== 1 || !parsed.bindings) return null;
    const search = parseShortcutBinding(parsed.bindings.search);
    const submitAdd = parseShortcutBinding(parsed.bindings.submitAdd);
    if (!search || !submitAdd) return null;
    const settings: ShortcutSettings = {
      version: 2,
      bindings: {
        search,
        submitAdd,
        submitSubtaskAndContinue: { ...submitAdd }
      }
    };
    return shortcutActions.every(
      (action) => validateShortcutBinding(settings, action, settings.bindings[action]).valid
    )
      ? settings
      : null;
  } catch {
    return null;
  }
}

function shortcutActionsCanConflict(
  left: ShortcutAction,
  right: ShortcutAction
): boolean {
  return left === "search" || right === "search";
}

function parseShortcutBinding(value: unknown): ShortcutBinding | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<Record<keyof ShortcutBinding, unknown>>;
  if (
    typeof candidate.key !== "string" ||
    typeof candidate.primary !== "boolean" ||
    typeof candidate.alt !== "boolean" ||
    typeof candidate.shift !== "boolean"
  ) {
    return null;
  }
  const key = normalizeShortcutKey(candidate.key);
  if (!key || isModifierKey(key)) return null;
  return createBinding(key, candidate.primary, candidate.alt, candidate.shift);
}

function createBinding(
  key: string,
  primary: boolean,
  alt: boolean,
  shift: boolean
): ShortcutBinding {
  return { key, primary, alt, shift };
}

function normalizeShortcutKey(key: string): string {
  const normalized = key.trim().toLowerCase();
  if (key === " ") return "space";
  return normalized;
}

function isModifierKey(key: string): boolean {
  return key === "control" || key === "meta" || key === "alt" || key === "shift";
}

function formatShortcutKey(key: string): string {
  const labels: Record<string, string> = {
    enter: "Enter",
    escape: "Esc",
    space: "Space",
    arrowup: "↑",
    arrowdown: "↓",
    arrowleft: "←",
    arrowright: "→",
    delete: "Delete",
    backspace: "Backspace"
  };
  return labels[key] ?? key.toUpperCase();
}

function getReservedShortcutMessage(binding: ShortcutBinding): string | null {
  if (binding.primary && !binding.alt) {
    const message = reservedPrimaryKeys.get(binding.key);
    if (message) return message;
  }
  if (binding.alt && !binding.primary && binding.key === "f4") {
    return "Alt+F4 已用于关闭窗口";
  }
  if (binding.primary && binding.alt && binding.key === "delete") {
    return "该组合键由系统保留";
  }
  return null;
}

function getShortcutActionLabel(action: ShortcutAction): string {
  switch (action) {
    case "search":
      return "搜索待办";
    case "submitAdd":
      return "提交新增";
    case "submitSubtaskAndContinue":
      return "提交子待办并继续";
  }
}
