import type {
  SyncBackupPolicy,
  SyncBackupReason,
  SyncBackupSummary
} from "../../shared/todoTypes";

export type BackupGroup = {
  reason: SyncBackupReason;
  label: string;
  shortLabel: string;
  items: SyncBackupSummary[];
  visibleItems: SyncBackupSummary[];
  limit: number | null;
  isExpanded: boolean;
};

type BackupReasonMeta = {
  label: string;
  shortLabel: string;
  defaultVisible: number;
  policyKey: keyof Omit<SyncBackupPolicy, "total">;
};

export const BACKUP_REASON_ORDER: SyncBackupReason[] = [
  "daily",
  "pre-write",
  "pre-restore"
];

const backupReasonMeta: Record<SyncBackupReason, BackupReasonMeta> = {
  daily: {
    label: "每日备份",
    shortLabel: "每日",
    defaultVisible: 4,
    policyKey: "daily"
  },
  "pre-write": {
    label: "写入前备份",
    shortLabel: "写入前",
    defaultVisible: 4,
    policyKey: "preWrite"
  },
  "pre-restore": {
    label: "恢复前备份",
    shortLabel: "恢复前",
    defaultVisible: 2,
    policyKey: "preRestore"
  }
};

export function createBackupGroups(
  backups: SyncBackupSummary[],
  policy: SyncBackupPolicy | null,
  expandedReasons: ReadonlySet<SyncBackupReason>
): BackupGroup[] {
  return BACKUP_REASON_ORDER.map((reason) => {
    const meta = backupReasonMeta[reason];
    const items = backups.filter((backup) => backup.reason === reason);
    const isExpanded = expandedReasons.has(reason);
    return {
      reason,
      label: meta.label,
      shortLabel: meta.shortLabel,
      items,
      visibleItems: isExpanded ? items : items.slice(0, meta.defaultVisible),
      limit: policy?.[meta.policyKey] ?? null,
      isExpanded
    };
  });
}
