/**
 * The leave of the private partition on a store that never had a board
 * page behaves as it did before the page existed (task-board WP17, lead
 * ruling 1 on the review of WP17, finding 3): no `board/` folder is made,
 * no page lock is taken, and the refusals and the result are those of the
 * leave before the page (WP14's tree), also when the board folder or this
 * device's state folder is read-only. The leave takes the page's
 * lock, and makes the page's folder (mode 0700), only when something of
 * the page is present. A wholly read-only device state folder refused the
 * leave before the page existed too (`clear-failed`, from the lock of the
 * seen-shards ledger that lives there), and still does, unchanged.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { isHeldPartitionMarked } from "../../../src/core/store/held-ledger.ts";
import * as localLock from "../../../src/core/store/local-lock.ts";
import { leavePartition, PartitionLeaveRefusal } from "../../../src/core/store/partition-leave.ts";
import { PARTITION_DEPARTURE } from "../../helpers/partition-departure.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { dropPrivateIdentity, handle } from "../board/fixtures/html-publish.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";

let env: StoreEnv | undefined;
let readOnly: string | null = null;
afterEach(() => {
  if (readOnly !== null) chmodSync(readOnly, 0o700);
  readOnly = null;
  env?.cleanup();
  env = undefined;
});

/** The page lock acquisitions `fn` makes. */
function pageLocks<T>(fn: () => T): { readonly value: T; readonly locks: number } {
  const real = localLock.acquireDirLock;
  let locks = 0;
  const spy = spyOn(localLock, "acquireDirLock").mockImplementation((target, options) => {
    if (options?.label === "board page lock") locks += 1;
    return real(target, options);
  });
  try {
    return { value: fn(), locks };
  } finally {
    spy.mockRestore();
  }
}

/** A store that held the private partition and never had a page, its `store.json` removed by hand. */
function neverHadPage(prefix: string) {
  env = makeStoreEnv(prefix);
  const store = handle(env.storeRoot);
  mkdirSync(store.deviceStateDir, { recursive: true });
  dropPrivateIdentity(env.storeRoot);
  return { e: env, store, board: join(store.deviceStateDir, "board") };
}

describe("the records of observed work leave with the private partition", () => {
  /** A machine that watched two sessions, one record written by a version it cannot read. */
  function observed(prefix: string) {
    const held = neverHadPage(prefix);
    const records = join(held.board, "observed-work");
    mkdirSync(records, { recursive: true });
    writeFileSync(join(records, "aa.json"), '{"version":1,"session":"s1"}\n');
    writeFileSync(join(records, "bb.json"), "{");
    return { ...held, records };
  }
  const leave = (e: StoreEnv) =>
    leavePartition({
      ...PARTITION_DEPARTURE,
      root: e.storeRoot,
      partition: "private",
      vault: e.vault,
    });

  test("none is left, whatever version wrote it", () => {
    const { e, records } = observed("o2b-leave-observed-");
    expect(leave(e).left).toBe(true);
    expect(existsSync(records)).toBe(false);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "one that cannot be removed refuses the leave, and the partition is still held",
    () => {
      const { e, records } = observed("o2b-leave-observed-ro-");
      chmodSync(records, 0o500);
      readOnly = records;
      let refusal: unknown = null;
      try {
        leave(e);
      } catch (err) {
        refusal = err;
      }
      expect(refusal).toBeInstanceOf(PartitionLeaveRefusal);
      expect((refusal as PartitionLeaveRefusal).reason).toBe("clear-failed");
      expect((refusal as PartitionLeaveRefusal).message).toContain("observed-work");
      expect(isHeldPartitionMarked(e.storeRoot, "private")).toBe(true);
      chmodSync(records, 0o700);
      readOnly = null;
      expect(leave(e).left).toBe(true);
      expect(existsSync(records)).toBe(false);
    },
  );
});

describe("a leave of a store that never had a page (ruling 1)", () => {
  test("no board folder is made and no page lock is taken; the result is the parent's", () => {
    const { e, board } = neverHadPage("o2b-leave-no-page-");
    const { value, locks } = pageLocks(() =>
      leavePartition({
        ...PARTITION_DEPARTURE,
        root: e.storeRoot,
        partition: "private",
        vault: e.vault,
      }),
    );
    expect(value).toEqual({
      left: true,
      partition: "private",
      cleared: { heldMarker: true, seenShards: 0, digestCaches: false },
    });
    expect(locks).toBe(0);
    expect(existsSync(board)).toBe(false);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a board folder holding only other board files, made read-only: { left: true } as the parent answered, no page lock tried",
    () => {
      const { e, board } = neverHadPage("o2b-leave-no-page-board-ro-");
      mkdirSync(board, { recursive: true });
      writeFileSync(join(board, "scan-ledger.json"), "{}\n", { mode: 0o600 });
      chmodSync(board, 0o500);
      readOnly = board;
      const { value, locks } = pageLocks(() =>
        leavePartition({
          ...PARTITION_DEPARTURE,
          root: e.storeRoot,
          partition: "private",
          vault: e.vault,
        }),
      );
      expect(value).toEqual({
        left: true,
        partition: "private",
        cleared: { heldMarker: true, seenShards: 0, digestCaches: false },
      });
      expect(locks).toBe(0);
      expect(readdirSync(board)).toEqual(["scan-ledger.json"]);
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a read-only device state folder: the parent's refusal (the seen-shards ledger's lock), and no board folder made",
    () => {
      const { e, store, board } = neverHadPage("o2b-leave-no-page-ro-");
      chmodSync(store.deviceStateDir, 0o500);
      readOnly = store.deviceStateDir;
      let refusal: unknown = null;
      const { locks } = pageLocks(() => {
        try {
          return leavePartition({
            ...PARTITION_DEPARTURE,
            root: e.storeRoot,
            partition: "private",
            vault: e.vault,
          });
        } catch (err) {
          refusal = err;
          return null;
        }
      });
      expect(refusal).toBeInstanceOf(PartitionLeaveRefusal);
      expect((refusal as PartitionLeaveRefusal).reason).toBe("clear-failed");
      expect((refusal as PartitionLeaveRefusal).message).toContain("seen-shards");
      expect(locks).toBe(0);
      expect(existsSync(board)).toBe(false);
      expect(isHeldPartitionMarked(e.storeRoot, "private")).toBe(true);
    },
  );
});
