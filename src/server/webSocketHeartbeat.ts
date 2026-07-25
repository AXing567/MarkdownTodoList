import { WebSocket, type WebSocketServer } from "ws";

export const defaultWebSocketHeartbeatIntervalMs = 30_000;

export function startWebSocketHeartbeat(
  server: WebSocketServer,
  intervalMs = defaultWebSocketHeartbeatIntervalMs
): () => void {
  const alive = new WeakMap<WebSocket, boolean>();
  const handleConnection = (socket: WebSocket): void => {
    alive.set(socket, true);
    socket.on("pong", () => alive.set(socket, true));
  };
  server.on("connection", handleConnection);

  const timer = setInterval(() => {
    for (const socket of server.clients) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      if (alive.get(socket) === false) {
        socket.terminate();
        continue;
      }
      alive.set(socket, false);
      try {
        socket.ping();
      } catch {
        socket.terminate();
      }
    }
  }, intervalMs);
  timer.unref();

  return () => {
    clearInterval(timer);
    server.off("connection", handleConnection);
  };
}
