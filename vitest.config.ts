import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [
      "node_modules/**",
      "out/**",
      "release/**",
      "dist/**",
      ".claude/worktrees/**",
      ".codex/worktrees/**",
      ".trellis/worktrees/**"
    ]
  }
});
