import { app } from "electron";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export function getManagedTodoDir(): string {
  const baseDir = app.isPackaged ? app.getPath("userData") : process.cwd();
  const todoDir = join(baseDir, "data", "todolists");
  mkdirSync(todoDir, { recursive: true });
  return todoDir;
}

export function getRegistryPath(): string {
  const baseDir = app.isPackaged ? app.getPath("userData") : process.cwd();
  const dataDir = join(baseDir, "data");
  mkdirSync(dataDir, { recursive: true });
  return join(dataDir, "todolist-registry.json");
}

export function getRuleReviewsPath(): string {
  const baseDir = app.isPackaged ? app.getPath("userData") : process.cwd();
  const dataDir = join(baseDir, "data");
  mkdirSync(dataDir, { recursive: true });
  return join(dataDir, "rule-reviews.json");
}

export function getFloatingFocusPreferencesPath(): string {
  return join(app.getPath("userData"), "floating-focus.json");
}

export function getCodexRunnerStatePath(): string {
  return join(app.getPath("userData"), "codex-runner.json");
}

export function getCodexRunnerWorkspaceDir(): string {
  const workspaceDir = join(app.getPath("userData"), "codex-workspaces");
  mkdirSync(workspaceDir, { recursive: true });
  return workspaceDir;
}

export function getCodexRunnerArtifactDir(): string {
  const artifactDir = join(app.getPath("userData"), "codex-run-artifacts");
  mkdirSync(artifactDir, { recursive: true });
  return artifactDir;
}

export function getCodexPluginBridgeDescriptorPath(): string {
  const localAppData = process.env.LOCALAPPDATA?.trim() || app.getPath("userData");
  const bridgeDir = join(localAppData, "MarkdownTodoList");
  mkdirSync(bridgeDir, { recursive: true });
  return join(bridgeDir, "plugin-bridge.json");
}

export function getLocalMirrorDir(): string {
  const mirrorDir = join(app.getPath("documents"), "Markdown TodoList Backup");
  mkdirSync(mirrorDir, { recursive: true });
  return mirrorDir;
}
