import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCodexRunnerStore,
  createDefaultCodexRunnerState,
  normalizeCodexRunnerState
} from "./codexRunnerStore";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  );
});

describe("Codex runner store", () => {
  it("uses fresh defaults for missing or malformed local state", async () => {
    const directory = await createTemporaryDirectory();
    const missingStore = createCodexRunnerStore(join(directory, "missing.json"));

    await expect(missingStore.read()).resolves.toEqual(createDefaultCodexRunnerState());

    const malformedPath = join(directory, "malformed.json");
    await writeFile(malformedPath, "{broken", "utf8");
    const malformedStore = createCodexRunnerStore(malformedPath);
    await expect(malformedStore.read()).resolves.toEqual(createDefaultCodexRunnerState());
    await expect(readFile(malformedPath, "utf8")).resolves.toBe("{broken");
  });

  it("keeps the first project binding when local state contains duplicates", () => {
    const normalized = normalizeCodexRunnerState({
      version: 1,
      bindings: [
        createBinding("project-a", "C:\\repo-a", "Repo A"),
        createBinding("project-a", "C:\\repo-b", "Repo B")
      ],
      run: null
    });

    expect(normalized?.bindings).toEqual([
      createBinding("project-a", "C:\\repo-a", "Repo A")
    ]);
    expect(normalized).toMatchObject({ version: 2, workspaces: [] });
  });

  it("migrates a version-one current run while starting with empty local workspaces", () => {
    const current = createRunnerState({ phase: "returned" });
    const legacy = {
      version: 1,
      bindings: current.bindings,
      run: current.run
    };

    expect(normalizeCodexRunnerState(legacy)).toMatchObject({
      version: 2,
      workspaces: [],
      run: expect.objectContaining({ runId: "run-a", phase: "returned" })
    });
  });

  it("strictly validates list-scoped local projects and delegated tasks", () => {
    const workspace = createLocalWorkspace();
    expect(normalizeCodexRunnerState({
      ...createDefaultCodexRunnerState(),
      workspaces: [workspace]
    })).toMatchObject({
      workspaces: [{
        listId: "list-a",
        projects: [expect.objectContaining({ id: "project-a" })],
        tasks: [expect.objectContaining({ id: "todo-a" })],
        runs: []
      }]
    });
    expect(normalizeCodexRunnerState({
      ...createDefaultCodexRunnerState(),
      workspaces: [{
        ...workspace,
        projects: [{ ...workspace.projects[0], id: "another-project" }]
      }]
    })).toBeNull();
  });

  it("serializes concurrent updates and persists an atomic final state", async () => {
    const directory = await createTemporaryDirectory();
    const filePath = join(directory, "codex-runner.json");
    const store = createCodexRunnerStore(filePath);

    await Promise.all([
      store.update((current) => ({
        ...current,
        bindings: [...current.bindings, createBinding("project-a", "C:\\repo-a", "Repo A")]
      })),
      store.update((current) => ({
        ...current,
        bindings: [...current.bindings, createBinding("project-b", "C:\\repo-b", "Repo B")]
      }))
    ]);

    await expect(store.read()).resolves.toMatchObject({
      bindings: [
        expect.objectContaining({ projectId: "project-a" }),
        expect.objectContaining({ projectId: "project-b" })
      ]
    });
    expect((await readdir(directory)).some((name) => name.endsWith(".tmp"))).toBe(false);
    expect(normalizeCodexRunnerState(JSON.parse(await readFile(filePath, "utf8")))).not.toBeNull();
  });

  it("returns clones and rejects invalid updater output", async () => {
    const directory = await createTemporaryDirectory();
    const store = createCodexRunnerStore(join(directory, "codex-runner.json"));
    const first = await store.update((current) => ({
      ...current,
      bindings: [createBinding("project-a", "C:\\repo-a", "Repo A")]
    }));
    const firstBinding = first.bindings[0];
    expect(firstBinding).toBeDefined();
    if (!firstBinding) throw new Error("Expected persisted project binding");
    firstBinding.projectId = "mutated";

    await expect(store.read()).resolves.toMatchObject({
      bindings: [expect.objectContaining({ projectId: "project-a" })]
    });
    await expect(store.update(() => ({
      version: 2,
      bindings: [{ ...createBinding("project-b", "", "Repo B"), repositoryPath: "" }],
      workspaces: [],
      run: null
    }))).rejects.toThrow("INVALID_CODEX_RUNNER_STATE");
  });

  it("round-trips previous feedback and validated review comments", () => {
    const normalized = normalizeCodexRunnerState(createRunnerState({
      previousFeedback: "Fix the review notes",
      reviewComments: [{
        id: "comment-a",
        filePath: "src\\feature.ts",
        side: "new",
        line: 42,
        body: "Handle the empty case",
        createdAt: "2026-08-13T00:02:00.000Z"
      }]
    }));

    expect(normalized?.run).toMatchObject({
      previousFeedback: "Fix the review notes",
      reviewComments: [{ filePath: "src/feature.ts", side: "new", line: 42 }]
    });
  });

  it.each([
    { reviewComments: [{ ...createReviewComment(), filePath: "../outside.ts" }] },
    { reviewComments: [{ ...createReviewComment(), filePath: "C:\\outside.ts" }] },
    { reviewComments: [{ ...createReviewComment(), side: "both" }] },
    { reviewComments: [{ ...createReviewComment(), line: 0 }] },
    { reviewComments: [{ ...createReviewComment(), body: "" }] },
    { reviewComments: Array.from({ length: 501 }, (_, index) => ({
      ...createReviewComment(),
      id: `comment-${index}`
    })) }
  ])("rejects malformed review comment state %#", (changes) => {
    expect(normalizeCodexRunnerState(createRunnerState(changes))).toBeNull();
  });

  it("rejects previous feedback beyond the synchronized review limit", () => {
    expect(normalizeCodexRunnerState(createRunnerState({
      previousFeedback: "x".repeat(8_193)
    }))).toBeNull();
  });
});

function createBinding(projectId: string, repositoryPath: string, repositoryName: string) {
  return {
    projectId,
    repositoryPath,
    repositoryName,
    updatedAt: "2026-08-13T00:00:00.000Z"
  };
}

function createReviewComment() {
  return {
    id: "comment-a",
    filePath: "src/feature.ts",
    side: "new",
    line: 1,
    body: "Review this line",
    createdAt: "2026-08-13T00:02:00.000Z"
  };
}

function createLocalWorkspace() {
  return {
    listId: "list-a",
    projects: [{
      id: "project-a",
      name: "Project A",
      createdAt: "2026-08-14T00:00:00.000Z",
      updatedAt: "2026-08-14T00:00:00.000Z"
    }],
    tasks: [{
      id: "todo-a",
      priority: "P1",
      text: "Local task",
      completed: false,
      codex: {
        taskId: "task-a",
        projectId: "project-a",
        status: "queued",
        revision: 1,
        lastTransitionId: "delegate-a",
        acceptanceCriteria: ["Works locally"],
        updatedAt: "2026-08-14T00:01:00.000Z"
      }
    }],
    runs: []
  };
}

function createRunnerState(runChanges: Record<string, unknown>) {
  return {
    version: 2,
    bindings: [createBinding("project-a", "C:\\repo-a", "Repo A")],
    workspaces: [],
    run: {
      listId: "list-a",
      todoId: "todo-a",
      taskId: "task-a",
      projectId: "project-a",
      projectName: "Project A",
      runId: "run-a",
      text: "Implement the feature",
      acceptanceCriteria: ["It works"],
      workflowRevision: 2,
      leaseId: "lease-a",
      leaseExpiresAt: "2099-08-13T00:15:00.000Z",
      phase: "awaiting_verification",
      repositoryPath: "C:\\repo-a",
      startedAt: "2026-08-13T00:00:00.000Z",
      updatedAt: "2026-08-13T00:01:00.000Z",
      message: "Ready for review",
      ...runChanges
    }
  };
}

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "markdown-todolist-codex-store-"));
  temporaryDirectories.push(directory);
  return directory;
}
