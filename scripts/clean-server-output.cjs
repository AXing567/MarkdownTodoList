const { rmSync } = require("node:fs");
const { resolve } = require("node:path");

rmSync(resolve(__dirname, "..", "out", "server"), {
  recursive: true,
  force: true
});
