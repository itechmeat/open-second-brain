/**
 * The board's scan ledger alone (task-board): what a ledger that is
 * present and cannot be read answers, and how a write fails without
 * throwing into the pass (review of WP12, ruling 8); the reconciliation of
 * the open offers and the range a log offers next (WP14 14.1a; design
 * D8.1), on ledgers and queue folds the test builds, with no queue and no
 * production.
 *
 * Each test that needs a store has one store environment.
 */
import { OWN_STORE } from "../../helpers/own-store.ts";
import { TEST_DREAM } from "../../helpers/board-dream.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { openInstall } from "../../../src/core/install/index.ts";
import {
  BOARD_SCAN_LEDGER_UNREADABLE,
  runBoardDreamStep,
} from "../../../src/core/board/dream-step.ts";
import { configuredBoardStore } from "../../../src/core/board/read.ts";
import {
  OFFER_PAYLOAD_MAX_CHARS,
  offerRange,
  readScanLedger,
  reconcileOffers,
  scanLedgerPath,
  writeScanLedger,
} from "../../../src/core/board/session-logs.ts";
import { deviceStateDirFor } from "../../../src/core/store/store-paths.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let env: StoreEnv | undefined;
let locked: string[] = [];
afterEach(() => {
  for (const path of locked.toReversed()) chmodSync(path, 0o755);
  locked = [];
  env?.cleanup();
  env = undefined;
});

const UNREADABLE = "the board's scan ledger cannot be read; it is treated as empty";
const ENTRY = { "/logs/a.jsonl": { completed: 1, outstanding: null } };

function setup(prefix: string) {
  const e = (env = makeStoreEnv(prefix));
  const store = configuredBoardStore(OWN_STORE)!;
  const path = scanLedgerPath(store.storeId);
  return { e, store, path, folder: dirname(path) };
}

const lock = (path: string, mode: number): void => {
  chmodSync(path, mode);
  locked.push(path);
};

describe("a ledger that is present and cannot be read (review of WP12, ruling 8)", () => {
  test.skipIf(CHMOD_CANNOT_DENY)(
    "its folder denies access: read empty with the warning, told from an absent one; the write is skipped with a warning and the ledger is untouched (POSIX only)",
    () => {
      const { store, path, folder } = setup("o2b-ledger-denied-");
      expect(readScanLedger(store.storeId)).toEqual({ entries: {} });
      writeScanLedger(store.storeId, { entries: ENTRY });
      const before = readFileSync(path, "utf8");
      lock(folder, 0o000);
      expect(readScanLedger(store.storeId)).toEqual({ entries: {}, warning: UNREADABLE });
      expect(writeScanLedger(store.storeId, { entries: {} })).toEqual({
        written: false,
        warning:
          "the board's scan ledger could not be kept beside the new one; nothing was written",
      });
      chmodSync(folder, 0o755);
      expect(readFileSync(path, "utf8")).toBe(before);
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a ledger that cannot be parsed and a folder that takes no new file: the kept copy fails, the write is skipped with a warning and nothing throws (POSIX only)",
    () => {
      const { store, path, folder } = setup("o2b-ledger-no-copy-");
      mkdirSync(folder, { recursive: true });
      writeFileSync(path, "{ torn", "utf8");
      lock(folder, 0o500);
      expect(writeScanLedger(store.storeId, { entries: ENTRY })).toEqual({
        written: false,
        warning:
          "the board's scan ledger could not be kept beside the new one; nothing was written",
      });
      expect(readFileSync(path, "utf8")).toBe("{ torn");
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "the ledger's folder cannot be made: the write is skipped with a warning and nothing throws (POSIX only)",
    () => {
      const { store } = setup("o2b-ledger-no-folder-");
      const state = deviceStateDirFor(store.storeId);
      mkdirSync(state, { recursive: true });
      lock(state, 0o500);
      expect(writeScanLedger(store.storeId, { entries: ENTRY })).toEqual({
        written: false,
        warning: "the board's scan ledger folder could not be made; nothing was written",
      });
    },
  );

  test("a write that succeeds says so", () => {
    const { store } = setup("o2b-ledger-written-");
    expect(writeScanLedger(store.storeId, { entries: ENTRY })).toEqual({ written: true });
    expect(readScanLedger(store.storeId)).toEqual({ entries: ENTRY });
  });

  test("the warning of a ledger that cannot be read reaches the dream step's warnings", () => {
    const { e, store, path, folder } = setup("o2b-ledger-step-");
    mkdirSync(folder, { recursive: true });
    writeFileSync(path, "{ torn", "utf8");
    const result = runBoardDreamStep({
      topics: BOARD_TOPICS,
      dream: TEST_DREAM,
      boardHost: BOARD_HOST,
      place: testPlace(),
      vault: e.vault,
      store,
      nowMs: Date.now(),
      owned: true,
    });
    expect(result.warnings).toEqual([{ code: BOARD_SCAN_LEDGER_UNREADABLE, message: UNREADABLE }]);
  });
});

/** A queue fold the test builds: each item id with its state (and how a closed one ended). */
function fold(
  items: Record<string, { state: string; effects?: string[]; reason?: string }>,
  unreadable: string[] = [],
) {
  return {
    items: new Map(
      Object.entries(items).map(([id, item]) => [
        id,
        {
          state: item.state,
          applied: item.effects === undefined ? null : { generation: 1, effects: item.effects },
          closed:
            item.reason === undefined ? null : { reason: item.reason, note: "", successor: null },
        },
      ]),
    ),
    unreadable,
  } as unknown as Parameters<typeof reconcileOffers>[1];
}

const OFFER = { item: "dw-1", from: 5, to: 9, hash: "ab".repeat(32) };
const OPEN = { entries: { "/logs/a.jsonl": { completed: 4, outstanding: OFFER } } };

describe("reconcileOffers (14.1a; design D8.1)", () => {
  test("an outstanding offer whose item the fold holds applied, a rejected effect included, completes its range and clears the offer", () => {
    for (const effects of [["created:c-1"], ["rejected:quote-missing"]]) {
      expect(reconcileOffers(OPEN, fold({ "dw-1": { state: "finished", effects } }))).toEqual({
        entries: { "/logs/a.jsonl": { completed: 9, outstanding: null } },
      });
    }
  });

  test("cancelled, superseded or absent from the fold clears the offer and leaves completed", () => {
    const closings: Array<Parameters<typeof fold>[0]> = [
      { "dw-1": { state: "closed", reason: "cancelled" } },
      { "dw-1": { state: "closed", reason: "superseded" } },
      {},
    ];
    for (const items of closings) {
      expect(reconcileOffers(OPEN, fold(items))).toEqual({
        entries: { "/logs/a.jsonl": { completed: 4, outstanding: null } },
      });
    }
  });

  test("queued, taken, answered and accepted, or held for review leaves both", () => {
    for (const state of ["waiting", "leased", "accepted", "awaiting-review"]) {
      expect({ state, ledger: reconcileOffers(OPEN, fold({ "dw-1": { state } })) }).toEqual({
        state,
        ledger: OPEN,
      });
    }
  });

  test("parked is a returned offer (review of WP14, ruling 1): it clears the offer and leaves completed", () => {
    expect(reconcileOffers(OPEN, fold({ "dw-1": { state: "parked" } }))).toEqual({
      entries: { "/logs/a.jsonl": { completed: 4, outstanding: null } },
    });
  });

  test("a fold that is not whole clears nothing, an applied item's offer included", () => {
    const applied = fold({ "dw-1": { state: "finished", effects: ["created:c-1"] } }, ["shard"]);
    expect(reconcileOffers(OPEN, applied)).toEqual(OPEN);
    expect(reconcileOffers(OPEN, fold({}, ["shard"]))).toEqual(OPEN);
  });

  test("an entry with no offer, and the ledger's warning, are kept", () => {
    const ledger = {
      entries: { "/logs/b.jsonl": { completed: 2, outstanding: null } },
      warning: UNREADABLE,
    };
    expect(reconcileOffers(ledger, fold({}))).toEqual(ledger);
  });
});

/** Turns of a log the test builds: user and assistant turns of `size` characters, a tool turn at `tool`. */
const turnsOf = (count: number, size: number, tool = -1) => ({
  turns: Array.from({ length: count }, (_, index) => ({
    index,
    role:
      index === tool
        ? ("tool" as const)
        : index % 2 === 0
          ? ("user" as const)
          : ("assistant" as const),
    text: "t".repeat(index === tool ? OFFER_PAYLOAD_MAX_CHARS : size),
  })),
});

describe("offerRange (14.1a; design D8.1)", () => {
  test("from the first turn after completed to the log's end; a log never offered starts at its first turn", () => {
    const log = turnsOf(10, 10);
    expect(offerRange(log, { completed: 4, outstanding: null })).toEqual({ from: 5, to: 9 });
    expect(offerRange(log, undefined)).toEqual({ from: 0, to: 9 });
    expect(offerRange(log, { completed: null, outstanding: null })).toEqual({ from: 0, to: 9 });
  });

  test("nothing for a log with no turn after completed", () => {
    expect(offerRange(turnsOf(10, 10), { completed: 9, outstanding: null })).toBeNull();
    expect(offerRange({ turns: [] }, undefined)).toBeNull();
  });

  test("cut at the payload bound, counting the user and assistant turns only; one turn past the bound alone is still offered", () => {
    const third = Math.floor(OFFER_PAYLOAD_MAX_CHARS / 3);
    // Three turns fit, the fourth would pass the bound; the tool turn at 1 counts for nothing.
    expect(offerRange(turnsOf(8, third, 1), undefined)).toEqual({ from: 0, to: 3 });
    expect(offerRange(turnsOf(8, third, 1), { completed: 3, outstanding: null })).toEqual({
      from: 4,
      to: 6,
    });
    expect(offerRange(turnsOf(3, OFFER_PAYLOAD_MAX_CHARS + 1), undefined)).toEqual({
      from: 0,
      to: 0,
    });
  });

  test("a ledger with an outstanding offer written and read back is unchanged", () => {
    const { store } = setup("o2b-ledger-round-trip-");
    const ledger = {
      entries: {
        "/logs/a.jsonl": { completed: 4, outstanding: OFFER },
        "/logs/b.jsonl": { completed: null, outstanding: null },
      },
    };
    expect(writeScanLedger(store.storeId, ledger)).toEqual({ written: true });
    expect(readScanLedger(store.storeId)).toEqual(ledger);
  });
});
