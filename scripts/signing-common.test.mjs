import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { describe, expect, it } from "vitest";

const projectRoot = path.resolve(import.meta.dirname, "..");
const commonScript = path.join(projectRoot, "scripts", "signing-common.ps1");

function resolveVault(vaultPath) {
  return spawnSync(
    "pwsh.exe",
    [
      "-NoProfile",
      "-Command",
      `. '${commonScript.replaceAll("'", "''")}'; Get-SigningVaultPath`
    ],
    {
      cwd: projectRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        MARKDOWN_TODOLIST_SIGNING_VAULT: vaultPath
      }
    }
  );
}

describe("signing vault path", () => {
  it("accepts a vault outside the repository", () => {
    const vaultPath = path.join(tmpdir(), "markdown-todolist-signing-test");
    const result = resolveVault(vaultPath);

    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(path.resolve(vaultPath));
  });

  it("rejects a vault inside the repository", () => {
    const result = resolveVault(path.join(projectRoot, ".private-signing"));

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Signing vault must be outside the project repository");
  });
});
