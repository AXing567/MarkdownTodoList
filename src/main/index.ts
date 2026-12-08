import { app, BrowserWindow } from "electron";
import { join } from "node:path";
import { registerIpcHandlers } from "./ipc";
import {
  FloatingFocusController,
  registerFloatingFocusIpcHandlers
} from "./floatingFocusController";
import { createFloatingFocusStore } from "./floatingFocusStore";
import { getFloatingFocusPreferencesPath } from "./paths";
import {
  CodexRunnerController,
  registerCodexRunnerIpcHandlers
} from "./codexRunnerController";
import { createCodexRunnerStore } from "./codexRunnerStore";
import {
  CodexPluginBridgeController,
  registerCodexPluginBridgeIpcHandlers
} from "./codexPluginBridgeController";
import {
  getCodexPluginBridgeDescriptorPath,
  getCodexRunnerArtifactDir,
  getCodexRunnerStatePath,
  getCodexRunnerWorkspaceDir
} from "./paths";

let mainWindow: BrowserWindow | null = null;
let floatingFocusController: FloatingFocusController | null = null;
let codexRunnerController: CodexRunnerController | null = null;
let codexPluginBridgeController: CodexPluginBridgeController | null = null;
let shutdownStarted = false;

function createWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    return;
  }
  const window = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 920,
    minHeight: 620,
    title: "Markdown TodoList",
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  mainWindow = window;
  floatingFocusController?.attachMainWindow(window);
  codexRunnerController?.attachMainWindow(window);
  codexPluginBridgeController?.attachMainWindow(window);
  window.on("closed", () => {
    floatingFocusController?.detachMainWindow(window);
    codexRunnerController?.detachMainWindow(window);
    codexPluginBridgeController?.detachMainWindow(window);
    if (mainWindow === window) mainWindow = null;
  });

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL);
    window.webContents.openDevTools({ mode: "detach" });
  } else {
    void window.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

app.whenReady().then(async () => {
  floatingFocusController = new FloatingFocusController(
    createFloatingFocusStore(getFloatingFocusPreferencesPath()),
    {
      preloadPath: join(__dirname, "../preload/index.js"),
      rendererFilePath: join(__dirname, "../renderer/index.html"),
      ...(!app.isPackaged && process.env.ELECTRON_RENDERER_URL
        ? { rendererUrl: process.env.ELECTRON_RENDERER_URL }
        : {})
    }
  );
  codexRunnerController = new CodexRunnerController(
    createCodexRunnerStore(getCodexRunnerStatePath()),
    {
      workspaceRoot: getCodexRunnerWorkspaceDir(),
      artifactRoot: getCodexRunnerArtifactDir()
    }
  );
  codexPluginBridgeController = new CodexPluginBridgeController(
    getCodexPluginBridgeDescriptorPath()
  );
  registerIpcHandlers();
  registerFloatingFocusIpcHandlers(floatingFocusController);
  registerCodexRunnerIpcHandlers(codexRunnerController);
  registerCodexPluginBridgeIpcHandlers(codexPluginBridgeController);
  createWindow();
  await Promise.all([
    floatingFocusController.initialize(),
    codexRunnerController.initialize(),
    codexPluginBridgeController.initialize().catch(() => undefined)
  ]);

  app.on("activate", () => {
    createWindow();
    floatingFocusController?.showIfNeeded();
  });
});

app.on("before-quit", (event) => {
  if (
    shutdownStarted || !floatingFocusController || !codexRunnerController ||
    !codexPluginBridgeController
  ) return;
  event.preventDefault();
  shutdownStarted = true;
  void Promise.all([
    floatingFocusController.shutdown(),
    codexRunnerController.shutdown(),
    codexPluginBridgeController.shutdown()
  ]).finally(() => app.quit());
});

app.on("window-all-closed", () => {
  if (!shutdownStarted && process.platform !== "darwin") {
    app.quit();
  }
});
