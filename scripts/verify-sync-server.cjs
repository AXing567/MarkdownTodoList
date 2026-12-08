const { spawn } = require("node:child_process");
const { mkdtemp, readFile, rm } = require("node:fs/promises");
const { createServer } = require("node:net");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");

const accessKey = "isolated-sync-verification-key";
const serverEntry = resolve(__dirname, "..", "out", "server", "server", "index.js");

async function main() {
  const directory = await mkdtemp(join(tmpdir(), "markdown-todolist-sync-"));
  const dataPath = join(directory, "sync-server.json");
  const port = await findFreePort();
  let server = null;
  try {
    server = await startServer(port, dataPath);
    const operations = createOperations();
    await postOperations(port, operations);
    await stopServer(server);

    server = await startServer(port, dataPath);
    const replay = await postOperations(port, operations);
    assert(replay.acceptedOperationIds.length === operations.length, "Replay was not acknowledged");
    const snapshot = await getJson(port, "/api/snapshot");
    const capabilities = await getJson(port, "/api/capabilities");
    assert(snapshot.lists.length === 1, "Expected one synthetic list after replay");
    assert(snapshot.lists[0].todos.length === 1, "Response-loss replay created a duplicate todo");
    assert(snapshot.ruleReviews.length === 1, "Response-loss replay duplicated the rule review");
    assert(capabilities.protocolVersion === 10, "Expected sync protocol 10");
    assert(capabilities.features.ruleBasedReviews === true, "Rule reviews were not advertised");
    assert(capabilities.features.listRename === true, "List rename was not advertised");
    assert(
      capabilities.features.automaticRecurrenceDeadlines === true,
      "Automatic recurrence deadlines were not advertised"
    );
    assert(
      capabilities.features.codexTaskWorkflow === true,
      "Codex task workflow was not advertised"
    );
    assert(snapshot.lists[0].name === "Renamed verification", "List rename was not persisted");
    assert(snapshot.lists[0].codexProjects.length === 1, "Codex project was not persisted");
    assert(
      snapshot.lists[0].todos[0].codex.status === "queued",
      "Codex delegation was not persisted"
    );

    const conflict = structuredClone(operations[1]);
    conflict.payload.text = "Conflicting payload";
    const conflictResponse = await fetch(`http://127.0.0.1:${port}/api/operations`, {
      method: "POST",
      headers: createHeaders(),
      body: JSON.stringify({ operations: [conflict] })
    });
    assert(conflictResponse.status === 409, "Conflicting operation ID did not return HTTP 409");

    const storeFile = JSON.parse(await readFile(dataPath, "utf8"));
    assert(storeFile.operationReceipts.length === operations.length, "Receipts were not persisted");
    process.stdout.write(
      "Isolated sync verification passed: restart replay kept one todo, one review, and one Codex delegation.\n"
    );
  } finally {
    if (server) await stopServer(server);
    await rm(directory, { recursive: true, force: true });
  }
}

function createOperations() {
  const createdAt = "2026-07-21T05:00:00.000Z";
  return [
    {
      id: "verify-op-create-list",
      type: "createList",
      createdAt,
      payload: { listId: "verify-list", name: "Verification" }
    },
    {
      id: "verify-op-add-todo",
      type: "addTodo",
      createdAt,
      payload: {
        listId: "verify-list",
        todoId: "verify-todo",
        priority: "P0",
        text: "Synthetic response-loss check",
        createdAt
      }
    },
    {
      id: "verify-op-rename-list",
      type: "renameList",
      createdAt,
      payload: { listId: "verify-list", name: "Renamed verification" }
    },
    {
      id: "verify-op-save-rule-review",
      type: "saveRuleReview",
      createdAt,
      payload: {
        id: "rule:daily:2026-07-21",
        kind: "rule",
        date: "2026-07-21",
        content: "Synthetic rule review",
        statistics: {
          completed: 1,
          rootCompleted: 1,
          childCompleted: 0,
          created: 1,
          due: 0,
          overdue: 0,
          open: 0,
          onTimeCompleted: 1,
          lateCompleted: 0,
          legacyCompletedWithoutDate: 0,
          completedByPriority: { P0: 1, P1: 0, P2: 0 }
        },
        ruleVersion: 1,
        generatedAt: createdAt
      }
    },
    {
      id: "verify-op-save-codex-project",
      type: "saveCodexProject",
      createdAt,
      payload: {
        listId: "verify-list",
        project: {
          id: "verify-project",
          name: "Verification project",
          repository: "example/verification",
          createdAt,
          updatedAt: createdAt
        }
      }
    },
    {
      id: "verify-op-delegate-codex-task",
      type: "transitionCodexTask",
      createdAt,
      payload: {
        listId: "verify-list",
        todoId: "verify-todo",
        transition: {
          action: "delegate",
          idempotencyKey: "verify-op-delegate-codex-task",
          expectedRevision: 0,
          at: createdAt,
          taskId: "verify-task",
          projectId: "verify-project",
          acceptanceCriteria: ["Synthetic verification passes"]
        }
      }
    }
  ];
}

async function postOperations(port, operations) {
  const response = await fetch(`http://127.0.0.1:${port}/api/operations`, {
    method: "POST",
    headers: createHeaders(),
    body: JSON.stringify({ operations })
  });
  assert(response.ok, `Operation request failed with HTTP ${response.status}`);
  return response.json();
}

async function getJson(port, path) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    headers: createHeaders()
  });
  assert(response.ok, `${path} failed with HTTP ${response.status}`);
  return response.json();
}

function createHeaders() {
  return {
    authorization: `Bearer ${accessKey}`,
    "content-type": "application/json"
  };
}

async function startServer(port, dataPath) {
  const output = [];
  const child = spawn(process.execPath, [serverEntry], {
    env: {
      ...process.env,
      TODO_ACCESS_KEY: accessKey,
      TODO_HOST: "127.0.0.1",
      TODO_PORT: String(port),
      TODO_DATA_PATH: dataPath,
      TODO_STATIC_DIR: ""
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", (chunk) => output.push(String(chunk)));
  child.stderr.on("data", (chunk) => output.push(String(chunk)));
  child.once("exit", (code) => {
    if (code && code !== 0) output.push(`Server exited with code ${code}`);
  });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode !== null) throw new Error(output.join("\n") || "Server exited during startup");
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) return child;
    } catch (error) {
      if (attempt === 49) output.push(String(error));
    }
    await delay(100);
  }
  await stopServer(child);
  throw new Error(`Server did not become healthy:\n${output.join("\n")}`);
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  child.kill();
  await Promise.race([
    new Promise((resolveExit) => child.once("exit", resolveExit)),
    delay(3_000).then(() => child.kill("SIGKILL"))
  ]);
}

async function findFreePort() {
  const server = createServer();
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise((resolveClose) => server.close(resolveClose));
  assert(port > 0, "Could not allocate an isolated port");
  return port;
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
