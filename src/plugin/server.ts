import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE
} from "@modelcontextprotocol/ext-apps/server";
import { z, type ZodRawShape } from "zod";
import { callTodoBridge, TodoPluginBridgeError } from "./bridgeClient";

const dashboardUri = "ui://markdown-todolist/dashboard-v1.html";
const identifier = z.string().trim().min(1).max(256);
const todoText = z.string().trim().min(1).max(65_536);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
const dateTime = z.string().datetime({ offset: true });
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u);
const priority = z.enum(["P0", "P1", "P2"]);
const recurrence = z.object({
  unit: z.enum(["day", "week", "month"]),
  interval: z.number().int().min(1).max(365),
  weekdays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
  timeZone: z.string().trim().max(128).optional(),
  skippedDates: z.array(date).max(1_000).optional()
});
const recurrenceSeries = z.object({
  id: identifier,
  anchorDate: date,
  occurrenceDate: date
});
const reminder = z.object({ offsetDays: z.literal(0), time });
const statistics = z.object({
  completed: z.number().int().nonnegative(),
  rootCompleted: z.number().int().nonnegative(),
  childCompleted: z.number().int().nonnegative(),
  created: z.number().int().nonnegative(),
  due: z.number().int().nonnegative(),
  overdue: z.number().int().nonnegative(),
  open: z.number().int().nonnegative(),
  onTimeCompleted: z.number().int().nonnegative(),
  lateCompleted: z.number().int().nonnegative(),
  legacyCompletedWithoutDate: z.number().int().nonnegative(),
  completedByPriority: z.object({
    P0: z.number().int().nonnegative(),
    P1: z.number().int().nonnegative(),
    P2: z.number().int().nonnegative()
  })
});

type BridgeToolDefinition = {
  name: string;
  title: string;
  description: string;
  method: string;
  inputSchema: ZodRawShape;
  readOnly?: boolean;
  destructive?: boolean;
  transform?: (args: Record<string, unknown>) => unknown;
};

export function createTodoPluginServer(options: {
  dashboardHtml?: string;
  bridgeCall?: (method: string, payload: unknown) => Promise<unknown>;
} = {}): McpServer {
  const server = new McpServer(
    { name: "markdown-todolist", version: "0.1.0" },
    { capabilities: { tools: {}, resources: {} } }
  );
  const dashboardHtml = options.dashboardHtml ?? readFileSync(
    new URL("../ui/dashboard.html", import.meta.url),
    "utf8"
  );
  const bridgeCall = options.bridgeCall ?? callTodoBridge;

  registerAppResource(server, "markdown-todolist-dashboard", dashboardUri, {}, async () => ({
    contents: [{
      uri: dashboardUri,
      mimeType: RESOURCE_MIME_TYPE,
      text: dashboardHtml,
      _meta: { ui: { prefersBorder: true } }
    }]
  }));

  registerAppTool(
    server,
    "todo_dashboard",
    {
      title: "打开 Markdown TodoList",
      description: "读取列表、待办、复盘、同步状态和本机 Codex 队列，并打开交互面板。",
      inputSchema: {
        listId: identifier.optional(),
        includeBackups: z.boolean().optional()
      },
      outputSchema: { data: z.record(z.string(), z.unknown()) },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: {
        ui: { resourceUri: dashboardUri },
        "openai/toolInvocation/invoking": "正在读取待办…",
        "openai/toolInvocation/invoked": "待办已打开"
      }
    },
    async (args) => createToolResult(
      await bridgeCall("dashboard.get", args),
      "已读取 Markdown TodoList 面板。"
    )
  );

  for (const definition of createBridgeToolDefinitions()) {
    server.registerTool(
      definition.name,
      {
        title: definition.title,
        description: definition.description,
        inputSchema: definition.inputSchema,
        outputSchema: { data: z.record(z.string(), z.unknown()) },
        annotations: {
          readOnlyHint: definition.readOnly ?? false,
          destructiveHint: definition.destructive ?? false,
          idempotentHint: definition.readOnly ?? false,
          openWorldHint: false
        },
        _meta: {
          "openai/toolInvocation/invoking": `${definition.title}…`,
          "openai/toolInvocation/invoked": `${definition.title}完成`
        }
      },
      async (args) => {
        const values = args as Record<string, unknown>;
        const payload = definition.transform?.(values) ?? values;
        const result = await bridgeCall(definition.method, payload);
        return createToolResult(result, `${definition.title}完成。`);
      }
    );
  }

  return server;
}

function createBridgeToolDefinitions(): BridgeToolDefinition[] {
  return [
    {
      name: "todo_get_dashboard",
      title: "刷新 Markdown TodoList",
      description: "读取最新的待办、复盘、同步状态和本机 Codex 队列，但不重新挂载界面。",
      method: "dashboard.get",
      readOnly: true,
      inputSchema: {
        listId: identifier.optional(),
        includeBackups: z.boolean().optional()
      }
    },
    {
      name: "todo_search",
      title: "搜索待办",
      description: "按文本搜索当前列表或全部列表。默认不返回已完成待办。",
      method: "todo.search",
      readOnly: true,
      inputSchema: {
        query: z.string().trim().min(1).max(1_000),
        listId: identifier.optional(),
        scope: z.enum(["list", "all"]).optional(),
        includeCompleted: z.boolean().optional()
      }
    },
    {
      name: "todo_create_list",
      title: "创建待办列表",
      description: "创建托管 Markdown 列表；external 模式会让桌面客户端显示本机文件选择器。",
      method: "list.create",
      inputSchema: { name: z.string().trim().min(1).max(200), mode: z.enum(["managed", "external"]) }
    },
    {
      name: "todo_rename_list",
      title: "重命名列表",
      description: "重命名一个待办列表。",
      method: "list.rename",
      inputSchema: { listId: identifier, name: z.string().trim().min(1).max(200) }
    },
    {
      name: "todo_delete_list",
      title: "删除列表",
      description: "删除列表注册和对应的托管数据。调用前必须向用户明确确认。",
      method: "list.remove",
      destructive: true,
      inputSchema: { listId: identifier }
    },
    {
      name: "todo_add",
      title: "新增待办",
      description: "新增根待办或子待办，并可同时设置截止时间、当天提醒和循环规则。",
      method: "todo.add",
      inputSchema: {
        listId: identifier,
        todoId: identifier.optional(),
        priority,
        text: todoText,
        createdAt: dateTime.optional(),
        dueDate: date.optional(),
        dueTime: time.optional(),
        parentId: identifier.optional(),
        recurrence: recurrence.optional(),
        recurrenceSeries: recurrenceSeries.optional(),
        recurrenceKey: identifier.optional(),
        reminder: reminder.optional()
      }
    },
    {
      name: "todo_toggle",
      title: "切换完成状态",
      description: "完成或恢复一个待办。完成循环待办时沿用客户端的下一次生成规则。",
      method: "todo.toggle",
      inputSchema: {
        listId: identifier,
        todoId: identifier,
        completed: z.boolean(),
        completedAt: dateTime.nullable().optional()
      }
    },
    {
      name: "todo_update",
      title: "编辑待办",
      description: "修改文本、截止日期时间、循环和当天提醒。传 null 可清除可选字段。",
      method: "todo.update",
      inputSchema: {
        listId: identifier,
        todoId: identifier,
        text: todoText,
        dueDate: date.nullable().optional(),
        dueTime: time.nullable().optional(),
        recurrence: recurrence.nullable().optional(),
        recurrenceSeries: recurrenceSeries.nullable().optional(),
        reminder: reminder.nullable().optional()
      }
    },
    {
      name: "todo_delete",
      title: "删除待办",
      description: "删除一个待办及其子待办。调用前必须向用户明确确认。",
      method: "todo.delete",
      destructive: true,
      inputSchema: { listId: identifier, todoId: identifier }
    },
    {
      name: "todo_move",
      title: "移动待办",
      description: "把根待办连同子待办移动到另一个优先级，可指定目标待办位置。",
      method: "todo.move",
      inputSchema: {
        listId: identifier,
        todoId: identifier,
        targetPriority: priority,
        targetTodoId: identifier.optional()
      }
    },
    {
      name: "todo_reorder",
      title: "调整待办顺序",
      description: "把同一优先级中的待办移动到目标待办之前。",
      method: "todo.reorder",
      inputSchema: { listId: identifier, todoId: identifier, targetTodoId: identifier }
    },
    {
      name: "todo_save_ai_review",
      title: "保存 AI 复盘",
      description: "把 Codex 生成的复盘正文和实际使用的提示词永久保存到指定列表。",
      method: "review.save",
      inputSchema: {
        listId: identifier,
        reviewId: identifier.optional(),
        startDate: date,
        endDate: date,
        content: z.string().min(1).max(65_536),
        prompt: z.string().min(1).max(65_536),
        createdAt: dateTime.optional()
      }
    },
    {
      name: "todo_preview_rule_review",
      title: "生成规则复盘",
      description: "按完成时间等确定性规则生成指定日期的统计复盘预览，不写入数据。",
      method: "rule-review.preview",
      readOnly: true,
      inputSchema: { date }
    },
    {
      name: "todo_save_rule_review",
      title: "保存规则复盘",
      description: "永久保存此前生成并经用户确认的规则复盘。",
      method: "rule-review.save",
      inputSchema: {
        date,
        content: z.string().min(1).max(65_536),
        statistics,
        ruleVersion: z.number().int().positive(),
        generatedAt: dateTime.optional()
      }
    },
    {
      name: "todo_retry_sync",
      title: "重试同步",
      description: "要求现有远程 TodoApi 重连并重放离线队列；本地模式无需调用。",
      method: "sync.retry",
      inputSchema: {}
    },
    {
      name: "todo_download_backup",
      title: "读取云端备份",
      description: "读取一个指定备份的完整记录，不恢复数据。",
      method: "backup.download",
      readOnly: true,
      inputSchema: { backupId: identifier }
    },
    {
      name: "todo_restore_backup",
      title: "恢复云端备份",
      description: "用指定云端备份恢复 Todo 数据。调用前必须向用户明确确认。",
      method: "backup.restore",
      destructive: true,
      inputSchema: { backupId: identifier }
    },
    {
      name: "todo_codex_add_project",
      title: "添加 Codex 项目",
      description: "为当前列表添加一个只保存在本机的 Codex 项目。",
      method: "codex.project.save",
      inputSchema: {
        listId: identifier,
        name: z.string().trim().min(1).max(200),
        repository: z.string().trim().max(1_000).optional()
      },
      transform: (args) => {
        const now = new Date().toISOString();
        return {
          listId: args.listId,
          project: {
            id: `codex-project-${randomUUID()}`,
            name: args.name,
            ...(args.repository ? { repository: args.repository } : {}),
            createdAt: now,
            updatedAt: now
          }
        };
      }
    },
    {
      name: "todo_codex_bind_project",
      title: "绑定项目仓库",
      description: "在 Todo 客户端中打开一次本地目录选择器，为 Codex 项目绑定 Git 仓库。",
      method: "codex.project.select",
      inputSchema: { projectId: identifier }
    },
    {
      name: "todo_codex_delegate",
      title: "委派待办给 Codex",
      description: "把一项未完成待办明确加入本机 Codex 队列，并保存逐条验收标准。",
      method: "codex.task.delegate",
      inputSchema: {
        listId: identifier,
        todoId: identifier,
        projectId: identifier,
        acceptanceCriteria: z.array(z.string().trim().min(1).max(2_000)).min(1).max(50)
      }
    },
    {
      name: "todo_codex_run_next",
      title: "运行下一项 Codex 任务",
      description: "领取当前列表优先级最高的一项本地队列任务，并用隔离 Git worktree 启动 Codex。",
      method: "codex.run.next",
      inputSchema: { listId: identifier }
    },
    {
      name: "todo_codex_stop",
      title: "停止 Codex 运行",
      description: "停止当前本地 Codex 子进程；不会删除已经产生的任务分支。",
      method: "codex.run.stop",
      destructive: true,
      inputSchema: { runId: identifier }
    },
    {
      name: "todo_codex_task_action",
      title: "处理 Codex 核验结果",
      description: "批准、退回、重新排队或取消任务。批准会先安全合并代码，再完成普通待办。",
      method: "codex.task.action",
      destructive: true,
      inputSchema: {
        listId: identifier,
        todoId: identifier,
        action: z.enum(["approve", "return", "requeue", "cancel"]),
        feedback: z.string().trim().max(8_192).optional()
      }
    },
    {
      name: "todo_codex_review",
      title: "读取 Codex 代码核验",
      description: "读取待核验提交的有界 Git diff 和本地行级批注。",
      method: "codex.review.get",
      readOnly: true,
      inputSchema: { runId: identifier }
    },
    {
      name: "todo_codex_add_review_comment",
      title: "添加代码批注",
      description: "在当前有界 diff 的有效行上添加本地核验批注。",
      method: "codex.review.comment.add",
      inputSchema: {
        runId: identifier,
        filePath: z.string().trim().min(1).max(4_096),
        side: z.enum(["old", "new"]),
        line: z.number().int().positive(),
        body: z.string().trim().min(1).max(4_096)
      }
    },
    {
      name: "todo_codex_remove_review_comment",
      title: "删除代码批注",
      description: "删除当前核验中的一条本地行级批注。",
      method: "codex.review.comment.remove",
      destructive: true,
      inputSchema: { runId: identifier, commentId: identifier }
    }
  ];
}

function createToolResult(value: unknown, text: string) {
  return {
    structuredContent: { data: toStructuredObject(value) },
    content: [{ type: "text" as const, text }]
  };
}

function toStructuredObject(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return { value };
}

async function main(): Promise<void> {
  const server = createTodoPluginServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (process.argv.includes("--stdio")) {
  void main().catch((error: unknown) => {
    const message = error instanceof TodoPluginBridgeError || error instanceof Error
      ? error.message
      : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
