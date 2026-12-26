/**
 * The process lock (`src/core/store/process-lock.ts`): a holder is judged
 * by its process. The rule's opt-in for locks whose holder must never be
 * taken over by age alone (`unknownHolderIsLive`, the anticipatory
 * refresh worker's): a live pid whose start identity cannot be read
 * counts as held, while an unreadable RECORD keeps the age rule.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { acquireProcessLock, readProcessLockHolder } from "../../../src/core/store/process-lock.ts";
import { STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import * as processIdentity from "../../../src/core/runtime/process-identity.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** A lock target under a fixture's device-local state. */
function lockTarget(): string {
  env = makeStoreEnv("o2b-process-lock-");
  const target = join(env.parent, "locks", "worker");
  mkdirSync(join(env.parent, "locks"), { recursive: true });
  return target;
}

function holderPath(target: string): string {
  return `${target}.holder`;
}

function writeHolder(
  target: string,
  holder: { readonly pid: number; readonly started: string | null; readonly at: number },
): string {
  const path = holderPath(target);
  writeFileSync(path, JSON.stringify({ ...holder, token: "a-token" }));
  return path;
}

/** Whether `take` ends with the lock's `ELOCKED` refusal. */
function refused(take: () => unknown): boolean {
  try {
    take();
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ELOCKED";
  }
  return false;
}

describe("the own start identity of a taker", () => {
  // The first test of the file: a process reads its own identity once.
  test("is read once, before the mutex around the holder's record is taken", () => {
    const target = lockTarget();
    const { processStartIdentity } = processIdentity;
    const seen: string[][] = [];
    const reading = spyOn(processIdentity, "processStartIdentity").mockImplementation((pid) => {
      // Reading it can cost an external query. In the mutex, that wait kept
      // every other process out of a lock no record named a holder of.
      seen.push(readdirSync(dirname(target)));
      return processStartIdentity(pid);
    });
    try {
      for (let taken = 0; taken < 2; taken++) acquireProcessLock(target)();
      expect(seen).toEqual([[]]);
    } finally {
      reading.mockRestore();
    }
  });
});

describe("acquireProcessLock with unknownHolderIsLive", () => {
  test("a live pid whose start identity cannot be read counts as held, however old", () => {
    const target = lockTarget();
    const now = Date.now();
    writeHolder(target, { pid: process.pid, started: null, at: now - 10 * STORE_LOCK_STALE_MS });
    // The default rule: unknown falls back to the age rule, so it is taken
    // over, and the record then names the taker.
    expect(refused(() => acquireProcessLock(target, { now: () => now, budgetMs: 20 }))).toBe(false);
    // The record then names the taker, with this process's own identity.
    expect(readProcessLockHolder(target)).toEqual({
      kind: "record",
      holder: {
        pid: process.pid,
        started: processIdentity.processStartIdentity(process.pid),
        at: now,
      },
    });

    writeHolder(target, { pid: process.pid, started: null, at: now - 10 * STORE_LOCK_STALE_MS });
    expect(
      refused(() =>
        acquireProcessLock(target, { now: () => now, budgetMs: 20, unknownHolderIsLive: true }),
      ),
    ).toBe(true);
    // Not removed by the refused taker.
    expect(existsSync(holderPath(target))).toBe(true);
  });

  test("an unreadable record keeps the age rule", () => {
    const target = lockTarget();
    const path = holderPath(target);
    const options = { budgetMs: 20, unknownHolderIsLive: true } as const;
    writeFileSync(path, "{not a record");
    // Young: held.
    expect(refused(() => acquireProcessLock(target, options))).toBe(true);
    // Older than the age rule: its writer died mid-write, taken over.
    const old = new Date(Date.now() - STORE_LOCK_STALE_MS - 60_000);
    utimesSync(path, old, old);
    expect(refused(() => acquireProcessLock(target, options))).toBe(false);
  });

  test("a holder whose pid is gone is taken over", () => {
    const target = lockTarget();
    const dead = Bun.spawnSync([process.execPath, "-e", ""]);
    writeHolder(target, { pid: dead.pid, started: null, at: Date.now() });
    expect(
      refused(() => acquireProcessLock(target, { budgetMs: 20, unknownHolderIsLive: true })),
    ).toBe(false);
  });

  test("a live pid that now names another process is taken over", () => {
    const target = lockTarget();
    writeHolder(target, { pid: process.pid, started: "another-process-entirely", at: Date.now() });
    expect(
      refused(() => acquireProcessLock(target, { budgetMs: 20, unknownHolderIsLive: true })),
    ).toBe(false);
  });

  test("a live known holder keeps the lock under either rule", () => {
    const target = lockTarget();
    writeHolder(target, {
      pid: process.pid,
      started: processIdentity.processStartIdentity(process.pid),
      at: Date.now() - 10 * STORE_LOCK_STALE_MS,
    });
    expect(refused(() => acquireProcessLock(target, { budgetMs: 20 }))).toBe(true);
    expect(
      refused(() => acquireProcessLock(target, { budgetMs: 20, unknownHolderIsLive: true })),
    ).toBe(true);
  });

  test("a release under the option removes the holder record", () => {
    const target = lockTarget();
    const release = acquireProcessLock(target, { budgetMs: 20, unknownHolderIsLive: true });
    expect(existsSync(holderPath(target))).toBe(true);
    release();
    expect(existsSync(holderPath(target))).toBe(false);
  });
});

describe("acquireProcessLock with a holder whose identity is incomplete", () => {
  // Only Linux records an identity a part of which can be missing: the boot
  // id, hidden in some containers. Where this process reads none itself
  // there is none to hide from its record, and nothing to reproduce.
  const own = processIdentity.processStartIdentity(process.pid);
  const ownParts = own === null ? null : /^linux:([^:]+):(\d+)$/.exec(own);
  test.skipIf(ownParts === null)(
    "a live holder whose record lacks the boot id this side reads is unknown, so a young record keeps the lock",
    () => {
      const target = lockTarget();
      const now = Date.now();
      // The record a holder writes where the boot id is hidden.
      const started = `linux::${ownParts?.[2] ?? ""}`;
      writeHolder(target, { pid: process.pid, started, at: now });
      // Unknown falls back to the age rule, and the record is young.
      expect(refused(() => acquireProcessLock(target, { now: () => now, budgetMs: 20 }))).toBe(
        true,
      );
      // Not removed by the refused taker.
      expect(readProcessLockHolder(target)).toEqual({
        kind: "record",
        holder: { pid: process.pid, started, at: now },
      });

      // Older than the age rule: the default rule takes an unknown holder over.
      const old = now - 10 * STORE_LOCK_STALE_MS;
      writeHolder(target, { pid: process.pid, started, at: old });
      expect(refused(() => acquireProcessLock(target, { now: () => now, budgetMs: 20 }))).toBe(
        false,
      );

      // The rule that never takes an unknown holder over by age keeps it, however old.
      writeHolder(target, { pid: process.pid, started, at: old });
      expect(
        refused(() =>
          acquireProcessLock(target, { now: () => now, budgetMs: 20, unknownHolderIsLive: true }),
        ),
      ).toBe(true);
      expect(readProcessLockHolder(target)).toEqual({
        kind: "record",
        holder: { pid: process.pid, started, at: old },
      });
    },
  );
});

describe("readProcessLockHolder", () => {
  test("absent, a record (with the identity its holder wrote), or unreadable: read only, never judging, never throwing", () => {
    const target = lockTarget();
    expect(readProcessLockHolder(target)).toEqual({ kind: "absent" });
    const at = Date.now() - 5_000;
    writeHolder(target, {
      pid: process.pid,
      started: processIdentity.processStartIdentity(process.pid),
      at,
    });
    expect(readProcessLockHolder(target)).toEqual({
      kind: "record",
      holder: { pid: process.pid, started: processIdentity.processStartIdentity(process.pid), at },
    });
    // A holder that recorded no identity says so as null, for a caller
    // that judges a live pid by it (the anticipatory queue's hook check).
    writeHolder(target, { pid: process.pid, started: null, at });
    expect(readProcessLockHolder(target)).toEqual({
      kind: "record",
      holder: { pid: process.pid, started: null, at },
    });
    writeFileSync(holderPath(target), "{not a record");
    expect(readProcessLockHolder(target)).toEqual({ kind: "unreadable" });
    // An empty record: unreadable too.
    writeFileSync(holderPath(target), "");
    expect(readProcessLockHolder(target)).toEqual({ kind: "unreadable" });
  });
});
