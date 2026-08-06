import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import type { Weekday } from "@capacitor/local-notifications";
import {
  calculateTodoReminderAt,
  createTodoReminderSignature
} from "../../shared/reminder";
import {
  calculateNextRecurrenceDate,
  normalizeTodoRecurrence
} from "../../shared/recurrence";
import type { TodoItem, TodoListDocument } from "../../shared/todoTypes";

type ReminderRegistryEntry = {
  notificationId: number;
  signature: string;
  todoId?: string;
  seriesId?: string;
  recurrenceTodoId?: string;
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
  repeat?: {
    weekday?: Weekday;
    day?: number;
    hour: number;
    minute: number;
  };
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
const rollingRecurrenceReminderCount = 18;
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
    if (entry.seriesId || entry.recurrenceTodoId) continue;
    const todoId = entry.todoId ?? key.slice(listPrefix.length);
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

  const seriesGroups = new Map<string, TodoListDocument["todos"]>();
  for (const todo of document.todos) {
    const seriesId = todo.recurrenceSeries?.id;
    if (
      !seriesId ||
      todo.recurrence?.unit !== "week" ||
      todo.recurrence.interval !== 1 ||
      !todo.recurrence.weekdays?.length ||
      !todo.reminder
    ) {
      continue;
    }
    const group = seriesGroups.get(seriesId) ?? [];
    group.push(todo);
    seriesGroups.set(seriesId, group);
  }
  const skippedSeriesDates = new Map(
    [...seriesGroups].map(([seriesId, group]) => [
      seriesId,
      new Set(group.flatMap((todo) => todo.recurrence?.skippedDates ?? []))
    ])
  );

  const desiredSeriesKeys = new Set<string>();
  const repeatingSeriesWeekdays = new Set<string>();
  const today = formatLocalDate(now);
  for (const [seriesId, group] of seriesGroups) {
    const source = [...group].sort((left, right) =>
      (left.recurrenceSeries?.occurrenceDate ?? "").localeCompare(
        right.recurrenceSeries?.occurrenceDate ?? ""
      )
    ).at(-1);
    if (!source?.recurrence?.weekdays || !source.reminder) continue;
    const seriesSkippedDates = skippedSeriesDates.get(seriesId) ?? new Set<string>();
    const hour = Number(source.reminder.time.slice(0, 2));
    const minute = Number(source.reminder.time.slice(3, 5));
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) continue;

    for (const dueWeekday of source.recurrence.weekdays) {
      const hasUpcomingException = [...seriesSkippedDates].some(
        (date) => date >= today && getIsoWeekday(date) === dueWeekday
      );
      if (hasUpcomingException) continue;
      const reminderWeekday = shiftIsoWeekday(dueWeekday, -source.reminder.offsetDays);
      const key = `${listPrefix}series:${seriesId}:${dueWeekday}`;
      const target =
        group
          .filter(
            (todo) =>
              !todo.completed && todo.dueDate && !seriesSkippedDates.has(todo.dueDate)
          )
          .sort((left, right) => (left.dueDate ?? "").localeCompare(right.dueDate ?? ""))
          .find((todo) => todo.dueDate && getIsoWeekday(todo.dueDate) === dueWeekday);
      if (!target) continue;
      desiredSeriesKeys.add(key);
      repeatingSeriesWeekdays.add(`${seriesId}:${dueWeekday}`);
      const signature = [
        "series",
        dueWeekday,
        source.reminder.offsetDays,
        source.reminder.time,
        source.recurrence.timeZone ?? "UTC",
        target.id
      ].join(":");
      const notificationId = createTodoReminderNotificationId(key);
      const existing = registry[key];
      const notification: TodoReminderNotification = {
        id: notificationId,
        title: document.name,
        body: target.text,
        at: now,
        listId: document.id,
        todoId: target.id,
        catchUp: false,
        repeat: {
          weekday: isoToCapacitorWeekday(reminderWeekday),
          hour,
          minute
        }
      };

      if (existing?.signature === signature) {
        if (!pendingIds.has(existing.notificationId)) await driver.schedule(notification);
        continue;
      }
      if (existing && pendingIds.has(existing.notificationId)) {
        await driver.cancel([existing.notificationId]);
      }
      await driver.schedule(notification);
      registry[key] = {
        notificationId,
        signature,
        todoId: target.id,
        seriesId
      };
    }
  }

  for (const [key, entry] of Object.entries(registry)) {
    if (!key.startsWith(listPrefix) || !entry.seriesId || desiredSeriesKeys.has(key)) continue;
    if (pendingIds.has(entry.notificationId)) await driver.cancel([entry.notificationId]);
    delete registry[key];
  }

  const desiredRecurringKeys = new Set<string>();
  const recurringTodoIds = new Set<string>();
  for (const todo of document.todos) {
    const recurrence = normalizeTodoRecurrence(todo.recurrence);
    if (todo.completed || !todo.dueDate || !todo.reminder || !recurrence) continue;
    if (
      todo.recurrenceSeries &&
      recurrence.unit === "week" &&
      recurrence.interval === 1 &&
      recurrence.weekdays?.length
    ) {
      continue;
    }

    const hour = Number(todo.reminder.time.slice(0, 2));
    const minute = Number(todo.reminder.time.slice(3, 5));
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) continue;
    recurringTodoIds.add(todo.id);

    if (recurrence.unit === "day" && recurrence.interval === 1) {
      const key = `${listPrefix}recurring:${todo.id}:day`;
      desiredRecurringKeys.add(key);
      await reconcileRecurringNotification({
        document,
        todo,
        key,
        signature: ["day", todo.reminder.time, todo.text].join(":"),
        repeat: { hour, minute },
        registry,
        pendingIds,
        driver,
        now
      });
      continue;
    }

    const monthlyDay = recurrence.dayOfMonth ?? Number(todo.dueDate.slice(8, 10));
    if (
      recurrence.unit === "month" &&
      recurrence.interval === 1 &&
      todo.reminder.offsetDays === 0 &&
      Number.isInteger(monthlyDay) &&
      monthlyDay >= 1 &&
      monthlyDay <= 28
    ) {
      const key = `${listPrefix}recurring:${todo.id}:month`;
      desiredRecurringKeys.add(key);
      await reconcileRecurringNotification({
        document,
        todo,
        key,
        signature: ["month", monthlyDay, todo.reminder.time, todo.text].join(":"),
        repeat: { day: monthlyDay, hour, minute },
        registry,
        pendingIds,
        driver,
        now
      });
      continue;
    }

    for (const occurrenceDate of calculateRollingRecurrenceDates(todo, now)) {
      const reminderAt = calculateTodoReminderAt(occurrenceDate, todo.reminder);
      if (!reminderAt) continue;
      const key = `${listPrefix}recurring:${todo.id}:${occurrenceDate}`;
      desiredRecurringKeys.add(key);
      await reconcileRecurringNotification({
        document,
        todo,
        key,
        signature: ["rolling", occurrenceDate, todo.reminder.time, todo.text].join(":"),
        at: reminderAt,
        registry,
        pendingIds,
        driver,
        now
      });
    }
  }

  for (const [key, entry] of Object.entries(registry)) {
    if (
      !key.startsWith(listPrefix) ||
      !entry.recurrenceTodoId ||
      desiredRecurringKeys.has(key)
    ) {
      continue;
    }
    if (pendingIds.has(entry.notificationId)) await driver.cancel([entry.notificationId]);
    delete registry[key];
  }

  for (const todo of document.todos) {
    if (todo.completed || !todo.dueDate || !todo.reminder) continue;
    const todoKey = `${listPrefix}${todo.id}`;
    const existingTodoNotification = registry[todoKey];
    if (recurringTodoIds.has(todo.id)) {
      if (existingTodoNotification && pendingIds.has(existingTodoNotification.notificationId)) {
        await driver.cancel([existingTodoNotification.notificationId]);
      }
      delete registry[todoKey];
      continue;
    }
    if (
      todo.recurrenceSeries &&
      skippedSeriesDates.get(todo.recurrenceSeries.id)?.has(todo.dueDate)
    ) {
      if (
        existingTodoNotification &&
        pendingIds.has(existingTodoNotification.notificationId)
      ) {
        await driver.cancel([existingTodoNotification.notificationId]);
      }
      delete registry[todoKey];
      continue;
    }
    if (
      todo.recurrenceSeries &&
      todo.recurrence?.unit === "week" &&
      todo.recurrence.interval === 1 &&
      todo.recurrence.weekdays?.length &&
      todo.dueDate &&
      repeatingSeriesWeekdays.has(
        `${todo.recurrenceSeries.id}:${getIsoWeekday(todo.dueDate)}`
      )
    ) {
      if (
        existingTodoNotification &&
        pendingIds.has(existingTodoNotification.notificationId)
      ) {
        await driver.cancel([existingTodoNotification.notificationId]);
      }
      delete registry[todoKey];
      continue;
    }
    const reminderAt = calculateTodoReminderAt(todo.dueDate, todo.reminder);
    if (!reminderAt) continue;
    const key = todoKey;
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
    registry[key] = { notificationId, signature, todoId: todo.id };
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

async function reconcileRecurringNotification(options: {
  document: TodoListDocument;
  todo: TodoItem;
  key: string;
  signature: string;
  at?: Date;
  repeat?: TodoReminderNotification["repeat"];
  registry: ReminderRegistry;
  pendingIds: Set<number>;
  driver: TodoReminderDriver;
  now: Date;
}): Promise<void> {
  const notificationId = createTodoReminderNotificationId(options.key);
  const existing = options.registry[options.key];
  const notification: TodoReminderNotification = {
    id: notificationId,
    title: options.document.name,
    body: options.todo.text,
    at: options.at ?? options.now,
    listId: options.document.id,
    todoId: options.todo.id,
    catchUp: false,
    ...(options.repeat ? { repeat: options.repeat } : {})
  };

  if (existing?.signature === options.signature) {
    if (!options.pendingIds.has(existing.notificationId)) {
      await options.driver.schedule(notification);
    }
    return;
  }
  if (existing && options.pendingIds.has(existing.notificationId)) {
    await options.driver.cancel([existing.notificationId]);
  }
  await options.driver.schedule(notification);
  options.registry[options.key] = {
    notificationId,
    signature: options.signature,
    todoId: options.todo.id,
    recurrenceTodoId: options.todo.id
  };
}

function calculateRollingRecurrenceDates(todo: TodoItem, now: Date): string[] {
  const recurrence = normalizeTodoRecurrence(todo.recurrence);
  if (!recurrence || !todo.dueDate || !todo.reminder) return [];

  const dates: string[] = [];
  let occurrenceDate = todo.dueDate;
  for (let attempts = 0; attempts < 5000 && dates.length < rollingRecurrenceReminderCount; attempts += 1) {
    const reminderAt = calculateTodoReminderAt(occurrenceDate, todo.reminder);
    if (reminderAt && reminderAt.getTime() > now.getTime()) dates.push(occurrenceDate);
    const nextDate = calculateNextRecurrenceDate(
      occurrenceDate,
      `${occurrenceDate}T23:59:59`,
      recurrence
    );
    if (nextDate <= occurrenceDate) break;
    occurrenceDate = nextDate;
  }
  return dates;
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
          schedule: notification.repeat
            ? {
                on: {
                  ...(notification.repeat.weekday
                    ? { weekday: notification.repeat.weekday }
                    : {}),
                  ...(notification.repeat.day ? { day: notification.repeat.day } : {}),
                  hour: notification.repeat.hour,
                  minute: notification.repeat.minute,
                  second: 0
                },
                allowWhileIdle: true
              }
            : { at: notification.at, allowWhileIdle: true },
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
      const candidate = entry as {
        notificationId?: unknown;
        signature?: unknown;
        todoId?: unknown;
        seriesId?: unknown;
        recurrenceTodoId?: unknown;
      };
      if (
        Number.isInteger(candidate.notificationId) &&
        typeof candidate.notificationId === "number" &&
        typeof candidate.signature === "string"
      ) {
        registry[key] = {
          notificationId: candidate.notificationId,
          signature: candidate.signature,
          ...(typeof candidate.todoId === "string" ? { todoId: candidate.todoId } : {}),
          ...(typeof candidate.seriesId === "string" ? { seriesId: candidate.seriesId } : {}),
          ...(typeof candidate.recurrenceTodoId === "string"
            ? { recurrenceTodoId: candidate.recurrenceTodoId }
            : {})
        };
      }
    }
    return registry;
  } catch {
    return {};
  }
}

function shiftIsoWeekday(weekday: number, offset: number): number {
  return ((weekday - 1 + offset + 70) % 7) + 1;
}

function isoToCapacitorWeekday(weekday: number): Weekday {
  return (((weekday % 7) + 1) as Weekday);
}

function getIsoWeekday(date: string): number {
  const weekday = new Date(`${date}T12:00:00`).getDay();
  return weekday === 0 ? 7 : weekday;
}

function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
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
