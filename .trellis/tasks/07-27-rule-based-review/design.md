# Rule-based Review Cross-layer Contract

## 1. Scope / Trigger

This contract applies to system-wide deterministic daily reviews. Rule reviews
are independent from list-level AI reviews and must survive local restart,
offline replay, remote restart, mirror recovery, backup, and restore.

Data flow:

```text
TodoApi list/read -> renderer aggregate -> explicit save
  -> local JSON upsert
  OR protocol-7 saveRuleReview operation -> pending queue -> server snapshot
  -> local mirror / server backup -> history UI
```

## 2. Signatures

```ts
type RuleReviewStatistics = {
  completed: number;
  rootCompleted: number;
  childCompleted: number;
  created: number;
  due: number;
  overdue: number;
  open: number;
  onTimeCompleted: number;
  lateCompleted: number;
  legacyCompletedWithoutDate: number;
  completedByPriority: Record<Priority, number>;
};

type RuleReviewRecord = {
  id: string; // rule:daily:YYYY-MM-DD
  kind: "rule";
  date: string;
  content: string;
  statistics: RuleReviewStatistics;
  ruleVersion: 1;
  generatedAt: string;
};

type SaveRuleReviewRequest = Omit<RuleReviewRecord, "id" | "kind">;

TodoApi.listRuleReviews(): Promise<RuleReviewRecord[]>;
TodoApi.saveRuleReview(request: SaveRuleReviewRequest): Promise<RuleReviewRecord[]>;

type SaveRuleReviewOperation = {
  id: string;
  type: "saveRuleReview";
  createdAt: string;
  payload: RuleReviewRecord;
};

type SyncServerSnapshot = {
  version: number;
  lists: TodoListDocument[];
  ruleReviews: RuleReviewRecord[];
};
```

Protocol: `7`. Capability: `features.ruleBasedReviews: true`.

Desktop file: `<base>/data/rule-reviews.json` where base is `process.cwd()` in
development and Electron `userData` when packaged.

```json
{"formatVersion":1,"reviews":[]}
```

## 3. Contracts

- The stable record ID is exactly `rule:daily:${date}`. The date is a valid
  local `YYYY-MM-DD`; UTC conversion must not determine the ID.
- Preview aggregates every document returned from `listTodoLists` plus
  `readTodoList`, using `${listId}:${todoId}` as the uniqueness key.
- Daily completion uses a valid local date derived from `completedAt`.
  Completed legacy todos without a valid completion timestamp are excluded from
  `completed` and counted in `legacyCompletedWithoutDate`.
- `onTimeCompleted` means `dueDate` is absent or `completedAt` local date is not
  later than `dueDate`. `lateCompleted` means it is later.
- `overdue` means incomplete with a valid `dueDate < selectedDate`; `open` means
  currently incomplete. These are current-state metrics labeled accordingly.
- Saving validates and stores the renderer-generated structured record. The
  persistence boundary rebuilds the stable ID and rejects malformed fields.
- Upsert removes the previous record with the same ID, prepends the new record,
  and keeps all other dates. Preview never writes.
- Electron uses one serialized write queue and same-directory temporary-file
  rename. Missing file means an empty store; malformed existing JSON is an
  explicit read error, not silent history loss.
- Remote save requires a confirmed protocol-7 positive capability before the
  operation is queued. A known older server rejects with
  `REMOTE_SERVER_INCOMPATIBLE` and zero new pending operations.
- Legacy remote snapshots/mirrors/backups with no `ruleReviews` normalize to an
  empty collection. Invalid present records reject the containing payload.
- `saveRuleReview` uses the existing optimistic pending queue and durable
  operation receipts. Replaying one operation ID never creates another record.
- Server restore copies `ruleReviews`, increments snapshot version, and clears
  old receipts using the existing restore contract.
- WebSocket remains version notification only; HTTP transports snapshots and
  operations.
- Existing `TodoReviewRecord` Markdown metadata remains list-level AI history.
  A legacy AI record without a future `kind` discriminator remains readable.
- AI API keys never enter rule records, snapshots, mirrors, backups, Markdown,
  or desktop rule-review JSON.

## 4. Validation & Error Matrix

| Case | Expected behavior |
|------|-------------------|
| No lists or todos | Preview all zeroes; save a valid zero record |
| Invalid selected date | Reject before aggregation/save |
| Duplicate todo IDs in different lists | Count both using list-scoped keys |
| Duplicate todo ID inside one list | Count once |
| Completed todo lacks valid `completedAt` | Exclude from daily completion; increment legacy count |
| Child completed on selected day | Count in total, child, and priority bucket |
| Same day saved twice | One record remains with latest content/statistics |
| Desktop store missing | Return `[]` |
| Desktop store malformed | Surface storage error; do not overwrite |
| Snapshot lacks `ruleReviews` | Normalize to `[]` |
| Snapshot contains malformed rule review | Reject snapshot/mirror/backup payload |
| Protocol 6 or false/malformed capability | Reject before queueing operation |
| Network unavailable after capability was confirmed | Queue one operation and expose optimistic history |
| Lost POST response then retry | Receipt acknowledges the same operation once |
| Restore protocol-7 backup | Preserve exact rule review records |

## 5. Good / Base / Bad Cases

- Good: aggregate current documents, preview without side effects, then persist
  one structured system record through the owning TodoApi.
- Base: old AI review Markdown and old server snapshots load with no system
  review history.
- Bad: attach a global review to an arbitrary list, save only rendered text,
  derive IDs from UTC, or queue a field against an unconfirmed old server.

## 6. Tests Required

- `ruleReview.test.ts`: every metric, list-scoped dedupe, local calendar dates,
  legacy completions, deterministic content, empty data, and stable ID.
- `ruleReviewStore.test.ts`: missing/malformed store, upsert, concurrent writes,
  atomic replacement, and validation.
- `syncModel.test.ts`: protocol operation validation/upsert, same-day update,
  recurrence snapshot preservation, and invalid records.
- `remoteTodoApi.test.ts`: protocol 7 success, protocol 6 rejection with zero
  pending, offline queue after confirmed capability, replay, and history read.
- `localMirror.test.ts` and `localMirrorFiles.test.ts`: old/new snapshot
  normalization, checksum round trip, malformed record rejection, and pending
  operation support.
- `store.test.ts`: restart, receipt idempotency/conflict, all backup reasons, and
  restore preservation.
- UI verification: desktop and 390px mobile date selection, zero/normal/legacy
  states, Save to Update transition, history selection, no horizontal overflow,
  and no write caused by preview.

## 7. Wrong vs Correct

Wrong: call list-level `saveReview` with a made-up list ID and prompt.

Correct: use a dedicated system-level `saveRuleReview` API and snapshot
collection while preserving list-level AI review storage unchanged.
