import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { startWebSocketHeartbeat } from "./webSocketHeartbeat";

class FakeSocket extends EventEmitter {
  readyState: number = WebSocket.OPEN;
  ping = vi.fn();
  terminate = vi.fn(() => {
    this.readyState = WebSocket.CLOSED;
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("startWebSocketHeartbeat", () => {
  it("terminates a connection that misses the next pong window", async () => {
    vi.useFakeTimers();
    const server = new WebSocketServer({ noServer: true });
    const socket = new FakeSocket();
    server.clients.add(socket as unknown as WebSocket);
    const stop = startWebSocketHeartbeat(server, 1_000);
    server.emit(
      "connection",
      socket as unknown as WebSocket,
      {} as IncomingMessage
    );

    await vi.advanceTimersByTimeAsync(1_000);
    expect(socket.ping).toHaveBeenCalledOnce();
    expect(socket.terminate).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(socket.terminate).toHaveBeenCalledOnce();
    stop();
  });

  it("keeps pinging a connection that answers with pong", async () => {
    vi.useFakeTimers();
    const server = new WebSocketServer({ noServer: true });
    const socket = new FakeSocket();
    server.clients.add(socket as unknown as WebSocket);
    const stop = startWebSocketHeartbeat(server, 1_000);
    server.emit(
      "connection",
      socket as unknown as WebSocket,
      {} as IncomingMessage
    );

    await vi.advanceTimersByTimeAsync(1_000);
    socket.emit("pong");
    await vi.advanceTimersByTimeAsync(1_000);

    expect(socket.ping).toHaveBeenCalledTimes(2);
    expect(socket.terminate).not.toHaveBeenCalled();
    stop();
  });
});
