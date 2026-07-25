import { describe, expect, it } from "vitest";
import type { SyncBackupReason, SyncBackupSummary } from "../../shared/todoTypes";
import { createBackupGroups } from "./backupView";

describe("createBackupGroups", () => {
  it("shows at most ten grouped backups by default", () => {
    const backups = [
      ...createBackups("daily", 8),
      ...createBackups("pre-write", 8),
      ...createBackups("pre-restore", 5)
    ];

    const groups = createBackupGroups(
      backups,
      { daily: 14, preWrite: 10, preRestore: 3, total: 27 },
      new Set()
    );

    expect(groups.map((group) => group.visibleItems.length)).toEqual([4, 4, 2]);
    expect(groups.map((group) => group.limit)).toEqual([14, 10, 3]);
  });

  it("expands only the selected backup reason", () => {
    const groups = createBackupGroups(
      [...createBackups("daily", 6), ...createBackups("pre-write", 6)],
      null,
      new Set<SyncBackupReason>(["pre-write"])
    );

    expect(groups[0]?.visibleItems).toHaveLength(4);
    expect(groups[1]?.visibleItems).toHaveLength(6);
    expect(groups[2]?.visibleItems).toHaveLength(0);
    expect(groups.every((group) => group.limit === null)).toBe(true);
  });
});

function createBackups(reason: SyncBackupReason, count: number): SyncBackupSummary[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${reason}-${index}`,
    createdAt: new Date(Date.UTC(2026, 6, 16, 8, 0, count - index)).toISOString(),
    reason,
    snapshotVersion: count - index,
    size: 1024
  }));
}
