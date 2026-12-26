/**
 * A typed read of the store log passes over the lines whose event type
 * nobody asked for, without parsing them (change session-start-context,
 * design D9): only inside a prefix this machine verified before, and only
 * where the read ends as if every line had been parsed: the same records,
 * the same unreadable shards and the same receive floor.
 */
import * as fc from "fast-check";
import { appendFileSync, cpSync, mkdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { observedClockFloor } from "../../../src/core/store/clock-floor.ts";
import {
  readStoreLogEventsReport,
  unaskedLogLine,
} from "../../../src/core/store/read/log-events.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { bodyChecksum, type StoreRecord } from "../../../src/core/store-engine/index.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import {
  flushVerifiedPrefixes,
  resetVerifiedPrefixesForTests,
  trustVerifiedPrefixes,
} from "../../../src/core/store/verified-prefixes.ts";
import { checkProperty } from "../../helpers/check-property.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  resetVerifiedPrefixesForTests();
  env?.cleanup();
  env = null;
});

const DEVICE = "dev-b";
const SHARD = `log/${DEVICE}/2026-11.jsonl`;
/** The runs of a law write and sync a few small files each, which a loaded disk answers slowly. */
const LAW_BUDGET_MS = 60_000;
const ASKED: ReadonlySet<string> = new Set(["dream", "apply-evidence"]);
const BASE_MS = Date.UTC(2026, 10, 5);

/** How a line is written: as the store writes it, or valid in a way it never does. */
const SHAPES = [
  "plain",
  "spaced",
  "kind-in-payload",
  "kind-repeated",
  "type-repeated",
  "type-escaped",
  "clock-repeated",
  "blob-repeated",
  "blob-pending",
  "compaction",
  "foreign-device",
] as const;

interface Line {
  readonly type: string;
  readonly shape: (typeof SHAPES)[number];
  /** Milliseconds after the base clock: stamps need not grow along a shard. */
  readonly at: number;
}

/** One line of the shard, valid under the envelope rules in every shape but `foreign-device`. */
function lineText(line: Line): string {
  const record = (over: Partial<StoreRecord>, body: Record<string, unknown>): string => {
    const record = {
      v: 1,
      id: newUlid(BASE_MS + line.at),
      hlc: `${BASE_MS + line.at}.0`,
      device: DEVICE,
      agent: "tester",
      kind: "log-event",
      scope: null,
      topic: null,
      sum: bodyChecksum(body),
      body,
      ...over,
    };
    return JSON.stringify(record);
  };
  const event = (type: string, payload: Record<string, unknown> = {}) => ({
    timestamp: new Date(BASE_MS + line.at).toISOString(),
    event_type: type,
    body: { agent: "tester", text: 'a "quoted" line', ...payload },
    vault_id: null,
  });
  const plain = record({}, event(line.type));
  const pending = { $blob: "a".repeat(64), bytes: 10 };
  switch (line.shape) {
    case "plain":
      return plain;
    case "spaced":
      return plain.replace('"event_type":', '"event_type": ');
    case "kind-in-payload":
      return record({}, event(line.type, { kind: "dream", event_type: "dream" }));
    case "kind-repeated":
      return `${plain.slice(0, -1)},"kind":"other"}`;
    case "type-repeated": {
      const body = event("dream");
      return record({}, body).replace(
        '"event_type":"dream",',
        '"event_type":"note","event_type":"dream",',
      );
    }
    case "type-escaped": {
      const body = event("dream");
      return record({}, body).replace(
        '"event_type":"dream",',
        '"event_type":"note","\\u0065vent_type":"dream",',
      );
    }
    case "clock-repeated":
      return `${plain.slice(0, -1)},"hlc":"${BASE_MS + 9_000_000}.0"}`;
    case "blob-repeated":
      return `${plain.slice(0, -1)},"sum":"${pending.$blob}","body":${JSON.stringify(pending)}}`;
    case "blob-pending":
      return record({ sum: pending.$blob, body: pending as never }, {});
    case "compaction":
      return record(
        { kind: "compacted" },
        { replaces: ["log/dev-c/2026-10.jsonl"], into: [SHARD] },
      );
    case "foreign-device":
      return record({ device: "dev-z" }, event(line.type));
  }
}

const line = (shapes: ReadonlyArray<(typeof SHAPES)[number]>): fc.Arbitrary<Line> =>
  fc.record({
    type: fc.constantFrom("note", "session-lifecycle", "dream", "apply-evidence"),
    shape: fc.constantFrom(...shapes),
    at: fc.integer({ min: 0, max: 5_000_000 }),
  });

type Peek = typeof unaskedLogLine;

/** What a fresh process that trusts the verified prefixes reads, and the floor it is left with. */
function readAs(root: string, peek: Peek | null) {
  resetVerifiedPrefixesForTests();
  trustVerifiedPrefixes();
  const read = readStreamRecords(
    root,
    "shared",
    { stream: "log" },
    {
      keep: (r) => r.kind === "log-event" && ASKED.has(String(r.body["event_type"])),
      ...(peek !== null
        ? { passOver: (text: string, device: string | null) => peek(text, device, ASKED) }
        : {}),
    },
  );
  const { pendingKinds, ...rest } = read;
  return { ...rest, pendingKinds: [...pendingKinds], floor: observedClockFloor(root) };
}

const newStore = (): StoreEnv => makeStoreEnv("o2b-unasked-lines-", { legacyTree: false });
const shardPath = (e: StoreEnv): string => join(e.storeRoot, "shared", ...SHARD.split("/"));

/** Write the shard of `e`: `verified` read and remembered, then `tail` appended. */
function fill(e: StoreEnv, verified: ReadonlyArray<Line>, tail: ReadonlyArray<Line>): StoreEnv {
  const path = shardPath(e);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, verified.map((l) => `${lineText(l)}\n`).join(""));
  readAs(e.storeRoot, null);
  flushVerifiedPrefixes();
  appendFileSync(path, tail.map((l) => `${lineText(l)}\n`).join(""));
  return e;
}

const storeWith = (verified: ReadonlyArray<Line>, tail: ReadonlyArray<Line>): StoreEnv =>
  fill(newStore(), verified, tail);

/**
 * Whether the law holds for `peek` over `numRuns` generated shards, up to the
 * first that breaks it. One store serves every run, with the state of a new
 * one put back before each: setting a store up syncs its files, and hundreds
 * of them take a slow disk most of a minute.
 */
async function lawRun(peek: Peek, numRuns: number) {
  env = newStore();
  const state = join(env.parent, "state");
  const untouched = join(env.parent, "state-of-a-new-store");
  mkdirSync(state, { recursive: true });
  cpSync(state, untouched, { recursive: true });
  const fresh = (e: StoreEnv): StoreEnv => {
    rmSync(state, { recursive: true, force: true });
    cpSync(untouched, state, { recursive: true });
    rmSync(shardPath(e), { force: true });
    return e;
  };
  const store = env;
  return await checkProperty(
    law(peek, () => fresh(store)),
    { numRuns, endOnFailure: true },
  );
}

const verifiedShapes = SHAPES.filter((shape) => shape !== "foreign-device");
const law = (peek: Peek, store: () => StoreEnv) =>
  fc.property(
    fc.array(line(verifiedShapes), { minLength: 1, maxLength: 12 }),
    fc.array(line(SHAPES), { maxLength: 4 }),
    fc.integer({ min: 0, max: 60 }),
    (verified, tail, cut) => {
      const e = fill(store(), verified, tail);
      // The end of the shard may still be arriving.
      const path = shardPath(e);
      if (tail.length > 0 && cut > 0) truncateSync(path, Bun.file(path).size - cut);
      expect(readAs(e.storeRoot, peek)).toEqual(readAs(e.storeRoot, null));
    },
  );

describe("a typed read of the store log", () => {
  test(
    "returns what a read that parses every line returns",
    async () => {
      const run = await lawRun(unaskedLogLine, 80);
      expect({ counterexample: run.counterexample, error: run.errorInstance }).toEqual({
        counterexample: null,
        error: null,
      });
    },
    LAW_BUDGET_MS,
  );

  const HEAD = /"hlc":"([^"]+)".*?"event_type":"([^"]+)"/;
  test(
    "the law catches a peek that ignores a repeated key",
    async () => {
      const naive: Peek = (text, _device, asked) => {
        const head = HEAD.exec(text);
        return head === null || asked.has(head[2]!) ? null : head[1]!;
      };
      expect((await lawRun(naive, 200)).failed).toBe(true);
    },
    LAW_BUDGET_MS,
  );

  test(
    "the law catches a peek that does not raise the floor",
    async () => {
      const still: Peek = (text, device, asked) =>
        unaskedLogLine(text, device, asked) === null ? null : "0.0";
      expect((await lawRun(still, 200)).failed).toBe(true);
    },
    LAW_BUDGET_MS,
  );

  test("parses no verified line nobody asked for, and every one when all are asked for", () => {
    env = storeWith(
      ["note", "dream", "session-lifecycle", "note"].map((type, at) => ({
        type,
        shape: "plain",
        at,
      })),
      [],
    );
    switchDevice(env.storeRoot);
    const parsedFor = (eventTypes?: ReadonlySet<string>): { events: number; parsed: number } => {
      resetVerifiedPrefixesForTests();
      trustVerifiedPrefixes();
      const parse = spyOn(JSON, "parse");
      try {
        const read = readStoreLogEventsReport(
          { from: "2026-11-01", to: "2026-11-30" },
          {},
          eventTypes === undefined ? {} : { eventTypes },
        );
        const parsed = parse.mock.calls.filter(([text]) => String(text).includes('"log-event"'));
        return { events: read!.events.length, parsed: parsed.length };
      } finally {
        parse.mockRestore();
      }
    };
    expect(parsedFor(ASKED)).toEqual({ events: 1, parsed: 1 });
    expect(parsedFor()).toEqual({ events: 4, parsed: 4 });
  });
});

describe("the receive floor of a scan", () => {
  test("two stores read in turn by one process keep a floor of their own", () => {
    env = storeWith([{ type: "note", shape: "plain", at: 1 }], []);
    const other = storeWith([{ type: "note", shape: "plain", at: 7 }], []);
    try {
      resetVerifiedPrefixesForTests();
      for (const e of [env, other, env]) {
        readStreamRecords(e.storeRoot, "shared", { stream: "log" });
      }
      const floors = [env, other].map((e) => observedClockFloor(e.storeRoot));
      expect(floors).toEqual([
        { physical: BASE_MS + 1, counter: 0 },
        { physical: BASE_MS + 7, counter: 0 },
      ]);
    } finally {
      other.cleanup();
    }
  });
});
