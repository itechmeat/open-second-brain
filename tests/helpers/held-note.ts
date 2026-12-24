/**
 * The lock of a vault note as another process holds it, for tests of what
 * a writer does with a note it cannot have. `OPEN_SECOND_BRAIN_LOCK_WAIT_MS`
 * is short meanwhile, so the writer does not wait five seconds.
 */
import { spyOn } from "bun:test";
import * as fs from "node:fs";
import { mkdirSync, rmdirSync, utimesSync } from "node:fs";

import { noteLockTarget } from "../../src/core/store/local-lock.ts";

const WAIT = "OPEN_SECOND_BRAIN_LOCK_WAIT_MS";

/** Hold the note at `abs` since `ageMs` ago; returns what lets it go. */
export function holdNote(abs: string, ageMs = 0): () => void {
  const dir = `${noteLockTarget(abs)}.lock`;
  mkdirSync(dir, { recursive: true });
  const at = new Date(Date.now() - ageMs);
  utimesSync(dir, at, at);
  const before = process.env[WAIT];
  process.env[WAIT] = "40";
  return () => {
    if (before === undefined) delete process.env[WAIT];
    else process.env[WAIT] = before;
    rmdirSync(dir);
  };
}

/**
 * Run `write`, and `step` once right before it takes the lock of the note
 * at `abs`: what another writer did between the look of `write` at the
 * note and its lock. Fails when `write` never takes that lock.
 */
export async function withStepBeforeLock<T>(
  abs: string,
  step: () => void,
  write: () => T | Promise<T>,
): Promise<T> {
  const lock = `${noteLockTarget(abs)}.lock`;
  const mkdir = fs.mkdirSync;
  let stepped = false;
  const spy = spyOn(fs, "mkdirSync").mockImplementation(((path: string, options: object) => {
    if (path === lock && !stepped) {
      stepped = true;
      step();
    }
    return mkdir(path, options);
  }) as typeof fs.mkdirSync);
  try {
    const result = await write();
    if (!stepped) throw new Error(`the lock of ${abs} was not taken`);
    return result;
  } finally {
    spy.mockRestore();
  }
}
