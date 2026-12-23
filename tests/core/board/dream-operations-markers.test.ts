import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * What a queue item holds of a session and of the board (change task-board,
 * WP14, Part C point 1; moved out of `dream-operations.test.ts` and
 * extended by lead ruling 11 on the code review of WP14): a marker in a
 * turn's text and in a card's title reaches no shared file, no summary or
 * log of the dream, no file of this device's state for the store and
 * nothing the passes wrote to stderr; it lives in this device's private
 * partition only.
 */
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { readLocal } from "../../../src/core/board/action-writes.ts";
import { scanLedgerPath } from "../../../src/core/board/scan-ledger.ts";
import { dream } from "../../helpers/dream.ts";
import {
  fakeAgent,
  filesText,
  opsEnv,
  plainTurns,
  quote,
  writeLog,
  type OpsEnv,
} from "./fixtures/dream-operations.ts";
import { readsOf } from "./fixtures/dream.ts";
import { card } from "./fixtures/projection.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

let env: OpsEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.d.e.cleanup();
  env = undefined;
});

const setup = (prefix: string): OpsEnv => (env = opsEnv(prefix));

/** The fake agent answers every candidates item with `candidates`; the executor's answers. */
const answerWith = async (e: OpsEnv, candidates: unknown[]) =>
  (await fakeAgent(e, () => ({ candidates }))).map((r) => r.result);

/** The cards of this device's board, by title. */
const cardsByTitle = (e: OpsEnv) =>
  new Map(
    [...readLocal(e.store(), BOARD_TOPICS.foldTopics).fold.cards.values()].map((c) => [c.title, c]),
  );

describe("what a queue item holds of a session and of the board (Part C point 1)", () => {
  test("a marker in a turn's text and in a card's title reaches neither the store's shared files nor the dream's summary nor its logs, nor any file of this device's state (the scan ledger, the run records), nor what the passes wrote to stderr, through live passes, an answer and its apply", async () => {
    const e = setup("o2b-ops-private-");
    const MARK = "zqturnmarkerzq";
    const turns = plainTurns(3);
    turns[0] = { role: "user", text: `Please remind me to call the ${MARK} plumber tomorrow` };
    writeLog(e, "s-1", turns);
    card(e.d.e.vault, `Card title ${MARK} for the board`);
    // What the passes write to stderr (review of WP14, ruling 11).
    const stderr: string[] = [];
    const realWrite = process.stderr.write.bind(process.stderr);
    const capture = spyOn(process.stderr, "write").mockImplementation(((
      chunk: string | Uint8Array,
      ...rest: unknown[]
    ) => {
      stderr.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return (realWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof process.stderr.write);
    let first: unknown;
    let second: unknown;
    try {
      first = dream(e.d.e.vault, {
        platformDirsEnv: processDirsEnv(),
        boardReads: await readsOf(e.d),
        configPath: defaultConfigPath(),
      });
      await answerWith(e, [
        {
          title: `Call the ${MARK} plumber`,
          quotes: [quote(0, `remind me to call the ${MARK} plumber`)],
        },
      ]);
      second = dream(e.d.e.vault, {
        platformDirsEnv: processDirsEnv(),
        boardReads: await readsOf(e.d),
        configPath: defaultConfigPath(),
      });
    } finally {
      capture.mockRestore();
    }
    expect(cardsByTitle(e).get(`Call the ${MARK} plumber`)?.state).toBe("inbox");
    expect(JSON.stringify([first, second])).not.toContain(MARK);
    expect(filesText(join(e.d.e.storeRoot, "shared"))).not.toContain(MARK);
    expect(filesText(join(e.d.e.vault, "Brain", "log"))).not.toContain(MARK);
    // Every file under this device's state for the store: the ledger names paths and hashes only.
    expect(filesText(e.store().deviceStateDir)).not.toContain(MARK);
    // The search is not vacuous: the device state holds the ledger and the run records.
    expect(existsSync(scanLedgerPath(e.store().storeId))).toBe(true);
    expect(stderr.join("")).not.toContain(MARK);
    // Where it does live: this device's private partition.
    expect(filesText(join(e.d.e.storeRoot, "private"))).toContain(MARK);
  });
});
