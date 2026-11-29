/**
 * The HTML page's publisher against the leave of the private partition
 * (task-board WP17, task 17.2, second half; design D20.7, D20.8, Context
 * 12, Limits 20; spec board-html-page "The publisher publishes only what
 * the machine still holds", "A lost private partition removes the page
 * without the store").
 *
 * Every barrier is a spy that forwards to the real function and runs the
 * other side of the race inside it: the publisher is synchronous, so the
 * leave runs while the publisher is paused at that step. The leave is
 * `leavePartition`, called in this process (closing review part 4 finding
 * 6); the lock it takes over leaves the publisher's refresh timer behind,
 * which `withLockTimersCleared` clears (see `fixtures/html-publish.ts`).
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { publishBoardHtml, readHtmlStamp } from "../../../src/core/board/html-state.ts";
import * as renderHtml from "../../../src/core/board/render-html.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import {
  handle,
  leaveWhileStalled,
  pagePaths,
  spyPageRenames,
  spyPublisherReads,
  stampAt,
  withLockTimersCleared,
  writeAlways,
} from "./fixtures/html-publish.ts";
import { card, writeSource } from "./fixtures/projection.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string): StoreEnv {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  card(env.vault, "A private card");
  return env;
}

const S1 = stampAt("2026-06-19T10:00:00.000Z");
const S2 = stampAt("2026-06-19T11:00:00.000Z");

describe("a publisher that stalls while the leave runs", () => {
  test("paused after its first read and its projection while the lock ages past the stale time and the leave takes it over: its second read differs, it writes neither the page nor the stamp, and the page's path holds no file", () => {
    const e = setup("osb-html-stall-");
    const store = handle(e.storeRoot);
    const paths = pagePaths(store);
    expect("answer" in publishBoardHtml(store, e.vault, writeAlways(S1), {})).toBe(true);
    const reads: string[][] = [];
    const restoreReads = spyPublisherReads((_n, read) => {
      const found = read();
      reads.push([...found.held].toSorted());
      return found;
    });
    const realRender = renderHtml.renderBoardHtml;
    // The barrier: after the first read and the projection (the render comes next).
    const renders = spyOn(renderHtml, "renderBoardHtml").mockImplementation((answer) => {
      leaveWhileStalled(store);
      return realRender(answer);
    });
    let published: ReturnType<typeof publishBoardHtml>;
    try {
      published = withLockTimersCleared(() =>
        publishBoardHtml(store, e.vault, writeAlways(S2), {}),
      );
    } finally {
      restoreReads();
      renders.mockRestore();
    }
    expect(reads[0]).toEqual(["private", "shared"]);
    expect(reads[1]).toEqual(["shared"]);
    expect("answer" in published).toBe(false);
    expect(existsSync(paths.page)).toBe(false);
    expect(existsSync(paths.stamp)).toBe(false);
  });
});

describe("the staging fence", () => {
  test("the staging directory is made in board/html-stage/ before the first read, and never again", () => {
    const e = setup("osb-html-stage-once-");
    const store = handle(e.storeRoot);
    const paths = pagePaths(store);
    const staged: string[][] = [];
    const restoreReads = spyPublisherReads((_n, read) => {
      staged.push(existsSync(paths.stage) ? readdirSync(paths.stage) : []);
      return read();
    });
    try {
      expect("answer" in publishBoardHtml(store, e.vault, writeAlways(S1), {})).toBe(true);
    } finally {
      restoreReads();
    }
    expect(staged).toHaveLength(3);
    expect(staged[0]).toHaveLength(1);
    // The same one directory at every read: made once.
    for (const seen of staged) expect(seen).toEqual(staged[0]!);
    expect(readdirSync(paths.stage)).toEqual([]);
  });

  test("a publisher paused after its second read and its staged write, before the rename, while the leave takes the lock over: a reader finds no page, the staging directory is gone, the rename fails ENOENT, neither page nor stamp is written, { busy: true }, and the reader again finds no file", () => {
    const e = setup("osb-html-fence-rename-");
    const store = handle(e.storeRoot);
    const paths = pagePaths(store);
    expect("answer" in publishBoardHtml(store, e.vault, writeAlways(S1), {})).toBe(true);
    const atBarrier: Array<{ page: boolean; stage: boolean }> = [];
    const failures: string[] = [];
    const restoreRenames = spyPageRenames(store, (_target, rename) => {
      if (atBarrier.length === 0) {
        leaveWhileStalled(store);
        atBarrier.push({ page: existsSync(paths.page), stage: existsSync(paths.stage) });
      }
      try {
        rename();
      } catch (err) {
        failures.push(String((err as NodeJS.ErrnoException).code));
        throw err;
      }
    });
    let published: ReturnType<typeof publishBoardHtml>;
    try {
      published = withLockTimersCleared(() =>
        publishBoardHtml(store, e.vault, writeAlways(S2), {}),
      );
    } finally {
      restoreRenames();
    }
    expect(atBarrier).toEqual([{ page: false, stage: false }]);
    expect(failures).toEqual(["ENOENT"]);
    expect(published).toEqual({ busy: true });
    expect(existsSync(paths.page)).toBe(false);
    expect(existsSync(paths.stamp)).toBe(false);
  });

  test("the same with the barrier before the staged write: its exclusive create fails with ENOENT, nothing is written, { busy: true }", () => {
    const e = setup("osb-html-fence-create-");
    const store = handle(e.storeRoot);
    const paths = pagePaths(store);
    expect("answer" in publishBoardHtml(store, e.vault, writeAlways(S1), {})).toBe(true);
    const restoreReads = spyPublisherReads((n, read) => {
      const found = read();
      // The second read agrees with the first; the leave runs right after it.
      if (n === 2) leaveWhileStalled(store);
      return found;
    });
    let published: ReturnType<typeof publishBoardHtml>;
    try {
      published = withLockTimersCleared(() =>
        publishBoardHtml(store, e.vault, writeAlways(S2), {}),
      );
    } finally {
      restoreReads();
    }
    expect(published).toEqual({ busy: true });
    expect(existsSync(paths.page)).toBe(false);
    expect(existsSync(paths.stamp)).toBe(false);
    expect(existsSync(paths.stage)).toBe(false);
  });

  test("a publisher that starts after the leave answers needs-private and writes no page, on the old handle and on a new one", () => {
    const e = setup("osb-html-after-leave-");
    const store = handle(e.storeRoot);
    expect("answer" in publishBoardHtml(store, e.vault, writeAlways(S1), {})).toBe(true);
    withLockTimersCleared(() => leaveWhileStalled(store));
    expect(publishBoardHtml(store, e.vault, writeAlways(S2), {})).toEqual({
      refused: "needs-private",
    });
    expect(publishBoardHtml(handle(e.storeRoot), e.vault, writeAlways(S2), {})).toEqual({
      refused: "needs-private",
    });
    expect(existsSync(pagePaths(store).page)).toBe(false);
  });
});

describe("a read of the held partitions that fails", () => {
  test.skipIf(CHMOD_CANNOT_DENY)(
    "the private partition's store.json made unreadable between the two reads (POSIX only): the read throws EACCES, nothing is published, { busy: true }",
    () => {
      const e = setup("osb-html-unknown-");
      const store = handle(e.storeRoot);
      expect("answer" in publishBoardHtml(store, e.vault, writeAlways(S1), {})).toBe(true);
      const before = readHtmlStamp(store);
      const identity = join(e.storeRoot, "private", "store.json");
      const errors: string[] = [];
      const restoreReads = spyPublisherReads((n, read) => {
        if (n === 2) chmodSync(identity, 0o000);
        try {
          return read();
        } catch (err) {
          errors.push(String((err as NodeJS.ErrnoException).code));
          throw err;
        }
      });
      let published: ReturnType<typeof publishBoardHtml>;
      try {
        published = publishBoardHtml(store, e.vault, writeAlways(S2), {});
      } finally {
        restoreReads();
        chmodSync(identity, 0o644);
      }
      expect(errors).toEqual(["EACCES"]);
      expect(published).toEqual({ busy: true });
      expect(readHtmlStamp(store)).toEqual(before);
    },
  );
});

describe("a loss without the leave, right before the rename (lead ruling D30.7)", () => {
  test("the private partition's store.json removed by hand between the second read and the rename: the rename succeeds, the third read differs, the page and the stamp are removed, and the path holds no file when it returns", () => {
    const e = setup("osb-html-third-read-");
    const store = handle(e.storeRoot);
    const paths = pagePaths(store);
    const renamed: string[] = [];
    const restoreRenames = spyPageRenames(store, (target, rename) => {
      if (renamed.length === 0) rmSync(join(e.storeRoot, "private"), { recursive: true });
      rename();
      renamed.push(target);
    });
    let published: ReturnType<typeof publishBoardHtml>;
    try {
      published = publishBoardHtml(store, e.vault, writeAlways(S1), {});
    } finally {
      restoreRenames();
    }
    expect(renamed[0]).toBe(paths.page);
    expect("answer" in published).toBe(false);
    expect(existsSync(paths.page)).toBe(false);
    expect(existsSync(paths.stamp)).toBe(false);
  });
});
