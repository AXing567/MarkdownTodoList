const { execFileSync } = require("node:child_process");
const { join } = require("node:path");

module.exports = async function applyWindowsIcon(context) {
  if (context.electronPlatformName !== "win32") return;

  const projectDir = context.packager.projectDir;
  const executablePath = join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.exe`
  );
  const iconPath = join(projectDir, "build", "icon.ico");
  const rceditPath = join(
    projectDir,
    "node_modules",
    "electron-winstaller",
    "vendor",
    "rcedit.exe"
  );

  execFileSync(rceditPath, [executablePath, "--set-icon", iconPath], {
    stdio: "inherit"
  });
};
