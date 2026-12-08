type ToolResult = {
  structuredContent?: { data?: unknown };
};

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
};

declare global {
  interface Window {
    openai?: {
      callTool?: (name: string, args: Record<string, unknown>) => Promise<ToolResult>;
    };
  }
}

const pending = new Map<number, PendingRequest>();
const initialListeners = new Set<(value: unknown) => void>();
let requestId = 1;
let latestInitialValue: unknown;
let hasInitialValue = false;

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return;
  const message = event.data as {
    jsonrpc?: unknown;
    id?: unknown;
    method?: unknown;
    result?: ToolResult;
    error?: unknown;
    params?: ToolResult;
  };
  if (message?.jsonrpc !== "2.0") return;
  if (typeof message.id === "number" && pending.has(message.id)) {
    const request = pending.get(message.id);
    pending.delete(message.id);
    if (!request) return;
    if (message.error) request.reject(message.error);
    else request.resolve(message.result?.structuredContent?.data ?? null);
    return;
  }
  if (message.method === "ui/notifications/tool-result") {
    const value = message.params?.structuredContent?.data;
    latestInitialValue = value;
    hasInitialValue = true;
    for (const listener of initialListeners) listener(value);
  }
}, { passive: true });

export function subscribeToInitialToolResult(listener: (value: unknown) => void): () => void {
  initialListeners.add(listener);
  if (hasInitialValue) listener(latestInitialValue);
  return () => initialListeners.delete(listener);
}

export async function callTool(
  name: string,
  args: Record<string, unknown>
): Promise<unknown> {
  if (window.openai?.callTool) {
    const result = await window.openai.callTool(name, args);
    return result.structuredContent?.data ?? null;
  }
  const id = requestId++;
  window.parent.postMessage({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: args }
  }, "*");
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
  });
}
