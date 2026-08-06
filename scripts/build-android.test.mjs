import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { getGradleTask, normalizeBuildVariant, runAndroidBuild } = require("./build-android.cjs");

describe("Android Gradle launcher", () => {
  it("normalizes the supported build variants", () => {
    expect(normalizeBuildVariant()).toBe("Debug");
    expect(normalizeBuildVariant("DEBUG")).toBe("Debug");
    expect(normalizeBuildVariant("release")).toBe("Release");
    expect(getGradleTask("release")).toBe("assembleRelease");
  });

  it("rejects unknown variants before spawning Gradle", () => {
    expect(() => normalizeBuildVariant("profile")).toThrow("Unsupported Android build variant");
  });

  it("uses the release task on Windows without logging signing secrets", () => {
    const spawnSync = vi.fn(() => ({ status: 0 }));
    const env = {
      ComSpec: "cmd.exe",
      MARKDOWN_TODOLIST_ANDROID_STORE_PASSWORD: "private-value"
    };

    expect(runAndroidBuild("release", { env, platform: "win32", spawnSync })).toBe(0);
    expect(spawnSync).toHaveBeenCalledWith(
      "cmd.exe",
      ["/d", "/s", "/c", "gradlew.bat assembleRelease --console=plain"],
      expect.objectContaining({ env, stdio: "inherit" })
    );
    expect(JSON.stringify(spawnSync.mock.calls[0]?.[1])).not.toContain("private-value");
  });
});
