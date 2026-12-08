#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod/v4";
import type {
  CodexRunEvidenceInput,
  CodexTaskTransition
} from "../shared/todoTypes.js";
import {
  assertWorkspaceAllowed,
  readTodoWorkflowClientConfig,
  type ScopedCodexTask,
  TodoWorkflowClient,
  TodoWorkflowClientError
} from "./todoWorkflowClient.js";

const config = readTodoWorkflowClientConfig();
assertWorkspaceAllowed(config.workspacePath);
const client = new TodoWorkflowClient(config);
const server = new McpServer({
  name: "markdown-todolist-codex-workflow",
  version: "1.0.0"
});

const requestIdSchema = z.string().min(1).max(120).describe(
  "Stable idempotency key. Reuse the same value when retrying the same action."
);
const taskReferenceSchema = {
  requestId: requestIdSchema,
  listId: z.string().min(1).max(160),
  todoId: z.string().min(1).max(160),
  expectedRevision: z.number().int().min(1),
  runId: z.string().min(1).max(160),
  leaseId: z.string().min(1).max(160)
};

server.registerTool(
  "todo_codex_list_tasks",
  {
    description:
      "List only Codex-authorized tasks for the configured project. Ordinary todos are never returned."
  },
  async () => toolResult(async () => ({ tasks: (await client.listTasks()).map(toPublicTask) }))
);

server.registerTool(
  "todo_codex_get_task",
  {
    description: "Read one already-authorized Codex task and its bounded execution evidence.",
    inputSchema: {
      listId: z.string().min(1).max(160),
      todoId: z.string().min(1).max(160)
    }
  },
  async ({ listId, todoId }) =>
    toolResult(async () => ({ task: toPublicTask(await client.getTask(listId, todoId)) }))
);

server.registerTool(
  "todo_codex_claim_next",
  {
    description:
      "Atomically claim exactly one queued task for this project. Call once per workflow run and stop when no task is returned.",
    inputSchema: { requestId: requestIdSchema }
  },
  async ({ requestId }) =>
    toolResult(async () => {
      const task = await client.claimNext(requestId);
      return { task: task ? toPublicTask(task) : null };
    })
);

server.registerTool(
  "todo_codex_start",
  {
    description: "Mark a claimed task as in progress before editing project files.",
    inputSchema: taskReferenceSchema
  },
  async (input) => transitionTool({ ...input, action: "start" })
);

server.registerTool(
  "todo_codex_renew_lease",
  {
    description:
      "Renew the active claim lease while work is still progressing. The configured lease duration is capped at 30 minutes.",
    inputSchema: taskReferenceSchema
  },
  async (input) => {
    const at = new Date();
    return transitionTool({
      ...input,
      action: "renew_lease",
      leaseExpiresAt: new Date(
        at.getTime() + config.leaseMinutes * 60_000
      ).toISOString(),
      at: at.toISOString()
    });
  }
);

server.registerTool(
  "todo_codex_begin_self_check",
  {
    description: "Move an in-progress task to self-checking before running verification.",
    inputSchema: taskReferenceSchema
  },
  async (input) => transitionTool({ ...input, action: "begin_self_check" })
);

const checkSchema = z.object({
  id: z.string().min(1).max(160),
  label: z.string().min(1).max(200),
  status: z.enum(["passed", "failed", "skipped"]),
  command: z.string().min(1).max(1024).optional(),
  summary: z.string().min(1).max(8192).optional()
});

server.registerTool(
  "todo_codex_submit_for_verification",
  {
    description:
      "Submit bounded self-check evidence for human verification. This never completes the todo automatically.",
    inputSchema: {
      ...taskReferenceSchema,
      summary: z.string().min(1).max(16_384),
      branch: z.string().min(1).max(1024).optional(),
      commit: z.string().min(1).max(160).optional(),
      changedFiles: z.array(z.string().min(1).max(1024)).max(200).optional(),
      checks: z.array(checkSchema).max(50).optional()
    }
  },
  async ({
    requestId,
    listId,
    todoId,
    expectedRevision,
    runId,
    leaseId,
    summary,
    branch,
    commit,
    changedFiles,
    checks
  }) => {
    const evidence: CodexRunEvidenceInput = { summary };
    if (branch) evidence.branch = branch;
    if (commit) evidence.commit = commit;
    if (changedFiles) evidence.changedFiles = changedFiles;
    if (checks) {
      evidence.checks = checks.map((check) => ({
        id: check.id,
        label: check.label,
        status: check.status,
        ...(check.command ? { command: check.command } : {}),
        ...(check.summary ? { summary: check.summary } : {})
      }));
    }
    return transitionTool({
      action: "submit_for_verification",
      requestId,
      listId,
      todoId,
      expectedRevision,
      runId,
      leaseId,
      evidence
    });
  }
);

server.registerTool(
  "todo_codex_block",
  {
    description:
      "Stop work and report a concrete blocker when the task cannot be completed safely.",
    inputSchema: {
      ...taskReferenceSchema,
      reason: z.string().min(1).max(8192)
    }
  },
  async ({ reason, ...input }) =>
    transitionTool({ ...input, action: "block", reason })
);

type ToolTransitionInput = {
  requestId: string;
  listId: string;
  todoId: string;
  expectedRevision: number;
  action: "start" | "renew_lease" | "begin_self_check" | "submit_for_verification" | "block";
  runId: string;
  leaseId: string;
  at?: string;
  leaseExpiresAt?: string;
  evidence?: CodexRunEvidenceInput;
  reason?: string;
};

async function transitionTool(input: ToolTransitionInput) {
  return toolResult(async () => {
    const common = {
      idempotencyKey: input.requestId,
      expectedRevision: input.expectedRevision,
      at: input.at ?? new Date().toISOString(),
      runId: input.runId,
      leaseId: input.leaseId
    };
    let transition: CodexTaskTransition;
    if (input.action === "renew_lease") {
      transition = {
        ...common,
        action: input.action,
        leaseExpiresAt: input.leaseExpiresAt ?? new Date(Date.now() + 15 * 60_000).toISOString()
      };
    } else if (input.action === "submit_for_verification") {
      if (!input.evidence) throw new TodoWorkflowClientError("INVALID_EVIDENCE", "Evidence is required.");
      transition = { ...common, action: input.action, evidence: input.evidence };
    } else if (input.action === "block") {
      if (!input.reason) throw new TodoWorkflowClientError("INVALID_BLOCKER", "A blocker is required.");
      transition = { ...common, action: input.action, reason: input.reason };
    } else {
      transition = { ...common, action: input.action };
    }
    const task = await client.transition(input.listId, input.todoId, transition);
    return { task: toPublicTask(task) };
  });
}

async function toolResult(operation: () => Promise<unknown>) {
  try {
    const value = await operation();
    return {
      content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }]
    };
  } catch (error) {
    const payload = {
      code: error instanceof TodoWorkflowClientError ? error.code : "INTERNAL_ERROR",
      message: error instanceof Error ? error.message : "TodoList MCP operation failed."
    };
    return {
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify(payload) }]
    };
  }
}

function toPublicTask(task: ScopedCodexTask) {
  return {
    listId: task.listId,
    listName: task.listName,
    todoId: task.todo.id,
    text: task.todo.text,
    priority: task.todo.priority,
    completed: task.todo.completed,
    workflow: task.todo.codex,
    project: task.project,
    runs: task.runs
  };
}

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Markdown TodoList Codex MCP server running on stdio");
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "TodoList MCP server failed to start.");
  process.exitCode = 1;
});
