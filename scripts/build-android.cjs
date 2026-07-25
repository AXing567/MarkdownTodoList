const { spawnSync } = require("node:child_process");
const { resolve } = require("node:path");

const cwd = resolve(__dirname, "..", "android");
const result =
  process.platform === "win32"
    ? spawnSync(
        process.env.ComSpec || "cmd.exe",
        ["/d", "/s", "/c", "gradlew.bat assembleDebug --console=plain"],
        { cwd, stdio: "inherit" }
      )
    : spawnSync("./gradlew", ["assembleDebug", "--console=plain"], {
        cwd,
        stdio: "inherit"
      });

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
