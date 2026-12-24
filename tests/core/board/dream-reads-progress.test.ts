/**
 * Long session logs over several passes (spec board-dream "A long log keeps
 * none of the others waiting"), on a clock that moves by the turn: a short
 * new log each day, another long log, and answers that are applied first
 * keep none of them from being offered as far as the time allows, each turn
 * once. And a read stopped by a timer keeps the turns it had.
 */
import { afterEach, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { TEST_BOARD } from "../../helpers/board-dream.ts";
import { dreamReads, onDay } from "./fixtures/dream.ts";
import {
  boardPass,
  boardPassWith,
  fakeAgent,
  itemsOf,
  opsEnv,
  plainTurns,
  scanPlaceOf,
  writeLog,
  type OpsEnv,
} from "./fixtures/dream-operations.ts";
import { writeClaudeTranscript } from "./fixtures/intake.ts";

setDefaultTimeout(60_000);

let env: OpsEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.d.e.cleanup();
  env = undefined;
});

/** `count` turns, about sixty of which fill an offer. */
const longTurns = (count: number) =>
  plainTurns(count).map((turn) => ({ ...turn, text: `${turn.text} ${"garden ".repeat(140)}` }));

/** The reads of a pass whose adapter calls `each` before it gives a turn. */
function readsWith(
  e: OpsEnv,
  leftMs: number,
  each: (turn: number) => void | Promise<void>,
  now?: () => number,
) {
  const { sessions } = TEST_BOARD.boardHost;
  const detectAdapterFromHead: typeof sessions.detectAdapterFromHead = (head) => {
    const adapter = sessions.detectAdapterFromHead(head);
    if (adapter === null) return null;
    const iterate: typeof adapter.iterate = async function* (path) {
      let turn = 0;
      for await (const one of adapter.iterate(path)) {
        await each(turn++);
        yield one;
      }
    };
    return { ...adapter, id: adapter.id, iterate };
  };
  return dreamReads.readBoardDreamLogs(e.d.e.vault, {
    ...TEST_BOARD,
    host: e.d.host,
    boardHost: { ...TEST_BOARD.boardHost, sessions: { ...sessions, detectAdapterFromHead } },
    leftMs,
    ...(now !== undefined ? { now } : {}),
  });
}

/** `passes` days, a turn costing 10 ms and a short new log each day; the warnings of each. */
async function days(e: OpsEnv, passes: number): Promise<string[][]> {
  const warned: string[][] = [];
  let clock = 0;
  for (let day = 1; day <= passes; day++) {
    onDay(day);
    writeLog(e, `short-${day}`, plainTurns(4));
    // oxlint-disable-next-line no-await-in-loop -- one pass after the other
    const reads = await readsWith(
      e,
      12_000,
      () => void (clock += 10),
      () => clock,
    );
    warned.push(boardPassWith(e, reads).warnings.map((w) => w.code));
    // oxlint-disable-next-line no-await-in-loop -- answered before the next pass
    await fakeAgent(e, () => ({ candidates: [] }));
  }
  return warned;
}

/** Hold the offers of `path` to ranges that follow each other from the first turn; the last turn. */
function offeredTo(e: OpsEnv, path: string): number {
  const ranges = itemsOf(e)
    .filter((item) => item.body.subject === path)
    .map((item) => [Number(item.body.payload["from"]), Number(item.body.payload["to"])] as const)
    .toSorted((a, b) => a[0] - b[0]);
  let next = 0;
  for (const [from, to] of ranges) {
    expect(from).toBe(next);
    next = to + 1;
  }
  return next - 1;
}

/** Write a long log whose file is `age` seconds after the start of time, older than any short one. */
function longLog(e: OpsEnv, name: string, turns: number, age: number): string {
  const path = writeLog(e, name, longTurns(turns));
  utimesSync(path, age, age);
  return path;
}

test("a long log goes on behind a new short one each day, and one no pass can finish says so", async () => {
  const e = (env = opsEnv("o2b-reads-daily-"));
  const path = longLog(e, "long", 500, 1000);
  const warned = await days(e, 12);
  // Half of the time of the reads is 300 turns, less what the short logs take.
  expect(offeredTo(e, path)).toBeGreaterThan(280);
  expect(warned.at(-1)).toContain("board-log-not-reached");
  expect(warned.at(-2)).toContain("board-log-not-reached");
});

test("several long logs that fit one by one are all offered to their last turn, each turn once", async () => {
  const e = (env = opsEnv("o2b-reads-several-"));
  const paths = ["a", "b", "c"].map((name, i) => longLog(e, name, 280, 1000 + i));
  const warned = await days(e, 26);
  expect(paths.map((path) => offeredTo(e, path))).toEqual([279, 279, 279]);
  expect(warned.at(-1)).toEqual([]);
});

test("a newer log no pass can finish keeps no older long one waiting", async () => {
  const e = (env = opsEnv("o2b-reads-stuck-"));
  const older = longLog(e, "older", 270, 1000);
  const newer = longLog(e, "newer", 3000, 1001);
  await days(e, 20);
  expect(offeredTo(e, older)).toBe(269);
  expect(offeredTo(e, newer)).toBeGreaterThan(280);
});

test("one written at the same moment as the log no pass can finish does not wait for it either", async () => {
  const e = (env = opsEnv("o2b-reads-stuck-same-"));
  const other = longLog(e, "a-other", 270, 1000);
  // Judged first of the two: later by its path, with the same modification time.
  const stuck = longLog(e, "b-stuck", 3000, 1000);
  await days(e, 20);
  expect(offeredTo(e, other)).toBe(269);
  expect(offeredTo(e, stuck)).toBeGreaterThan(280);
});

test("a read that a timer stops keeps the turns it had, and the pass offers them", async () => {
  const e = (env = opsEnv("o2b-reads-timer-"));
  const path = writeLog(e, "slow", longTurns(90));
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  // The clock stands still, so only the timer can end the read that waits at turn 70.
  const reads = await readsWith(
    e,
    4_000,
    (turn) => (turn === 70 ? held : undefined),
    () => 0,
  );
  release();
  expect(reads?.logs?.[0]?.turns).toHaveLength(70);
  expect(boardPassWith(e, reads).warnings).toEqual([]);
  expect(offeredTo(e, path)).toBeGreaterThan(50);
  // What lands after the hand-over is not added.
  for (let turn = 0; turn < 50; turn++) await new Promise((resolve) => setImmediate(resolve));
  expect(reads?.logs?.[0]?.turns).toHaveLength(70);
});

test("a seen log a sibling profile spells anew goes behind its kind when a cut reaches no new turn", async () => {
  const e = (env = opsEnv("o2b-reads-alias-"));
  const real = join(e.d.e.parent, "srv", "claude");
  const recorded = join(real, "projects", "-p", "s-1.jsonl");
  const write = (turns: ReturnType<typeof plainTurns>): void => {
    writeClaudeTranscript(recorded, "s-1", turns);
    const lines = readFileSync(recorded, "utf8").split("\n").filter(Boolean);
    writeFileSync(
      recorded,
      lines.map((line) => JSON.stringify({ ...JSON.parse(line), cwd: e.linked })).join("\n") + "\n",
    );
  };
  const host = { ...e.d.host, claudeSessionRoots: [join(real, "projects")] };
  const withRoot: OpsEnv = { ...e, d: { ...e.d, host } };
  // A pass offers the whole log under the declared root's spelling, and its answer is applied.
  write(plainTurns(320));
  await boardPass(withRoot);
  await fakeAgent(withRoot, () => ({ candidates: [] }));
  await boardPass(withRoot);
  write(plainTurns(500));
  // A sibling profile folder now names the folder first.
  symlinkSync(real, join(e.d.home, ".claude-work"));
  let clock = 0;
  const reads = await readsWith(
    withRoot,
    12_000,
    () => void (clock += 10),
    () => clock,
  );
  const spelled = join(e.d.home, ".claude-work", "projects", "-p", "s-1.jsonl");
  expect(reads?.logs?.map((log) => log.path)).toEqual([spelled]);
  expect(reads?.logs?.[0]?.cut).toBe("first");
  boardPassWith(withRoot, reads);
  expect(scanPlaceOf(withRoot)).toEqual({
    mtimeMs: statSync(spelled).mtimeMs,
    path: spelled,
    before: true,
  });
});
