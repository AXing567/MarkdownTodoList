import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { on: vi.fn() }
}));

import type { BrowserWindow, IpcMainEvent } from "electron";
import { CodexPluginBridgeController } from "./codexPluginBridgeController";
import type {
  CodexPluginBridgeDescriptor,
  CodexPluginBridgeRequest
} from "../shared/codexPluginBridge";
import { CODEX_PLUGIN_BRIDGE_MAX_REQUEST_BYTES } from "../shared/codexPluginBridge";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

describe("CodexPluginBridgeController", () => {
  it("accepts only the random local token and forwards bounded requests to the renderer", async () => {
    const directory = await mkdtemp(join(tmpdir(), "todo-plugin-bridge-"));
    const descriptorPath = join(directory, "plugin-bridge.json");
    const controller = new CodexPluginBridgeController(descriptorPath);
    cleanups.push(async () => {
      await controller.shutdown();
      await rm(directory, { recursive: true, force: true });
    });
    const send = vi.fn((_channel: string, request: CodexPluginBridgeRequest) => {
      queueMicrotask(() => controller.handleRendererResponse(
        { sender: { id: 41 } } as unknown as IpcMainEvent,
        { id: request.id, ok: true, result: { protocolVersion: 1, lists: [] } }
      ));
    });
    controller.attachMainWindow(createWindow(send));
    await controller.initialize();
    const descriptor = JSON.parse(await readFile(descriptorPath, "utf8")) as
      CodexPluginBridgeDescriptor;

    const unauthorized = await fetch(`http://${descriptor.host}:${descriptor.port}/v1/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "request-a", method: "dashboard.get", payload: {} })
    });
    expect(unauthorized.status).toBe(401);
    expect(send).not.toHaveBeenCalled();

    const authorized = await fetch(`http://${descriptor.host}:${descriptor.port}/v1/request`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${descriptor.token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ id: "request-b", method: "dashboard.get", payload: {} })
    });
    expect(authorized.status).toBe(200);
    await expect(authorized.json()).resolves.toMatchObject({
      id: "request-b",
      ok: true,
      result: { protocolVersion: 1, lists: [] }
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("returns a stable not-ready error instead of touching data without a renderer", async () => {
    const directory = await mkdtemp(join(tmpdir(), "todo-plugin-bridge-"));
    const descriptorPath = join(directory, "plugin-bridge.json");
    const controller = new CodexPluginBridgeController(descriptorPath);
    cleanups.push(async () => {
      await controller.shutdown();
      await rm(directory, { recursive: true, force: true });
    });
    await controller.initialize();
    const descriptor = JSON.parse(await readFile(descriptorPath, "utf8")) as
      CodexPluginBridgeDescriptor;
    const response = await fetch(`http://${descriptor.host}:${descriptor.port}/v1/request`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${descriptor.token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ id: "request-c", method: "dashboard.get", payload: {} })
    });
    await expect(response.json()).resolves.toEqual({
      id: "request-c",
      ok: false,
      error: {
        code: "TODO_CLIENT_NOT_READY",
        message: "Markdown TodoList 客户端尚未准备好，请打开客户端后重试。"
      }
    });
  });

  it("cleans up a listening server when descriptor creation fails and can retry", async () => {
    const directory = await mkdtemp(join(tmpdir(), "todo-plugin-bridge-"));
    const missingDirectory = join(directory, "missing");
    const descriptorPath = join(missingDirectory, "plugin-bridge.json");
    const controller = new CodexPluginBridgeController(descriptorPath);
    cleanups.push(async () => {
      await controller.shutdown();
      await rm(directory, { recursive: true, force: true });
    });

    await expect(controller.initialize()).rejects.toThrow();
    await mkdir(missingDirectory);
    await expect(controller.initialize()).resolves.toBeUndefined();
    await expect(readFile(descriptorPath, "utf8")).resolves.toContain('"host": "127.0.0.1"');
  });

  it("rejects an oversized request before forwarding it to the renderer", async () => {
    const directory = await mkdtemp(join(tmpdir(), "todo-plugin-bridge-"));
    const descriptorPath = join(directory, "plugin-bridge.json");
    const controller = new CodexPluginBridgeController(descriptorPath);
    cleanups.push(async () => {
      await controller.shutdown();
      await rm(directory, { recursive: true, force: true });
    });
    const send = vi.fn();
    controller.attachMainWindow(createWindow(send));
    await controller.initialize();
    const descriptor = JSON.parse(await readFile(descriptorPath, "utf8")) as
      CodexPluginBridgeDescriptor;

    const response = await fetch(`http://${descriptor.host}:${descriptor.port}/v1/request`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${descriptor.token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        id: "request-large",
        method: "dashboard.get",
        payload: { value: "x".repeat(CODEX_PLUGIN_BRIDGE_MAX_REQUEST_BYTES) }
      })
    });

    expect(response.status).toBe(413);
    expect(send).not.toHaveBeenCalled();
  });
});

function createWindow(send: ReturnType<typeof vi.fn>): BrowserWindow {
  return {
    isDestroyed: () => false,
    webContents: {
      id: 41,
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      send
    }
  } as unknown as BrowserWindow;
}
