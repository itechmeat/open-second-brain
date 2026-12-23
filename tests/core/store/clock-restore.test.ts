/**
 * The way out of a damaged saved clock (`core/store/clock-restore.ts`):
 * the clock is set no lower than every record of this device, every other
 * record the receive rule admits and the wall clock; the damaged bytes are
 * kept; and what cannot be read is a refusal that names it.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import {
  ClockRestoreIncompleteError,
  restoreClock,
  type ClockRestoreInput,
} from "../../../src/core/store/clock-restore.ts";
import { clockFilePath, observeClock, readClock } from "../../../src/core/store/clock-store.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { readShard } from "../../../src/core/store/reader.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import {
  compareHlc,
  compareRecords,
  HLC_MAX_DRIFT_MS,
  parseHlc,
  StoreClockDamagedError,
  type StoreRecord,
} from "../../../src/core/store-engine/index.ts";
import { blobLine, line } from "../../contract/store-door/fixtures.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";

const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);
const OWN = "events/dev-a/2026-01.jsonl";
const PEER = "events/dev-peer/2026-01.jsonl";

let env: StoreEnv;
let store: StoreHandle;
let clock: string;

beforeEach(() => {
  env = makeStoreEnv("o2b-clock-restore-", { legacyTree: false });
  store = openStore({ root: env.storeRoot, device: "dev-a" });
  clock = clockFilePath(store.deviceStateDir, "dev-a");
});
afterEach(() => env.cleanup());

function put(rel: string, text: string, partition: "shared" | "private" = "shared"): string {
  const path = join(env.storeRoot, partition, ...rel.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, text);
  return path;
}

function damage(text = "{not a clock"): void {
  mkdirSync(dirname(clock), { recursive: true });
  writeFileSync(clock, text);
}

function restore(options: Partial<ClockRestoreInput> = {}) {
  return restoreClock({
    root: store.root,
    deviceStateDir: store.deviceStateDir,
    device: "dev-a",
    partitions: store.partitions,
    now: () => NOW,
    ...options,
  });
}

function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error("nothing was thrown");
}

const own = (physical: number, id: number): string => line({ device: "dev-a", physical, id });
const peer = (physical: number, id: number): string => line({ device: "dev-peer", physical, id });

describe("the floor", () => {
  test("is this device's newest record in any partition, however far ahead of the wall clock", () => {
    const ahead = NOW + 40 * HLC_MAX_DRIFT_MS;
    put(OWN, own(NOW - 5, 1));
    put("events/dev-a/2026-02.jsonl", own(ahead, 2), "private");
    damage();
    const result = restore();
    expect(result.status).toBe("restored");
    expect(result.clock).toEqual({ physical: ahead, counter: 0 });
    expect(readClock(store.deviceStateDir, "dev-a")).toEqual(result.clock);
    expect(result.aheadMs).toBe(ahead - NOW);
  });

  test("is a peer's record within the drift bound, and never one beyond it", () => {
    put(PEER, peer(NOW + HLC_MAX_DRIFT_MS, 1) + peer(NOW + HLC_MAX_DRIFT_MS + 1, 2));
    damage();
    const result = restore();
    expect(result.clock).toEqual({ physical: NOW + HLC_MAX_DRIFT_MS, counter: 0 });
    expect(result.aheadMs).toBe(0);
  });

  test("a peer's records beyond the drift bound are named, with their number and the reason", () => {
    const beyond = NOW + HLC_MAX_DRIFT_MS + 1;
    put(PEER, peer(NOW, 1) + peer(beyond, 2) + peer(beyond + 5, 3));
    put(PEER, peer(beyond, 4), "private");
    damage();
    const { leftOut } = restore();
    expect(leftOut.map(({ shard, records }) => ({ shard, records }))).toEqual([
      { shard: `shared/${PEER}`, records: 2 },
      { shard: `private/${PEER}`, records: 1 },
    ]);
    for (const { reason } of leftOut) expect(reason).toContain("ahead of this machine's date");
  });

  test("a record of this device in a shard of another month is not taken over, but named", () => {
    const elsewhere = Date.UTC(2126, 0, 15);
    put(OWN, own(NOW - 5, 1) + own(elsewhere, 2) + own(elsewhere + 1, 3));
    damage();
    const refused = thrownBy(() => restore()) as ClockRestoreIncompleteError;
    expect(refused).toBeInstanceOf(ClockRestoreIncompleteError);
    expect(refused.shards).toHaveLength(1);
    expect(refused.message).toContain(`shared/${OWN}`);
    expect(refused.message).toContain("2 records");
    expect(refused.message).toContain("2126-01");
    expect(readFileSync(clock, "utf8")).toBe("{not a clock");
    const forced = restore({ force: true });
    expect(forced.clock).toEqual({ physical: NOW, counter: 0 });
    expect(forced.uncounted).toEqual([...refused.shards]);
  });

  test("every month the records of one shard are stamped for is named", () => {
    put(OWN, own(Date.UTC(2126, 0, 15), 2) + own(Date.UTC(2127, 2, 15), 3));
    damage();
    const refused = thrownBy(() => restore()) as ClockRestoreIncompleteError;
    expect(refused.message).toContain("2 records are stamped for 2126-01, 2127-03");
  });

  test("a peer's record in a shard of another month is left out and named", () => {
    put("events/dev-peer/2025-12.jsonl", peer(NOW + 5, 1));
    damage();
    const result = restore();
    expect(result.clock).toEqual({ physical: NOW, counter: 0 });
    expect(result.leftOut).toHaveLength(1);
    expect(result.leftOut[0]!.reason).toContain("2026-01");
  });

  test("the wall clock past the last year a shard is named by is refused, and nothing is saved", () => {
    damage();
    expect(() => restore({ now: () => Date.UTC(10_000, 0, 1) })).toThrow(/year 9999/);
    expect(readFileSync(clock, "utf8")).toBe("{not a clock");
  });

  test("is the wall clock when every record is behind it", () => {
    put(OWN, own(NOW - 5, 1));
    damage();
    expect(restore().clock).toEqual({ physical: NOW, counter: 0 });
  });

  test("counts a record whose body has not arrived, without a refusal", () => {
    put(OWN, blobLine({ device: "dev-a", physical: NOW + 70_000, id: 1 }).line);
    damage();
    expect(restore().clock.physical).toBe(NOW + 70_000);
  });
});

test("the next record orders after every record of this device, with the wall clock behind", () => {
  const input = {
    partition: "shared",
    stream: "events",
    kind: "note-set",
    agent: "tester",
    body: { text: "one" },
  } as const;
  const last = appendRecord(store, input, { now: () => NOW + 60_000 }).record;
  damage();
  expect(() => appendRecord(store, input, { now: () => NOW })).toThrow(StoreClockDamagedError);
  restore();
  const next = appendRecord(store, input, { now: () => NOW }).record;
  expect(compareHlc(parseHlc(next.hlc)!, parseHlc(last.hlc)!)).toBeGreaterThan(0);
});

describe("the file", () => {
  test("keeps the damaged bytes beside the new clock", () => {
    damage("half a clo");
    const { kept } = restore();
    expect(kept).toStartWith(`${clock}.damaged-`);
    expect(readFileSync(kept!, "utf8")).toBe("half a clo");
  });

  test("is never gone: a stop before the replacement leaves the damaged file and the refusal", () => {
    damage("half a clo");
    const stop = new Error("stopped");
    const rename = spyOn(fs, "renameSync").mockImplementation(() => {
      throw stop;
    });
    try {
      expect(thrownBy(() => restore())).toBe(stop);
    } finally {
      rename.mockRestore();
    }
    expect(readFileSync(clock, "utf8")).toBe("half a clo");
    const input = {
      partition: "shared",
      stream: "events",
      kind: "k",
      agent: "t",
      body: {},
    } as const;
    expect(() => appendRecord(store, input)).toThrow(StoreClockDamagedError);
    Bun.sleepSync(2); // the kept copy is named by the millisecond
    expect(restore().status).toBe("restored");
  });

  test("is replaced under the clock lock: a restore waits for its holder and then gives up", () => {
    damage("half a clo");
    const waited = process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"];
    process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"] = "50";
    const release = acquireDirLock(clock, {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: 0,
      label: "store lock",
      remedy: "-",
    });
    try {
      expect(thrownBy(() => restore())).toMatchObject({ code: "ELOCKED" });
      expect(readFileSync(clock, "utf8")).toBe("half a clo");
      expect(readdirSync(dirname(clock)).filter((n) => n.includes(".damaged-"))).toEqual([]);
    } finally {
      release();
      if (waited === undefined) delete process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"];
      else process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"] = waited;
    }
    expect(restore().status).toBe("restored");
  });

  test("is set when it is missing, and nothing is kept", () => {
    put(OWN, own(NOW + 9, 1));
    rmSync(clock, { force: true });
    expect(restore()).toEqual({
      status: "restored",
      clock: { physical: NOW + 9, counter: 0 },
      kept: null,
      uncounted: [],
      leftOut: [],
      unreadable: [],
      aheadMs: 0,
    });
  });

  test("is left as it is when it reads, even behind a record", () => {
    damage('{"hlc":"5.0"}\n');
    put(OWN, own(NOW + 9, 1));
    expect(restore()).toEqual({
      status: "valid",
      clock: { physical: 5, counter: 0 },
      kept: null,
      uncounted: [],
      leftOut: [],
      unreadable: [],
      aheadMs: 0,
    });
    expect(readFileSync(clock, "utf8")).toBe('{"hlc":"5.0"}\n');
  });

  test("a clock another process wrote during the scan is only raised", () => {
    damage();
    const later = NOW + 3 * HLC_MAX_DRIFT_MS;
    const now = (): number => {
      // The wall clock is read before the scan; the write below stands for
      // a process that set the file between the first look and the lock.
      writeFileSync(clock, `{"hlc":"${later}.7"}\n`);
      return NOW;
    };
    expect(restore({ now })).toMatchObject({
      clock: { physical: later, counter: 7 },
      kept: null,
    });
  });

  test("that cannot be read is no damaged clock: the error is raised and nothing is replaced", () => {
    rmSync(clock, { force: true });
    mkdirSync(clock, { recursive: true });
    expect(() => restore()).toThrow();
    expect(readdirSync(dirname(clock))).toEqual(["dev-a.json"]);
  });
});

describe("a store that does not read whole", () => {
  function refusal(): ClockRestoreIncompleteError {
    try {
      restore();
    } catch (err) {
      expect(err).toBeInstanceOf(ClockRestoreIncompleteError);
      return err as ClockRestoreIncompleteError;
    }
    throw new Error("the restore was not refused");
  }

  test("a bad line in the middle refuses, names the shard and keeps the damaged file", () => {
    put(OWN, `${own(NOW, 1)}not a record\n${own(NOW + 1, 2)}`);
    damage("half a clo");
    const err = refusal();
    expect(err.shards.map((s) => s.shard)).toEqual([`shared/${OWN}`]);
    expect(err.message).toContain(`shared/${OWN}`);
    expect(err.message).toContain("--force");
    expect(readFileSync(clock, "utf8")).toBe("half a clo");
    expect(readdirSync(dirname(clock)).filter((name) => name.includes("damaged"))).toEqual([]);
  });

  test("--force sets the clock from the rest and names what was not counted", () => {
    put(OWN, `${own(NOW, 1)}not a record\n${own(NOW + 8, 2)}`);
    damage();
    const result = restore({ force: true });
    expect(result.clock.physical).toBe(NOW + 8);
    expect(result.uncounted.map((s) => s.shard)).toEqual([`shared/${OWN}`]);
  });

  test("a finished last line that does not verify refuses; one cut short does not", () => {
    const path = put(OWN, `${own(NOW, 1)}{"id":"cut`);
    damage();
    expect(restore().uncounted).toEqual([]);
    damage();
    appendFileSync(path, "\n");
    expect(refusal().shards.map((s) => s.shard)).toEqual([`shared/${OWN}`]);
  });

  test("a shard this machine read before and that is gone refuses", () => {
    const path = put(PEER, peer(NOW, 1));
    damage();
    restore();
    rmSync(path);
    damage();
    expect(refusal().shards.map((s) => s.shard)).toEqual([`shared/${PEER}`]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a stream folder that cannot be listed refuses, and the others are still counted with --force",
    () => {
      const peerDir = dirname(put(PEER, peer(NOW, 1)));
      put("log/dev-a/2026-01.jsonl", own(NOW + 8, 2));
      damage();
      chmodSync(peerDir, 0o000);
      try {
        expect(refusal().shards.length).toBe(1);
        expect(restore({ force: true }).clock.physical).toBe(NOW + 8);
      } finally {
        chmodSync(peerDir, 0o700);
      }
    },
  );

  for (const [folder, shard] of [
    ["events", PEER],
    ["ledgers", "ledgers/a-ledger/dev-a/2026-01.jsonl"],
  ] as const) {
    test.skipIf(CHMOD_CANNOT_DENY)(
      `the folder ${folder} that cannot be listed is named once, not each shard read there before`,
      () => {
        put(shard, shard === PEER ? peer(NOW, 1) : own(NOW, 1));
        damage();
        restore();
        damage();
        const path = join(env.storeRoot, "shared", folder);
        chmodSync(path, 0o000);
        try {
          expect(refusal().shards.map((s) => s.shard)).toEqual([`shared/${folder}`]);
        } finally {
          chmodSync(path, 0o700);
        }
      },
    );
  }

  test.skipIf(CHMOD_CANNOT_DENY)("a shard that cannot be opened refuses, and is named", () => {
    const path = put(OWN, own(NOW + 5, 1));
    damage();
    chmodSync(path, 0o000);
    try {
      const { shards } = refusal();
      expect(shards.map((s) => s.shard)).toEqual([`shared/${OWN}`]);
      expect(shards[0]!.reason).toContain("cannot be read");
    } finally {
      chmodSync(path, 0o600);
    }
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a folder of ledgers that cannot be listed refuses, and the streams are still counted",
    () => {
      const ledgers = join(env.storeRoot, "shared", "ledgers");
      put("ledgers/a-ledger/dev-a/2026-01.jsonl", own(NOW + 9, 1));
      put(OWN, own(NOW + 8, 2));
      damage();
      chmodSync(ledgers, 0o000);
      try {
        expect(refusal().shards.map((s) => s.shard)).toEqual(["shared/ledgers"]);
        expect(restore({ force: true }).clock.physical).toBe(NOW + 8);
      } finally {
        chmodSync(ledgers, 0o700);
      }
    },
  );
});

describe("the older clock code", () => {
  test("an observation over a damaged clock saves nothing and the file keeps its bytes", () => {
    damage("half a clo");
    const remote = { physical: NOW + 1, counter: 0 };
    expect(observeClock(store.deviceStateDir, "dev-a", remote, () => NOW)).toBeNull();
    expect(readFileSync(clock, "utf8")).toBe("half a clo");
    expect(existsSync(`${clock}.lock`)).toBe(false);
  });
});

describe("a line stamped past the largest counter", () => {
  const LARGEST = 9_999_999_999;
  const AT = NOW + 60_000;
  /** What an older release wrote after the largest counter: a stamp no reader accepts. */
  const overlong = (device: string, physical: number, id: number, counter = LARGEST + 1): string =>
    line({ device, physical, counter: 0, id }).replace(
      `"hlc":"${physical}.0"`,
      `"hlc":"${physical}.${counter}"`,
    );
  const readable = (): StoreRecord[] =>
    readShard(join(store.root, "shared", OWN), { partitionRoot: join(store.root, "shared") })
      .records.map((r) => r.record)
      .filter((r) => r.device === "dev-a");

  for (const [name, after] of [
    ["the last line", ""],
    ["a line before others", own(NOW - 1, 9)],
  ] as const) {
    test(`${name}: restore goes past it without --force, names it and changes no line`, () => {
      const path = put(
        OWN,
        line({ device: "dev-a", physical: AT, counter: LARGEST, id: 1 }) +
          overlong("dev-a", AT, 2) +
          after,
      );
      const bytes = readFileSync(path, "utf8");
      damage(`{"hlc":"${AT}.${LARGEST + 1}"}`);
      const result = restore();
      expect(result.clock).toEqual({ physical: AT + 1, counter: 0 });
      expect(result.uncounted).toEqual([]);
      expect(result.unreadable).toHaveLength(1);
      expect(result.unreadable[0]!.shard).toBe(`shared/${OWN}`);
      expect(result.unreadable[0]!.reason).toContain(`${AT}.${LARGEST + 1}`);
      const before = readable();
      const input = {
        partition: "shared",
        stream: "events",
        kind: "k",
        agent: "t",
        body: {},
      } as const;
      const next = appendRecord(store, input, { now: () => NOW }).record;
      expect(readFileSync(path, "utf8").startsWith(bytes)).toBe(true);
      const now = readable();
      expect(now.map((r) => r.id)).toEqual([...before.map((r) => r.id), next.id]);
      for (const r of before) expect(compareRecords(r, next)).toBeLessThan(0);
      expect(compareHlc(parseHlc(next.hlc)!, { physical: AT, counter: LARGEST })).toBeGreaterThan(
        0,
      );
    });
  }

  test("with --force, beside another damaged line, the next record is readable too", () => {
    put(OWN, `${overlong("dev-a", AT, 2)}not a record\n${own(NOW - 1, 3)}`);
    damage();
    expect(() => restore()).toThrow(ClockRestoreIncompleteError);
    expect(restore({ force: true }).clock).toEqual({ physical: AT + 1, counter: 0 });
    const input = {
      partition: "shared",
      stream: "events",
      kind: "k",
      agent: "t",
      body: {},
    } as const;
    const next = appendRecord(store, input, { now: () => NOW }).record;
    expect(readable().map((r) => r.id)).toContain(next.id);
  });

  test("behind a damaged line, and in the last millisecond of a month, it still counts", () => {
    const end = Date.UTC(2026, 1, 1) - 1;
    put(OWN, `not a record\n${overlong("dev-a", end, 2)}`);
    damage();
    const forced = restore({ force: true });
    expect(forced.clock).toEqual({ physical: end + 1, counter: 0 });
    expect(forced.uncounted).toHaveLength(1);
    expect(forced.unreadable).toHaveLength(1);
  });

  test("another fault in the same line stays a refusal", () => {
    put(OWN, overlong("dev-a", AT, 2).replace('"agent":', '"agnt":'));
    damage();
    expect(() => restore()).toThrow(ClockRestoreIncompleteError);
  });

  test("a peer's such line is read the same way, within the drift bound only", () => {
    put(PEER, overlong("dev-peer", AT, 2));
    damage();
    const result = restore();
    expect(result.clock).toEqual({ physical: AT + 1, counter: 0 });
    expect(result.unreadable).toHaveLength(1);
  });
});
