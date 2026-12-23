/**
 * Test helper: fixture records of `records.ts` folded through the board's
 * public route. The records are put into a real test store's `shared`
 * pulse stream as their devices' shards, exactly as stored records,
 * and `refreshPulse` folds them at a fixed clock, so a snapshot and
 * the changes between two refreshes come from the code that serves every
 * entry point, not from its internal steps.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { PULSE_STREAM } from "../../../../src/core/pulse/constants.ts";
import type { SpellingIndex } from "../../../../src/core/pulse/resolver.ts";
import {
  readPulseIndex,
  readPulseSnapshot,
  refreshPulse,
  type RefreshResult,
} from "../../../../src/core/pulse/snapshot.ts";
import type { PulseSnapshot } from "../../../../src/core/pulse/types.ts";
import { appendRecord } from "../../../../src/core/store/appender.ts";
import type { StoreRecord } from "../../../../src/core/store-engine/index.ts";
import { parseHlc } from "../../../../src/core/store-engine/index.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import { partitionDir } from "../../../../src/core/store-engine/index.ts";
import { makeTestStore } from "../../../helpers/test-store.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../helpers/pulse-operations.ts";

/** The device the refreshing machine is. */
export const BOARD_DEVICE = "dev-a";

export interface BoardStore {
  readonly root: string;
  readonly handle: StoreHandle;
  /** Put `records` into the `shared` pulse stream, each in its device's shard of its month. */
  put(records: ReadonlyArray<StoreRecord>): void;
  /** Set a shared setting, as `o2b brain settings set` would. */
  setting(key: string, value: string | boolean): void;
  /** Name the project of `key` `name`, as `o2b brain pulse name` would (change pulse-project-names). */
  nameProject(key: string, name: string): void;
  /** Refresh the board at epoch millisecond `now`. */
  refresh(now: number): RefreshResult;
  cleanup(): void;
}

/** A fresh test store, configured as the machine's store until `cleanup`. */
export function boardStore(prefix = "o2b-pulse-board-store-"): BoardStore {
  const store = makeTestStore(prefix);
  const handle = openStore({ root: store.root, device: BOARD_DEVICE });
  return {
    root: store.root,
    handle,
    put(records) {
      for (const record of records) {
        const month = new Date(parseHlc(record.hlc)!.physical).toISOString().slice(0, 7);
        const dir = join(partitionDir(store.root, "shared"), PULSE_STREAM, record.device);
        mkdirSync(dir, { recursive: true });
        appendFileSync(join(dir, `${month}.jsonl`), `${JSON.stringify(record)}\n`);
      }
    },
    setting(key, value) {
      appendRecord(handle, {
        partition: "shared",
        stream: "settings",
        kind: "setting-set",
        agent: "owner",
        body: { key, value, authority: "human" },
      });
    },
    nameProject(key, name) {
      appendRecord(handle, {
        partition: "shared",
        stream: "settings",
        kind: "setting-entry",
        agent: "owner",
        body: {
          key: "pulse.project_names",
          entry: `${key} ${name}`,
          present: true,
          authority: "human",
        },
      });
    },
    refresh: (now) => refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: () => now }),
    cleanup: () => store.cleanup(),
  };
}

/** A board as the prompt hook reads it: the snapshot on disk and the index file beside it. */
export interface BoardFiles {
  readonly snapshot: PulseSnapshot;
  readonly index: SpellingIndex;
}

/**
 * The snapshot and the index file `refreshPulse` writes for `records` at
 * `now`, in `language`, with the display names `names` set, read back
 * from disk as the hook reads them.
 */
export function boardOfRecords(
  records: ReadonlyArray<StoreRecord>,
  now: number,
  language = "en",
  names: Readonly<Record<string, string>> = {},
): BoardFiles {
  const board = boardStore();
  try {
    if (language !== "en") board.setting("pulse.language", language);
    for (const [key, name] of Object.entries(names)) board.nameProject(key, name);
    board.put(records);
    board.refresh(now);
    return { snapshot: readPulseSnapshot(board.handle)!, index: readPulseIndex(board.handle) };
  } finally {
    board.cleanup();
  }
}

/** The snapshot `refreshPulse` builds for `records` at `now`, in `language`, with `names` set. */
export function snapshotOfRecords(
  records: ReadonlyArray<StoreRecord>,
  now: number,
  language = "en",
  names: Readonly<Record<string, string>> = {},
): PulseSnapshot {
  const board = boardStore();
  try {
    if (language !== "en") board.setting("pulse.language", language);
    for (const [key, name] of Object.entries(names)) board.nameProject(key, name);
    board.put(records);
    return board.refresh(now).snapshot;
  } finally {
    board.cleanup();
  }
}

/**
 * The changes `refreshPulse` reports at `nowAfter` for the records of
 * `after` that `before` lacks, after a refresh of `before` at `nowBefore`.
 */
export function changesBetween(
  before: ReadonlyArray<StoreRecord>,
  after: ReadonlyArray<StoreRecord>,
  nowBefore: number,
  nowAfter: number,
): RefreshResult["changes"] {
  const board = boardStore();
  try {
    board.put(before);
    board.refresh(nowBefore);
    const had = new Set(before.map((r) => r.id));
    board.put(after.filter((r) => !had.has(r.id)));
    return board.refresh(nowAfter).changes;
  } finally {
    board.cleanup();
  }
}
