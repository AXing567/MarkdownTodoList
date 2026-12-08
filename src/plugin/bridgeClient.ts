import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { CODEX_PLUGIN_BRIDGE_PROTOCOL } from "../shared/codexPluginBridge";

type BridgeDescriptor = {
  protocolVersion: number;
  host: string;
  port: number;
  token: string;
  pid: number;
};

type BridgeResponse =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: { code: string; message: string } };

export class TodoPluginBridgeError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export async function callTodoBridge(method: string, payload: unknown): Promise<unknown> {
  const descriptor = await readDescriptor();
  const id = randomUUID();
  let response: Response;
  try {
    response = await fetch(`http://${descriptor.host}:${descriptor.port}/v1/request`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${descriptor.token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ id, method, payload }),
      signal: AbortSignal.timeout(35_000)
    });
  } catch {
    throw new TodoPluginBridgeError(
      "TODO_CLIENT_OFFLINE",
      "无法连接 Markdown TodoList。请先启动客户端；窗口可以继续最小化运行。"
    );
  }
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    throw new TodoPluginBridgeError(
      "TODO_BRIDGE_HTTP_ERROR",
      readMessage(value) ?? `Todo 客户端返回 HTTP ${response.status}。`
    );
  }
  const result = requireResponse(value, id);
  if (!result.ok) throw new TodoPluginBridgeError(result.error.code, result.error.message);
  return result.result;
}

function getDescriptorPath(): string {
  const configured = process.env.MARKDOWN_TODOLIST_BRIDGE_FILE?.trim();
  if (configured) return configured;
  const localAppData = process.env.LOCALAPPDATA?.trim() ||
    join(homedir(), "AppData", "Local");
  return join(localAppData, "MarkdownTodoList", "plugin-bridge.json");
}

async function readDescriptor(): Promise<BridgeDescriptor> {
  const value = await readFile(getDescriptorPath(), "utf8")
    .then((content) => JSON.parse(content) as unknown)
    .catch(() => null);
  if (!isRecord(value)) {
    throw new TodoPluginBridgeError(
      "TODO_CLIENT_OFFLINE",
      "Markdown TodoList 客户端尚未运行。启动客户端后可继续在 Codex 中操作。"
    );
  }
  const descriptor: BridgeDescriptor = {
    protocolVersion: requireNumber(value.protocolVersion, "protocolVersion"),
    host: requireString(value.host, "host"),
    port: requireNumber(value.port, "port"),
    token: requireString(value.token, "token"),
    pid: requireNumber(value.pid, "pid")
  };
  if (
    descriptor.protocolVersion !== CODEX_PLUGIN_BRIDGE_PROTOCOL ||
    descriptor.host !== "127.0.0.1" || !Number.isInteger(descriptor.port) ||
    descriptor.port < 1 || descriptor.port > 65_535 || descriptor.token.length < 32
  ) {
    throw new TodoPluginBridgeError(
      "TODO_BRIDGE_INCOMPATIBLE",
      "本机 Todo 插件桥接版本不兼容，请更新 Markdown TodoList 客户端。"
    );
  }
  return descriptor;
}

function requireResponse(value: unknown, id: string): BridgeResponse {
  if (!isRecord(value) || value.id !== id || typeof value.ok !== "boolean") {
    throw new TodoPluginBridgeError("INVALID_BRIDGE_RESPONSE", "Todo 客户端返回了无效响应。");
  }
  if (value.ok) return { id, ok: true, result: value.result ?? null };
  if (!isRecord(value.error)) {
    throw new TodoPluginBridgeError("INVALID_BRIDGE_RESPONSE", "Todo 客户端返回了无效错误。");
  }
  return {
    id,
    ok: false,
    error: {
      code: typeof value.error.code === "string" ? value.error.code : "TODO_ACTION_FAILED",
      message: typeof value.error.message === "string" ? value.error.message : "Todo 操作失败。"
    }
  };
}

function readMessage(value: unknown): string | null {
  return isRecord(value) && typeof value.message === "string" ? value.message : null;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value) {
    throw new TodoPluginBridgeError("INVALID_BRIDGE_DESCRIPTOR", `${field} 无效。`);
  }
  return value;
}

function requireNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TodoPluginBridgeError("INVALID_BRIDGE_DESCRIPTOR", `${field} 无效。`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
