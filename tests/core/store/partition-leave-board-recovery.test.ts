/**
 * The leave of the private partition and the board's HTML page when the
 * page's lock is busy or the leave is interrupted (task-board WP17, lead
 * ruling 5 on the WP17 report; design D20.8, Limits 17 and 39).
 *
 *  1. The page's lock never stops or reorders the store's own clearing: a
 *     lock that stays busy past the wait leaves the page, the clearing runs
 *     to the end, and the command names the warning `board-page-not-removed`.
 *  2. An interrupted leave, in either order, is finished by the next leave
 *     or by the purge.
 *  4. A page present while this machine does not hold the private partition
 *     is removed by the next board command, view pass or dream gate.
 */
import { testPlace } from "../../helpers/dream-place.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { dream } from "../../helpers/dream.ts";
import { openDreamOwnerStore } from "../../../src/core/dream/owner/gate.ts";
import { isHeldPartitionMarked } from "../../../src/core/store/held-ledger.ts";
import { leavePartition, purgeLostBoardHtml } from "../../../src/core/store/partition-leave.ts";
import { PARTITION_DEPARTURE } from "../../helpers/partition-departure.ts";
import { recordSessionTranscriptPath } from "../../../src/core/board/session-paths.ts";
import * as seenShards from "../../../src/core/store/seen-shards.ts";
import { runAutoViewPass } from "../../../src/core/view/auto-render.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { run } from "../board/fixtures/actions.ts";
import {
  dropPrivateIdentity,
  handle,
  holdLockElsewhere,
  pagePaths,
  stampAt,
  writeAlways,
} from "../board/fixtures/html-publish.ts";
import { publishBoardHtml } from "../../../src/core/pages/html-state.ts";
import { card, writeSource } from "../board/fixtures/projection.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";
import { VIEW_TARGET_HOST } from "../../../src/core/config.ts";
import { TRANSITION_IMPORT } from "../../helpers/store-migration-operations.ts";

const LOCK_WAIT = "OPEN_SECOND_BRAIN_LOCK_WAIT_MS";
const savedWait = process.env[LOCK_WAIT];
let env: StoreEnv | undefined;
afterEach(() => {
  if (savedWait === undefined) delete process.env[LOCK_WAIT];
  else process.env[LOCK_WAIT] = savedWait;
  env?.cleanup();
  env = undefined;
});

/** A store whose page holds a private card, its `store.json` removed by hand (the step before the leave). */
function readyToLeave(prefix: string, options: { readonly storeOnly?: boolean } = {}) {
  env = makeStoreEnv(prefix);
  if (options.storeOnly === true) switchDevice(env.storeRoot);
  writeSource(env.vault);
  card(env.vault, "A private card", { project: "app" });
  const store = handle(env.storeRoot);
  const published = publishBoardHtml(
    store,
    env.vault,
    writeAlways(stampAt("2026-06-19T10:00:00.000Z")),
  );
  if (!("answer" in published)) throw new Error(JSON.stringify(published));
  dropPrivateIdentity(env.storeRoot);
  return { e: env, store, paths: pagePaths(store) };
}

/** The leave through its command, in this process, with a short lock wait. */
function leaveCli(e: StoreEnv, json: boolean) {
  return runCli(["store", "partition", "leave", "private", ...(json ? ["--json"] : [])], {
    cwd: e.parent,
    env: { OPEN_SECOND_BRAIN_CONFIG: e.configPath, [LOCK_WAIT]: "150" },
  });
}

describe("the page's lock never stops the store's clearing (condition 1)", () => {
  test.each([true, false])(
    "the lock held by another process during a leave (json %p): the clearing runs to the end, the page stays, and the command names board-page-not-removed",
    async (json) => {
      const { e, store, paths } = readyToLeave("o2b-leave-busy-");
      const free = holdLockElsewhere(store);
      let res: Awaited<ReturnType<typeof leaveCli>>;
      try {
        res = await leaveCli(e, json);
      } finally {
        free();
      }
      expect(res.returncode).toBe(0);
      // The store's own clearing ran to the end: the held marker is gone.
      expect(isHeldPartitionMarked(e.storeRoot, "private")).toBe(false);
      if (json) {
        const answer = JSON.parse(res.stdout) as Record<string, unknown>;
        expect(answer).toMatchObject({ ok: true, left: true, cleared: { held_marker: true } });
        expect(answer["warnings"]).toEqual([
          expect.objectContaining({ code: "board-page-not-removed" }),
        ]);
      } else {
        expect(res.stdout).toContain("Left the private partition");
        expect(res.stderr).toContain("warning: board-page-not-removed:");
      }
      // The page was not removed under a lock it did not hold.
      expect(existsSync(paths.page)).toBe(true);
    },
  );

  test("leavePartition reports the page it could not remove, after the same clearing a free lock gets", () => {
    const free = readyToLeave("o2b-leave-free-direct-");
    const freeResult = leavePartition({
      ...PARTITION_DEPARTURE,
      root: free.e.storeRoot,
      partition: "private",
      vault: free.e.vault,
    });
    expect(freeResult.boardPage).toBeUndefined();
    expect(existsSync(free.paths.page)).toBe(false);
    env?.cleanup();
    const { e, store, paths } = readyToLeave("o2b-leave-busy-direct-");
    process.env[LOCK_WAIT] = "150";
    const release = holdLockElsewhere(store);
    let result: ReturnType<typeof leavePartition>;
    try {
      result = leavePartition({
        ...PARTITION_DEPARTURE,
        root: e.storeRoot,
        partition: "private",
        vault: e.vault,
      });
    } finally {
      release();
    }
    expect(result).toEqual({ ...freeResult, boardPage: "not-removed" });
    expect(isHeldPartitionMarked(e.storeRoot, "private")).toBe(false);
    expect(existsSync(paths.page)).toBe(true);
  });
});

describe("a page left while the private partition is not held here goes first (condition 4)", () => {
  test.each(["board command", "view pass", "dream gate", "dream pass", "leave"] as const)(
    "after a leave whose page lock was busy, the next %s removes the page and its stamp",
    async (entry) => {
      const { e, store, paths } = readyToLeave(`o2b-leave-left-${entry.replace(" ", "-")}-`, {
        storeOnly: entry === "dream gate",
      });
      process.env[LOCK_WAIT] = "150";
      const free = holdLockElsewhere(store);
      try {
        leavePartition({
          ...PARTITION_DEPARTURE,
          root: e.storeRoot,
          partition: "private",
          vault: e.vault,
        });
      } finally {
        free();
      }
      expect(isHeldPartitionMarked(e.storeRoot, "private")).toBe(false);
      expect(existsSync(paths.page)).toBe(true);
      if (entry === "board command") {
        expect(run(e.vault, { action: "show" }).refusal?.code).toBe("needs-private");
      } else if (entry === "view pass") {
        runAutoViewPass({
          ...TRANSITION_IMPORT,
          pulse: PULSE_VIEW_OPERATIONS,
          trigger: "session-start",
          configPath: e.configPath,
        });
      } else if (entry === "dream gate") {
        openDreamOwnerStore(e.vault, testPlace(e.configPath));
      } else if (entry === "dream pass") {
        try {
          dream(e.vault, { platformDirsEnv: processDirsEnv(), configPath: e.configPath });
        } catch {
          // The pass reports a store it cannot use its own way.
        }
      } else {
        expect(
          leavePartition({ ...PARTITION_DEPARTURE, root: e.storeRoot, partition: "private" }).left,
        ).toBe(false);
      }
      expect(existsSync(paths.page)).toBe(false);
      expect(existsSync(paths.stamp)).toBe(false);
    },
  );
});

test("the index goes with the page: a store that never had a page loses board/session-paths.json at the purge, which returns false", () => {
  env = makeStoreEnv("o2b-leave-index-");
  const store = handle(env.storeRoot);
  expect(existsSync(pagePaths(store).page)).toBe(false);
  const indexPath = join(store.deviceStateDir, "board", "session-paths.json");
  expect(
    recordSessionTranscriptPath(
      { storeId: store.storeId, storeRoot: store.root, vault: env.vault, view: VIEW_TARGET_HOST },
      "s",
      "/srv/claude/projects/p/s.jsonl",
      new Date("2026-11-15T10:00:00Z"),
      { held: () => true },
    ),
  ).toBe(true);
  expect(existsSync(indexPath)).toBe(true);
  dropPrivateIdentity(env.storeRoot);
  expect(purgeLostBoardHtml(env.storeRoot, null, VIEW_TARGET_HOST)).toBe(false);
  expect(existsSync(indexPath)).toBe(false);
});

describe("an interrupted leave is finished by the next leave or the purge (condition 2)", () => {
  test("interrupted after the page's removal, before the store's clearing: the rerun clears the store and removes the held marker", () => {
    const { e, paths } = readyToLeave("o2b-leave-interrupted-page-first-");
    // The step after the page fails, as a leave that dies there leaves it.
    const forgets = spyOn(seenShards, "forgetSeenPartition").mockImplementation(() => {
      throw new Error("the process ended here");
    });
    try {
      expect(() =>
        leavePartition({ ...PARTITION_DEPARTURE, root: e.storeRoot, partition: "private" }),
      ).toThrow("the process ended here");
    } finally {
      forgets.mockRestore();
    }
    expect(existsSync(paths.page)).toBe(false);
    expect(isHeldPartitionMarked(e.storeRoot, "private")).toBe(true);
    // The purge alone has nothing left to do; the next leave finishes.
    expect(purgeLostBoardHtml(e.storeRoot, null, VIEW_TARGET_HOST)).toBe(false);
    expect(
      leavePartition({ ...PARTITION_DEPARTURE, root: e.storeRoot, partition: "private" }),
    ).toMatchObject({
      left: true,
      cleared: { heldMarker: true },
    });
    expect(isHeldPartitionMarked(e.storeRoot, "private")).toBe(false);
    expect(existsSync(paths.page)).toBe(false);
  });

  test.each(["purge", "leave"] as const)(
    "the other way round, the store cleared and the page still there: the %s removes it",
    (finisher) => {
      const { e, paths } = readyToLeave(`o2b-leave-interrupted-store-first-${finisher}-`);
      const saved = { page: readFileSync(paths.page), stamp: readFileSync(paths.stamp) };
      expect(
        leavePartition({ ...PARTITION_DEPARTURE, root: e.storeRoot, partition: "private" }).left,
      ).toBe(true);
      // The state a leave that cleared the store first and died before the
      // page would leave: the page and its stamp put back as they were.
      writeFileSync(paths.page, saved.page, { mode: 0o600 });
      writeFileSync(paths.stamp, saved.stamp, { mode: 0o600 });
      expect(isHeldPartitionMarked(e.storeRoot, "private")).toBe(false);
      if (finisher === "purge")
        expect(purgeLostBoardHtml(e.storeRoot, null, VIEW_TARGET_HOST)).toBe(true);
      else
        expect(
          leavePartition({ ...PARTITION_DEPARTURE, root: e.storeRoot, partition: "private" }).left,
        ).toBe(false);
      expect(existsSync(paths.page)).toBe(false);
      expect(existsSync(paths.stamp)).toBe(false);
    },
  );
});
