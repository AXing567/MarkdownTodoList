import { ipcMain, type BrowserWindow, type IpcMainEvent } from "electron";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  CODEX_PLUGIN_BRIDGE_MAX_REQUEST_BYTES,
  CODEX_PLUGIN_BRIDGE_PROTOCOL,
  codexPluginBridgeChannels,
  type CodexPluginBridgeDescriptor,
  type CodexPluginBridgeMethod,
  type CodexPluginBridgeRequest,
  type CodexPluginBridgeResponse
} from "../shared/codexPluginBridge";
import { toErrorMessage } from "./errors";

const requestTimeoutMs = 30_000;
const allowedMethods = new Set<CodexPluginBridgeMethod>([
  "dashboard.get",
  "todo.search",
  "list.create",
  "list.rename",
  "list.remove",
  "todo.add",
  "todo.toggle",
  "todo.update",
  "todo.delete",
  "todo.reorder",
  "todo.move",
  "review.save",
  "rule-review.preview",
  "rule-review.save",
  "sync.retry",
  "backup.download",
  "backup.restore",
  "codex.project.save",
  "codex.project.select",
  "codex.task.delegate",
  "codex.run.next",
  "codex.run.stop",
  "codex.task.action",
  "codex.review.get",
  "codex.review.comment.add",
  "codex.review.comment.remove"
]);

type PendingRequest = {
  resolve: (response: CodexPluginBridgeResponse) => void;
  timer: NodeJS.Timeout;
};

export class CodexPluginBridgeController {
  private server: Server | null = null;
  private mainWindow: BrowserWindow | null = null;
  private token = "";
  private pending = new Map<string, PendingRequest>();

  constructor(private readonly descriptorPath: string) {}

  attachMainWindow(window: BrowserWindow): void {
    this.mainWindow = window;
  }

  detachMainWindow(window: BrowserWindow): void {
    if (this.mainWindow !== window) return;
    this.mainWindow = null;
    this.resolvePending({
      code: "TODO_CLIENT_NOT_READY",
      message: "Markdown TodoList 客户端窗口已关闭，请重新打开客户端后重试。"
    });
  }

  async initialize(): Promise<void> {
    if (this.server) return;
    this.token = randomBytes(32).toString("base64url");
    const server = createServer((request, response) => {
      void this.handleHttpRequest(request, response);
    });
    server.keepAliveTimeout = 5_000;
    server.headersTimeout = 10_000;
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(0, "127.0.0.1");
    });
    this.server = server;
    const address = server.address() as AddressInfo;
    try {
      await this.writeDescriptor(address.port);
    } catch (error) {
      this.server = null;
      this.token = "";
      await new Promise<void>((resolve) => server.close(() => resolve()));
      throw error;
    }
  }

  handleRendererResponse(event: IpcMainEvent, value: unknown): void {
    const window = this.mainWindow;
    if (!window || window.isDestroyed() || event.sender.id !== window.webContents.id) return;
    const response = requireBridgeResponse(value);
    const pending = this.pending.get(response.id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(response.id);
    pending.resolve(response);
  }

  async shutdown(): Promise<void> {
    this.resolvePending({ code: "BRIDGE_SHUTTING_DOWN", message: "Todo 客户端正在退出。" });
    const server = this.server;
    this.server = null;
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await this.removeOwnedDescriptor();
    this.token = "";
  }

  private async handleHttpRequest(
    request: IncomingMessage,
    response: ServerResponse
  ): Promise<void> {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    try {
      if (request.method !== "POST" || request.url !== "/v1/request") {
        writeJson(response, 404, { error: "NOT_FOUND" });
        return;
      }
      if (!this.isAuthorized(request.headers.authorization)) {
        writeJson(response, 401, { error: "UNAUTHORIZED" });
        return;
      }
      const value = await readJsonBody(request);
      const bridgeRequest = requireBridgeRequest(value);
      const bridgeResponse = await this.forwardToRenderer(bridgeRequest);
      writeJson(response, 200, bridgeResponse);
    } catch (error) {
      const status = error instanceof BridgeHttpError ? error.status : 500;
      writeJson(response, status, {
        error: status === 500 ? "BRIDGE_ERROR" : "INVALID_REQUEST",
        message: toErrorMessage(error)
      });
    }
  }

  private isAuthorized(header: string | undefined): boolean {
    const value = header?.startsWith("Bearer ") ? header.slice(7) : "";
    if (!value || !this.token) return false;
    const expected = Buffer.from(this.token);
    const actual = Buffer.from(value);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  private forwardToRenderer(
    request: CodexPluginBridgeRequest
  ): Promise<CodexPluginBridgeResponse> {
    const window = this.mainWindow;
    if (
      !window || window.isDestroyed() || window.webContents.isDestroyed() ||
      window.webContents.isLoadingMainFrame()
    ) {
      return Promise.resolve({
        id: request.id,
        ok: false,
        error: {
          code: "TODO_CLIENT_NOT_READY",
          message: "Markdown TodoList 客户端尚未准备好，请打开客户端后重试。"
        }
      });
    }
    if (this.pending.has(request.id)) {
      return Promise.resolve({
        id: request.id,
        ok: false,
        error: { code: "DUPLICATE_REQUEST_ID", message: "请求编号正在处理中。" }
      });
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(request.id);
        resolve({
          id: request.id,
          ok: false,
          error: { code: "TODO_CLIENT_TIMEOUT", message: "Todo 客户端响应超时。" }
        });
      }, requestTimeoutMs);
      this.pending.set(request.id, { resolve, timer });
      window.webContents.send(codexPluginBridgeChannels.request, request);
    });
  }

  private async writeDescriptor(port: number): Promise<void> {
    const descriptor: CodexPluginBridgeDescriptor = {
      protocolVersion: CODEX_PLUGIN_BRIDGE_PROTOCOL,
      host: "127.0.0.1",
      port,
      token: this.token,
      pid: process.pid,
      updatedAt: new Date().toISOString()
    };
    const tempPath = `${this.descriptorPath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFile(tempPath, `${JSON.stringify(descriptor, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600
      });
      await rename(tempPath, this.descriptorPath);
    } catch (error) {
      await unlink(tempPath).catch(() => undefined);
      throw error;
    }
  }

  private resolvePending(error: { code: string; message: string }): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.resolve({ id, ok: false, error });
    }
    this.pending.clear();
  }

  private async removeOwnedDescriptor(): Promise<void> {
    const current = await readFile(this.descriptorPath, "utf8")
      .then((value) => JSON.parse(value) as Partial<CodexPluginBridgeDescriptor>)
      .catch(() => null);
    if (current?.token !== this.token || current.pid !== process.pid) return;
    await unlink(this.descriptorPath).catch(() => undefined);
  }
}

export function registerCodexPluginBridgeIpcHandlers(
  controller: CodexPluginBridgeController
): void {
  ipcMain.on(codexPluginBridgeChannels.response, (event, response) => {
    try {
      controller.handleRendererResponse(event, response);
    } catch {
      // Invalid renderer responses are ignored and time out at the request boundary.
    }
  });
}

class BridgeHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const declaredLength = Number(request.headers["content-length"] ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > CODEX_PLUGIN_BRIDGE_MAX_REQUEST_BYTES) {
    throw new BridgeHttpError(413, "请求内容过大。");
  }
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > CODEX_PLUGIN_BRIDGE_MAX_REQUEST_BYTES) {
      throw new BridgeHttpError(413, "请求内容过大。");
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new BridgeHttpError(400, "请求不是有效的 JSON。");
  }
}

function requireBridgeRequest(value: unknown): CodexPluginBridgeRequest {
  if (!isRecord(value)) throw new BridgeHttpError(400, "请求格式无效。");
  const id = typeof value.id === "string" ? value.id.trim() : "";
  const method = typeof value.method === "string" ? value.method : "";
  if (!id || id.length > 128 || !allowedMethods.has(method as CodexPluginBridgeMethod)) {
    throw new BridgeHttpError(400, "请求编号或方法无效。");
  }
  if (!isRecord(value.payload)) throw new BridgeHttpError(400, "请求参数无效。");
  return { id, method, payload: value.payload } as CodexPluginBridgeRequest;
}

function requireBridgeResponse(value: unknown): CodexPluginBridgeResponse {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.ok !== "boolean") {
    throw new Error("Invalid Codex plugin bridge response.");
  }
  if (value.ok) return { id: value.id, ok: true, result: value.result ?? null } as CodexPluginBridgeResponse;
  if (!isRecord(value.error)) throw new Error("Invalid Codex plugin bridge error.");
  const code = typeof value.error.code === "string" ? value.error.code : "UNKNOWN_ERROR";
  const message = typeof value.error.message === "string" ? value.error.message : "未知错误";
  return { id: value.id, ok: false, error: { code, message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function writeJson(response: ServerResponse, status: number, value: unknown): void {
  response.statusCode = status;
  response.end(JSON.stringify(value));
}
