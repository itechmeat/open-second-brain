/**
 * How the board's reads before a pass share their time between the logs
 * (spec board-dream "The time of the reads follows from the pass" and "A
 * long log keeps none of the others waiting"). The clock is injected, each
 * look at it one tick, or the timers are faked; nothing waits long.
 */
import { TEST_BOARD } from "../../helpers/board-dream.ts";
import {
  afterEach,
  describe,
  expect,
  jest,
  setDefaultTimeout,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";

import { dreamReads, type DreamEnv } from "./fixtures/dream.ts";
import {
  boardPass,
  boardPassWith,
  fakeAgent,
  itemsOf,
  ledgerOf,
  logPath,
  opsEnv,
  plainTurns,
  writeLog,
  type OpsEnv,
} from "./fixtures/dream-operations.ts";
import {
  accepted,
  answeredLogs,
  modifiedAt,
  pastTimers,
  readsIn,
  smallSessions,
} from "./fixtures/dream-reads.ts";
import { provenance } from "./fixtures/intake.ts";

const { boardDreamReadsBoundMs, readBoardDreamLogs } = dreamReads;

setDefaultTimeout(60_000);

let env: DreamEnv | undefined;
const restores: Array<() => void> = [];
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  setSystemTime();
  env?.e.cleanup();
  env = undefined;
});

const LONG_LOG = "board-log-not-reached";

function logsEnv(prefix: string): OpsEnv {
  const e = opsEnv(prefix);
  env = e.d;
  return e;
}

/** The turns each open or ended offer of `session` covers, from the first turn on. */
const rangesOf = (e: OpsEnv, session: string): string[] =>
  itemsOf(e)
    .filter((i) => i.body.subject === logPath(e, session))
    .map((i) => [Number(i.body.payload["from"]), Number(i.body.payload["to"])] as const)
    .toSorted((a, b) => a[0] - b[0])
    .map(([from, to]) => `${from}-${to}`);

/** `count` turns of the user, two of which fill an offer. */
const wideTurns = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    role: "user" as const,
    text: `${i} ${"garden ".repeat(4_200)}`,
  }));

/**
 * The first read of a session's turns does not answer until `land`, and then with every turn: it
 * had its last one when the time ended. What was asked for after it.
 */
function firstReadHangs(): { land: () => void; readonly calls: number; readonly reading: number } {
  const original = provenance.readSessionTurns;
  const seen = { calls: 0, reading: 0, land: (): void => undefined };
  const spy = spyOn(provenance, "readSessionTurns").mockImplementation((...args) => {
    if (seen.calls++ === 0) {
      const [path, sessions] = args;
      return new Promise((resolve) => (seen.land = () => resolve(original(path, sessions))));
    }
    seen.reading += 1;
    return original(...args).finally(() => (seen.reading -= 1));
  });
  restores.push(() => spy.mockRestore());
  jest.useFakeTimers();
  restores.push(() => jest.useRealTimers());
  return seen;
}

describe("a long new log keeps none of the others waiting", () => {
  test("the logs after it are offered in the same pass, and it is offered as far as it was read", async () => {
    const e = logsEnv("o2b-time-long-");
    modifiedAt(writeLog(e, "a-first", plainTurns(4_000)), 0);
    for (let i = 0; i < 5; i++) modifiedAt(writeLog(e, `b-${i}`, plainTurns(4)), 10 + i);
    const reads = await readsIn(e, 400);
    // The turns that were not read are a part of the search too.
    expect(reads?.scan).toBe("part");
    boardPassWith(e, reads);
    for (let i = 0; i < 5; i++) expect(rangesOf(e, `b-${i}`)).toEqual(["0-3"]);
    const [range, ...more] = rangesOf(e, "a-first");
    expect(more).toEqual([]);
    const last = Number(range!.split("-")[1]);
    expect(last).toBeGreaterThan(10);
    expect(last).toBeLessThan(3_999);
  });

  test("answered pass after pass, it is offered to its last turn", async () => {
    const e = logsEnv("o2b-time-ranges-");
    writeLog(e, "long", wideTurns(7));
    for (let pass = 0; pass < 8; pass++) {
      // oxlint-disable-next-line no-await-in-loop -- one pass after the other
      const result = boardPassWith(e, await readsIn(e, 100));
      expect(result.warnings).toEqual([]);
      // oxlint-disable-next-line no-await-in-loop -- answered before the next pass
      await fakeAgent(e, () => ({ candidates: [] }));
    }
    expect(rangesOf(e, "long")).toEqual(["0-1", "2-3", "4-5", "6-6"]);
    expect(ledgerOf(e, logPath(e, "long"))).toEqual({ completed: 6, outstanding: null });
  });

  test("one whose next turn no pass has time to reach is named with the setting that gives it time", async () => {
    const e = logsEnv("o2b-time-stuck-");
    writeLog(e, "long", plainTurns(4_000));
    const seen: string[][] = [];
    for (let pass = 0; pass < 3; pass++) {
      // oxlint-disable-next-line no-await-in-loop -- one pass after the other
      const { warnings } = boardPassWith(e, await readsIn(e, 200));
      seen.push(warnings.map((w) => w.code));
      for (const { message } of warnings) {
        expect(message).toContain("safeguard_timeout_dream_seconds");
        expect(message).not.toContain(e.d.home);
      }
      // oxlint-disable-next-line no-await-in-loop -- answered before the next pass
      await fakeAgent(e, () => ({ candidates: [] }));
    }
    expect(seen).toEqual([[], [LONG_LOG], [LONG_LOG]]);
    expect(rangesOf(e, "long")).toHaveLength(1);
    // With more time the pass goes on after the turns that were answered.
    const { warnings } = boardPassWith(e, await readsIn(e, 100_000));
    expect(warnings).toEqual([]);
    expect(rangesOf(e, "long")).toHaveLength(2);
  });

  test("a second long log is not cut into small offers: it waits for the pass that has time for it", async () => {
    const e = logsEnv("o2b-time-second-");
    modifiedAt(writeLog(e, "a-first", plainTurns(400)), 0);
    modifiedAt(writeLog(e, "b-second", plainTurns(400)), 10);
    const first = boardPassWith(e, await readsIn(e, 400));
    expect(first.warnings).toEqual([]);
    expect([rangesOf(e, "a-first").length, rangesOf(e, "b-second").length]).toEqual([1, 0]);
    boardPassWith(e, await readsIn(e, 400));
    expect([rangesOf(e, "a-first").length, rangesOf(e, "b-second").length]).toEqual([1, 1]);
  });

  test("a log that hangs: the logs after it are offered in the same pass", async () => {
    const e = logsEnv("o2b-time-hangs-");
    for (let i = 0; i < 3; i++) modifiedAt(writeLog(e, `s-${i}`, plainTurns(4)), i);
    const seen = firstReadHangs();
    const reads = await pastTimers(
      readBoardDreamLogs(e.d.e.vault, { host: e.d.host, ...TEST_BOARD, leftMs: 600_000 }),
      () => seen.calls > 0 && seen.reading === 0,
    );
    expect(reads?.scan).toBe("part");
    boardPassWith(e, reads);
    expect([0, 1, 2].map((i) => rangesOf(e, `s-${i}`).length)).toEqual([0, 1, 1]);
  });
});

describe("the time of accepted answers", () => {
  test("an answer whose log no pass had time to read stays accepted, and is applied once one has", async () => {
    const e = await answeredLogs("o2b-time-unread-", [["long", plainTurns(300)]], (d) => (env = d));
    for (let pass = 0; pass < 5; pass++) {
      // oxlint-disable-next-line no-await-in-loop -- one pass after the other
      const reads = await readsIn(e, 100);
      expect([reads?.applied?.size ?? 0, reads?.pointed?.size ?? 0]).toEqual([0, 0]);
      boardPassWith(e, reads);
      expect(accepted(e)).toBe(1);
      expect(ledgerOf(e, logPath(e, "long"))?.unread).toBeUndefined();
    }
    await boardPass(e);
    expect(itemsOf(e).map((i) => i.state)).toEqual(["finished"]);
  });

  test("the answers of small logs are applied before one of a long log takes the time", async () => {
    const e = await answeredLogs(
      "o2b-time-small-",
      [["a-long", plainTurns(300)], ...smallSessions(3)],
      (d) => (env = d),
    );
    const reads = await readsIn(e, 200);
    expect(reads?.applied?.size).toBe(3);
    boardPassWith(e, reads);
    expect(accepted(e)).toBe(1);
  });

  test("an answer whose log takes more than its time leaves some to the search for new logs", async () => {
    const e = await answeredLogs("o2b-time-both-", [["long", plainTurns(2_000)]], (d) => (env = d));
    writeLog(e, "new", plainTurns(4));
    const reads = await readsIn(e, 400);
    expect(reads?.applied?.size).toBe(0);
    boardPassWith(e, reads);
    expect(rangesOf(e, "new")).toEqual(["0-3"]);
  });

  test("a read that answers after the reads were handed over adds nothing and starts no other", async () => {
    const e = await answeredLogs("o2b-time-late-", smallSessions(1), (d) => (env = d));
    const seen = firstReadHangs();
    // The enumeration waits for the log behind, so all of the time passes.
    const reads = await pastTimers(
      readBoardDreamLogs(e.d.e.vault, { host: e.d.host, ...TEST_BOARD, leftMs: 60_000 }),
      () => seen.calls > 0 && seen.reading === 0,
    );
    const before = [reads?.applied?.size ?? 0, reads?.logs?.length ?? 0, seen.calls];
    seen.land();
    for (let turn = 0; turn < 50; turn++) {
      // oxlint-disable-next-line no-await-in-loop -- turns of the event loop, on which the read ends
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect([reads?.applied?.size ?? 0, reads?.logs?.length ?? 0, seen.calls]).toEqual(before);
  });
});

describe("a pass with a very long safeguard", () => {
  test("the reads wait for a log as with any other", async () => {
    // Above it a timer of the process fires at once.
    expect(boardDreamReadsBoundMs(9_000_000_000)).toBe(2_147_483_647);
    const e = logsEnv("o2b-time-timer-");
    writeLog(e, "s-0", plainTurns(4));
    const original = provenance.readSessionTurns;
    const spy = spyOn(provenance, "readSessionTurns").mockImplementation(async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return original(...args);
    });
    restores.push(() => spy.mockRestore());
    const reads = await readBoardDreamLogs(e.d.e.vault, {
      host: e.d.host,
      ...TEST_BOARD,
      leftMs: 9_000_000_000,
    });
    expect([reads?.logs?.length, reads?.scan]).toEqual([1, undefined]);
  });
});
