const { build } = require("esbuild");
const { cp, mkdir, readFile, rm, writeFile } = require("node:fs/promises");
const { homedir } = require("node:os");
const { dirname, join, resolve } = require("node:path");

const root = resolve(__dirname, "..");
const pluginRoot = join(root, "plugins", "markdown-todolist");
const personalPluginsRoot = resolve(homedir(), "plugins");
const personalPluginRoot = resolve(personalPluginsRoot, "markdown-todolist");

async function main() {
  await Promise.all([
    mkdir(join(pluginRoot, "mcp"), { recursive: true }),
    mkdir(join(pluginRoot, "ui"), { recursive: true }),
    mkdir(join(pluginRoot, "assets"), { recursive: true })
  ]);

  await build({
    entryPoints: [join(root, "src", "plugin", "server.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    outfile: join(pluginRoot, "mcp", "server.mjs"),
    minify: true,
    sourcemap: false,
    legalComments: "none"
  });

  const ui = await build({
    entryPoints: [join(root, "src", "plugin", "ui", "index.tsx")],
    bundle: true,
    platform: "browser",
    format: "iife",
    target: ["chrome120"],
    outdir: join(root, ".plugin-build"),
    write: false,
    minify: true,
    sourcemap: false,
    legalComments: "none"
  });
  const javascript = ui.outputFiles.find((file) => file.path.endsWith(".js"));
  const css = ui.outputFiles.find((file) => file.path.endsWith(".css"));
  if (!javascript || !css) throw new Error("Codex plugin UI bundle is incomplete.");
  const html = [
    "<!doctype html>",
    '<html lang="zh-CN">',
    '<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>',
    css.text,
    "</style></head>",
    '<body><div id="root"></div><script>',
    javascript.text,
    "</script></body></html>"
  ].join("");
  await writeFile(join(pluginRoot, "ui", "dashboard.html"), html, "utf8");
  await cp(join(root, "build", "icon.png"), join(pluginRoot, "assets", "icon.png"));

  if (dirname(personalPluginRoot) !== personalPluginsRoot) {
    throw new Error("Refusing to replace a personal plugin outside the configured plugin directory.");
  }
  await rm(personalPluginRoot, { recursive: true, force: true });
  await mkdir(personalPluginsRoot, { recursive: true });
  await cp(pluginRoot, personalPluginRoot, { recursive: true, force: true });
  const manifest = JSON.parse(await readFile(join(personalPluginRoot, ".codex-plugin", "plugin.json"), "utf8"));
  process.stdout.write(
    `Built ${manifest.name}@${manifest.version} and synced it to ${personalPluginRoot}\n`
  );
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
