/**
 * The HTML page's publisher (task-board WP17, task 17.2, first half;
 * design D20.1, D20.6, D20.7, L1, L2, L3, L6; spec board-html-page "The
 * HTML page is device-local", "Every publisher computes the page inside the
 * lock", "One projection per publication", "Remote callers never get the
 * HTML page"). The races with the leave of the private partition are in
 * `html-publish-fence.test.ts`.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import * as htmlState from "../../../src/core/pages/html-state.ts";
import {
  publishBoardHtml,
  readHtmlStamp,
  refreshBoardHtml,
} from "../../../src/core/pages/html-state.ts";
import { REFUSAL_HTML_REFUSED } from "../../../src/core/board/index.ts";
import * as projection from "../../../src/core/board/projection.ts";
import * as boardRead from "../../../src/core/board/read.ts";
import * as renderHtml from "../../../src/core/pages/render-html.ts";
import { renderBoardHtml } from "../../../src/core/pages/render-html.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import * as fsAtomic from "../../../src/core/fs-atomic.ts";
import * as localLock from "../../../src/core/store/local-lock.ts";
import { acquireDirLock, withBackgroundLockWait } from "../../../src/core/store/local-lock.ts";
import { leavePartition } from "../../../src/core/store/partition-leave.ts";
import { PARTITION_DEPARTURE } from "../../helpers/partition-departure.ts";
import * as storeOpen from "../../../src/core/store/store-open.ts";
import { deviceStateDirFor } from "../../../src/core/store/store-paths.ts";
import { sleepSync } from "../../../src/core/fs-atomic.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import {
  dropPrivateIdentity,
  handle,
  holdLockElsewhere,
  pagePaths,
  stampAt,
  writeAlways,
} from "./fixtures/html-publish.ts";
import { card, treeState, writeSource } from "./fixtures/projection.ts";
import { VIEW_TARGET_HOST } from "../../../src/core/config.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

/** The real lock, for spies that forward to it. */
const realAcquireDirLock = localLock.acquireDirLock;

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string, options: Parameters<typeof makeStoreEnv>[1] = {}): StoreEnv {
  env = makeStoreEnv(prefix, options);
  writeSource(env.vault);
  return env;
}

const S1 = stampAt("2026-06-19T10:00:00.000Z");
const S2 = stampAt("2026-06-19T11:00:00.000Z");

/** Every file under `root` named like the page or its stamp. */
function pageFilesUnder(root: string): string[] {
  return treeState(root).filter((f) => /(?:^|\/)(?:board\.html|html-opened\.json):/u.test(f));
}

describe("where the page is written", () => {
  test("atomically under deviceStateDirFor(storeId)/board/board.html, mode 0600 in a folder of mode 0700 on POSIX, the stamp beside it read back by readHtmlStamp, nothing in the vault or the store, no staging or lock left", () => {
    const e = setup("o2b-html-where-");
    card(e.vault, "Renew the lease");
    const store = handle(e.storeRoot);
    const paths = pagePaths(store);
    const published = publishBoardHtml(store, e.vault, writeAlways(S1), {});
    if (!("answer" in published)) throw new Error(JSON.stringify(published));
    expect(published.wrote).toBe(true);
    expect(published.stamp).toEqual(S1);
    expect(paths.page).toBe(join(deviceStateDirFor(store.storeId), "board", "board.html"));
    expect(readFileSync(paths.page, "utf8")).toBe(renderBoardHtml(published.answer));
    expect(readFileSync(paths.page, "utf8")).toContain("Renew the lease");
    expect(readHtmlStamp(store)).toEqual(S1);
    if (!IS_WINDOWS) {
      expect(statSync(paths.page).mode & 0o777).toBe(0o600);
      expect(statSync(paths.stamp).mode & 0o777).toBe(0o600);
      expect(statSync(paths.dir).mode & 0o777).toBe(0o700);
    }
    // No temp file beside the target, no staging directory and no lock left.
    expect(
      readdirSync(paths.dir)
        .filter((n) => n !== "html-stage")
        .toSorted(),
    ).toEqual(["board.html", "html-opened.json"]);
    expect(existsSync(paths.stage) ? readdirSync(paths.stage) : []).toEqual([]);
    expect(existsSync(paths.lock)).toBe(false);
    expect(pageFilesUnder(e.vault)).toEqual([]);
    expect(pageFilesUnder(e.storeRoot)).toEqual([]);
  });

  test("a state directory configured into the vault, or into the store, refuses with html-refused before anything is computed and writes nothing", () => {
    for (const into of ["vault", "store"] as const) {
      const e = setup(`o2b-html-refused-${into}-`);
      card(e.vault, "Renew the lease");
      const state = join(into === "vault" ? e.vault : e.storeRoot, "state-here");
      process.env["XDG_STATE_HOME"] = state;
      process.env["LOCALAPPDATA"] = state;
      const store = handle(e.storeRoot);
      const builds = spyOn(projection, "buildBoard");
      try {
        expect(publishBoardHtml(store, e.vault, writeAlways(S1), {})).toEqual({
          refused: REFUSAL_HTML_REFUSED,
        });
        expect(builds).not.toHaveBeenCalled();
      } finally {
        builds.mockRestore();
      }
      expect(pageFilesUnder(e.parent)).toEqual([]);
      env?.cleanup();
      env = undefined;
    }
  });

  test.skipIf(IS_WINDOWS)(
    "a link from the state directory's board folder into the vault (POSIX only) refuses with html-refused and writes nothing there",
    () => {
      const e = setup("o2b-html-refused-link-");
      card(e.vault, "Renew the lease");
      const store = handle(e.storeRoot);
      const inVault = join(e.vault, "linked-board");
      mkdirSync(inVault, { recursive: true });
      mkdirSync(store.deviceStateDir, { recursive: true });
      symlinkSync(inVault, pagePaths(store).dir, "dir");
      expect(publishBoardHtml(store, e.vault, writeAlways(S1), {})).toEqual({
        refused: REFUSAL_HTML_REFUSED,
      });
      expect(readdirSync(inVault)).toEqual([]);
    },
  );
});

describe("refusals before anything is read", () => {
  test("inside a caller's scope below local reach the publisher, the rewrite and the renderer read nothing and write nothing (local-only)", () => {
    const e = setup("o2b-html-local-only-");
    card(e.vault, "Renew the lease");
    const store = handle(e.storeRoot);
    expect("answer" in publishBoardHtml(store, e.vault, writeAlways(S1), {})).toBe(true);
    const before = treeState(store.deviceStateDir);
    const spies = [
      spyOn(storeOpen, "heldPartitionsChecked"),
      spyOn(boardRead, "readBoardRecords"),
      spyOn(projection, "buildBoard"),
      spyOn(htmlState, "readHtmlStamp"),
    ];
    try {
      withPrivateWithheld(true, () => {
        expect(publishBoardHtml(store, e.vault, writeAlways(S2), {})).toEqual({
          refused: "local-only",
        });
        expect(
          refreshBoardHtml(store, e.vault, Date.now(), { ...BOARD_FOLD, view: VIEW_TARGET_HOST }),
        ).toBeNull();
        expect(renderBoardHtml({ items: [{ identity: "c-1", title: "x", column: "todo" }] })).toBe(
          "",
        );
      });
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(treeState(store.deviceStateDir)).toEqual(before);
  });

  test("on a store without the private partition the publisher and the rewrite read nothing and write nothing (needs-private)", () => {
    const e = setup("o2b-html-no-private-", { partitions: ["shared"] });
    const store = handle(e.storeRoot);
    const spies = [
      spyOn(storeOpen, "heldPartitionsChecked"),
      spyOn(boardRead, "readBoardRecords"),
      spyOn(projection, "buildBoard"),
    ];
    try {
      expect(publishBoardHtml(store, e.vault, writeAlways(S1), {})).toEqual({
        refused: "needs-private",
      });
      expect(
        refreshBoardHtml(store, e.vault, Date.now(), { ...BOARD_FOLD, view: VIEW_TARGET_HOST }),
      ).toBeNull();
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(existsSync(pagePaths(store).dir)).toBe(false);
  });
});

describe("what the page shows", () => {
  test("this device's cards only: a card in another device's board shard, copied in by sync, is never on the page", () => {
    const e = setup("o2b-html-device-");
    card(e.vault, "Mine to do");
    // Another machine writes into the same synced store: its own device id and state.
    const other = join(e.parent, "state-of-dev-b");
    for (const key of ["XDG_STATE_HOME", "LOCALAPPDATA"]) process.env[key] = other;
    process.env["O2B_DEVICE_ID"] = "dev-b";
    card(e.vault, "Theirs to do");
    for (const key of ["XDG_STATE_HOME", "LOCALAPPDATA"])
      process.env[key] = join(e.parent, "state");
    process.env["O2B_DEVICE_ID"] = "dev-a";
    const store = handle(e.storeRoot);
    const published = publishBoardHtml(store, e.vault, writeAlways(S1), {});
    if (!("answer" in published)) throw new Error(JSON.stringify(published));
    const html = readFileSync(pagePaths(store).page, "utf8");
    expect(html).toContain("Mine to do");
    expect(html).not.toContain("Theirs to do");
  });
});

describe("the lock", () => {
  test("taken once, before buildBoard: the one projection runs while the lock is held (a real acquisition by another holder fails then)", () => {
    const e = setup("o2b-html-lock-once-");
    card(e.vault, "Renew the lease");
    const store = handle(e.storeRoot);
    const { lock } = pagePaths(store);
    const target = lock.slice(0, -".lock".length);
    /** Whether another holder fails to take the lock now (review of WP17, ruling 7). */
    const held = (): boolean => {
      try {
        realAcquireDirLock(target, { staleMs: 60_000, budgetMs: 0, label: "probe", remedy: "" })();
        return false;
      } catch {
        return true;
      }
    };
    const seen: boolean[] = [];
    let taken = 0;
    const real = projection.buildBoard;
    const builds = spyOn(projection, "buildBoard").mockImplementation((...args) => {
      seen.push(held());
      return real(...args);
    });
    const locks = spyOn(localLock, "acquireDirLock").mockImplementation((at, options) => {
      const release = realAcquireDirLock(at, options);
      if (`${at}.lock` === lock) taken += 1;
      return release;
    });
    try {
      expect("answer" in publishBoardHtml(store, e.vault, writeAlways(S1), {})).toBe(true);
      expect(seen).toEqual([true]);
      expect(taken).toBe(1);
      expect(held()).toBe(false);
    } finally {
      builds.mockRestore();
      locks.mockRestore();
    }
    expect(existsSync(lock)).toBe(false);
  });

  test("a second publisher started while the lock is held waits, computes nothing until the lock is released, then computes and writes", () => {
    const e = setup("o2b-html-lock-wait-");
    card(e.vault, "Renew the lease");
    const store = handle(e.storeRoot);
    const { dir, lock } = pagePaths(store);
    mkdirSync(dir, { recursive: true });
    const release = acquireDirLock(lock.slice(0, -".lock".length), {
      staleMs: 60_000,
      budgetMs: 0,
      label: "test lock",
      remedy: "none",
    });
    let released = false;
    let waits = 0;
    const builds = spyOn(projection, "buildBoard");
    try {
      const published = withBackgroundLockWait(
        () => publishBoardHtml(store, e.vault, writeAlways(S1), { waitMs: 5_000 }),
        {
          sleep: (ms) => {
            waits += 1;
            expect(builds).not.toHaveBeenCalled();
            if (waits === 3) {
              release();
              released = true;
            }
            sleepSync(ms);
          },
        },
      );
      expect(released).toBe(true);
      expect(builds).toHaveBeenCalledTimes(1);
      expect("answer" in published && published.wrote).toBe(true);
    } finally {
      builds.mockRestore();
      if (!released) release();
    }
    expect(readFileSync(pagePaths(store).page, "utf8")).toContain("Renew the lease");
  });

  test("held by another process past the wait budget: { busy: true }, buildBoard never called, the page unchanged", () => {
    const e = setup("o2b-html-lock-busy-");
    card(e.vault, "Renew the lease");
    const store = handle(e.storeRoot);
    expect("answer" in publishBoardHtml(store, e.vault, writeAlways(S1), {})).toBe(true);
    const before = readFileSync(pagePaths(store).page, "utf8");
    const free = holdLockElsewhere(store);
    const builds = spyOn(projection, "buildBoard");
    try {
      const started = Date.now();
      expect(publishBoardHtml(store, e.vault, writeAlways(S2), { waitMs: 150 })).toEqual({
        busy: true,
      });
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(builds).not.toHaveBeenCalled();
    } finally {
      builds.mockRestore();
      free();
    }
    expect(readFileSync(pagePaths(store).page, "utf8")).toBe(before);
    expect(readHtmlStamp(store)).toEqual(S1);
  });

  test("the lock directory's modification time advances after each step of a live publisher (each read of the held partitions, the projection, the render)", () => {
    const e = setup("o2b-html-lock-renew-");
    card(e.vault, "Renew the lease");
    const store = handle(e.storeRoot);
    const { lock } = pagePaths(store);
    const past = new Date(Date.now() - 30_000);
    const renewed: boolean[] = [];
    let building = 0;
    /** At each step: was the lock renewed since the last step aged it? Then age it again. */
    const step = (name: string): void => {
      if (!existsSync(lock)) return;
      renewed.push(statSync(lock).mtimeMs > past.getTime() + 1_000 ? true : (name as never));
      utimesSync(lock, past, past);
    };
    const realHeld = storeOpen.heldPartitionsChecked;
    const realBuild = projection.buildBoard;
    const realRender = renderHtml.renderBoardHtml;
    const spies = [
      spyOn(storeOpen, "heldPartitionsChecked").mockImplementation((root) => {
        // The projection's own store opens read the partitions too; they are not the publisher's steps.
        if (building === 0) step("held");
        return realHeld(root);
      }),
      spyOn(projection, "buildBoard").mockImplementation((...args) => {
        step("build");
        building += 1;
        try {
          return realBuild(...args);
        } finally {
          building -= 1;
        }
      }),
      spyOn(renderHtml, "renderBoardHtml").mockImplementation((answer) => {
        step("render");
        return realRender(answer);
      }),
    ];
    try {
      expect("answer" in publishBoardHtml(store, e.vault, writeAlways(S1), {})).toBe(true);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    // The first step sees the lock as just taken; every later one sees it renewed after the step before.
    expect(renewed.length).toBeGreaterThanOrEqual(5);
    expect(renewed).toEqual(renewed.map(() => true));
  });
});

describe("the held partitions, read again under the lock", () => {
  test("a handle opened while the private partition was held, used after the partition was left: needs-private, no page written and none left behind", () => {
    const e = setup("o2b-html-handle-stale-");
    card(e.vault, "Renew the lease");
    const store = handle(e.storeRoot);
    dropPrivateIdentity(e.storeRoot);
    // The leave verb, as the user runs it.
    leavePartition({ ...PARTITION_DEPARTURE, root: e.storeRoot, partition: "private" });
    expect(store.partitions.has("private")).toBe(true);
    expect(publishBoardHtml(store, e.vault, writeAlways(S1), {})).toEqual({
      refused: "needs-private",
    });
    expect(existsSync(pagePaths(store).page)).toBe(false);
    expect(existsSync(pagePaths(store).stamp)).toBe(false);
  });

  test("the private partition's store.json removed by hand before the leave verb (HeldPartitionLostError): the publisher removes board.html and html-opened.json and writes nothing", () => {
    const e = setup("o2b-html-lost-");
    card(e.vault, "Renew the lease");
    const store = handle(e.storeRoot);
    expect("answer" in publishBoardHtml(store, e.vault, writeAlways(S1), {})).toBe(true);
    dropPrivateIdentity(e.storeRoot);
    const builds = spyOn(projection, "buildBoard");
    try {
      expect(publishBoardHtml(store, e.vault, writeAlways(S2), {})).toEqual({
        refused: "needs-private",
      });
      expect(builds).not.toHaveBeenCalled();
    } finally {
      builds.mockRestore();
    }
    expect(existsSync(pagePaths(store).page)).toBe(false);
    expect(existsSync(pagePaths(store).stamp)).toBe(false);
  });
});

describe("the page before the stamp", () => {
  test("a write that fails after the page and before the stamp leaves the old stamp, never a stamp naming a page that was not written", () => {
    const e = setup("o2b-html-stamp-after-");
    card(e.vault, "First card");
    const store = handle(e.storeRoot);
    expect("answer" in publishBoardHtml(store, e.vault, writeAlways(S1), {})).toBe(true);
    card(e.vault, "Second card");
    const real = fsAtomic.renameWithRetry;
    const renames = spyOn(fsAtomic, "renameWithRetry").mockImplementation((from, to) => {
      if (String(to).endsWith("html-opened.json")) {
        throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      }
      return real(from, to);
    });
    try {
      publishBoardHtml(store, e.vault, writeAlways(S2), {});
    } finally {
      renames.mockRestore();
    }
    expect(readFileSync(pagePaths(store).page, "utf8")).toContain("Second card");
    expect(readHtmlStamp(store)).toEqual(S1);
    // The other way round never happens: a stamp is renamed only after its page.
    writeFileSync(pagePaths(store).stamp, "not json");
    expect(readHtmlStamp(store)).toBeNull();
  });
});
