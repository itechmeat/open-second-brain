/**
 * The board's one reader (change task-board, WP2; design L1, L2, L3, D26
 * `readBoardFold`, D29 "Readers of a fold").
 *
 *  - **This device's board only** (L1). The board is folded from the
 *    `board` shards this device wrote in the `private` partition
 *    (`private/board/<device>/`). A `board` shard another device wrote,
 *    which arrives through the sync of `private`, is never read: it is
 *    neither folded, shown nor counted.
 *  - **No board without the private partition** (L2). On a store that does
 *    not hold `private`, and on a machine with no store, the answer is an
 *    empty fold and nothing is read or created; every writer answers
 *    `BOARD_NEEDS_PRIVATE` first, so an empty fold never lets a write
 *    through.
 *  - **Local reach only** (L3). Inside a caller's scope below local reach
 *    the answer is `{ refused: "local-only" }` before any read: the hook
 *    surfaces reach this reader without the tool's own refusal, so it is a
 *    second line of defence.
 *  - **Not whole** (D29). A shard that could not be read in full is named
 *    in `unreadable` (`<partition>/<shard>`); its records are unknown, not
 *    absent, and each reader of the fold says what it does then. A store
 *    that exists and cannot be inspected (a corrupt identity, a lost held
 *    partition, a root that is a file) is not "no store": the reader
 *    answers an empty fold with the entry {@link BOARD_UNREADABLE_STORE},
 *    and the writer throws the store's own error (review of WP2, finding 3).
 *
 * The topic records of every partition this machine holds are folded with
 * the cards, for a topic's status in the routing rule (design D8). Nothing
 * here writes anything.
 */

import { resolveDeviceId } from "../config.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import {
  SETTING_BOARD_CAPTURE,
  SETTING_BOARD_INBOX_EXPIRY_DAYS,
  type StorePartition,
} from "../store/constants.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import { heldPartitionsChecked, inspectStore, type StoreHandle } from "../store/store-open.ts";
import { deviceStateDirFor, resolveConfiguredStoreRoot } from "../store/store-paths.ts";
import { TOPIC_STREAM } from "../topics/constants.ts";
import { BOARD_INBOX_EXPIRY_DAYS_DEFAULT } from "../paths/index.ts";
import { BOARD_NEEDS_PRIVATE, BOARD_STREAM, REFUSAL_LOCAL_ONLY } from "./constants.ts";
import { foldBoard, type BoardFold, type BoardPlacedRecord } from "./fold.ts";

export { BOARD_NEEDS_PRIVATE };

/** The `unreadable` entry of a store that exists and cannot be inspected (review of WP2, finding 3). */
export const BOARD_UNREADABLE_STORE = "store";

export interface ReadBoardOptions {
  /** The store handle to read instead of the configured store (design D26). */
  readonly store?: StoreHandle;
  /** The machine config the configured store is resolved from. */
  readonly configPath?: string;
}

/** This device's board, and the shards that could not be read in full. */
export interface BoardRead {
  readonly fold: BoardFold;
  readonly unreadable: ReadonlyArray<string>;
}

/** What `readBoardFold` answers: the board, or the refusal below local reach. */
export type BoardReadAnswer = BoardRead | { readonly refused: typeof REFUSAL_LOCAL_ONLY };

/** What a board fold is folded from, read from one store. */
export interface BoardRecordsRead {
  /** This device's `board` records (all in `private`) and the topic records of every held partition. */
  readonly placed: ReadonlyArray<BoardPlacedRecord>;
  /** `<partition>/<shard>` of every shard not read in full. */
  readonly unreadable: ReadonlyArray<string>;
  /** `board.inbox_expiry_days`, for the expiry rule. */
  readonly inboxExpiryDays: number;
}

/** The entries of `unreadable` that are this device's `board` shards (or the whole store). */
export function boardShardsUnread(unreadable: ReadonlyArray<string>): string[] {
  return unreadable.filter(
    (rel) =>
      rel === BOARD_UNREADABLE_STORE ||
      rel === `private/${BOARD_STREAM}` ||
      rel.startsWith(`private/${BOARD_STREAM}/`),
  );
}

/** The entries of `unreadable` that are topic shards, of any held partition. */
export function topicShardsUnread(unreadable: ReadonlyArray<string>): string[] {
  return unreadable.filter((rel) => rel.split("/")[1] === TOPIC_STREAM);
}

/** Whether `store` holds the `private` partition, where the board lives (design L2). */
export function boardHeld(
  store: { readonly partitions: ReadonlySet<StorePartition> } | null | undefined,
): boolean {
  return store !== null && store !== undefined && store.partitions.has("private");
}

/**
 * Whether the store of `store` holds the `private` partition now: its
 * identity files read again from the disk, not the partitions the handle
 * was built with (change session-log-profiles, review round 1, finding 3).
 * A partition this machine held and lost, partitions of different stores,
 * or a root that cannot be read answer `false`; so does a root that now
 * holds another store. For a writer that asks again under its lock, after
 * a leave or a loss may have run since its handle was made. Never throws.
 */
export function boardStillHeld(store: Pick<StoreHandle, "root" | "storeId">): boolean {
  try {
    const found = heldPartitionsChecked(store.root);
    return found.storeId === store.storeId && found.held.has("private");
  } catch {
    return false;
  }
}

/** What a read-only look at the configured store finds (review of WP2, finding 3). */
export type ConfiguredBoardStoreLook =
  /** The store as a handle, or `null` when there is none or this machine has no device id. */
  | { readonly store: StoreHandle | null }
  /** The store's own error: it exists and cannot be inspected. */
  | { readonly error: unknown };

/**
 * Look at the configured store without opening it: a handle built from a
 * read-only inspection, which creates and refreshes nothing; `null` when
 * there is no store or no device id; the store's own error when it exists
 * and cannot be inspected, and the error of a device id that cannot be
 * resolved.
 */
export function lookAtConfiguredBoardStore(configPath?: string): ConfiguredBoardStoreLook {
  let store: StoreHandle | null = null;
  try {
    const found = inspectStore(resolveConfiguredStoreRoot(configPath).root);
    if (found === null) return { store: null };
    store = {
      root: found.root,
      storeId: found.storeId,
      device: "",
      deviceStateDir: deviceStateDirFor(found.storeId),
      partitions: found.partitions,
    };
  } catch (error) {
    return { error };
  }
  let device: string;
  try {
    device = resolveDeviceId(configPath);
  } catch (error) {
    // A device identity that cannot be resolved (an unreadable machine
    // config) is its own error, never "no store" (lead ruling 8 on the
    // review of the WP8 fixes).
    return { error };
  }
  return { store: device === "" ? null : { ...store, device } };
}

/**
 * The configured store as a handle (see {@link lookAtConfiguredBoardStore}),
 * or `null` when there is none or this machine has no device id. A store
 * that exists and cannot be inspected throws its own error: no caller
 * answers it as "no store" (lead ruling on the review of WP2, finding 3).
 */
export function configuredBoardStore(configPath?: string): StoreHandle | null {
  const look = lookAtConfiguredBoardStore(configPath);
  if ("error" in look) throw look.error;
  return look.store;
}

/**
 * Read what this device's board is folded from on `store`: its own `board`
 * shards of `private`, the topic records of every partition it holds, and
 * the expiry setting. The caller has checked that `store` holds `private`.
 * It takes a store handle only (review of WP2, finding 7): the device whose
 * shards it reads is the handle's.
 */
export function readBoardRecords(store: StoreHandle): BoardRecordsRead {
  const placed: BoardPlacedRecord[] = [];
  const unreadable: string[] = [];
  const board = readStreamRecords(
    store.root,
    "private",
    { stream: BOARD_STREAM },
    { device: store.device },
  );
  for (const record of board.records) placed.push({ record, partition: "private" });
  unreadable.push(...board.unreadable.map((rel) => `private/${rel}`));
  for (const partition of store.partitions) {
    const topics = readStreamRecords(store.root, partition, { stream: TOPIC_STREAM });
    for (const record of topics.records) placed.push({ record, partition });
    unreadable.push(...topics.unreadable.map((rel) => `${partition}/${rel}`));
  }
  const settings = store.partitions.has("shared")
    ? readStreamRecords(store.root, "shared", { stream: "settings" }).records
    : [];
  const days = settingValue(foldSettings(settings), SETTING_BOARD_INBOX_EXPIRY_DAYS);
  return {
    placed,
    unreadable,
    inboxExpiryDays: typeof days === "number" ? days : BOARD_INBOX_EXPIRY_DAYS_DEFAULT,
  };
}

/**
 * Whether `board.capture` is on in the shared settings of `store` (on by
 * default, design D6.8): read by the capture and by capture health.
 */
export function boardCaptureOn(store: StoreHandle): boolean {
  if (!store.partitions.has("shared")) return true;
  const settings = foldSettings(
    readStreamRecords(store.root, "shared", { stream: "settings" }).records,
  );
  return settingValue(settings, SETTING_BOARD_CAPTURE) !== "off";
}

/**
 * This device's board on `options.store`, or on the configured store (see
 * the module docblock). `vault` may be `null`: the board lives in the
 * store, whose root the machine config names.
 */
export function readBoardFold(
  vault: string | null,
  options: ReadBoardOptions = {},
): BoardReadAnswer {
  void vault;
  if (privateWithheld()) return { refused: REFUSAL_LOCAL_ONLY };
  let store = options.store ?? null;
  if (options.store === undefined) {
    const look = lookAtConfiguredBoardStore(options.configPath);
    if ("error" in look) return { fold: foldBoard([]), unreadable: [BOARD_UNREADABLE_STORE] };
    store = look.store;
  }
  if (store === null || !boardHeld(store)) return { fold: foldBoard([]), unreadable: [] };
  const read = readBoardRecords(store);
  return {
    fold: foldBoard(read.placed, { inboxExpiryDays: read.inboxExpiryDays, device: store.device }),
    unreadable: read.unreadable,
  };
}
