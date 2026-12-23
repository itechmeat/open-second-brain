/**
 * The quiet notice's day state (task-board, lead ruling on the hook fix
 * report of WP20; design D10.1; `src/core/board/quiet-notice-day.ts`):
 *
 *  - it says "no read of the board for the notice today" in one form, a
 *    date and nothing else, after a notice holding quiet questions was
 *    delivered and after a read for the notice found this device's board
 *    whole with no quiet question to ask (the session start hook's read,
 *    through its source of the board);
 *  - the board's only writer removes it when it appends a record that can
 *    open a quiet question: a `quiet` proposal or an undo; a removal that
 *    fails changes nothing else;
 *  - it leaves with the private partition.
 */
import { TEST_DREAM } from "../../helpers/board-dream.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { runBoardDreamStep } from "../../../src/core/board/dream-step.ts";
import { configuredBoardStore } from "../../../src/core/board/read.ts";
import {
  quietNoticeDayPath,
  recordQuietNoticeDay,
} from "../../../src/core/board/quiet-notice-day.ts";
import { sessionBoardSource } from "../../../src/core/board/session-block.ts";
import {
  BOARD_QUIET_DIGEST_KEY,
  pendingDreamDigest,
} from "../../../src/core/delivery/digest-brief.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { leavePartition } from "../../../src/core/store/partition-leave.ts";
import { PARTITION_DEPARTURE } from "../../helpers/partition-departure.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { ok } from "./fixtures/actions.ts";
import { dropPrivateIdentity } from "./fixtures/html-publish.ts";
import { card } from "./fixtures/projection.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

const DAY_MS = 86_400_000;
/** The day the quiet card is made on; the dream step runs 31 days later. */
const T0 = Date.parse("2026-10-01T09:00:00Z");

let env: StoreEnv | undefined;
let locked: string[] = [];
afterEach(() => {
  for (const path of locked) chmodSync(path, 0o644);
  locked = [];
  setSystemTime();
  env?.cleanup();
  env = undefined;
});

const utcToday = (): string => new Date().toISOString().slice(0, 10);

/** A store with one card made on T0, so the dream step 31 days later finds it quiet. */
function setup(prefix: string): { e: StoreEnv; id: string; storeId: string } {
  const e = (env = makeStoreEnv(prefix));
  setSystemTime(new Date(T0));
  const id = card(e.vault, "Water the plants");
  setSystemTime();
  return { e, id, storeId: configuredBoardStore(OWN_STORE)!.storeId };
}

function dreamStep(e: StoreEnv): void {
  runBoardDreamStep({
    topics: BOARD_TOPICS,
    dream: TEST_DREAM,
    boardHost: BOARD_HOST,
    place: testPlace(),
    vault: e.vault,
    store: configuredBoardStore(OWN_STORE)!,
    nowMs: T0 + 31 * DAY_MS,
    owned: true,
  });
}

/** The read the session start hook makes for its notice: at local reach, with its source of the board. */
function hookRead(e: StoreEnv) {
  return pendingDreamDigest(
    e.vault,
    undefined,
    TRANSPORT_REACH.local,
    sessionBoardSource(e.vault, OWN_STORE),
  );
}

describe("the board's writer removes the day state where a quiet question can open, and only there", () => {
  test("a quiet proposal (the dream step) and an undo (of the ack that answered the question) remove it; an ack and a note leave it", () => {
    const { e, id, storeId } = setup("o2b-quiet-day-writer-");
    const path = quietNoticeDayPath(storeId);
    expect(recordQuietNoticeDay(storeId)).toBe(true);
    dreamStep(e);
    expect(existsSync(path)).toBe(false);
    expect(hookRead(e)?.key).toBe(BOARD_QUIET_DIGEST_KEY);

    expect(recordQuietNoticeDay(storeId)).toBe(true);
    ok(e.vault, { action: "ack", id });
    expect(readFileSync(path, "utf8")).toBe(utcToday());
    ok(e.vault, { action: "undo", id });
    expect(existsSync(path)).toBe(false);
    expect(hookRead(e)?.key).toBe(BOARD_QUIET_DIGEST_KEY);

    expect(recordQuietNoticeDay(storeId)).toBe(true);
    ok(e.vault, { action: "note", id, progress: "Watered the ferns" });
    expect(readFileSync(path, "utf8")).toBe(utcToday());
  });

  test("a removal that fails changes nothing else: the proposal is written, and the question is shown because the state cannot be read", () => {
    const { e, id, storeId } = setup("o2b-quiet-day-unremovable-");
    // A folder with a file in it where the day's file belongs: it can be neither read nor removed.
    const path = quietNoticeDayPath(storeId);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "keep"), "x");
    expect(() => dreamStep(e)).not.toThrow();
    expect(existsSync(join(path, "keep"))).toBe(true);
    const notice = hookRead(e);
    expect(notice?.key).toBe(BOARD_QUIET_DIGEST_KEY);
    expect(notice?.text).toContain(`- keep ${id}: o2b brain board ack ${id}`);
  });
});

describe("a read for the notice that found nothing to ask keeps the day", () => {
  test("only the hook's read keeps it, and only at local reach: a caller without the hook's source of the board, or below local reach, keeps nothing", () => {
    const { e, storeId } = setup("o2b-quiet-day-nothing-");
    const path = quietNoticeDayPath(storeId);
    expect(
      pendingDreamDigest(e.vault, undefined, TRANSPORT_REACH.local, { source: OWN_STORE }),
    ).toBeNull();
    expect(existsSync(path)).toBe(false);
    expect(
      pendingDreamDigest(
        e.vault,
        undefined,
        TRANSPORT_REACH.remote,
        sessionBoardSource(e.vault, OWN_STORE),
      ),
    ).toBeNull();
    expect(existsSync(path)).toBe(false);
    expect(hookRead(e)).toBeNull();
    expect(readFileSync(path, "utf8")).toBe(utcToday());
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a board not read whole keeps nothing, so the next session start reads it again (POSIX only)",
    () => {
      const { e, storeId } = setup("o2b-quiet-day-unread-");
      const dir = join(e.storeRoot, "private", "board", "dev-a");
      const shards = readdirSync(dir).map((name) => join(dir, name));
      for (const shard of shards) chmodSync(shard, 0o000);
      locked.push(...shards);
      expect(hookRead(e)).toBeNull();
      expect(existsSync(quietNoticeDayPath(storeId))).toBe(false);
    },
  );
});

describe("the day state leaves with the private partition", () => {
  test("a day kept by a read that found nothing to ask is removed by the leave of the private partition", () => {
    const { e, storeId } = setup("o2b-quiet-day-leave-");
    expect(hookRead(e)).toBeNull();
    expect(readFileSync(quietNoticeDayPath(storeId), "utf8")).toBe(utcToday());
    dropPrivateIdentity(e.storeRoot);
    expect(
      leavePartition({
        ...PARTITION_DEPARTURE,
        root: e.storeRoot,
        partition: "private",
        vault: e.vault,
      }).left,
    ).toBe(true);
    expect(existsSync(quietNoticeDayPath(storeId))).toBe(false);
  });
});
