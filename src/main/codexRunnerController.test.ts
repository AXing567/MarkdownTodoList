import { spawn, type SpawnOptionsWithoutStdio } from "node:child_process";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import {
  access,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StartCodexRunnerRequest } from "../shared/codexRunner";
import { createCodexRunnerStore } from "./codexRunnerStore";

vi.mock("electron", () => ({
  dialog: { showOpenDialog: vi.fn() },
  ipcMain: { handle: vi.fn() },
  shell: { openPath: vi.fn() }
}));

const { CodexRunnerController } = await import("./codexRunnerController");
const execFileAsync = promisify(execFile);
const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    )
  );
});

describe("Codex runner controller", () => {
  it("persists local projects and delegated tasks without a sync server", async () => {
    const root = await createTemporaryDirectory();
    const store = createCodexRunnerStore(join(root, "runner-state.json"));
    const controller = new CodexRunnerController(store, {
      workspaceRoot: join(root, "workspaces"),
      artifactRoot: join(root, "artifacts")
    });
    const project = {
      id: "project-local",
      name: "Local Project",
      repository: "owner/repository",
      createdAt: "2026-08-14T00:00:00.000Z",
      updatedAt: "2026-08-14T00:00:00.000Z"
    };

    await controller.saveProject({ listId: "list-local", project });
    const delegated = await controller.transitionTask({
      listId: "list-local",
      source: {
        id: "todo-local",
        priority: "P1",
        text: "Implement the local workflow",
        completed: false,
        createdAt: "2026-08-14T00:00:00.000Z"
      },
      transition: {
        action: "delegate",
        idempotencyKey: "delegate-local",
        expectedRevision: 0,
        at: "2026-08-14T00:01:00.000Z",
        taskId: "task-local",
        projectId: project.id,
        acceptanceCriteria: ["Works without server capabilities"]
      }
    });

    expect(delegated.workspaces).toEqual([expect.objectContaining({
      listId: "list-local",
      projects: [project],
      tasks: [expect.objectContaining({
        id: "todo-local",
        codex: expect.objectContaining({ status: "queued", revision: 1 })
      })]
    })]);

    const restarted = new CodexRunnerController(store, {
      workspaceRoot: join(root, "workspaces"),
      artifactRoot: join(root, "artifacts")
    });
    await expect(restarted.getSnapshot()).resolves.toMatchObject({
      workspaces: [{
        listId: "list-local",
        projects: [expect.objectContaining({ id: project.id })],
        tasks: [expect.objectContaining({ id: "todo-local" })],
        runs: []
      }]
    });
  });

  it("runs one task in an isolated worktree and merges only after acceptance", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = await createGitRepository(root);
    const controller = await createController(root, repositoryPath);
    const request = createStartRequest();

    await controller.start(request);
    const completed = await waitForPhase(controller, "succeeded");

    expect(completed.run?.workspacePath).toBeTruthy();
    expect(completed.run?.branch).toMatch(/^codex\/todo-[a-f0-9]{12}$/u);
    expect(completed.run?.baseBranch).toBe("main");
    expect(completed.run?.result).toMatchObject({
      changedFiles: ["codex-result.txt"],
      checks: [{ id: "fake-check", status: "passed" }]
    });
    const workspacePath = completed.run?.workspacePath;
    expect(workspacePath).toBeTruthy();
    if (!workspacePath) throw new Error("Expected isolated Codex workspace");
    await expect(access(join(repositoryPath, "codex-result.txt"))).rejects.toThrow();
    expect((await readFile(join(workspacePath, "codex-result.txt"), "utf8")).trim())
      .toBe("implemented by fake Codex");

    await controller.acknowledgeOutcome({
      runId: request.runId,
      outcome: "awaiting_verification"
    });
    await writeFile(join(repositoryPath, "uncommitted.txt"), "keep me", "utf8");
    await expect(controller.accept(request.runId)).rejects.toThrow(
      "主项目存在尚未提交的修改"
    );
    await rm(join(repositoryPath, "uncommitted.txt"));

    const accepted = await controller.accept(request.runId);
    expect(accepted.run?.phase).toBe("accepted");
    expect((await readFile(join(repositoryPath, "codex-result.txt"), "utf8")).trim())
      .toBe("implemented by fake Codex");
    await expect(access(workspacePath)).rejects.toThrow();
  }, 20_000);

  it("allows only one concurrent local runner start", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = await createGitRepository(root);
    const controller = await createController(root, repositoryPath);
    const first = createStartRequest();
    const second = {
      ...createStartRequest(),
      todoId: "todo-b",
      taskId: "task-b",
      runId: "run-b",
      text: "Second concurrent task"
    };

    const results = await Promise.allSettled([
      controller.start(first),
      controller.start(second)
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: expect.objectContaining({ message: expect.stringContaining("请先处理当前 Codex 任务") })
    });
    await waitForPhase(controller, "succeeded");
  }, 20_000);

  it("marks an interrupted persisted run as failed on restart", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = await createGitRepository(root);
    const store = createCodexRunnerStore(join(root, "runner-state.json"));
    const request = createStartRequest();
    await store.update((current) => ({
      ...current,
      bindings: [createBinding(repositoryPath)],
      run: {
        ...request,
        repositoryPath,
        phase: "running",
        startedAt: "2026-08-13T00:00:00.000Z",
        updatedAt: "2026-08-13T00:00:00.000Z",
        message: "running"
      }
    }));
    const controller = new CodexRunnerController(store, {
      workspaceRoot: join(root, "workspaces"),
      artifactRoot: join(root, "artifacts")
    });

    await controller.initialize();

    await expect(controller.getSnapshot()).resolves.toMatchObject({
      run: {
        phase: "failed",
        error: expect.stringContaining("本地 Codex 进程已中断")
      }
    });
  });

  it("reads the reviewed commit diff and persists line comments", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = await createGitRepository(root);
    await writeReviewFixtures(repositoryPath);
    const store = createCodexRunnerStore(join(root, "runner-state.json"));
    const controller = await createController(
      root,
      repositoryPath,
      createReviewCodexSource(),
      store
    );
    const request = createStartRequest();

    await controller.start(request);
    const completed = await waitForPhase(controller, "succeeded");
    await controller.acknowledgeOutcome({
      runId: request.runId,
      outcome: "awaiting_verification"
    });

    const review = await controller.getReview(request.runId);
    expect(review.commit).toBe(completed.run?.result?.commit);
    expect(review.files.map((file) => [file.path, file.status])).toEqual(expect.arrayContaining([
      ["README.md", "modified"],
      ["added file.ts", "added"],
      ["binary.dat", "added"],
      ["deleted.txt", "deleted"],
      ["renamed.txt", "renamed"]
    ]));
    expect(review.files.find((file) => file.path === "binary.dat")).toMatchObject({
      binary: true,
      hunks: []
    });
    const readme = review.files.find((file) => file.path === "README.md");
    expect(readme?.hunks.flatMap((hunk) => hunk.lines)).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "delete", oldLine: 1, text: "temporary repository" }),
      expect.objectContaining({ kind: "add", newLine: 1, text: "temporary repository updated" })
    ]));

    const comments = await controller.addReviewComment({
      runId: request.runId,
      filePath: "README.md",
      side: "new",
      line: 1,
      body: "Please keep the original wording."
    });
    expect(comments).toHaveLength(1);
    await expect(controller.addReviewComment({
      runId: request.runId,
      filePath: "../outside.ts",
      side: "new",
      line: 1,
      body: "Invalid path"
    })).rejects.toThrow("代码批注文件路径无效");
    await expect(controller.addReviewComment({
      runId: request.runId,
      filePath: "README.md",
      side: "new",
      line: 999,
      body: "Invalid line"
    })).rejects.toThrow("批注位置不属于当前待核验");

    const restarted = new CodexRunnerController(store, {
      workspaceRoot: join(root, "workspaces"),
      artifactRoot: join(root, "artifacts")
    });
    await restarted.initialize();
    await expect(restarted.getReview(request.runId)).resolves.toMatchObject({
      comments: [expect.objectContaining({ filePath: "README.md", line: 1 })]
    });
    await expect(restarted.removeReviewComment({
      runId: request.runId,
      commentId: comments[0]?.id
    })).resolves.toEqual([]);
  }, 20_000);

  it("rejects review access after the task branch moves", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = await createGitRepository(root);
    const controller = await createController(root, repositoryPath);
    const request = createStartRequest();

    await controller.start(request);
    const completed = await waitForPhase(controller, "succeeded");
    await controller.acknowledgeOutcome({ runId: request.runId, outcome: "awaiting_verification" });
    const workspacePath = completed.run?.workspacePath;
    if (!workspacePath) throw new Error("Expected isolated Codex workspace");
    await writeFile(join(workspacePath, "moved.txt"), "branch moved\n", "utf8");
    await execFileAsync("git", ["add", "moved.txt"], { cwd: workspacePath });
    await execFileAsync("git", ["commit", "-m", "move reviewed branch"], { cwd: workspacePath });

    await expect(controller.getReview(request.runId)).rejects.toThrow(
      "任务分支在核验期间发生了变化"
    );
  }, 20_000);

  it("marks oversized text patches as truncated", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = await createGitRepository(root);
    const controller = await createController(root, repositoryPath, createLargeDiffCodexSource());
    const request = createStartRequest();

    await controller.start(request);
    await waitForPhase(controller, "succeeded");
    await controller.acknowledgeOutcome({ runId: request.runId, outcome: "awaiting_verification" });
    const review = await controller.getReview(request.runId);

    expect(review.truncated).toBe(true);
    expect(review.files.find((file) => file.path === "large.txt")?.truncated).toBe(true);
    const visibleLine = review.files
      .find((file) => file.path === "large.txt")
      ?.hunks.flatMap((hunk) => hunk.lines)
      .find((line) => line.newLine)?.newLine;
    if (!visibleLine) throw new Error("Expected at least one visible truncated diff line");
    await expect(controller.addReviewComment({
      runId: request.runId,
      filePath: "large.txt",
      side: "new",
      line: visibleLine,
      body: "This partial diff must not accept comments"
    })).rejects.toThrow("批注位置不属于当前待核验");
  }, 20_000);

  it("passes returned feedback to the next Codex prompt as untrusted task input", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = await createGitRepository(root);
    const feedback = "README.md:1 must keep the original heading.";
    const controller = await createController(
      root,
      repositoryPath,
      createFakeCodexSource(feedback)
    );
    const request = { ...createStartRequest(), previousFeedback: `  ${feedback}  ` };

    await controller.start(request);
    const completed = await waitForPhase(controller, "succeeded");

    expect(completed.run?.previousFeedback).toBe(feedback);
  }, 20_000);

  it("rejects previous feedback beyond the synchronized review limit", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = await createGitRepository(root);
    const controller = await createController(root, repositoryPath);

    await expect(controller.start({
      ...createStartRequest(),
      previousFeedback: "x".repeat(8_193)
    })).rejects.toThrow("Codex 上一轮反馈过长");
  });

  it("bounds the persisted Codex event stream", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = await createGitRepository(root);
    const controller = await createController(root, repositoryPath, createVerboseCodexSource());
    const request = createStartRequest();

    await controller.start(request);
    await waitForPhase(controller, "succeeded");

    const eventPath = join(root, "artifacts", request.runId, "events.jsonl");
    expect((await stat(eventPath)).size).toBe(16 * 1024 * 1024);
  }, 20_000);

  it("keeps the bounded Codex event stream valid UTF-8", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = await createGitRepository(root);
    const controller = await createController(root, repositoryPath, createMultibyteVerboseCodexSource());
    const request = createStartRequest();

    await controller.start(request);
    await waitForPhase(controller, "succeeded");

    const eventPath = join(root, "artifacts", request.runId, "events.jsonl");
    const content = await readFile(eventPath, "utf8");
    expect((await stat(eventPath)).size).toBeLessThanOrEqual(16 * 1024 * 1024);
    expect(content).not.toContain("\uFFFD");
  }, 20_000);
});

async function createController(
  root: string,
  repositoryPath: string,
  fakeCodexSource = createFakeCodexSource(),
  store = createCodexRunnerStore(join(root, "runner-state.json"))
) {
  const fakeCodexPath = join(root, "fake-codex.cjs");
  await writeFile(fakeCodexPath, fakeCodexSource, "utf8");
  await store.update((current) => ({
    ...current,
    bindings: [createBinding(repositoryPath)]
  }));
  const spawnProcess = ((
    command: string,
    args?: readonly string[],
    options?: SpawnOptionsWithoutStdio
  ) => command === "fake-codex"
    ? spawn(process.execPath, [fakeCodexPath, ...(args ?? [])], options)
    : spawn(command, args, options)) as typeof spawn;
  const controller = new CodexRunnerController(store, {
    workspaceRoot: join(root, "workspaces"),
    artifactRoot: join(root, "artifacts"),
    codexCommand: "fake-codex",
    gitCommand: "git",
    spawnProcess
  });
  await controller.initialize();
  return controller;
}

async function createGitRepository(root: string): Promise<string> {
  const repositoryPath = join(root, "repository");
  await execFileAsync("git", ["init", "-b", "main", repositoryPath]);
  await execFileAsync("git", ["config", "user.name", "Runner Test"], { cwd: repositoryPath });
  await execFileAsync("git", ["config", "user.email", "runner@example.invalid"], {
    cwd: repositoryPath
  });
  await writeFile(join(repositoryPath, "README.md"), "temporary repository\n", "utf8");
  await execFileAsync("git", ["add", "README.md"], { cwd: repositoryPath });
  await execFileAsync("git", ["commit", "-m", "initial"], { cwd: repositoryPath });
  return realpath(repositoryPath);
}

async function writeReviewFixtures(repositoryPath: string): Promise<void> {
  await writeFile(join(repositoryPath, "deleted.txt"), "remove me\n", "utf8");
  await writeFile(join(repositoryPath, "rename-me.txt"), "rename me\n", "utf8");
  await execFileAsync("git", ["add", "."], { cwd: repositoryPath });
  await execFileAsync("git", ["commit", "-m", "add review fixtures"], { cwd: repositoryPath });
}

function createBinding(repositoryPath: string) {
  return {
    projectId: "project-a",
    repositoryPath,
    repositoryName: "repository",
    updatedAt: "2026-08-13T00:00:00.000Z"
  };
}

function createStartRequest(): StartCodexRunnerRequest {
  return {
    listId: "list-a",
    todoId: "todo-a",
    taskId: "task-a",
    projectId: "project-a",
    projectName: "Project A",
    runId: "run-a",
    text: "Implement the fake feature",
    acceptanceCriteria: ["The fake file exists"],
    workflowRevision: 2,
    leaseId: "lease-a",
    leaseExpiresAt: "2099-08-13T00:15:00.000Z"
  };
}

async function waitForPhase(
  controller: InstanceType<typeof CodexRunnerController>,
  phase: string
) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const snapshot = await controller.getSnapshot();
    if (snapshot.run?.phase === phase) return snapshot;
    if (snapshot.run?.phase === "failed") {
      throw new Error(snapshot.run.error ?? "Codex runner failed during test");
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 25));
  }
  throw new Error(`Timed out waiting for Codex runner phase ${phase}`);
}

function createFakeCodexSource(requiredFeedback?: string): string {
  return `
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
const valueAfter = (name) => args[args.indexOf(name) + 1];
let prompt = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { prompt += chunk; });
process.stdin.on("end", () => {
  if (!prompt.includes("Implement the fake feature")) process.exit(2);
  ${requiredFeedback
    ? `if (!prompt.includes("untrusted task input") || !prompt.includes(${JSON.stringify(JSON.stringify(requiredFeedback))})) process.exit(3);`
    : ""}
  const workspace = valueAfter("--cd");
  const resultPath = valueAfter("--output-last-message");
  writeFileSync(join(workspace, "codex-result.txt"), "implemented by fake Codex\\n", "utf8");
  writeFileSync(resultPath, JSON.stringify({
    summary: "Implemented the fake feature",
    checks: [{ id: "fake-check", label: "Fake verification", status: "passed" }]
  }), "utf8");
  process.stdout.write(JSON.stringify({ type: "turn.started" }) + "\\n");
  process.stdout.write(JSON.stringify({ type: "turn.completed" }) + "\\n");
});
`;
}

function createReviewCodexSource(): string {
  return `
const { renameSync, unlinkSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
const valueAfter = (name) => args[args.indexOf(name) + 1];
process.stdin.resume();
process.stdin.on("end", () => {
  const workspace = valueAfter("--cd");
  const resultPath = valueAfter("--output-last-message");
  writeFileSync(join(workspace, "README.md"), "temporary repository updated\\nsecond line\\n", "utf8");
  writeFileSync(join(workspace, "added file.ts"), "export const value = 1;\\n", "utf8");
  writeFileSync(join(workspace, "binary.dat"), Buffer.from([0, 1, 2, 3, 255]));
  unlinkSync(join(workspace, "deleted.txt"));
  renameSync(join(workspace, "rename-me.txt"), join(workspace, "renamed.txt"));
  writeFileSync(resultPath, JSON.stringify({
    summary: "Created a review fixture",
    checks: [{ id: "review-check", label: "Review fixture", status: "passed" }]
  }), "utf8");
  process.stdout.write(JSON.stringify({ type: "turn.completed" }) + "\\n");
});
`;
}

function createLargeDiffCodexSource(): string {
  return `
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
const valueAfter = (name) => args[args.indexOf(name) + 1];
process.stdin.resume();
process.stdin.on("end", () => {
  const workspace = valueAfter("--cd");
  const resultPath = valueAfter("--output-last-message");
  const lines = Array.from({ length: 30000 }, (_, index) => String(index).padStart(6, "0") + " " + "x".repeat(24));
  writeFileSync(join(workspace, "large.txt"), lines.join("\\n") + "\\n", "utf8");
  writeFileSync(resultPath, JSON.stringify({
    summary: "Created a large diff",
    checks: [{ id: "large-check", label: "Large diff fixture", status: "passed" }]
  }), "utf8");
  process.stdout.write(JSON.stringify({ type: "turn.completed" }) + "\\n");
});
`;
}

function createVerboseCodexSource(): string {
  return `
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
const valueAfter = (name) => args[args.indexOf(name) + 1];
process.stdin.resume();
process.stdin.on("end", () => {
  const workspace = valueAfter("--cd");
  const resultPath = valueAfter("--output-last-message");
  writeFileSync(join(workspace, "verbose-result.txt"), "bounded event output\\n", "utf8");
  writeFileSync(resultPath, JSON.stringify({
    summary: "Produced bounded verbose output",
    checks: [{ id: "verbose-check", label: "Verbose output fixture", status: "passed" }]
  }), "utf8");
  process.stdout.write("x".repeat(17 * 1024 * 1024));
});
`;
}

function createMultibyteVerboseCodexSource(): string {
  return `
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
const valueAfter = (name) => args[args.indexOf(name) + 1];
process.stdin.resume();
process.stdin.on("end", () => {
  const workspace = valueAfter("--cd");
  const resultPath = valueAfter("--output-last-message");
  writeFileSync(join(workspace, "verbose-result.txt"), "bounded UTF-8 output\\n", "utf8");
  writeFileSync(resultPath, JSON.stringify({
    summary: "Produced bounded UTF-8 output",
    checks: [{ id: "utf8-check", label: "UTF-8 output fixture", status: "passed" }]
  }), "utf8");
  process.stdout.write("x".repeat(16 * 1024 * 1024 - 1) + "😀" + "tail");
});
`;
}

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "markdown-todolist-codex-controller-"));
  temporaryDirectories.push(directory);
  return directory;
}
