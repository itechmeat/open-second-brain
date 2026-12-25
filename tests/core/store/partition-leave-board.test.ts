/**
 * The board's HTML page leaves with the private partition (task-board
 * WP17, task 17.4; design D20.7, D20.8, D26 `purgeLostBoardHtml`, Limits
 * 17; spec board-html-page "The HTML page leaves with the private
 * partition", "Every publisher computes the page inside the lock", "A lost
 * private partition removes the page without the store"; lead brief point
 * 5).
 */
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { publishBoardHtml, refreshBoardHtml } from "../../../src/core/pages/html-state.ts";
import { boardHeld, boardStillHeld } from "../../../src/core/board/read.ts";
import { recordSessionTranscriptPath } from "../../../src/core/board/session-paths.ts";
import { sessionPathsLockTarget } from "../../../src/core/store/session-paths-clear.ts";
import * as projection from "../../../src/core/board/projection.ts";
import { dream } from "../../helpers/dream.ts";
import * as heldLedger from "../../../src/core/store/held-ledger.ts";
import * as localLock from "../../../src/core/store/local-lock.ts";
import { acquireDirLock, withBackgroundLockWait } from "../../../src/core/store/local-lock.ts";
import {
  leavePartition,
  PartitionLeaveRefusal,
  purgeLostBoardHtml,
} from "../../../src/core/store/partition-leave.ts";
import { PARTITION_DEPARTURE } from "../../helpers/partition-departure.ts";
import * as storeOpen from "../../../src/core/store/store-open.ts";
import { sleepSync } from "../../../src/core/fs-atomic.ts";
import { runAutoViewPass } from "../../../src/core/view/auto-render.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { run } from "../board/fixtures/actions.ts";
import {
  dropPrivateIdentity,
  handle,
  holdLockElsewhere,
  pagePaths,
  stampAt,
  withLockTimersCleared,
  writeAlways,
} from "../board/fixtures/html-publish.ts";
import { card, writeSource } from "../board/fixtures/projection.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";
import { VIEW_TARGET_HOST } from "../../../src/core/config.ts";
import { VIEW_PORTS } from "../../helpers/view-ports.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

/** The real lock, for spies that forward to it. */
const realAcquireDirLock = localLock.acquireDirLock;

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const S1 = stampAt("2026-06-19T10:00:00.000Z");

/** A store whose page holds a private card; the page's paths. */
function withPrivatePage(prefix: string, options: Parameters<typeof makeStoreEnv>[1] = {}) {
  env = makeStoreEnv(prefix, options);
  writeSource(env.vault);
  card(env.vault, "A private card", { project: "app" });
  const store = handle(env.storeRoot);
  const published = publishBoardHtml(store, env.vault, writeAlways(S1), {});
  if (!("answer" in published)) throw new Error(JSON.stringify(published));
  return { e: env, store, paths: pagePaths(store) };
}

function leaveCli(e: StoreEnv) {
  return runCli(["store", "partition", "leave", "private", "--json"], {
    cwd: e.parent,
    env: { OPEN_SECOND_BRAIN_CONFIG: e.configPath },
  });
}

describe("the leave removes the page", () => {
  test("o2b store partition leave private removes the staging folder with a publisher's staging directory in it, then board.html and html-opened.json, under the page's lock, before the held marker goes; the old path then holds nothing", async () => {
    const { e, store, paths } = withPrivatePage("o2b-leave-page-");
    mkdirSync(paths.stage, { recursive: true });
    const leftBehind = mkdtempSync(join(paths.stage, "p-"));
    writeFileSync(join(leftBehind, "board.html"), "staged");
    dropPrivateIdentity(e.storeRoot);
    const atLock: boolean[] = [];
    const atMarker: Array<Record<string, boolean>> = [];
    const realAcquire = localLock.acquireDirLock;
    const realForget = heldLedger.forgetHeldPartition;
    const spies = [
      spyOn(localLock, "acquireDirLock").mockImplementation((target, options) => {
        if (`${target}.lock` === paths.lock) atLock.push(existsSync(paths.page));
        return realAcquire(target, options);
      }),
      spyOn(heldLedger, "forgetHeldPartition").mockImplementation((root, partition) => {
        atMarker.push({
          lock: existsSync(paths.lock),
          stage: existsSync(paths.stage),
          page: existsSync(paths.page),
          stamp: existsSync(paths.stamp),
        });
        return realForget(root, partition);
      }),
    ];
    let res: Awaited<ReturnType<typeof leaveCli>>;
    try {
      res = await leaveCli(e);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect({ code: res.returncode, stderr: res.stderr }).toEqual({ code: 0, stderr: "" });
    expect(JSON.parse(res.stdout)).toMatchObject({ left: true, partition: "private" });
    // The purge took the lock first with the page there; at the marker every file was gone, the lock still held.
    expect(atLock[0]).toBe(true);
    expect(atMarker).toEqual([{ lock: true, stage: false, page: false, stamp: false }]);
    expect(existsSync(paths.lock)).toBe(false);
    expect(existsSync(paths.page)).toBe(false);
    expect(existsSync(store.deviceStateDir)).toBe(true);
  });

  test("the order: the staging folder first, then the page, then the stamp; a page that cannot be removed refuses the leave with clear-failed and the partition is still held", () => {
    const { e, paths } = withPrivatePage("o2b-leave-order-");
    mkdirSync(paths.stage, { recursive: true });
    mkdtempSync(join(paths.stage, "p-"));
    // The page's path made a folder with a file in it: removing the page fails.
    rmSync(paths.page);
    mkdirSync(paths.page);
    writeFileSync(join(paths.page, "keep"), "x");
    dropPrivateIdentity(e.storeRoot);
    expect(() =>
      leavePartition({ ...PARTITION_DEPARTURE, root: e.storeRoot, partition: "private" }),
    ).toThrow(expect.objectContaining({ reason: "clear-failed" }));
    expect(existsSync(paths.stage)).toBe(false);
    expect(existsSync(paths.page)).toBe(true);
    expect(existsSync(paths.stamp)).toBe(true);
    expect(heldLedger.isHeldPartitionMarked(e.storeRoot, "private")).toBe(true);
    expect(existsSync(paths.lock)).toBe(false);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a staging folder made read-only (POSIX only): the leave is refused with clear-failed, the partition is still held, and no rewrite publishes while the leave holds the lock",
    () => {
      const { e, store, paths } = withPrivatePage("o2b-leave-readonly-");
      mkdirSync(paths.stage, { recursive: true });
      const staged = mkdtempSync(join(paths.stage, "p-"));
      writeFileSync(join(staged, "board.html"), "staged");
      chmodSync(paths.stage, 0o500);
      dropPrivateIdentity(e.storeRoot);
      const during: unknown[] = [];
      let inside = false;
      const realAcquire = localLock.acquireDirLock;
      const acquires = spyOn(localLock, "acquireDirLock").mockImplementation((target, options) => {
        const release = realAcquire(target, options);
        if (!inside && `${target}.lock` === paths.lock) {
          inside = true;
          during.push(publishBoardHtml(store, e.vault, writeAlways(S1), { waitMs: 100 }));
          inside = false;
        }
        return release;
      });
      try {
        expect(() =>
          leavePartition({ ...PARTITION_DEPARTURE, root: e.storeRoot, partition: "private" }),
        ).toThrow(expect.objectContaining({ reason: "clear-failed" }));
      } finally {
        acquires.mockRestore();
        chmodSync(paths.stage, 0o700);
      }
      expect(during.length).toBeGreaterThanOrEqual(1);
      for (const answer of during) expect(answer).toEqual({ busy: true });
      expect(heldLedger.isHeldPartitionMarked(e.storeRoot, "private")).toBe(true);
      // The private page does not wait for the staging folder.
      expect(existsSync(paths.page)).toBe(false);
    },
  );
});

describe("a publisher in flight during the leave", () => {
  test("a rewrite waiting on the lock while the leave runs to success computes nothing until the leave is done, then publishes nothing; a later show writes no page", () => {
    const { e, store, paths } = withPrivatePage("o2b-leave-inflight-");
    dropPrivateIdentity(e.storeRoot);
    const target = paths.lock.slice(0, -".lock".length);
    const holder = acquireDirLock(target, {
      staleMs: 60_000,
      budgetMs: 0,
      label: "test",
      remedy: "none",
    });
    let left = false;
    const builds = spyOn(projection, "buildBoard");
    let result: ReturnType<typeof refreshBoardHtml>;
    try {
      result = withLockTimersCleared(() =>
        withBackgroundLockWait(
          () =>
            refreshBoardHtml(store, e.vault, Date.now(), {
              ...BOARD_FOLD,
              waitMs: 5_000,
              view: VIEW_TARGET_HOST,
            }),
          {
            sleep: (ms) => {
              expect(builds).not.toHaveBeenCalled();
              if (!left) {
                holder();
                leavePartition({ ...PARTITION_DEPARTURE, root: e.storeRoot, partition: "private" });
                left = true;
              }
              sleepSync(ms);
            },
          },
        ),
      );
    } finally {
      builds.mockRestore();
    }
    expect(left).toBe(true);
    expect(builds).not.toHaveBeenCalled();
    expect(result).toEqual({ refused: "needs-private" });
    expect(existsSync(paths.page)).toBe(false);
    const later = run(e.vault, { action: "show" });
    expect(later.refusal?.code).toBe("needs-private");
    expect(existsSync(paths.page)).toBe(false);
  });
});

describe("after the leave (finding 5 of the closure review, design L2)", () => {
  test("a project page with cards: the leave removes the page and the held marker; publishBoardHtml for that project's board then answers needs-private and writes no page", () => {
    const { e, store, paths } = withPrivatePage("o2b-leave-project-");
    expect(
      "answer" in
        publishBoardHtml(
          store,
          e.vault,
          {
            ...writeAlways(stampAt("2026-06-19T11:00:00.000Z")),
            level: { kind: "project", key: "app" },
          },
          {},
        ),
    ).toBe(true);
    dropPrivateIdentity(e.storeRoot);
    withLockTimersCleared(() =>
      leavePartition({ ...PARTITION_DEPARTURE, root: e.storeRoot, partition: "private" }),
    );
    expect(existsSync(paths.page)).toBe(false);
    expect(heldLedger.isHeldPartitionMarked(e.storeRoot, "private")).toBe(false);
    const builds = spyOn(projection, "buildBoard");
    try {
      expect(
        publishBoardHtml(
          store,
          e.vault,
          { ...writeAlways(S1), level: { kind: "project", key: "app" } },
          {},
        ),
      ).toEqual({ refused: "needs-private" });
      expect(builds).not.toHaveBeenCalled();
    } finally {
      builds.mockRestore();
    }
    expect(existsSync(paths.page)).toBe(false);
  });
});

describe("a lost private partition, with no store handle", () => {
  test.each(["show", "session-start", "dream"] as const)(
    "store.json removed by hand, no leave: a %s removes board.html and html-opened.json although the store cannot be opened",
    async (entry) => {
      const { e, paths } = withPrivatePage(`o2b-leave-lost-${entry}-`);
      dropPrivateIdentity(e.storeRoot);
      if (entry === "show") {
        const res = await runCli(["brain", "board", "show"], {
          cwd: e.parent,
          env: { OPEN_SECOND_BRAIN_CONFIG: e.configPath },
        });
        expect(res.returncode).not.toBe(0);
        expect(res.stderr).toContain("o2b store partition leave private");
      } else if (entry === "session-start") {
        const result = runAutoViewPass({
          ...VIEW_PORTS,
          trigger: "session-start",
          configPath: e.configPath,
        });
        expect(result?.status).toBe("error");
      } else {
        try {
          dream(e.vault, { platformDirsEnv: processDirsEnv(), configPath: e.configPath });
        } catch {
          // The pass reports the store's refusal its own way.
        }
      }
      expect(existsSync(paths.page)).toBe(false);
      expect(existsSync(paths.stamp)).toBe(false);
    },
  );

  test("purgeLostBoardHtml(root, null, VIEW_TARGET_HOST) removes the page and returns true; with the lock held by another process it removes nothing and returns false; with no partition showing the store id it removes nothing", () => {
    const first = withPrivatePage("o2b-leave-purge-");
    dropPrivateIdentity(first.e.storeRoot);
    const free = holdLockElsewhere(first.store);
    try {
      expect(purgeLostBoardHtml(first.e.storeRoot, null, VIEW_TARGET_HOST)).toBe(false);
      expect(existsSync(first.paths.page)).toBe(true);
    } finally {
      free();
    }
    expect(purgeLostBoardHtml(first.e.storeRoot, null, VIEW_TARGET_HOST)).toBe(true);
    expect(existsSync(first.paths.page)).toBe(false);
    expect(existsSync(first.paths.stamp)).toBe(false);
    expect(existsSync(first.paths.lock)).toBe(false);
    env?.cleanup();
    const second = withPrivatePage("o2b-leave-purge-noid-");
    dropPrivateIdentity(second.e.storeRoot);
    rmSync(join(second.e.storeRoot, "shared", "store.json"));
    expect(purgeLostBoardHtml(second.e.storeRoot, null, VIEW_TARGET_HOST)).toBe(false);
    expect(existsSync(second.paths.page)).toBe(true);
    // A private partition still held: nothing to purge.
    env?.cleanup();
    const third = withPrivatePage("o2b-leave-purge-held-");
    expect(purgeLostBoardHtml(third.e.storeRoot, null, VIEW_TARGET_HOST)).toBe(false);
    expect(existsSync(third.paths.page)).toBe(true);
  });

  test("the leave runs the purge first, before its held-marker check: also when it answers { left: false }, and when it refuses for files left; the page's lock only on the clearing path", () => {
    const { e, paths } = withPrivatePage("o2b-leave-first-");
    // Refused for files left: the purge had already removed the page.
    rmSync(join(e.storeRoot, "private", "store.json"));
    expect(() =>
      leavePartition({ ...PARTITION_DEPARTURE, root: e.storeRoot, partition: "private" }),
    ).toThrow(expect.objectContaining({ reason: "files-left" }));
    expect(existsSync(paths.page)).toBe(false);
    rmSync(join(e.storeRoot, "private"), { recursive: true });
    withLockTimersCleared(() =>
      leavePartition({ ...PARTITION_DEPARTURE, root: e.storeRoot, partition: "private" }),
    );
    // Not marked held any more: { left: false }, the purge read first, no page lock taken.
    // (The purge's removal of the index of transcript paths takes the index's own lock
    // wherever its folder is, a file there or not: review round 2, finding 13.)
    const order: string[] = [];
    const realHeld = storeOpen.heldPartitions;
    const realMarked = heldLedger.isHeldPartitionMarked;
    const pageLocks: string[] = [];
    const spies = [
      spyOn(storeOpen, "heldPartitions").mockImplementation((root) => {
        order.push("purge-read");
        return realHeld(root);
      }),
      spyOn(heldLedger, "isHeldPartitionMarked").mockImplementation((root, partition) => {
        order.push("marker");
        return realMarked(root, partition);
      }),
      spyOn(localLock, "acquireDirLock").mockImplementation((target, options) => {
        if (`${target}.lock` === paths.lock) pageLocks.push(String(target));
        return realAcquireDirLock(target, options);
      }),
    ];
    try {
      expect(
        leavePartition({ ...PARTITION_DEPARTURE, root: e.storeRoot, partition: "private" }).left,
      ).toBe(false);
      expect(order.slice(0, 2)).toEqual(["purge-read", "marker"]);
      expect(pageLocks).toEqual([]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(existsSync(paths.lock)).toBe(false);
  });

  test("a device state inside the configured vault: the leave through its command takes no lock there and the purge runs without it, creating no lock directory in the vault", async () => {
    env = makeStoreEnv("o2b-leave-in-vault-");
    writeSource(env.vault);
    const state = join(env.vault, "state-here");
    process.env["XDG_STATE_HOME"] = state;
    process.env["LOCALAPPDATA"] = state;
    const store = handle(env.storeRoot);
    const paths = pagePaths(store);
    // No publisher writes here (html-refused); a page from before the move stands in for one.
    mkdirSync(paths.dir, { recursive: true });
    writeFileSync(paths.page, "old page");
    dropPrivateIdentity(env.storeRoot);
    // While the leave clears the held marker it would hold the page's lock: no lock directory there.
    const atMarker: boolean[] = [];
    const realForget = heldLedger.forgetHeldPartition;
    const forget = spyOn(heldLedger, "forgetHeldPartition").mockImplementation(
      (root, partition) => {
        atMarker.push(existsSync(paths.lock) || existsSync(paths.lock.slice(0, -".lock".length)));
        return realForget(root, partition);
      },
    );
    // And over the whole leave, the purge and the clearing path included: no
    // attempt at the page's lock at all (review of WP17, ruling 7).
    const realLock = localLock.acquireDirLock;
    const pageLocks: string[] = [];
    const locks = spyOn(localLock, "acquireDirLock").mockImplementation((target, options) => {
      if (`${target}.lock` === paths.lock) pageLocks.push(String(target));
      return realLock(target, options);
    });
    let res: Awaited<ReturnType<typeof leaveCli>>;
    try {
      res = await leaveCli(env);
    } finally {
      forget.mockRestore();
      locks.mockRestore();
    }
    expect(res.returncode).toBe(0);
    expect(atMarker).toEqual([false]);
    expect(pageLocks).toEqual([]);
    expect(existsSync(paths.page)).toBe(false);
    expect(existsSync(paths.lock)).toBe(false);
  });

  test("a live dream pass on a store-only machine purges the page in the owner gate", () => {
    const { e, paths } = withPrivatePage("o2b-leave-gate-", {
      configureVault: false,
      legacyTree: false,
    });
    switchDevice(e.storeRoot);
    dropPrivateIdentity(e.storeRoot);
    let thrown: unknown = null;
    try {
      dream(null, { platformDirsEnv: processDirsEnv(), configPath: e.configPath });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(storeOpen.HeldPartitionLostError);
    expect(existsSync(paths.page)).toBe(false);
    expect(existsSync(paths.stamp)).toBe(false);
  });
});

describe("the transcript paths are cleared (session-log-profiles D5)", () => {
  test("after leavePartition of private the index file is gone", () => {
    const { e, store } = withPrivatePage("o2b-leave-index-");
    const indexPath = join(store.deviceStateDir, "board", "session-paths.json");
    expect(record(e, store)).toBe(true);
    expect(existsSync(indexPath)).toBe(true);
    dropPrivateIdentity(e.storeRoot);
    expect(
      leavePartition({
        ...PARTITION_DEPARTURE,
        root: e.storeRoot,
        partition: "private",
        vault: e.vault,
      }).left,
    ).toBe(true);
    expect(existsSync(indexPath)).toBe(false);
  });

  test("a leave whose index a writer still holds is refused: the file stays, the partition is still held, and the next leave clears it", () => {
    const { e, store } = withPrivatePage("o2b-leave-index-busy-");
    const indexPath = join(store.deviceStateDir, "board", "session-paths.json");
    expect(record(e, store)).toBe(true);
    dropPrivateIdentity(e.storeRoot);
    // A hook's write in flight: the index's lock is another holder's. The
    // leave waits the store's budget for it, shortened here.
    const previous = process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"];
    process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"] = "200";
    const release = acquireDirLock(sessionPathsLockTarget(store.storeId), {
      staleMs: 60_000,
      budgetMs: 0,
      label: "test lock",
      remedy: "none",
    });
    try {
      let refusal: unknown;
      try {
        leavePartition({
          ...PARTITION_DEPARTURE,
          root: e.storeRoot,
          partition: "private",
          vault: e.vault,
        });
      } catch (err) {
        refusal = err;
      }
      expect(refusal).toBeInstanceOf(PartitionLeaveRefusal);
      expect((refusal as PartitionLeaveRefusal).reason).toBe("clear-failed");
      expect((refusal as PartitionLeaveRefusal).message).toMatch(/transcript path/i);
      expect(existsSync(indexPath)).toBe(true);
      expect(heldLedger.isHeldPartitionMarked(e.storeRoot, "private")).toBe(true);
    } finally {
      release();
      if (previous === undefined) delete process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"];
      else process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"] = previous;
    }
    expect(
      leavePartition({
        ...PARTITION_DEPARTURE,
        root: e.storeRoot,
        partition: "private",
        vault: e.vault,
      }).left,
    ).toBe(true);
    expect(existsSync(indexPath)).toBe(false);
    expect(heldLedger.isHeldPartitionMarked(e.storeRoot, "private")).toBe(false);
  });

  test("a purge whose index a writer still holds removes the page and answers true, leaves the index, and the next purge removes it", () => {
    const { e, store, paths } = withPrivatePage("o2b-leave-purge-index-busy-");
    const indexPath = join(store.deviceStateDir, "board", "session-paths.json");
    expect(record(e, store)).toBe(true);
    expect(existsSync(paths.page)).toBe(true);
    dropPrivateIdentity(e.storeRoot);
    const release = acquireDirLock(sessionPathsLockTarget(store.storeId), {
      staleMs: 60_000,
      budgetMs: 0,
      label: "test lock",
      remedy: "none",
    });
    // The page goes whatever comes of the index (the answer is the page's).
    try {
      expect(purgeLostBoardHtml(e.storeRoot, e.vault, VIEW_TARGET_HOST)).toBe(true);
      expect(existsSync(paths.page)).toBe(false);
      expect(existsSync(indexPath)).toBe(true);
    } finally {
      release();
    }
    // No page is left, so the answer is false; the index goes now.
    expect(purgeLostBoardHtml(e.storeRoot, e.vault, VIEW_TARGET_HOST)).toBe(false);
    expect(existsSync(indexPath)).toBe(false);
  });

  test("a lost partition takes the records of observed work with it, with a page to remove or without", () => {
    const { e, store } = withPrivatePage("o2b-leave-purge-observed-");
    const records = join(store.deviceStateDir, "board", "observed-work");
    const leftBehind = (): void => {
      mkdirSync(records, { recursive: true });
      writeFileSync(join(records, "session.json"), "{}");
    };
    leftBehind();
    // The partition is still held: its records stay.
    expect(purgeLostBoardHtml(e.storeRoot, e.vault, VIEW_TARGET_HOST)).toBe(false);
    expect(existsSync(records)).toBe(true);
    dropPrivateIdentity(e.storeRoot);
    expect(purgeLostBoardHtml(e.storeRoot, e.vault, VIEW_TARGET_HOST)).toBe(true);
    expect(existsSync(records)).toBe(false);
    // What a worker still running wrote afterwards goes with the next pass.
    leftBehind();
    expect(purgeLostBoardHtml(e.storeRoot, e.vault, VIEW_TARGET_HOST)).toBe(false);
    expect(existsSync(records)).toBe(false);
  });

  test("a removal that fails (a sharing violation) refuses the leave as clear-failed, the partition still held; the purge keeps trying and a later pass removes it", () => {
    const { e, store } = withPrivatePage("o2b-leave-index-ebusy-");
    const indexPath = join(store.deviceStateDir, "board", "session-paths.json");
    expect(record(e, store)).toBe(true);
    dropPrivateIdentity(e.storeRoot);
    // Windows refuses the removal of a file another process holds open; any path but the
    // index's is removed as usual.
    const realRmSync = fs.rmSync;
    const rm = spyOn(fs, "rmSync").mockImplementation(((
      path: fs.PathLike,
      options?: fs.RmOptions,
    ) => {
      if (String(path) === indexPath) {
        throw Object.assign(new Error(`EBUSY: resource busy or locked, rm '${indexPath}'`), {
          code: "EBUSY",
        });
      }
      realRmSync(path, options);
    }) as typeof fs.rmSync);
    try {
      let refusal: unknown;
      try {
        leavePartition({
          ...PARTITION_DEPARTURE,
          root: e.storeRoot,
          partition: "private",
          vault: e.vault,
        });
      } catch (err) {
        refusal = err;
      }
      expect(refusal).toBeInstanceOf(PartitionLeaveRefusal);
      expect((refusal as PartitionLeaveRefusal).reason).toBe("clear-failed");
      expect((refusal as PartitionLeaveRefusal).message).toMatch(/transcript path/i);
      expect(existsSync(indexPath)).toBe(true);
      expect(heldLedger.isHeldPartitionMarked(e.storeRoot, "private")).toBe(true);
      // The fail-soft purge answers for the page and leaves the index for its next pass.
      expect(() => purgeLostBoardHtml(e.storeRoot, e.vault, VIEW_TARGET_HOST)).not.toThrow();
      expect(existsSync(indexPath)).toBe(true);
    } finally {
      rm.mockRestore();
    }
    // A later pass of the purge removes it, and the leave then goes through.
    purgeLostBoardHtml(e.storeRoot, e.vault, VIEW_TARGET_HOST);
    expect(existsSync(indexPath)).toBe(false);
    expect(
      leavePartition({
        ...PARTITION_DEPARTURE,
        root: e.storeRoot,
        partition: "private",
        vault: e.vault,
      }).left,
    ).toBe(true);
  });

  test("a hook's write in flight across a leave does not bring the index back: the board is asked again from the disk under the lock", () => {
    const { e, store } = withPrivatePage("o2b-leave-index-inflight-");
    const indexPath = join(store.deviceStateDir, "board", "session-paths.json");
    expect(record(e, store)).toBe(true);
    // The hook made its store handle and passed its check while the board was held...
    const hookStore = handle(e.storeRoot);
    expect(boardHeld(hookStore)).toBe(true);
    expect(boardStillHeld(hookStore)).toBe(true);
    // ...then the partition is lost and left before the hook's write takes the lock.
    dropPrivateIdentity(e.storeRoot);
    expect(boardStillHeld(hookStore)).toBe(false);
    expect(
      leavePartition({
        ...PARTITION_DEPARTURE,
        root: e.storeRoot,
        partition: "private",
        vault: e.vault,
      }).left,
    ).toBe(true);
    expect(existsSync(indexPath)).toBe(false);
    expect(
      recordSessionTranscriptPath(
        {
          storeId: hookStore.storeId,
          storeRoot: hookStore.root,
          vault: e.vault,
          view: VIEW_TARGET_HOST,
        },
        "late",
        "/srv/claude/projects/p/late.jsonl",
        new Date("2026-11-15T11:00:00Z"),
        { held: () => boardStillHeld(hookStore) },
      ),
    ).toBe(false);
    expect(existsSync(indexPath)).toBe(false);
    // The handle itself still names the partition: only the disk tells the leave happened.
    expect(boardHeld(hookStore)).toBe(true);
  });
});

describe("a leave against a hook's first write of the index (review round 2, finding 13)", () => {
  test("a leave that runs while a hook's first write holds the lock, past its held check and before its rename, waits for it: it refuses while the write holds the lock, and the next leave removes what the write left", () => {
    const { e, store } = withPrivatePage("o2b-leave-index-first-write-");
    const indexPath = join(store.deviceStateDir, "board", "session-paths.json");
    // No index yet: this is the hook's first write.
    expect(existsSync(indexPath)).toBe(false);
    const hookStore = handle(e.storeRoot);
    let leave: unknown = null;
    const previous = process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"];
    process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"] = "50";
    let written: boolean;
    try {
      written = recordSessionTranscriptPath(
        {
          storeId: hookStore.storeId,
          storeRoot: hookStore.root,
          vault: e.vault,
          view: VIEW_TARGET_HOST,
        },
        "first",
        "/srv/claude/projects/p/first.jsonl",
        new Date("2026-11-15T10:00:00Z"),
        {
          // The hook holds the lock and finds the board held; the partition is then lost and
          // left before its rename.
          held: () => {
            const answer = boardStillHeld(hookStore);
            dropPrivateIdentity(e.storeRoot);
            try {
              leave = leavePartition({
                ...PARTITION_DEPARTURE,
                root: e.storeRoot,
                partition: "private",
                vault: e.vault,
              });
            } catch (err) {
              leave = err;
            }
            return answer;
          },
          budgetMs: 60_000,
        },
      );
    } finally {
      if (previous === undefined) delete process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"];
      else process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"] = previous;
    }
    // The write that passed its check before the leave lands; the leave, which could not take
    // the lock, reports no clean leave and keeps the partition held.
    expect(written).toBe(true);
    expect(leave).toBeInstanceOf(PartitionLeaveRefusal);
    expect((leave as PartitionLeaveRefusal).reason).toBe("clear-failed");
    expect(existsSync(indexPath)).toBe(true);
    expect(heldLedger.isHeldPartitionMarked(e.storeRoot, "private")).toBe(true);
    // Run again, the leave removes the index and goes through.
    expect(
      leavePartition({
        ...PARTITION_DEPARTURE,
        root: e.storeRoot,
        partition: "private",
        vault: e.vault,
      }).left,
    ).toBe(true);
    expect(existsSync(indexPath)).toBe(false);
    expect(heldLedger.isHeldPartitionMarked(e.storeRoot, "private")).toBe(false);
  });
});

/** Keep one entry in the index of `store`, as a hook would while the board is held. */
function record(e: StoreEnv, store: { storeId: string; root: string }): boolean {
  return recordSessionTranscriptPath(
    { storeId: store.storeId, storeRoot: store.root, vault: e.vault, view: VIEW_TARGET_HOST },
    "s",
    "/srv/claude/projects/p/s.jsonl",
    new Date("2026-11-15T10:00:00Z"),
    { held: () => true },
  );
}
