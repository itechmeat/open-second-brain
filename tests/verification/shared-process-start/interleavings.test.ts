/**
 * Who serves, under thousands of orders of starts, stops, one forced end and
 * one removed lock file (`verification/shared-process-start/`). Every start
 * is the real `takePlace` with real lock files; the processes around it only
 * keep the order of the real server: the address goes, the watch module
 * stops, the lock goes. A seeded fault per sentence shows that the sentence
 * is looked at.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadSharedLock } from "../../../src/core/serving/index.ts";

setDefaultTimeout(60_000);

const ROOT = mkdtempSync(join(tmpdir(), "o2b-place-"));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));
const { takeExistingSharedLock, takePlace } = await loadSharedLock();
const canLock = process.platform !== "win32";
type SharedLock = Extract<Awaited<ReturnType<typeof takePlace>>, { kind: "serve" }>["lock"];
/** How long a start waits for its place. */
const PLACE_WAIT_MS = 5000;

/** Numbers from 0 to 1, the same ones for the same seed. */
function seededRandom(seed: number): () => number {
  let state = Math.imul(seed, 0x9e3779b1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The rule a control weakens, by the names of the model's controls. */
type Fault =
  | "no-question"
  | "any-file"
  | "start-leaves"
  | "asks-once"
  | "drain-holds-lock"
  | "end-clears";

/** A process that has taken its place, or tries to. */
interface Proc {
  readonly pid: number;
  readonly watch: boolean;
  state: "starting" | "serving" | "stopping" | "gone";
  lock: SharedLock | null;
}

interface Outcome {
  /** More than one process accepted at some moment. */
  readonly twoAccept: boolean;
  /** A session's start gave up because nobody answered and the lock stayed held. */
  readonly late: boolean;
  /** The watch service's start left and no watch service was there. */
  readonly unwatched: boolean;
  /** A process served and the address did not name it. */
  readonly lostAddress: boolean;
  /** What the order met, so that the test can say it met something. */
  readonly askedTwo: boolean;
  readonly fileRemoved: boolean;
  /** A later process served while a long call of an earlier one still ran. */
  readonly besideDraining: boolean;
  /** A process ended while a later one served. */
  readonly endedBeside: boolean;
}

let runs = 0;

/** One order, chosen by `seed`. */
async function run(seed: number, fault?: Fault): Promise<Outcome> {
  const random = seededRandom(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const dir = join(ROOT, `${runs++}`);
  mkdirSync(dir);
  const lockPath = join(dir, "s.lock");
  const procs: Proc[] = [];
  let address: Proc | null = null;
  let calls = 0; // long calls of a draining process that still run
  let disturbed = false;
  const met = {
    twoAccept: false,
    late: false,
    unwatched: false,
    lostAddress: false,
    askedTwo: false,
    fileRemoved: false,
    besideDraining: false,
    endedBeside: false,
  };

  // Every step of every process waits here until it is chosen.
  const waiting: Array<() => void> = [];
  const turn = (): Promise<void> => new Promise((resolve) => waiting.push(resolve));
  const settle = async (): Promise<void> => {
    // oxlint-disable-next-line no-await-in-loop -- lets every resolved step run on
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  };
  const gone = (proc: Proc): boolean => proc.state === "gone";

  /** The order in which the real server stops. */
  async function stop(proc: Proc, longCall: boolean): Promise<void> {
    if (address === proc) address = null;
    proc.state = "stopping";
    if (longCall) calls += 1;
    await turn(); // the watch module stops
    const held = longCall && fault === "drain-holds-lock";
    if (held) return; // it lets nothing go before the call ends, which is after this order
    if (!gone(proc)) proc.lock?.release();
    proc.state = "gone"; // it holds nothing any more; its sessions and its call may go on
    void end(proc, longCall);
  }

  /** Its last call and session end, and the process with them, whoever has the address by then. */
  async function end(proc: Proc, longCall: boolean): Promise<void> {
    await turn();
    if (longCall) calls -= 1;
    if (address !== null) met.endedBeside = true;
    if (fault === "end-clears") address = null;
  }

  function start(watch: boolean): Proc {
    const proc: Proc = { pid: 100 + procs.length, watch, state: "starting", lock: null };
    procs.push(proc);
    void live(proc);
    return proc;
  }

  async function live(proc: Proc): Promise<void> {
    let clock = 0;
    let handOvers = 0;
    // A start that never compares its open file with the one in the folder:
    // a second name of the first file keeps answering that it is there.
    let path = lockPath;
    if (fault === "any-file") {
      if (!existsSync(lockPath)) writeFileSync(lockPath, "");
      path = join(dir, `own-${proc.pid}`);
      linkSync(lockPath, path);
    }
    const place = await takePlace({
      lockPath: path,
      watchService: proc.watch ? "yes" : "no",
      log: () => {},
      now: () => clock,
      sleep: async () => {
        clock += 50;
        await turn();
      },
      ask: async (request) => {
        await turn();
        const there: Proc | null = address;
        const handOver = (request as Record<string, unknown>)["o2b_control"] === "handover";
        if (there === null || gone(proc)) {
          if (fault === "start-leaves" && there === null && holderOf() !== null) {
            return { pid: 0, held: true };
          }
          return null;
        }
        if (fault === "no-question") return null;
        if (!handOver) {
          const second = fault === "asks-once" && handOvers > 0;
          return { pid: there.pid, held: there.watch || second };
        }
        handOvers += 1;
        if (handOvers > 1) met.askedTwo = true;
        await stop(there, false);
        return { pid: there.pid, version: "1", connections: 0 };
      },
    });
    if (gone(proc)) {
      if (place.kind === "serve") place.lock.release();
      return;
    }
    if (place.kind !== "serve") {
      proc.state = "gone";
      if (place.kind === "late") met.late = true;
      if (proc.watch && place.kind === "answered" && !(address?.watch ?? false)) {
        met.unwatched = true;
      }
      return;
    }
    proc.lock = place.lock;
    await turn();
    if (gone(proc)) return;
    address = proc;
    proc.state = "serving";
  }
  /** A process that holds a lock and lives. */
  const holderOf = (): Proc | null =>
    procs.find((p) => p.lock !== null && !gone(p) && p.state !== "starting") ?? null;

  const look = (): void => {
    const serving = procs.filter((p) => p.state === "serving");
    if (serving.length > 1) met.twoAccept = true;
    if (serving.some((p) => p !== address)) met.lostAddress = true;
    // Its address went when it stopped, so whoever has it now took its place.
    if (calls > 0 && address !== null) met.besideDraining = true;
  };

  /** What the surroundings may do now, apart from letting a process go on. */
  function surroundings(): Array<() => void> {
    const out: Array<() => void> = [];
    const serving = procs.filter((p) => p.state === "serving");
    const starting = procs.filter((p) => p.state === "starting");
    if (procs.length < 4) {
      // A session whose process is gone, or a new one: the forwarders start
      // one process at a time.
      if (address === null && !starting.some((p) => !p.watch)) out.push(() => void start(false));
      if (!procs.some((p) => p.watch)) out.push(() => void start(true));
    }
    for (const p of serving) {
      out.push(() => void stop(p, true));
    }
    if (!disturbed) {
      for (const p of [...serving, ...starting]) {
        out.push(() => {
          disturbed = true;
          if (address === p) address = null; // the system closes its socket
          p.state = "gone";
          p.lock?.release();
        });
      }
      if (serving.length > 0 && existsSync(lockPath)) {
        out.push(() => {
          disturbed = true;
          met.fileRemoved = true;
          unlinkSync(lockPath);
        });
      }
    }
    // An update clears the lock file of a key nobody uses, holding its lock.
    if (address === null && existsSync(lockPath)) {
      out.push(() => {
        void takeExistingSharedLock(lockPath).then((lock) => {
          if (lock.kind !== "taken") return;
          met.fileRemoved = true;
          unlinkSync(lockPath);
          lock.release();
        });
      });
    }
    return out;
  }

  for (let step = 0; step < 60; step += 1) {
    const others = surroundings();
    if (waiting.length > 0 && (others.length === 0 || random() < 0.75)) {
      waiting.splice(Math.floor(random() * waiting.length), 1)[0]?.();
    } else if (others.length > 0) {
      pick(others)();
    }
    // oxlint-disable-next-line no-await-in-loop -- one step after the other
    await settle();
    look();
  }
  // The surroundings rest: whoever still starts takes its place or leaves.
  for (let step = 0; step < 8 * (PLACE_WAIT_MS / 50) && waiting.length > 0; step += 1) {
    waiting.shift()?.();
    // oxlint-disable-next-line no-await-in-loop
    await settle();
    look();
  }
  for (const p of procs) p.lock?.release();
  rmSync(dir, { recursive: true, force: true });
  return met;
}

const ORDERS = 8000;

async function all(fault?: Fault): Promise<Outcome[]> {
  const out: Outcome[] = [];
  // oxlint-disable-next-line no-await-in-loop -- the orders share nothing but the disk
  for (let seed = 1; seed <= ORDERS; seed += 1) out.push(await run(seed, fault));
  return out;
}

/** Whether one of the orders breaks the sentence once `fault` is seeded. */
async function caught(breaks: (o: Outcome) => boolean, fault: Fault): Promise<boolean> {
  for (let seed = 1; seed <= ORDERS; seed += 1) {
    // oxlint-disable-next-line no-await-in-loop -- the first one is enough
    if (breaks(await run(seed, fault))) return true;
  }
  return false;
}

describe.skipIf(!canLock)("a start whose lock is free, and the process the address names", () => {
  /** One start. A silent process takes the question and never answers. */
  async function placeWhen(silent: "status" | "handover" | "nobody"): Promise<string> {
    const dir = join(ROOT, `${runs++}`);
    mkdirSync(dir);
    let clock = 0;
    const place = await takePlace({
      lockPath: join(dir, "s.lock"),
      watchService: "yes",
      log: () => {},
      now: () => clock,
      sleep: async (ms) => void (clock += ms),
      ask: async (request, timeoutMs) => {
        if (silent === "nobody") return null; // refused at once
        const handOver = (request as Record<string, unknown>)["o2b_control"] === "handover";
        if (silent === "handover" && !handOver && clock === 0) return { pid: 7, held: false };
        clock += timeoutMs;
        return null;
      },
    });
    if (place.kind === "serve") place.lock.release();
    return place.kind;
  }

  test("it serves when nobody is there, and leaves a silent process its place", async () => {
    expect(await placeWhen("nobody")).toBe("serve");
    expect(await placeWhen("status")).toBe("late");
    expect(await placeWhen("handover")).toBe("late");
  });
});

describe.skipIf(!canLock)("starts, stops and one disturbance, on a system with flock", () => {
  const outcomes = canLock ? all() : Promise.resolve([]);

  test("at most one process accepts sessions", async () => {
    const met = await outcomes;
    expect(met.filter((o) => o.fileRemoved).length).toBeGreaterThan(400);
    expect(met.filter((o) => o.twoAccept)).toEqual([]);
    expect(await caught((o) => o.twoAccept, "no-question")).toBe(true);
    expect(await caught((o) => o.twoAccept, "any-file")).toBe(true);
  });

  test("a process that serves is the one the address names, also after an earlier one ended", async () => {
    const met = await outcomes;
    expect(met.filter((o) => o.endedBeside).length).toBeGreaterThan(400);
    expect(met.filter((o) => o.lostAddress)).toEqual([]);
    expect(await caught((o) => o.lostAddress, "end-clears")).toBe(true);
  });

  test("no start gives up beside a process that drains behind a long call", async () => {
    const met = await outcomes;
    expect(met.filter((o) => o.besideDraining).length).toBeGreaterThan(400);
    expect(met.filter((o) => o.late)).toEqual([]);
    expect(await caught((o) => o.late, "drain-holds-lock")).toBe(true);
  });

  test("the start of the watch service leaves only when a watch service runs", async () => {
    const met = await outcomes;
    expect(met.filter((o) => o.askedTwo).length).toBeGreaterThan(10);
    expect(met.filter((o) => o.unwatched)).toEqual([]);
    expect(await caught((o) => o.unwatched, "asks-once")).toBe(true);
    expect(await caught((o) => o.unwatched, "start-leaves")).toBe(true);
  });
});
