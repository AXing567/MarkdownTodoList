import {
  BrowserWindow,
  ipcMain,
  screen,
  type IpcMainInvokeEvent,
  type Rectangle
} from "electron";
import {
  FLOATING_FOCUS_MAX_OPACITY,
  FLOATING_FOCUS_MIN_OPACITY,
  FLOATING_FOCUS_PREFERENCES_VERSION,
  createFloatingTodoKey,
  floatingFocusChannels,
  type FloatingFocusPreferences,
  type FloatingFocusSnapshot,
  type FloatingTodoProjection,
  type FloatingTodoReference,
  type FloatingTodoToggleRequest,
  type FloatingTodoToggleResult
} from "../shared/floatingFocus";
import { requireFloatingTodoProjections } from "./floatingFocusProjection";
import {
  createDefaultFloatingFocusPreferences,
  normalizeFloatingTodoReference,
  type FloatingFocusStore
} from "./floatingFocusStore";

const floatingWindowWidth = 370;
const floatingWindowHeight = 500;
const emptyWindowCloseDelayMs = 480;
const positionWriteDelayMs = 240;

type FloatingFocusControllerOptions = {
  preloadPath: string;
  rendererFilePath: string;
  rendererUrl?: string;
};

export class FloatingFocusController {
  private preferences = createDefaultFloatingFocusPreferences();
  private todos: FloatingTodoProjection[] = [];
  private mainWindow: BrowserWindow | null = null;
  private floatingWindow: BrowserWindow | null = null;
  private initializationPromise: Promise<void> | null = null;
  private pendingToggleRequests: FloatingTodoToggleRequest[] = [];
  private positionWriteTimer: ReturnType<typeof setTimeout> | null = null;
  private emptyWindowCloseTimer: ReturnType<typeof setTimeout> | null = null;
  private positionWritePromise = Promise.resolve();

  constructor(
    private readonly store: FloatingFocusStore,
    private readonly options: FloatingFocusControllerOptions
  ) {}

  initialize(): Promise<void> {
    if (!this.initializationPromise) {
      this.initializationPromise = this.loadPreferences();
    }
    return this.initializationPromise;
  }

  attachMainWindow(window: BrowserWindow): void {
    this.mainWindow = window;
    const announceReady = () => {
      if (this.mainWindow !== window) return;
      this.sendPreferencesToMain();
      this.flushPendingToggleRequests();
    };
    if (window.webContents.isLoadingMainFrame()) {
      window.webContents.once("did-finish-load", announceReady);
    } else {
      announceReady();
    }
  }

  detachMainWindow(window: BrowserWindow): void {
    if (this.mainWindow !== window) return;
    this.mainWindow = null;
    this.closeFloatingWindow();
  }

  async getPreferences(): Promise<FloatingFocusPreferences> {
    await this.initialize();
    return clonePreferences(this.preferences);
  }

  async getSnapshot(): Promise<FloatingFocusSnapshot> {
    await this.initialize();
    return this.createSnapshot();
  }

  async addTodo(value: unknown): Promise<FloatingFocusPreferences> {
    await this.initialize();
    const ref = requireFloatingTodoReference(value);
    this.cancelEmptyWindowClose();
    await this.updatePreferences((current) => {
      const key = createFloatingTodoKey(ref);
      return current.items.some((item) => createFloatingTodoKey(item) === key)
        ? current
        : { ...current, items: [...current.items, ref] };
    });
    this.showFloatingWindow();
    return clonePreferences(this.preferences);
  }

  async removeTodo(value: unknown): Promise<FloatingFocusPreferences> {
    await this.initialize();
    const ref = requireFloatingTodoReference(value);
    const key = createFloatingTodoKey(ref);
    await this.updatePreferences((current) => ({
      ...current,
      items: current.items.filter((item) => createFloatingTodoKey(item) !== key),
      expandedTodoKeys: current.expandedTodoKeys.filter((itemKey) => itemKey !== key)
    }));
    return clonePreferences(this.preferences);
  }

  async replaceItems(value: unknown): Promise<FloatingFocusPreferences> {
    await this.initialize();
    const items = requireFloatingTodoReferences(value);
    const keys = new Set(items.map(createFloatingTodoKey));
    await this.updatePreferences((current) => ({
      ...current,
      items,
      expandedTodoKeys: current.expandedTodoKeys.filter((key) => keys.has(key))
    }));
    return clonePreferences(this.preferences);
  }

  async setExpanded(value: unknown): Promise<FloatingFocusPreferences> {
    await this.initialize();
    if (!isRecord(value) || typeof value.expanded !== "boolean") {
      throw new Error("INVALID_FLOATING_FOCUS_REQUEST");
    }
    const ref = requireFloatingTodoReference(value.ref);
    const key = createFloatingTodoKey(ref);
    await this.updatePreferences((current) => {
      const itemExists = current.items.some((item) => createFloatingTodoKey(item) === key);
      if (!itemExists) return current;
      const expandedTodoKeys = current.expandedTodoKeys.filter((itemKey) => itemKey !== key);
      if (value.expanded) expandedTodoKeys.push(key);
      return { ...current, expandedTodoKeys };
    });
    return clonePreferences(this.preferences);
  }

  async setOpacity(value: unknown): Promise<FloatingFocusPreferences> {
    await this.initialize();
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error("INVALID_FLOATING_FOCUS_OPACITY");
    }
    const opacity = Math.min(
      FLOATING_FOCUS_MAX_OPACITY,
      Math.max(FLOATING_FOCUS_MIN_OPACITY, value)
    );
    await this.updatePreferences((current) => ({ ...current, opacity }));
    return clonePreferences(this.preferences);
  }

  async publishProjection(event: IpcMainInvokeEvent, value: unknown): Promise<void> {
    await this.initialize();
    this.requireMainSender(event);
    const todos = requireFloatingTodoProjections(value);
    const projectionByKey = new Map(
      todos.map((todo) => [createFloatingTodoKey(todo.ref), todo] as const)
    );
    this.todos = this.preferences.items
      .map((ref) => projectionByKey.get(createFloatingTodoKey(ref)))
      .filter((todo): todo is FloatingTodoProjection => Boolean(todo));
    this.sendSnapshotToFloatingWindow();
  }

  async requestToggle(event: IpcMainInvokeEvent, value: unknown): Promise<void> {
    await this.initialize();
    this.requireFloatingSender(event);
    const request = requireFloatingTodoToggleRequest(value);
    if (!this.isAllowedToggleReference(request.ref)) {
      throw new Error("FLOATING_TODO_NOT_IN_FOCUS_QUEUE");
    }
    const window = this.mainWindow;
    if (!window || window.isDestroyed()) {
      throw new Error("FLOATING_FOCUS_MAIN_WINDOW_UNAVAILABLE");
    }
    if (window.webContents.isLoadingMainFrame()) {
      this.pendingToggleRequests.push(request);
      return;
    }
    window.webContents.send(floatingFocusChannels.toggleRequested, request);
  }

  reportToggleResult(event: IpcMainInvokeEvent, value: unknown): void {
    this.requireMainSender(event);
    const result = requireFloatingTodoToggleResult(value);
    const window = this.floatingWindow;
    if (!window || window.isDestroyed()) return;
    window.webContents.send(floatingFocusChannels.toggleResult, result);
  }

  showIfNeeded(): void {
    if (this.preferences.items.length > 0) this.showFloatingWindow();
  }

  closeFloatingWindow(): void {
    this.cancelEmptyWindowClose();
    if (this.positionWriteTimer) {
      clearTimeout(this.positionWriteTimer);
      this.positionWriteTimer = null;
    }
    const window = this.floatingWindow;
    this.floatingWindow = null;
    if (window && !window.isDestroyed()) {
      const { x, y } = window.getBounds();
      this.queuePositionWrite(x, y);
    }
    if (window && !window.isDestroyed()) window.close();
  }

  async shutdown(): Promise<void> {
    this.pendingToggleRequests = [];
    this.closeFloatingWindow();
    await this.positionWritePromise;
  }

  private async loadPreferences(): Promise<void> {
    this.preferences = await this.store.read();
    this.sendPreferencesToMain();
    this.showIfNeeded();
  }

  private async updatePreferences(
    updater: (current: FloatingFocusPreferences) => FloatingFocusPreferences
  ): Promise<void> {
    this.preferences = await this.store.update(updater);
    const itemKeys = new Set(this.preferences.items.map(createFloatingTodoKey));
    this.todos = this.todos
      .filter((todo) => itemKeys.has(createFloatingTodoKey(todo.ref)))
      .sort(
        (left, right) =>
          this.preferences.items.findIndex(
            (item) => createFloatingTodoKey(item) === createFloatingTodoKey(left.ref)
          ) -
          this.preferences.items.findIndex(
            (item) => createFloatingTodoKey(item) === createFloatingTodoKey(right.ref)
          )
      );
    this.sendPreferencesToMain();
    this.sendSnapshotToFloatingWindow();
    if (this.preferences.items.length === 0) this.scheduleEmptyWindowClose();
    else {
      this.cancelEmptyWindowClose();
      this.showFloatingWindow();
    }
  }

  private showFloatingWindow(): void {
    const existingWindow = this.floatingWindow;
    if (existingWindow && !existingWindow.isDestroyed()) {
      if (!existingWindow.isVisible()) existingWindow.showInactive();
      return;
    }

    const position = getVisibleWindowPosition(this.preferences.position);
    const window = new BrowserWindow({
      width: floatingWindowWidth,
      height: floatingWindowHeight,
      minWidth: 320,
      minHeight: 280,
      maxWidth: 480,
      x: position.x,
      y: position.y,
      title: "专注队列",
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      alwaysOnTop: true,
      skipTaskbar: true,
      autoHideMenuBar: true,
      maximizable: false,
      fullscreenable: false,
      hasShadow: true,
      show: false,
      webPreferences: {
        preload: this.options.preloadPath,
        sandbox: false,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    });
    this.floatingWindow = window;
    window.setAlwaysOnTop(true, "floating");
    window.on("move", () => this.schedulePositionWrite(window));
    window.on("closed", () => {
      if (this.floatingWindow === window) this.floatingWindow = null;
    });
    window.webContents.on("did-finish-load", () => {
      if (this.floatingWindow !== window) return;
      this.sendSnapshotToFloatingWindow();
      window.showInactive();
    });

    if (this.options.rendererUrl) {
      const url = new URL(this.options.rendererUrl);
      url.searchParams.set("view", "floating");
      void window.loadURL(url.toString());
    } else {
      void window.loadFile(this.options.rendererFilePath, { query: { view: "floating" } });
    }
  }

  private schedulePositionWrite(window: BrowserWindow): void {
    if (this.positionWriteTimer) clearTimeout(this.positionWriteTimer);
    this.positionWriteTimer = setTimeout(() => {
      this.positionWriteTimer = null;
      if (window.isDestroyed() || this.floatingWindow !== window) return;
      const { x, y } = window.getBounds();
      this.queuePositionWrite(x, y);
    }, positionWriteDelayMs);
  }

  private scheduleEmptyWindowClose(): void {
    this.cancelEmptyWindowClose();
    this.emptyWindowCloseTimer = setTimeout(() => {
      this.emptyWindowCloseTimer = null;
      if (this.preferences.items.length === 0) this.closeFloatingWindow();
    }, emptyWindowCloseDelayMs);
  }

  private cancelEmptyWindowClose(): void {
    if (!this.emptyWindowCloseTimer) return;
    clearTimeout(this.emptyWindowCloseTimer);
    this.emptyWindowCloseTimer = null;
  }

  private sendPreferencesToMain(): void {
    const window = this.mainWindow;
    if (!window || window.isDestroyed() || window.webContents.isLoadingMainFrame()) return;
    window.webContents.send(
      floatingFocusChannels.preferencesChanged,
      clonePreferences(this.preferences)
    );
  }

  private sendSnapshotToFloatingWindow(): void {
    const window = this.floatingWindow;
    if (!window || window.isDestroyed() || window.webContents.isLoadingMainFrame()) return;
    window.webContents.send(floatingFocusChannels.snapshotChanged, this.createSnapshot());
  }

  private flushPendingToggleRequests(): void {
    const window = this.mainWindow;
    if (!window || window.isDestroyed() || window.webContents.isLoadingMainFrame()) return;
    for (const request of this.pendingToggleRequests.splice(0)) {
      window.webContents.send(floatingFocusChannels.toggleRequested, request);
    }
  }

  private isAllowedToggleReference(ref: FloatingTodoReference): boolean {
    const key = createFloatingTodoKey(ref);
    if (this.preferences.items.some((item) => createFloatingTodoKey(item) === key)) {
      return true;
    }
    return this.todos.some(
      (todo) =>
        todo.ref.listId === ref.listId &&
        todo.subtodos.some((subtodo) => subtodo.id === ref.todoId)
    );
  }

  private queuePositionWrite(x: number, y: number): void {
    this.positionWritePromise = this.positionWritePromise
      .then(() => this.store.update((current) => ({ ...current, position: { x, y } })))
      .then((preferences) => {
        this.preferences = preferences;
      })
      .catch(() => undefined);
  }

  private requireMainSender(event: IpcMainInvokeEvent): void {
    if (!this.mainWindow || event.sender.id !== this.mainWindow.webContents.id) {
      throw new Error("FLOATING_FOCUS_MAIN_RENDERER_REQUIRED");
    }
  }

  private requireFloatingSender(event: IpcMainInvokeEvent): void {
    if (!this.floatingWindow || event.sender.id !== this.floatingWindow.webContents.id) {
      throw new Error("FLOATING_FOCUS_WINDOW_REQUIRED");
    }
  }

  private createSnapshot(): FloatingFocusSnapshot {
    return {
      preferences: clonePreferences(this.preferences),
      todos: this.todos.map(cloneProjection)
    };
  }
}

export function registerFloatingFocusIpcHandlers(controller: FloatingFocusController): void {
  ipcMain.handle(floatingFocusChannels.getPreferences, () => controller.getPreferences());
  ipcMain.handle(floatingFocusChannels.getSnapshot, () => controller.getSnapshot());
  ipcMain.handle(floatingFocusChannels.addTodo, (_event, value) => controller.addTodo(value));
  ipcMain.handle(floatingFocusChannels.removeTodo, (_event, value) => controller.removeTodo(value));
  ipcMain.handle(floatingFocusChannels.replaceItems, (_event, value) =>
    controller.replaceItems(value)
  );
  ipcMain.handle(floatingFocusChannels.setExpanded, (_event, value) =>
    controller.setExpanded(value)
  );
  ipcMain.handle(floatingFocusChannels.setOpacity, (_event, value) =>
    controller.setOpacity(value)
  );
  ipcMain.handle(floatingFocusChannels.publishProjection, (event, value) =>
    controller.publishProjection(event, value)
  );
  ipcMain.handle(floatingFocusChannels.requestToggle, (event, value) =>
    controller.requestToggle(event, value)
  );
  ipcMain.handle(floatingFocusChannels.reportToggleResult, (event, value) =>
    controller.reportToggleResult(event, value)
  );
}

function getVisibleWindowPosition(savedPosition: unknown): { x: number; y: number } {
  const primaryWorkArea = screen.getPrimaryDisplay().workArea;
  if (!isRecord(savedPosition)) {
    return {
      x: primaryWorkArea.x + primaryWorkArea.width - floatingWindowWidth - 24,
      y: primaryWorkArea.y + 64
    };
  }
  const x = typeof savedPosition.x === "number" ? savedPosition.x : primaryWorkArea.x;
  const y = typeof savedPosition.y === "number" ? savedPosition.y : primaryWorkArea.y;
  const display = screen.getDisplayNearestPoint({ x, y });
  return clampWindowPosition({ x, y }, display.workArea);
}

export function clampWindowPosition(
  position: { x: number; y: number },
  workArea: Rectangle
): { x: number; y: number } {
  return {
    x: Math.min(
      Math.max(Math.round(position.x), workArea.x),
      Math.max(workArea.x, workArea.x + workArea.width - floatingWindowWidth)
    ),
    y: Math.min(
      Math.max(Math.round(position.y), workArea.y),
      Math.max(workArea.y, workArea.y + workArea.height - floatingWindowHeight)
    )
  };
}

function requireFloatingTodoReferences(value: unknown): FloatingTodoReference[] {
  if (!Array.isArray(value) || value.length > 200) {
    throw new Error("INVALID_FLOATING_FOCUS_ITEMS");
  }
  const items: FloatingTodoReference[] = [];
  const keys = new Set<string>();
  for (const item of value) {
    const ref = requireFloatingTodoReference(item);
    const key = createFloatingTodoKey(ref);
    if (keys.has(key)) continue;
    keys.add(key);
    items.push(ref);
  }
  return items;
}

function requireFloatingTodoReference(value: unknown): FloatingTodoReference {
  const ref = normalizeFloatingTodoReference(value);
  if (!ref) throw new Error("INVALID_FLOATING_TODO_REFERENCE");
  return ref;
}

function requireFloatingTodoToggleRequest(value: unknown): FloatingTodoToggleRequest {
  if (
    !isRecord(value) ||
    typeof value.requestId !== "string" ||
    !value.requestId ||
    value.requestId.length > 128 ||
    typeof value.completed !== "boolean"
  ) {
    throw new Error("INVALID_FLOATING_TOGGLE_REQUEST");
  }
  return {
    requestId: value.requestId,
    ref: requireFloatingTodoReference(value.ref),
    completed: value.completed
  };
}

function requireFloatingTodoToggleResult(value: unknown): FloatingTodoToggleResult {
  if (
    !isRecord(value) ||
    typeof value.requestId !== "string" ||
    !value.requestId ||
    value.requestId.length > 128 ||
    typeof value.ok !== "boolean" ||
    (value.message !== undefined &&
      (typeof value.message !== "string" || value.message.length > 2_000))
  ) {
    throw new Error("INVALID_FLOATING_TOGGLE_RESULT");
  }
  return {
    requestId: value.requestId,
    ok: value.ok,
    ...(typeof value.message === "string" ? { message: value.message } : {})
  };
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

function cloneProjection(projection: FloatingTodoProjection): FloatingTodoProjection {
  return {
    ...projection,
    ref: { ...projection.ref },
    subtodos: projection.subtodos.map((subtodo) => ({ ...subtodo }))
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
