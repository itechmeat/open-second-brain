/**
 * Shared fixtures of the tests of the board's reads before a pass: the
 * reads on an injected clock, an env whose session logs were offered and
 * answered, and a wait under faked timers.
 */
import { TEST_BOARD } from "../../../helpers/board-dream.ts";
import { expect, jest } from "bun:test";
import { utimesSync } from "node:fs";

import { dreamReads, type DreamEnv } from "./dream.ts";
import {
  boardPass,
  fakeAgent,
  itemsOf,
  opsEnv,
  plainTurns,
  writeLog,
  type OpsEnv,
} from "./dream-operations.ts";
import type { FixtureTurn } from "./intake.ts";

/**
 * The reads of `e` with `ticks` left of the pass, each look at the clock one tick; half are the
 * reads'. A tick is a second, so no timer of the process fires however slow the machine is.
 */
export function readsIn(
  e: OpsEnv,
  ticks: number,
): ReturnType<typeof dreamReads.readBoardDreamLogs> {
  let at = 0;
  return dreamReads.readBoardDreamLogs(e.d.e.vault, {
    host: e.d.host,
    ...TEST_BOARD,
    leftMs: ticks * 1_000,
    now: () => at++ * 1_000,
  });
}

/** The accepted answers no pass applied yet. */
export const accepted = (e: OpsEnv): number =>
  itemsOf(e).filter((i) => i.state === "accepted").length;

/**
 * An env whose `sessions` were offered and answered, each answer accepted and not applied yet;
 * `keep` gets it before anything can fail.
 */
export async function answeredLogs(
  prefix: string,
  sessions: ReadonlyArray<readonly [string, ReadonlyArray<FixtureTurn>]>,
  keep: (d: DreamEnv) => void,
): Promise<OpsEnv> {
  const e = opsEnv(prefix);
  keep(e.d);
  for (const [session, turns] of sessions) writeLog(e, session, turns);
  // A pass offers twenty logs at most.
  for (let offered = 0; offered < sessions.length; offered += 20) {
    // oxlint-disable-next-line no-await-in-loop -- one pass after the other
    await boardPass(e);
  }
  await fakeAgent(e, () => ({ candidates: [] }));
  expect(accepted(e)).toBe(sessions.length);
  return e;
}

/** `count` sessions of four plain turns, in the order of their names. */
export function smallSessions(count: number): Array<readonly [string, FixtureTurn[]]> {
  return Array.from(
    { length: count },
    (_, i) => [`s-${String(i).padStart(2, "0")}`, plainTurns(4)] as const,
  );
}

/** Set the modification time of `path` to second `second` of a fixed past hour. */
export function modifiedAt(path: string, second: number): void {
  utimesSync(path, 1_700_000_000 + second, 1_700_000_000 + second);
}

/**
 * Wait for `pending` under faked timers: the event loop turns, on which the files are read, and
 * the timers move on one second a turn only while `idle` answers that no read is under way.
 */
export async function pastTimers<T>(pending: Promise<T>, idle: () => boolean): Promise<T> {
  let settled = false;
  const done = (): void => void (settled = true);
  pending.then(done, done);
  while (!settled) {
    // oxlint-disable-next-line no-await-in-loop -- one turn of the event loop
    await new Promise((resolve) => setImmediate(resolve));
    if (idle()) jest.advanceTimersByTime(1_000);
  }
  return pending;
}
