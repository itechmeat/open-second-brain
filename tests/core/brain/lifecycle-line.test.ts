/**
 * What the lifecycle log says of one event (`lifecycle-line.ts`): whether
 * its line stands, whether an end is the second firing of one that is
 * recorded, and whether the session went on. Held against a plain reading
 * of the same list of lines, on a machine whose brain is the store and on
 * one with a vault.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as fc from "fast-check";

import { appendLogEvent } from "../../../src/core/brain/log.ts";
import {
  findLifecycleLine,
  REPEATED_END_MS,
  type LifecycleLineFound,
  type LifecycleLineQuery,
} from "../../../src/core/brain/lifecycle/lifecycle-line.ts";
import { BRAIN_LOG_EVENT_KIND, isoSecond } from "../../../src/core/paths/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { LOG_EVENT_KIND } from "../../../src/core/store/constants.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { withoutDiskSync } from "../../helpers/without-disk-sync.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

// Every generated case writes a store; what is asked here does not depend on a flush.
let putBack = (): void => {};
beforeAll(() => {
  putBack = withoutDiskSync();
});
afterAll(() => putBack());

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

interface Line {
  readonly atMs: number;
  readonly event: string;
  readonly session: string;
  /** The stamp of the launcher's name its session ran under. */
  readonly writer?: string;
  readonly id?: string;
  readonly bytes?: number;
  readonly partition?: "shared" | "private";
  /** When it was written, never before its event (default: at its event). */
  readonly writtenMs?: number;
  readonly device?: string;
}

const MINUTE = 60_000;
const NOON = Date.UTC(2026, 9, 14, 12);
/** The end of a month, so the ten minutes before an event can lie in the month before. */
const MIDNIGHT = Date.UTC(2026, 10, 1);

const bodyOf = ({ event, session, writer, id, bytes }: Line): Record<string, string> => ({
  agent: "a",
  event,
  session_id: session,
  ...(writer === undefined ? {} : { writer_session: writer }),
  ...(id === undefined ? {} : { event_id: id }),
  ...(bytes === undefined ? {} : { transcript_bytes: String(bytes) }),
});

const eventOf = (line: Line) => ({
  timestamp: isoSecond(new Date(line.atMs)),
  eventType: BRAIN_LOG_EVENT_KIND.sessionLifecycle,
  body: bodyOf(line),
});

/** Write the lines, in the order given, the way each machine holds them. */
const MACHINES = {
  store: (lines: ReadonlyArray<Line>): StoreEnv => {
    const made = (env = makeStoreEnv("o2b-lifecycle-line-", { legacyTree: false }));
    for (const line of lines) {
      const { timestamp, eventType, body } = eventOf(line);
      appendRecord(
        openStore({ root: made.storeRoot, device: line.device ?? "dev-a" }),
        {
          partition: line.partition ?? "shared",
          stream: "log",
          kind: LOG_EVENT_KIND,
          agent: "a",
          body: { timestamp, event_type: eventType, body },
        },
        { now: () => line.writtenMs ?? line.atMs },
      );
    }
    return made;
  },
  vault: (lines: ReadonlyArray<Line>): StoreEnv => {
    const made = (env = makeStoreEnv("o2b-lifecycle-line-", { dualWrite: false }));
    for (const line of lines) {
      appendLogEvent(made.vault, eventOf(line), { deviceId: line.device ?? "dev-a" });
    }
    return made;
  },
} as const;

type Asked = Partial<Omit<LifecycleLineQuery, "at">>;

for (const [machine, write] of Object.entries(MACHINES)) {
  const askAt = (atMs: number, lines: ReadonlyArray<Line>, asked: Asked): LifecycleLineFound => {
    const { vault, configPath } = write(lines);
    try {
      return findLifecycleLine(
        { vault, configPath },
        { eventId: "me", sessionId: "s", at: new Date(atMs), ...asked },
      );
    } finally {
      env?.cleanup();
      env = null;
    }
  };
  const ask = (lines: ReadonlyArray<Line>, asked: Asked = {}) => askAt(NOON, lines, asked);
  const end = (minutes: number, more: Partial<Line> = {}): Line => ({
    atMs: NOON + minutes * MINUTE,
    event: "SessionEnd",
    session: "s",
    ...more,
  });
  const start = (minutes: number, more: Partial<Line> = {}): Line => ({
    ...end(minutes, more),
    event: "SessionStart",
  });
  const NOTHING = {
    byEventId: false,
    endedWithin: false,
    resumedAfter: false,
    relaunchedAfter: false,
  };

  describe(`the lifecycle line of an event on a ${machine} machine`, () => {
    test("is found by its id, also when it was written long after the event", () => {
      const mine = end(0, { id: "me", writtenMs: NOON + 90 * MINUTE });
      expect(ask([mine, start(100, { session: "other" })])).toEqual({
        ...NOTHING,
        byEventId: true,
      });
      expect(ask([{ ...mine, session: "" }], { sessionId: undefined }).byEventId).toBe(true);
    });

    test("an empty log answers no", () => {
      expect(ask([])).toEqual(NOTHING);
    });

    test("an end up to ten minutes before or after is another firing, a farther one is not", () => {
      for (const minutes of [-10, -1, 1, 10]) {
        expect(ask([end(minutes, { id: "x" })])).toEqual({ ...NOTHING, endedWithin: true });
      }
      for (const minutes of [-10, 10]) {
        const farther = end(minutes);
        const atMs = farther.atMs + Math.sign(minutes) * 1000;
        expect(ask([{ ...farther, atMs }])).toEqual(NOTHING);
      }
    });

    test("a line of the session between two ends makes them two", () => {
      expect(ask([end(-3), start(-2), end(-1, { session: "other" })]).endedWithin).toBe(false);
      expect(ask([start(1), end(3)])).toEqual({ ...NOTHING, resumedAfter: true });
    });

    test("a waiting or parked event between two ends makes them two, one outside does not", () => {
      const othersAt = [NOON - 2 * MINUTE];
      expect(ask([end(-3)], { othersAt }).endedWithin).toBe(false);
      expect(ask([end(3)], { othersAt }).endedWithin).toBe(true);
      expect(ask([end(3)], { othersAt: [NOON + 2 * MINUTE] }).endedWithin).toBe(false);
      expect(ask([end(-1)], { othersAt }).endedWithin).toBe(true);
    });

    test("a transcript that grew between two ends makes them two, one without a size as well", () => {
      expect(ask([end(-3, { bytes: 10 })], { transcriptBytes: 10 }).endedWithin).toBe(true);
      expect(ask([end(-3, { bytes: 10 })], { transcriptBytes: 11 }).endedWithin).toBe(false);
      expect(ask([end(-3, { bytes: 10 })]).endedWithin).toBe(false);
      expect(ask([end(-3)], { transcriptBytes: 10 }).endedWithin).toBe(false);
      expect(ask([end(-3, { bytes: 0 })]).endedWithin).toBe(false);
    });

    test("only a later line that is no end says that the session runs again", () => {
      expect(ask([end(1), end(2)]).resumedAfter).toBe(false);
      expect(ask([start(-1)]).resumedAfter).toBe(false);
      expect(ask([start(2, { session: "other" })]).resumedAfter).toBe(false);
      expect(ask([start(3 * 24 * 60)]).resumedAfter).toBe(true);
    });

    test("a later session of the same launcher's name is another one, and runs under that name", () => {
      const next = { session: "other", writer: "name" };
      const asked = { writerSession: "name" };
      expect(ask([start(1, next)], asked)).toEqual({ ...NOTHING, relaunchedAfter: true });
      // The end and the start of `/clear` lie in one second.
      expect(ask([start(0, next)], asked)).toEqual({ ...NOTHING, relaunchedAfter: true });
      // It lies between no two firings of this session's end.
      expect(ask([start(1, next), end(2)], asked)).toEqual({
        ...NOTHING,
        endedWithin: true,
        relaunchedAfter: true,
      });
      for (const line of [start(-1, next), end(1, next), start(1, { ...next, writer: "own" })]) {
        expect(ask([line], asked)).toEqual(NOTHING);
      }
      expect(ask([start(1, next)])).toEqual(NOTHING);
    });

    test("of two lines in one second the later one counts", () => {
      expect(ask([end(-1), start(-1)]).endedWithin).toBe(false);
      expect(ask([start(-1), end(-1)]).endedWithin).toBe(true);
    });

    test("equals a plain reading of the same lines", async () => {
      const seen = { byId: 0, endedBefore: 0, endedAfter: 0, resumed: 0, neither: 0 };
      const lineArb = fc.record({
        gap: fc.integer({ min: 1, max: 7 * 60 }),
        event: fc.constantFrom("SessionEnd", "SessionEnd", "SessionStart"),
        session: fc.constantFrom("s", "s", "s", "other"),
        bytes: fc.constantFrom(undefined, 10, 10, 10, 10, 11),
        partition: fc.constantFrom("shared" as const, "private" as const),
        device: fc.constantFrom("dev-a", "dev-b"),
      });
      await fc.assert(
        fc.asyncProperty(
          fc.array(lineArb, { maxLength: 6 }),
          fc.nat(6),
          fc.boolean(),
          fc.integer({ min: -30 * 60, max: 30 * 60 }),
          fc.option(fc.integer({ min: -12 * 60, max: 12 * 60 }), { nil: undefined, freq: 1 }),
          async (raw, index, captured, offset, other) => {
            let atMs = MIDNIGHT + offset * 1000;
            const lines = raw.map(({ gap, ...line }, i): Line => {
              atMs += gap * 1000;
              return { ...line, atMs, id: captured && i === index ? "me" : `id-${i}` };
            });
            // The event is one of the lines, or lies half a second behind it.
            const own = lines[Math.min(index, lines.length - 1)];
            const eventMs = (own?.atMs ?? atMs) + (own?.id === "me" ? 0 : 500);
            const othersAt = other === undefined ? [] : [eventMs + other * 1000];
            const found = askAt(eventMs, lines, { transcriptBytes: 10, othersAt });

            const ofSession = lines.filter((l) => l.session === "s" && l.id !== "me");
            const before = ofSession.findLast((l) => l.atMs <= eventMs);
            const after = ofSession.find((l) => l.atMs > eventMs);
            const between = (a: number, b: number) => othersAt.some((t) => t >= a && t <= b);
            const same = (l: Line | undefined) =>
              l?.event === "SessionEnd" &&
              l.bytes === 10 &&
              Math.abs(l.atMs - Math.floor(eventMs / 1000) * 1000) <= REPEATED_END_MS;
            const endedBefore = same(before) && !between(before?.atMs ?? 0, eventMs);
            const endedAfter = same(after) && !between(eventMs, (after?.atMs ?? 0) + 1000);
            const expected = {
              byEventId: lines.some((l) => l.id === "me"),
              endedWithin: endedBefore || endedAfter,
              resumedAfter: ofSession.some((l) => l.atMs > eventMs && l.event !== "SessionEnd"),
              relaunchedAfter: false,
            };
            expect(found).toEqual(expected);
            if (expected.byEventId) seen.byId += 1;
            if (endedBefore) seen.endedBefore += 1;
            if (endedAfter) seen.endedAfter += 1;
            if (expected.resumedAfter) seen.resumed += 1;
            if (!Object.values(expected).includes(true)) seen.neither += 1;
          },
        ),
        { numRuns: 150 },
      );
      expect(Math.min(...Object.values(seen))).toBeGreaterThan(0);
    }, 60_000);
  });
}

test("a line behind more records than the first read takes is found", () => {
  const made = MACHINES.store([
    { atMs: NOON - MINUTE, event: "SessionEnd", session: "s" },
    { atMs: NOON, event: "SessionEnd", session: "s", id: "me" },
  ]);
  const store = openStore({ root: made.storeRoot, device: "dev-a" });
  let bytes = 0;
  for (let i = 1; bytes < 400 * 1024; i += 1) {
    const text = `${i} `.padEnd(3000, "x");
    appendRecord(
      store,
      { partition: "shared", stream: "log", kind: LOG_EVENT_KIND, agent: "a", body: { text } },
      { now: () => NOON + i * 1000 },
    );
    bytes += text.length;
  }
  const { vault, configPath } = made;
  const at = new Date(NOON);
  const found = findLifecycleLine({ vault, configPath }, { eventId: "me", sessionId: "s", at });
  expect(found).toEqual({
    byEventId: true,
    endedWithin: true,
    resumedAfter: false,
    relaunchedAfter: false,
  });
});
