/**
 * The board's due-soon window and its triggers (change task-board, WP11;
 * design D10.2, D10.3, L4, L5, Limits 3; spec board-reminders).
 *
 * {@link boardDueSoonDays} and {@link boardTriggerDailyCap} read the two
 * shared settings the today brief and the trigger step use, their
 * defaults when unset or unreadable.
 *
 * {@link raiseDueTriggers} offers `createTriggers` a `board_due` trigger
 * for each projected item whose own page the view's rule admits (the
 * board's `vault` audience: a shared pledge, a shared obligation
 * occurrence, a milestone of a shared topic that is itself shared; never
 * a card, L4, and never a private item, L5) that is overdue or due within
 * `board.due_soon_days`:
 *
 *  1. **Refusals first.** Inside a caller's scope below local reach
 *     `local-only`, and on a machine with no store or without the private
 *     partition `needs-private`, before anything is read (L2, L3).
 *  2. **One trigger per item and due date.** The cooldown key is
 *     `board_due:<identity>@<due>`; a candidate whose key exists in any
 *     status (open, snoozed, acted, dismissed, expired) is dropped, since
 *     `createTriggers` alone lets an acted or expired key fire again.
 *  3. **The daily cap.** At most `board.trigger_daily_cap` triggers of the
 *     kind are created in one UTC day: the ones created today count, and
 *     the rest is offered oldest due first. When any trigger page cannot
 *     be read, nothing is raised in that run (an unread page may hold an
 *     acted key or one of today's), and the answer counts those pages.
 *  4. **The item's own fields only.** The reason and the snippets hold
 *     the item's identity, title, due date and project, never a placement,
 *     a claim, a note or a condition of the board. Urgency: `high` when
 *     overdue, `medium` due within a day, `low` otherwise.
 *
 * Its only caller is the board's dream step (`dream-step.ts`, WP12), which
 * runs it inside a live pass under this device's pass lock
 * (`withDreamPassLock`: held by `dream()` around the pass where the owner
 * gate hands it the store, taken by the step itself where the gate hands
 * none), on one device only (the dream owner's; on a brain with no owner
 * the view writer's), so two runs never overlap and the count of today's
 * triggers read before `createTriggers` stands (review of WP11, ruling 2).
 */

import {
  createTriggers,
  readTriggers,
  type CreateTriggersResult,
} from "../commitments/triggers/store.ts";
import type { InsightCandidate, TriggerUrgency } from "../commitments/triggers/types.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import type { StoreHandle } from "../store/store-open.ts";
import {
  SETTING_BOARD_DUE_SOON_DAYS,
  SETTING_BOARD_QUIET_DAYS,
  SETTING_BOARD_TRIGGER_DAILY_CAP,
} from "../store/constants.ts";
import { BOARD_SETTINGS } from "../paths/index.ts";
import { COLUMN_DONE, REFUSAL_LOCAL_ONLY, REFUSAL_NEEDS_PRIVATE } from "./constants.ts";
import { buildBoard, type BoardItem } from "./projection.ts";
import {
  boardConfigPath,
  boardHeld,
  boardStoreOf,
  boardTopicFoldOf,
  configPathOption,
  requireBoardStoreTarget,
  type BoardStoreTarget,
} from "./read.ts";

/** The trigger kind of a due-soon projected item. */
export const BOARD_DUE_KIND = "board_due";
const DAY_MS = 86_400_000;

/** An integer board setting of the store's shared settings, its default when unset or unreadable. */
function boardSettingNumber(store: StoreHandle, key: string): number {
  const fallback = BOARD_SETTINGS.find((setting) => setting.key === key)?.default;
  const byDefault = typeof fallback === "number" ? fallback : 0;
  if (!store.partitions.has("shared")) return byDefault;
  try {
    const settings = foldSettings(
      readStreamRecords(store.root, "shared", { stream: "settings" }).records,
    );
    const value = settingValue(settings, key);
    return typeof value === "number" && Number.isInteger(value) ? value : byDefault;
  } catch {
    return byDefault;
  }
}

/** `board.due_soon_days`: an item due within this many days of today is due soon (default 3). */
export function boardDueSoonDays(store: StoreHandle): number {
  return boardSettingNumber(store, SETTING_BOARD_DUE_SOON_DAYS);
}

/** `board.quiet_days`: an accepted card with no record for more days than this is quiet (default 30). */
export function boardQuietDays(store: StoreHandle): number {
  return boardSettingNumber(store, SETTING_BOARD_QUIET_DAYS);
}

/** `board.trigger_daily_cap`: the most `board_due` triggers created in one UTC day (default 3). */
export function boardTriggerDailyCap(store: StoreHandle): number {
  return boardSettingNumber(store, SETTING_BOARD_TRIGGER_DAILY_CAP);
}

/** The answer of a run that raised nothing because trigger pages could not be read. */
export const TRIGGERS_WITHHELD_UNREADABLE = "unreadable-trigger-pages";

/**
 * The answer of {@link raiseDueTriggers}: what `createTriggers` did, the
 * refusal, or a run that raised nothing because some trigger pages could
 * not be read (their count only: no path and no title).
 */
export type RaiseDueTriggersAnswer =
  | CreateTriggersResult
  | { readonly refused: typeof REFUSAL_LOCAL_ONLY | typeof REFUSAL_NEEDS_PRIVATE }
  | { readonly withheld: typeof TRIGGERS_WITHHELD_UNREADABLE; readonly unreadablePages: number };

/** The day `n` days after `day` (`YYYY-MM-DD`). */
const dayAfter = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The cooldown key of `item` due on `due`. */
const cooldownKeyOf = (identity: string, due: string): string =>
  `${BOARD_DUE_KIND}:${identity}@${due}`;

/** The trigger of a due item: its own identity, title, due date and project, nothing else. */
function candidateOf(item: BoardItem & { readonly due: string }, today: string): InsightCandidate {
  const overdue = item.due < today;
  const urgency: TriggerUrgency = overdue
    ? "high"
    : item.due <= dayAfter(today, 1)
      ? "medium"
      : "low";
  const project = item.project ?? "none";
  return {
    kind: BOARD_DUE_KIND,
    urgency,
    reason: overdue
      ? `${item.identity} was due ${item.due}: ${item.title}`
      : `${item.identity} is due ${item.due}: ${item.title}`,
    suggestedAction: `Complete ${item.identity} where it is kept, or move its due date.`,
    sourceArtifacts: [item.identity],
    contextSnippets: [
      `identity: ${item.identity}`,
      `title: ${item.title}`,
      `due: ${item.due}`,
      `project: ${project}`,
    ],
    cooldownKey: cooldownKeyOf(item.identity, item.due),
  };
}

/**
 * Raise the `board_due` triggers due at `nowMs` (see the module docblock).
 * `vault` is the vault the trigger pages are written to.
 */
export function raiseDueTriggers(
  vault: string,
  nowMs: number,
  options: BoardStoreTarget,
): RaiseDueTriggersAnswer {
  requireBoardStoreTarget(options, "raiseDueTriggers");
  if (privateWithheld()) return { refused: REFUSAL_LOCAL_ONLY };
  const store = boardStoreOf(options);
  if (store === null || !boardHeld(store)) return { refused: REFUSAL_NEEDS_PRIVATE };
  const now = new Date(nowMs);
  const config = configPathOption(boardConfigPath(options));
  const today = now.toISOString().slice(0, 10);
  // The view's rule: the shared projected items, no `board` record (L5).
  const board = buildBoard(vault, {
    store,
    configPath: boardConfigPath(options),
    foldTopics: boardTopicFoldOf(options),
    audience: "vault",
    readable: () => true,
    now,
    level: { kind: "common" },
    project: null,
    captureProject: null,
    health: false,
  });
  if ("refused" in board) return { refused: REFUSAL_NEEDS_PRIVATE };
  const last = dayAfter(today, boardDueSoonDays(store));
  const scan = readTriggers(vault, { now, ...config });
  // A page that cannot be read may hold the key of an acted trigger, or one
  // created today: raise nothing until it reads again (review of WP11).
  if (scan.unreadable.length > 0) {
    return { withheld: TRIGGERS_WITHHELD_UNREADABLE, unreadablePages: scan.unreadable.length };
  }
  const held = scan.records.filter((r) => r.kind === BOARD_DUE_KIND);
  const keys = new Set(held.map((record) => record.cooldownKey));
  const createdToday = held.filter((record) => record.createdAt.slice(0, 10) === today).length;
  const room = Math.max(0, boardTriggerDailyCap(store) - createdToday);
  const offered = board.items
    .filter(
      (item): item is BoardItem & { readonly due: string } =>
        item.kind !== "card" &&
        item.column !== COLUMN_DONE &&
        item.due !== null &&
        item.due <= last,
    )
    .filter((item) => !keys.has(cooldownKeyOf(item.identity, item.due)))
    .toSorted((a, b) => a.due.localeCompare(b.due) || a.identity.localeCompare(b.identity))
    .slice(0, room)
    .map((item) => candidateOf(item, today));
  if (offered.length === 0) return { created: [], skipped: [], unreadable: [] };
  return createTriggers(vault, offered, { now, maxPerKind: offered.length, ...config });
}
