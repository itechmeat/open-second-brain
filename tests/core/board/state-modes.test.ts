/**
 * The files this change keeps in this device's state for the store are
 * private on POSIX (change task-board, lead ruling 10.1 on the code review
 * of WP14): each is written with mode 0600 in a `board/` folder of mode
 * 0700, also when that folder was made earlier with a wider mode. One test
 * per file: the scan ledger (and the copy of an unreadable one it keeps),
 * the quiet-notice day, the HTML page's stamp, and the HTML page's lock,
 * a directory holding nothing whose holder record lies beside it.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { publishBoardHtml } from "../../../src/core/pages/html-state.ts";
import { quietNoticeDayPath } from "../../../src/core/board/quiet-notice-day.ts";
import { scanLedgerPath, writeScanLedger } from "../../../src/core/board/scan-ledger.ts";
import * as showAnswer from "../../../src/core/board/show-answer.ts";
import { LOCK_HOLDER_SUFFIX } from "../../../src/core/store/local-lock.ts";
import { BOARD_HTML_LOCK_MARK } from "../../../src/core/store/partition-leave.ts";
import { recordQuietNoticeDay } from "../../../src/core/board/quiet-notice-day.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { handle, pagePaths, stampAt, writeAlways } from "./fixtures/html-publish.ts";
import { card, writeSource } from "./fixtures/projection.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const mode = (path: string): number => statSync(path).mode & 0o777;

/** A store env whose `board/` state folder exists already with mode 0755, as an older write left it. */
function wideFolder(prefix: string) {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  card(env.vault, "A card");
  const store = handle(env.storeRoot);
  const dir = join(store.deviceStateDir, "board");
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o755);
  return { e: env, store, dir };
}

describe.skipIf(IS_WINDOWS)("modes of this device's board state (POSIX only)", () => {
  test("the scan ledger: 0600 in a 0700 folder, and the copy of an unreadable ledger it keeps is 0600", () => {
    const { store, dir } = wideFolder("o2b-modes-ledger-");
    const path = scanLedgerPath(store.storeId);
    expect(writeScanLedger(store.storeId, { entries: {} })).toEqual({ written: true });
    expect([mode(dir), mode(path)]).toEqual([0o700, 0o600]);
    writeFileSync(path, "not json", { mode: 0o644 });
    expect(writeScanLedger(store.storeId, { entries: {} })).toEqual({ written: true });
    expect(mode(join(dirname(path), "scanned.unreadable.json"))).toBe(0o600);
    expect(mode(path)).toBe(0o600);
  });

  test("the quiet-notice day: 0600 in a 0700 folder", () => {
    const { store, dir } = wideFolder("o2b-modes-quiet-");
    expect(recordQuietNoticeDay(store.storeId, new Date("2026-06-19T12:00:00Z"))).toBe(true);
    expect([mode(dir), mode(quietNoticeDayPath(store.storeId))]).toEqual([0o700, 0o600]);
  });

  test("the HTML page's stamp: 0600 in a 0700 folder", () => {
    const { e, store, dir } = wideFolder("o2b-modes-stamp-");
    publishBoardHtml(store, e.vault, writeAlways(stampAt("2026-06-19T10:00:00.000Z")));
    expect([mode(dir), mode(pagePaths(store).stamp)]).toEqual([0o700, 0o600]);
  });

  test("the HTML page's lock, while held: a directory holding only the publisher's mark (0600, review of WP18, finding 6) in the 0700 folder, its holder record 0600", () => {
    const { e, store, dir } = wideFolder("o2b-modes-lock-");
    const { lock } = pagePaths(store);
    const real = showAnswer.showBoardAnswer;
    let seen: { dir: number; entries: string[]; mark: number; holder: number } | undefined;
    const spy = spyOn(showAnswer, "showBoardAnswer").mockImplementation((...args) => {
      const holder = `${lock.slice(0, -".lock".length)}${LOCK_HOLDER_SUFFIX}`;
      seen = {
        dir: mode(dir),
        entries: readdirSync(lock),
        mark: mode(join(lock, BOARD_HTML_LOCK_MARK)),
        holder: existsSync(holder) ? mode(holder) : -1,
      };
      return real(...args);
    });
    try {
      publishBoardHtml(store, e.vault, writeAlways(stampAt("2026-06-19T10:00:00.000Z")));
    } finally {
      spy.mockRestore();
    }
    expect(seen).toEqual({
      dir: 0o700,
      entries: [BOARD_HTML_LOCK_MARK],
      mark: 0o600,
      holder: 0o600,
    });
  });
});
