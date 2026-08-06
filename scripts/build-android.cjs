const { spawnSync } = require("node:child_process");
const { resolve } = require("node:path");

function normalizeBuildVariant(value = "debug") {
  const normalized = String(value).trim().toLowerCase();
  if (normalized === "debug") return "Debug";
  if (normalized === "release") return "Release";
  throw new Error(`Unsupported Android build variant '${value}'. Use 'debug' or 'release'.`);
}

function getGradleTask(value) {
  return `assemble${normalizeBuildVariant(value)}`;
}

function runAndroidBuild(value, options = {}) {
  const cwd = resolve(__dirname, "..", "android");
  const task = getGradleTask(value);
  const spawn = options.spawnSync || spawnSync;
  const platform = options.platform || process.platform;
  const environment = options.env || process.env;
  const result =
    platform === "win32"
      ? spawn(
          environment.ComSpec || "cmd.exe",
          ["/d", "/s", "/c", `gradlew.bat ${task} --console=plain`],
          { cwd, stdio: "inherit", env: environment }
        )
      : spawn("./gradlew", [task, "--console=plain"], {
          cwd,
          stdio: "inherit",
          env: environment
        });

  if (result.error) throw result.error;
  return result.status ?? 1;
}

if (require.main === module) {
  try {
    process.exitCode = runAndroidBuild(process.argv[2] || "debug");
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

module.exports = {
  getGradleTask,
  normalizeBuildVariant,
  runAndroidBuild
};
