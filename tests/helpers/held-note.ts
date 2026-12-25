/**
 * The lock of a vault note as another process holds it, for tests of what
 * a writer does with a note it cannot have. `OPEN_SECOND_BRAIN_LOCK_WAIT_MS`
 * is short meanwhile, so the writer does not wait five seconds.
 */
import { spyOn } from "bun:test";
import * as fs from "node:fs";
import { mkdirSync, rmdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";

import { LOCK_HOLDER_SUFFIX, noteLockTarget } from "../../src/core/store/local-lock.ts";

const WAIT = "OPEN_SECOND_BRAIN_LOCK_WAIT_MS";

/** The arguments the holder of {@link holdNote} records: nothing a remote caller may read. */
export const HOLDER_COMMAND = "other-session --of-this-machine";

/** Hold the note at `abs` since `ageMs` ago; returns what lets it go. */
export function holdNote(abs: string, ageMs = 0): () => void {
  const dir = `${noteLockTarget(abs)}.lock`;
  mkdirSync(dir, { recursive: true });
  const at = new Date(Date.now() - ageMs);
  utimesSync(dir, at, at);
  const record = `${noteLockTarget(abs)}${LOCK_HOLDER_SUFFIX}`;
  const holder = { pid: process.pid, command: HOLDER_COMMAND, at: +at, lock: statSync(dir).ino };
  writeFileSync(record, JSON.stringify(holder));
  const before = process.env[WAIT];
  process.env[WAIT] = "40";
  return () => {
    if (before === undefined) delete process.env[WAIT];
    else process.env[WAIT] = before;
    rmdirSync(dir);
    rmSync(record, { force: true });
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

/**
 * Run `write`, and `step` once right before a file takes the name `abs`,
 * by a link or a rename: what another writer did after the last look of
 * `write` at the name. Fails when `write` never gives a file that name.
 */
export async function withStepBeforeName<T>(
  abs: string,
  step: () => void,
  write: () => T | Promise<T>,
): Promise<T> {
  const { linkSync: link, renameSync: rename } = fs;
  let stepped = false;
  const before = (to: fs.PathLike): void => {
    if (stepped || basename(String(to)) !== basename(abs)) return;
    if (fs.realpathSync(dirname(String(to))) !== fs.realpathSync(dirname(abs))) return;
    stepped = true;
    step();
  };
  const linkSpy = spyOn(fs, "linkSync").mockImplementation((from, to) => {
    before(to);
    link(from, to);
  });
  const renameSpy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
    before(to);
    rename(from, to);
  });
  try {
    const result = await write();
    if (!stepped) throw new Error(`no file took the name ${abs}`);
    return result;
  } finally {
    linkSpy.mockRestore();
    renameSpy.mockRestore();
  }
}
