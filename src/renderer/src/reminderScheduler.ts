import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import {
  calculateTodoReminderAt,
  createTodoReminderSignature
} from "../../shared/reminder";
import type { TodoListDocument } from "../../shared/todoTypes";

type ReminderRegistryEntry = {
  notificationId: number;
  signature: string;
};

type ReminderRegistry = Record<string, ReminderRegistryEntry>;

export type TodoReminderNotification = {
  id: number;
  title: string;
  body: string;
  at: Date;
  listId: string;
  todoId: string;
  catchUp: boolean;
};

export type TodoReminderDriver = {
  getPendingIds: () => Promise<Set<number>>;
  cancel: (ids: number[]) => Promise<void>;
  schedule: (notification: TodoReminderNotification) => Promise<void>;
};

type ReminderStorage = Pick<Storage, "getItem" | "setItem">;

type ReconcileOptions = {
  driver?: TodoReminderDriver;
  storage?: ReminderStorage;
  now?: Date;
};

export type TodoReminderPermissionResult = {
  granted: boolean;
  exact: boolean;
};

type PersistTodoChangeWithReminderDeliveryOptions<T> = {
  persist: () => Promise<T>;
  onPersisted: (document: T) => void;
  requestPermission: (() => Promise<TodoReminderPermissionResult>) | null;
  reconcile: (document: T) => Promise<void>;
};

export type TodoReminderDeliveryResult<T> = {
  document: T;
  permission: TodoReminderPermissionResult | null;
  permissionFailed: boolean;
  schedulingFailed: boolean;
};

export type TodoReminderTarget = {
  listId: string;
  todoId: string;
};

const reminderRegistryStorageKey = "markdown-todolist.reminder-registry.v1";
const reminderChannelId = "todo-reminders";
let reminderMutationQueue: Promise<void> = Promise.resolve();

export function isAndroidReminderPlatform(): boolean {
  return Capacitor.getPlatform() === "android";
}

export async function requestTodoReminderPermission(): Promise<TodoReminderPermissionResult> {
  if (!isAndroidReminderPlatform()) return { granted: false, exact: false };
  let permissions = await LocalNotifications.checkPermissions();
  if (permissions.display !== "granted") {
    permissions = await LocalNotifications.requestPermissions();
  }
  if (permissions.display !== "granted") return { granted: false, exact: false };

  await ensureReminderChannel();
  const exactSetting = await LocalNotifications.checkExactNotificationSetting();
  return { granted: true, exact: exactSetting.exact_alarm === "granted" };
}

export async function persistTodoChangeWithReminderDelivery<T>(
  options: PersistTodoChangeWithReminderDeliveryOptions<T>
): Promise<TodoReminderDeliveryResult<T>> {
  const document = await options.persist();
  options.onPersisted(document);

  let permission: TodoReminderPermissionResult | null = null;
  let permissionFailed = false;
  if (options.requestPermission) {
    try {
      permission = await options.requestPermission();
    } catch {
      permissionFailed = true;
    }
  }

  let schedulingFailed = false;
  try {
    await options.reconcile(document);
  } catch {
    schedulingFailed = true;
  }

  return { document, permission, permissionFailed, schedulingFailed };
}

export function reconcileTodoListReminders(
  document: TodoListDocument,
  options: ReconcileOptions = {}
): Promise<void> {
  return queueReminderMutation(() => reconcileTodoListRemindersInternal(document, options));
}

async function reconcileTodoListRemindersInternal(
  document: TodoListDocument,
  options: ReconcileOptions
): Promise<void> {
  const driver = options.driver ?? (isAndroidReminderPlatform() ? androidReminderDriver : null);
  if (!driver) return;
  const storage = options.storage ?? window.localStorage;
  if (!options.driver) {
    const permissions = await LocalNotifications.checkPermissions();
    if (permissions.display !== "granted") return;
    await ensureReminderChannel();
  }

  const now = options.now ?? new Date();
  const registry = readReminderRegistry(storage);
  const pendingIds = await driver.getPendingIds();
  const listPrefix = `${document.id}:`;
  const currentTodoIds = new Set(document.todos.map((todo) => todo.id));

  for (const [key, entry] of Object.entries(registry)) {
    if (!key.startsWith(listPrefix)) continue;
    const todoId = key.slice(listPrefix.length);
    const todo = document.todos.find((item) => item.id === todoId);
    if (
      !currentTodoIds.has(todoId) ||
      !todo ||
      todo.completed ||
      !todo.dueDate ||
      !todo.reminder
    ) {
      if (pendingIds.has(entry.notificationId)) await driver.cancel([entry.notificationId]);
      delete registry[key];
    }
  }

  for (const todo of document.todos) {
    if (todo.completed || !todo.dueDate || !todo.reminder) continue;
    const reminderAt = calculateTodoReminderAt(todo.dueDate, todo.reminder);
    if (!reminderAt) continue;
    const key = `${listPrefix}${todo.id}`;
    const signature = createTodoReminderSignature(todo.dueDate, todo.reminder);
    const notificationId = createTodoReminderNotificationId(key);
    const existing = registry[key];
    const isFuture = reminderAt.getTime() > now.getTime();

    if (existing?.signature === signature) {
      if (isFuture && !pendingIds.has(existing.notificationId)) {
        await driver.schedule(
          createNotification(document, todo.id, notificationId, reminderAt, false)
        );
      }
      continue;
    }

    if (existing && pendingIds.has(existing.notificationId)) {
      await driver.cancel([existing.notificationId]);
    }
    const scheduledAt = isFuture ? reminderAt : new Date(now.getTime() + 2_000);
    await driver.schedule(
      createNotification(document, todo.id, notificationId, scheduledAt, !isFuture)
    );
    registry[key] = { notificationId, signature };
  }

  writeReminderRegistry(storage, registry);
}

export function cancelTodoListReminders(
  listId: string,
  options: Pick<ReconcileOptions, "driver" | "storage"> = {}
): Promise<void> {
  return queueReminderMutation(() => cancelTodoListRemindersInternal(listId, options));
}

async function cancelTodoListRemindersInternal(
  listId: string,
  options: Pick<ReconcileOptions, "driver" | "storage">
): Promise<void> {
  const driver = options.driver ?? (isAndroidReminderPlatform() ? androidReminderDriver : null);
  if (!driver) return;
  const storage = options.storage ?? window.localStorage;
  const registry = readReminderRegistry(storage);
  const prefix = `${listId}:`;
  const ids = Object.entries(registry)
    .filter(([key]) => key.startsWith(prefix))
    .map(([, entry]) => entry.notificationId);
  if (ids.length > 0) await driver.cancel(ids);
  for (const key of Object.keys(registry)) {
    if (key.startsWith(prefix)) delete registry[key];
  }
  writeReminderRegistry(storage, registry);
}

export function cancelMissingTodoListReminders(
  activeListIds: Set<string>,
  options: Pick<ReconcileOptions, "driver" | "storage"> = {}
): Promise<void> {
  return queueReminderMutation(() => cancelMissingTodoListRemindersInternal(activeListIds, options));
}

async function cancelMissingTodoListRemindersInternal(
  activeListIds: Set<string>,
  options: Pick<ReconcileOptions, "driver" | "storage">
): Promise<void> {
  const driver = options.driver ?? (isAndroidReminderPlatform() ? androidReminderDriver : null);
  if (!driver) return;
  const storage = options.storage ?? window.localStorage;
  const registry = readReminderRegistry(storage);
  const ids: number[] = [];
  for (const [key, entry] of Object.entries(registry)) {
    const separatorIndex = key.indexOf(":");
    const listId = separatorIndex >= 0 ? key.slice(0, separatorIndex) : key;
    if (!activeListIds.has(listId)) {
      ids.push(entry.notificationId);
      delete registry[key];
    }
  }
  if (ids.length > 0) await driver.cancel(ids);
  writeReminderRegistry(storage, registry);
}

export async function subscribeToTodoReminderActions(
  listener: (target: TodoReminderTarget) => void
): Promise<() => Promise<void>> {
  if (!isAndroidReminderPlatform()) return async () => undefined;
  const handle = await LocalNotifications.addListener(
    "localNotificationActionPerformed",
    (event) => {
      const target = normalizeReminderTarget(event.notification.extra);
      if (target) listener(target);
    }
  );
  return () => handle.remove();
}

export function createTodoReminderNotificationId(key: string): number {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) & 0x7fffffff || 1;
}

const androidReminderDriver: TodoReminderDriver = {
  async getPendingIds() {
    const result = await LocalNotifications.getPending();
    return new Set(result.notifications.map((notification) => notification.id));
  },
  async cancel(ids) {
    if (ids.length === 0) return;
    await LocalNotifications.cancel({ notifications: ids.map((id) => ({ id })) });
  },
  async schedule(notification) {
    await LocalNotifications.schedule({
      notifications: [
        {
          id: notification.id,
          title: notification.catchUp ? "待办已到期" : notification.title,
          body: notification.body,
          schedule: { at: notification.at, allowWhileIdle: true },
          channelId: reminderChannelId,
          autoCancel: true,
          extra: { listId: notification.listId, todoId: notification.todoId }
        }
      ]
    });
  }
};

async function ensureReminderChannel(): Promise<void> {
  await LocalNotifications.createChannel({
    id: reminderChannelId,
    name: "待办提醒",
    description: "TodoList 截止日期提醒",
    importance: 4,
    vibration: true
  });
}

function createNotification(
  document: TodoListDocument,
  todoId: string,
  id: number,
  at: Date,
  catchUp: boolean
): TodoReminderNotification {
  const todo = document.todos.find((item) => item.id === todoId);
  if (!todo) throw new Error("TODO_NOT_FOUND");
  return {
    id,
    title: document.name,
    body: todo.text,
    at,
    listId: document.id,
    todoId,
    catchUp
  };
}

function readReminderRegistry(storage: ReminderStorage): ReminderRegistry {
  try {
    const value = JSON.parse(storage.getItem(reminderRegistryStorageKey) ?? "{}") as unknown;
    if (!value || typeof value !== "object") return {};
    const registry: ReminderRegistry = {};
    for (const [key, entry] of Object.entries(value)) {
      if (!entry || typeof entry !== "object") continue;
      const candidate = entry as { notificationId?: unknown; signature?: unknown };
      if (
        Number.isInteger(candidate.notificationId) &&
        typeof candidate.notificationId === "number" &&
        typeof candidate.signature === "string"
      ) {
        registry[key] = {
          notificationId: candidate.notificationId,
          signature: candidate.signature
        };
      }
    }
    return registry;
  } catch {
    return {};
  }
}

function writeReminderRegistry(storage: ReminderStorage, registry: ReminderRegistry): void {
  storage.setItem(reminderRegistryStorageKey, JSON.stringify(registry));
}

function normalizeReminderTarget(value: unknown): TodoReminderTarget | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as { listId?: unknown; todoId?: unknown };
  return typeof candidate.listId === "string" && typeof candidate.todoId === "string"
    ? { listId: candidate.listId, todoId: candidate.todoId }
    : null;
}

function queueReminderMutation(operation: () => Promise<void>): Promise<void> {
  const result = reminderMutationQueue.then(operation, operation);
  reminderMutationQueue = result.catch(() => undefined);
  return result;
}
