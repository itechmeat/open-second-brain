/**
 * A store lock whose recorded holder is provably gone is taken over at once
 * (`local-lock.ts`), not after the sixty-second age rule: a hook the host
 * killed inside a store write used to make every later hook wait out its
 * whole lock budget on each write. The holder is a real second process,
 * killed without any exit handler running. Only a holder that is proven
 * gone is taken over: a live one keeps its lock, a record that cannot be
 * read keeps the age rule, and of two waiters only one takes the lock.
 * The temporary files a killed clock writer left are swept by the next
 * holder of the lock.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  isLockBusy,
  LOCK_HOLDER_SUFFIX,
  STORE_LOCK_STALE_MS,
  withLocalLock,
} from "../../../src/core/store/local-lock.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const CHILD = join(import.meta.dir, "fixtures", "lock-holder-child.ts");
const mkTemp = tempDirs();

const running: Array<ReturnType<typeof Bun.spawn>> = [];
afterEach(async () => {
  for (const child of running.splice(0)) {
    child.kill("SIGKILL");
    // oxlint-disable-next-line no-await-in-loop -- each child is reaped in turn
    await child.exited;
  }
});

function lockTarget(name = "clock"): string {
  const target = join(mkTemp("o2b-abandoned-lock-"), "locks", name);
  mkdirSync(dirname(target), { recursive: true });
  return target;
}

/** A lock its holder took and then died holding, killed with no exit handler. */
function abandonedBy(target: string): number {
  const child = Bun.spawnSync([process.execPath, CHILD, "die", target], {
    stdout: "pipe",
    stderr: "inherit",
  });
  expect(child.stdout.toString()).toBe("held\n");
  expect(child.exitCode).not.toBe(0);
  expect(existsSync(`${target}.lock`)).toBe(true);
  expect(existsSync(`${target}${LOCK_HOLDER_SUFFIX}`)).toBe(true);
  return child.pid;
}

/** A child's output, read in order: wait for a word, then take what follows it. */
function output(child: ReturnType<typeof Bun.spawn>) {
  const reader = (child.stdout as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let seen = "";
  let ended = false;
  const more = async (): Promise<void> => {
    const { value, done } = await reader.read();
    if (done) ended = true;
    else seen += decoder.decode(value);
  };
  return {
    /** Resolves once the child has written `word` on a line. */
    async until(word: string): Promise<void> {
      while (!seen.includes(`${word}\n`)) {
        if (ended) throw new Error(`the child exited before it wrote ${word}: ${seen}`);
        // oxlint-disable-next-line no-await-in-loop -- reads the child's output in order
        await more();
      }
    },
    /** Resolves with the first of `words` the child wrote on a line. */
    async first(words: ReadonlyArray<string>): Promise<string> {
      for (;;) {
        const hit = words.find((word) => seen.includes(`${word}\n`));
        if (hit !== undefined) return hit;
        if (ended)
          throw new Error(`the child exited before it wrote ${words.join(" or ")}: ${seen}`);
        // oxlint-disable-next-line no-await-in-loop -- reads the child's output in order
        await more();
      }
    },
  };
}

function spawnChild(args: ReadonlyArray<string>): ReturnType<typeof Bun.spawn> {
  const child = Bun.spawn([process.execPath, CHILD, ...args], {
    stdout: "pipe",
    stderr: "inherit",
  });
  running.push(child);
  return child;
}

/** A process that runs until the test ends: a pid that is alive and is not the test's. */
function liveProcess(): number {
  const child = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 90_000)"], {
    stdout: "ignore",
    stderr: "inherit",
  });
  running.push(child);
  return child.pid;
}

/** Whether `take` ends with the lock's busy refusal. */
function refused(take: () => unknown): boolean {
  try {
    take();
  } catch (err) {
    if (isLockBusy(err)) return true;
    throw err;
  }
  return false;
}

describe("a lock whose holder is gone", () => {
  test("is taken over at once, with no wait at all, though it is seconds old", () => {
    const target = lockTarget();
    abandonedBy(target);
    const started = Date.now();
    expect(withLocalLock(target, () => "taken", 0)).toBe("taken");
    expect(Date.now() - started).toBeLessThan(1_000);
    // The release leaves the lock free and names no holder.
    expect(existsSync(`${target}.lock`)).toBe(false);
    expect(existsSync(`${target}${LOCK_HOLDER_SUFFIX}`)).toBe(false);
  });

  test("of two waiters starting together, exactly one takes it", async () => {
    for (let round = 0; round < 3; round++) {
      const target = lockTarget(`race-${round}`);
      abandonedBy(target);
      const go = `${target}.go`;
      const release = `${target}.release`;
      // A winner holds the lock until both racers have answered, so a
      // second taker would show as a second `won`.
      const racers = [0, 1].map(() => output(spawnChild(["race", target, go, "300", release])));
      // oxlint-disable-next-line no-await-in-loop -- each round waits for its own racers
      await Promise.all(racers.map((r) => r.until("ready")));
      writeFileSync(go, "");
      // oxlint-disable-next-line no-await-in-loop -- each round waits for its own racers
      const said = await Promise.all(racers.map((r) => r.first(["won", "lost"])));
      writeFileSync(release, "");
      expect(said.toSorted()).toEqual(["lost", "won"]);
    }
  });

  test("while one waiter removes it, another waiter cannot take it over too", () => {
    const target = lockTarget();
    abandonedBy(target);
    let rival: string | null = null;
    const realRmdir = fs.rmdirSync;
    // At the moment this process removes the abandoned lock directory, a
    // second process that judged the same holder gone tries to take it.
    const rmdir = spyOn(fs, "rmdirSync").mockImplementation(((path: fs.PathLike) => {
      if (rival === null && String(path) === `${target}.lock`) {
        const child = Bun.spawnSync([process.execPath, CHILD, "take", target, "300"], {
          stdout: "pipe",
          stderr: "inherit",
        });
        rival = child.stdout.toString();
      }
      realRmdir(path);
    }) as typeof fs.rmdirSync);
    let taken: string;
    try {
      taken = withLocalLock(target, () => "taken", 0);
    } finally {
      rmdir.mockRestore();
    }
    expect(rival as string | null).toBe("busy\n");
    expect(taken).toBe("taken");
  });

  test("a waiter whose verdict went stale never removes the lock a new holder took meanwhile", () => {
    const target = lockTarget();
    abandonedBy(target);
    const record = `${target}${LOCK_HOLDER_SUFFIX}`;
    let replaced = false;
    const realRead = fs.readFileSync;
    // Right after this process read the dead holder's record, another
    // waiter took the lock over and holds it (a new lock directory, its
    // record not written yet).
    const read = spyOn(fs, "readFileSync").mockImplementation(((
      path: fs.PathOrFileDescriptor,
      ...rest: unknown[]
    ) => {
      const out = (realRead as (...a: unknown[]) => unknown)(path, ...rest);
      if (!replaced && String(path) === record) {
        replaced = true;
        fs.rmdirSync(`${target}.lock`);
        mkdirSync(`${target}.lock`);
      }
      return out;
    }) as typeof fs.readFileSync);
    let refusedNow: boolean;
    try {
      refusedNow = refused(() => withLocalLock(target, () => "taken", 0));
    } finally {
      read.mockRestore();
    }
    expect(replaced).toBe(true);
    expect(refusedNow).toBe(true);
    expect(existsSync(`${target}.lock`)).toBe(true);
  });

  test.skipIf(process.platform !== "linux")(
    "a pid that now names another process (pid reuse) counts as gone",
    () => {
      const target = lockTarget();
      abandonedBy(target);
      // The holder's pid now belongs to another live process: its start
      // identity is not the one the record names.
      const record = `${target}${LOCK_HOLDER_SUFFIX}`;
      const seen = JSON.parse(readFileSync(record, "utf8")) as Record<string, unknown>;
      writeFileSync(record, `${JSON.stringify({ ...seen, pid: liveProcess() })}\n`);
      expect(withLocalLock(target, () => "taken", 0)).toBe("taken");
    },
  );
});

describe("a lock that is not provably abandoned", () => {
  test("a live holder keeps it for the whole wait", async () => {
    const target = lockTarget();
    const release = `${target}.release`;
    const holder = spawnChild(["hold", target, release]);
    await output(holder).until("held");
    const started = Date.now();
    expect(refused(() => withLocalLock(target, () => "taken", 200))).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(200);
    writeFileSync(release, "");
    expect(await holder.exited).toBe(0);
    expect(withLocalLock(target, () => "taken", 0)).toBe("taken");
  });

  test("a holder record cut off mid-write keeps the age rule", () => {
    const target = lockTarget();
    abandonedBy(target);
    const record = `${target}${LOCK_HOLDER_SUFFIX}`;
    const text = readFileSync(record, "utf8");
    writeFileSync(record, text.slice(0, Math.floor(text.length / 2)));
    expect(refused(() => withLocalLock(target, () => "taken", 100))).toBe(true);
    // Once the lock is older than the age rule, it is taken over by age.
    const old = new Date(Date.now() - STORE_LOCK_STALE_MS - 5_000);
    utimesSync(`${target}.lock`, old, old);
    expect(withLocalLock(target, () => "taken", 0)).toBe("taken");
  });
});

describe("the temporary files a killed clock writer left", () => {
  test("the next holder removes a dead writer's file and keeps a live writer's", () => {
    const target = lockTarget("dev-a.json");
    const dir = dirname(target);
    const dead = Bun.spawnSync([process.execPath, "-e", ""]).pid;
    const deadTemp = join(dir, `.dev-a.json.${dead}.${Date.now()}.ab12.tmp`);
    const liveTemp = join(dir, `.dev-a.json.${process.pid}.${Date.now()}.cd34.tmp`);
    // A live writer's file far older than any write takes: its writer is
    // stuck, and the file is no longer about to be renamed.
    const staleTemp = join(dir, `.dev-a.json.${process.pid}.${Date.now()}.ef56.tmp`);
    // Another file's temporary file is not this lock's to sweep.
    const otherTemp = join(dir, `.other.json.${dead}.${Date.now()}.ab12.tmp`);
    for (const path of [deadTemp, liveTemp, staleTemp, otherTemp]) {
      writeFileSync(path, '{"hlc":"1.0"}\n');
    }
    const long = new Date(Date.now() - 60 * 60_000);
    utimesSync(staleTemp, long, long);
    const taker = Bun.spawnSync([process.execPath, CHILD, "take", target], {
      stdout: "pipe",
      stderr: "inherit",
    });
    expect(taker.stdout.toString()).toBe("taken\n");
    expect(existsSync(deadTemp)).toBe(false);
    expect(existsSync(staleTemp)).toBe(false);
    expect(existsSync(liveTemp)).toBe(true);
    expect(existsSync(otherTemp)).toBe(true);
  });
});
