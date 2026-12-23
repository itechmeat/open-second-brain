/**
 * The enumerator's window of twenty logs a pass (change task-board, lead
 * ruling 5 on the code review of WP14; design D8.1): a log with an open
 * offer takes no slot; of the twenty, five are kept for logs the scan
 * ledger has seen that hold turns after their `completed` turn (the most
 * recently written first) and fifteen for logs it never named (the oldest
 * first); a kind that does not fill its share leaves it to the other.
 */
import { OWN_STORE } from "../../helpers/own-store.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { configuredBoardStore } from "../../../src/core/board/read.ts";
import {
  enumerateSessionLogs,
  SESSION_LOGS_PER_PASS,
} from "../../../src/core/board/session-logs.ts";
import { writeVaultPointer } from "../../../src/core/brain/portability/pointer.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { claudeLog } from "./fixtures/session-logs.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** A store env with a home folder and a folder linked to its vault. */
function setup(prefix: string) {
  const e = (env = makeStoreEnv(prefix));
  const home = join(e.parent, "home");
  const linked = join(e.parent, "linked");
  mkdirSync(home, { recursive: true });
  mkdirSync(linked, { recursive: true });
  writeVaultPointer(linked, e.vault);
  return { e, home, linked, store: configuredBoardStore(OWN_STORE)!, host: { home, env: {} } };
}

/** `count` logs named `<prefix>-<n>`, each one minute after the last from `minute`; their paths. */
function logs(home: string, linked: string, prefix: string, count: number, minute: number) {
  return Array.from({ length: count }, (_, n) =>
    claudeLog(home, `${prefix}-${String(n).padStart(2, "0")}`, linked, minute + n),
  );
}

/** Every path with a recorded size smaller than its file: it holds turns after `completed`. */
const grownSizes = (paths: ReadonlyArray<string>) =>
  new Map(paths.map((path) => [path, statSync(path).size - 1] as const));

describe("the window of twenty (ruling 5)", () => {
  test("fifty newly visible admitted logs, no limit given: at most twenty, the shares unchanged", async () => {
    const { e, home, linked, store, host } = setup("o2b-window-fifty-");
    const fresh = logs(home, linked, "fresh", 50, 0);
    const alone = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
    });
    expect(alone.logs.length).toBe(SESSION_LOGS_PER_PASS);
    expect(alone.logs.map((log) => log.path)).toEqual(fresh.slice(0, 20));
    // With the ledger having seen logs that grew, the shares hold: fifteen
    // never named, five grown, twenty in all (review of WP14, ruling 5).
    const seen = logs(home, linked, "seen", 50, 200);
    const shared = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
      seen: new Set(seen),
      offeredSizes: grownSizes(seen),
    });
    expect(shared.logs.length).toBe(SESSION_LOGS_PER_PASS);
    const paths = shared.logs.map((log) => log.path);
    expect(paths.filter((path) => fresh.includes(path)).length).toBe(15);
    expect(paths.filter((path) => seen.includes(path)).length).toBe(5);
  });

  test("more than twenty of each, and open offers: five seen logs with new turns, the most recently written, then nothing else of them; fifteen never named, the oldest; no log with an open offer", async () => {
    const { e, home, linked, store, host } = setup("o2b-window-both-");
    const fresh = logs(home, linked, "fresh", 25, 0);
    const seen = logs(home, linked, "seen", 25, 100);
    const open = logs(home, linked, "open", 5, 200);
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
      seen: new Set([...seen, ...open]),
      open: new Set(open),
      offeredSizes: grownSizes(seen),
    });
    const paths = found.logs.map((log) => log.path);
    expect(paths).toEqual([...fresh.slice(0, 15), ...seen.toReversed().slice(0, 5)]);
    expect(paths.some((path) => open.includes(path))).toBe(false);
  });

  test("a kind that does not fill its share leaves it to the other: two seen and many never named; many seen and three never named", async () => {
    const first = setup("o2b-window-few-seen-");
    const fresh = logs(first.home, first.linked, "fresh", 25, 0);
    const seen = logs(first.home, first.linked, "seen", 2, 100);
    const a = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: first.e.vault,
      store: first.store,
      host: first.host,
      seen: new Set(seen),
      offeredSizes: grownSizes(seen),
    });
    expect(a.logs.map((log) => log.path)).toEqual([...fresh.slice(0, 18), ...seen.toReversed()]);
    env?.cleanup();
    const second = setup("o2b-window-few-fresh-");
    const fewFresh = logs(second.home, second.linked, "fresh", 3, 0);
    const manySeen = logs(second.home, second.linked, "seen", 25, 100);
    const b = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: second.e.vault,
      store: second.store,
      host: second.host,
      seen: new Set(manySeen),
      offeredSizes: grownSizes(manySeen),
    });
    expect(b.logs.map((log) => log.path)).toEqual([
      ...fewFresh,
      ...manySeen.toReversed().slice(0, 17),
    ]);
  });

  test("a seen log no larger than the size through which every turn was offered takes no slot; one with no recorded size does", async () => {
    const { e, home, linked, store, host } = setup("o2b-window-no-growth-");
    const [done, unknown] = logs(home, linked, "seen", 2, 0);
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store,
      host,
      seen: new Set([done!, unknown!]),
      offeredSizes: new Map([[done!, statSync(done!).size]]),
    });
    expect(found.logs.map((log) => log.path)).toEqual([unknown!]);
  });
});
