/**
 * The way out of a damaged saved clock (`core/store/clock-restore.ts`):
 * the clock is set no lower than every record of this device, every other
 * record the receive rule admits and the wall clock; the damaged bytes are
 * kept; and what cannot be read is a refusal that names it.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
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
import { openStore, type StoreHandle } from "../../../src/core/store/store-open.ts";
import {
  compareHlc,
  HLC_MAX_DRIFT_MS,
  parseHlc,
  StoreClockDamagedError,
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

const own = (physical: number, id: number): string => line({ device: "dev-a", physical, id });
const peer = (physical: number, id: number): string => line({ device: "dev-peer", physical, id });

describe("the floor", () => {
  test("is this device's newest record in any partition, however far ahead of the wall clock", () => {
    const ahead = NOW + 40 * HLC_MAX_DRIFT_MS;
    put(OWN, own(NOW - 5, 1));
    put(OWN, own(ahead, 2), "private");
    damage();
    const result = restore();
    expect(result.status).toBe("restored");
    expect(result.clock).toEqual({ physical: ahead, counter: 0 });
    expect(readClock(store.deviceStateDir, "dev-a")).toEqual(result.clock);
  });

  test("is a peer's record within the drift bound, and never one beyond it", () => {
    put(PEER, peer(NOW + HLC_MAX_DRIFT_MS, 1) + peer(NOW + HLC_MAX_DRIFT_MS + 1, 2));
    damage();
    expect(restore().clock).toEqual({ physical: NOW + HLC_MAX_DRIFT_MS, counter: 0 });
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

  test("is set when it is missing, and nothing is kept", () => {
    put(OWN, own(NOW + 9, 1));
    rmSync(clock, { force: true });
    expect(restore()).toEqual({
      status: "restored",
      clock: { physical: NOW + 9, counter: 0 },
      kept: null,
      uncounted: [],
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
});

describe("the older clock code", () => {
  test("an observation over a damaged clock is refused and the file keeps its bytes", () => {
    damage("half a clo");
    const remote = { physical: NOW + 1, counter: 0 };
    expect(() => observeClock(store.deviceStateDir, "dev-a", remote, () => NOW)).toThrow(
      StoreClockDamagedError,
    );
    expect(readFileSync(clock, "utf8")).toBe("half a clo");
    expect(existsSync(`${clock}.lock`)).toBe(false);
  });
});
