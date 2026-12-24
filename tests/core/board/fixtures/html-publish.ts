/**
 * Test helper for the HTML page's publisher (task-board WP17): the page's
 * paths on a store handle, a publication of the common board that writes a
 * stamp, the leave of the private partition run in the test process, the
 * lock's age, and the capture of the lock refresh timers a takeover in the
 * same process leaves behind. Nothing here keeps state between tests.
 *
 * A lock taken over by a second holder in the same process keeps the first
 * holder's `proper-lockfile` refresh timer (an unreferenced 30 s timer whose
 * release can no longer find its lock); when it fires it reports the lock
 * compromised. Between processes, the case these tests stand for, each
 * process clears its own timer on release. {@link withLockTimersCleared}
 * records every timer started while it runs and clears them after it.
 */
import { spyOn } from "bun:test";
import { existsSync, mkdirSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../../helpers/own-store.ts";
import type { HtmlStamp, BoardHtmlPublish } from "../../../../src/core/board/index.ts";
import * as projection from "../../../../src/core/board/projection.ts";
import * as fsAtomic from "../../../../src/core/fs-atomic.ts";
import * as storeOpen from "../../../../src/core/store/store-open.ts";
import type { BoardReadContext } from "../../../../src/core/board/show-answer.ts";
import { VIEW_TARGET_HOST } from "../../../../src/core/config.ts";
import { STORE_LOCK_STALE_MS } from "../../../../src/core/store/local-lock.ts";
import { leavePartition } from "../../../../src/core/store/partition-leave.ts";
import { PARTITION_DEPARTURE } from "../../../helpers/partition-departure.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import {
  BOARD_HTML_LOCK_REL,
  BOARD_HTML_REL,
  BOARD_HTML_STAGE_REL,
  BOARD_HTML_STAMP_REL,
} from "../../../../src/core/store/store-paths.ts";

/** The paths of the page on `store`. */
export function pagePaths(store: StoreHandle): {
  readonly dir: string;
  readonly page: string;
  readonly stamp: string;
  readonly lock: string;
  readonly stage: string;
} {
  return {
    dir: join(store.deviceStateDir, "board"),
    page: join(store.deviceStateDir, BOARD_HTML_REL),
    stamp: join(store.deviceStateDir, BOARD_HTML_STAMP_REL),
    lock: join(store.deviceStateDir, BOARD_HTML_LOCK_REL),
    stage: join(store.deviceStateDir, BOARD_HTML_STAGE_REL),
  };
}

/** A store handle of `root` as this device (`dev-a`). */
export function handle(root: string, device = "dev-a"): StoreHandle {
  return openStore({ root, device });
}

/** The context of this machine's own read at local reach. */
export function machineContext(now: Date = new Date()): BoardReadContext {
  return { source: OWN_STORE, readable: () => true, now, project: null, captureProject: null };
}

/** A stamp of the common board opened at `at`. */
export function stampAt(at: string): HtmlStamp {
  return { opened_at: at, board: "common", slice: "board" };
}

/** A publication of the common board that always writes, with the stamp `stamp`. */
export function writeAlways(stamp: HtmlStamp, now?: Date): BoardHtmlPublish {
  return {
    level: { kind: "common" },
    slice: "board",
    context: machineContext(now),
    view: VIEW_TARGET_HOST,
    decide: () => stamp,
  };
}

/** Age the page's lock directory past the stale time, as a stalled holder's would be. */
export function ageLock(store: StoreHandle): void {
  const old = new Date(Date.now() - STORE_LOCK_STALE_MS - 5_000);
  utimesSync(pagePaths(store).lock, old, old);
}

/** Take the lock directory as another process holding it now would: a fresh directory. */
export function holdLockElsewhere(store: StoreHandle): () => void {
  const { dir, lock } = pagePaths(store);
  mkdirSync(dir, { recursive: true });
  mkdirSync(lock);
  return () => rmSync(lock, { recursive: true, force: true });
}

/**
 * Remove the private partition's folder by hand, its identity file with it
 * (the step before the leave verb): every open of the store then refuses
 * with `HeldPartitionLostError` until the leave runs.
 */
export function dropPrivateIdentity(root: string): void {
  rmSync(join(root, "private"), { recursive: true, force: true });
}

/**
 * The leave of the private partition, in this process, while another
 * holder's lock has aged past the stale time: its identity file removed,
 * then `leavePartition`.
 */
export function leaveWhileStalled(store: StoreHandle): void {
  if (existsSync(pagePaths(store).lock)) ageLock(store);
  dropPrivateIdentity(store.root);
  leavePartition({ ...PARTITION_DEPARTURE, root: store.root, partition: "private" });
}

/**
 * Run `fn` with every timer it starts recorded, and clear them after it:
 * see the module docblock.
 */
export function withLockTimersCleared<T>(fn: () => T): T {
  const handles: Array<ReturnType<typeof setTimeout>> = [];
  const real = globalThis.setTimeout;
  const spy = spyOn(globalThis, "setTimeout").mockImplementation(((
    ...args: Parameters<typeof setTimeout>
  ) => {
    const timer = real(...args);
    handles.push(timer);
    return timer;
  }) as typeof setTimeout);
  try {
    return fn();
  } finally {
    spy.mockRestore();
    for (const timer of handles) clearTimeout(timer);
  }
}

type HeldFound = ReturnType<typeof storeOpen.heldPartitionsChecked>;

/**
 * Spy on the publisher's own reads of the held partitions: `onRead(n,
 * read)` runs for its n-th read (from 1) and answers in its place, `read`
 * being the real read. The reads the projection's own store opens make
 * inside `buildBoard` go to the real function. Returns the restore.
 */
export function spyPublisherReads(
  onRead: (n: number, read: () => HeldFound) => HeldFound,
): () => void {
  let building = 0;
  let n = 0;
  const realHeld = storeOpen.heldPartitionsChecked;
  const realBuild = projection.buildBoard;
  const held = spyOn(storeOpen, "heldPartitionsChecked").mockImplementation((root) => {
    if (building > 0) return realHeld(root);
    n += 1;
    return onRead(n, () => realHeld(root));
  });
  const build = spyOn(projection, "buildBoard").mockImplementation((...args) => {
    building += 1;
    try {
      return realBuild(...args);
    } finally {
      building -= 1;
    }
  });
  return () => {
    held.mockRestore();
    build.mockRestore();
  };
}

/**
 * Spy on the renames that put the page (or its stamp) of `store` in place:
 * `onRename(target, rename)` runs for each and does the rename itself
 * through `rename`; every other rename (a lock's holder record) goes to the
 * real function. Returns the restore.
 */
export function spyPageRenames(
  store: StoreHandle,
  onRename: (target: string, rename: () => void) => void,
): () => void {
  const { page, stamp } = pagePaths(store);
  const real = fsAtomic.renameWithRetry;
  const spy = spyOn(fsAtomic, "renameWithRetry").mockImplementation((from, to) => {
    if (to !== page && to !== stamp) return real(from, to);
    return onRename(String(to), () => real(from, to));
  });
  return () => spy.mockRestore();
}
