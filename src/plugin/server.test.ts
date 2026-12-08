import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import { createTodoPluginServer } from "./server";

const dashboardUri = "ui://markdown-todolist/dashboard-v1.html";

describe("Markdown TodoList Codex plugin server", () => {
  it("publishes the MCP Apps resource and complete tool metadata", async () => {
    const connection = await connectPlugin();
    try {
      const resources = await connection.client.listResources();
      expect(resources.resources).toEqual(expect.arrayContaining([
        expect.objectContaining({ uri: dashboardUri })
      ]));

      const resource = await connection.client.readResource({ uri: dashboardUri });
      expect(resource.contents[0]).toMatchObject({
        uri: dashboardUri,
        mimeType: RESOURCE_MIME_TYPE,
        text: "<main>Todo dashboard</main>"
      });

      const tools = await connection.client.listTools();
      expect(tools.tools).toHaveLength(27);
      expect(tools.tools.every((tool) => Boolean(tool.outputSchema))).toBe(true);
      expect(tools.tools.every((tool) => Boolean(tool.annotations))).toBe(true);
      expect(tools.tools.find((tool) => tool.name === "todo_dashboard")?._meta)
        .toMatchObject({ ui: { resourceUri: dashboardUri } });
      expect(tools.tools.find((tool) => tool.name === "todo_delete")?.annotations)
        .toMatchObject({ destructiveHint: true, openWorldHint: false });
    } finally {
      await connection.close();
    }
  });

  it("forwards typed tool calls and returns structured content for Codex and the UI", async () => {
    const bridgeCall = vi.fn().mockResolvedValue({ query: "plugin", matches: [] });
    const connection = await connectPlugin(bridgeCall);
    try {
      const result = await connection.client.callTool({
        name: "todo_search",
        arguments: { query: "plugin", scope: "all" }
      });

      expect(bridgeCall).toHaveBeenCalledWith("todo.search", {
        query: "plugin",
        scope: "all"
      });
      expect(result.structuredContent).toEqual({
        data: { query: "plugin", matches: [] }
      });
      expect(result.content).toEqual([
        { type: "text", text: "搜索待办完成。" }
      ]);
    } finally {
      await connection.close();
    }
  });
});

async function connectPlugin(
  bridgeCall: (method: string, payload: unknown) => Promise<unknown> = vi.fn()
) {
  const server = createTodoPluginServer({
    dashboardHtml: "<main>Todo dashboard</main>",
    bridgeCall
  });
  const client = new Client({ name: "markdown-todolist-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    }
  };
}
