/**
 * Numbers on one device are allocated under the board lock (design D3;
 * spec `pulse-board` "Numbers on one device are allocated under a
 * lock"): two real processes raising at once never issue one number, and
 * a raise that waits past the store lock wait answers `busy` and writes
 * nothing.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  PULSE_STATE_DIR,
  PULSE_STREAM,
  PULSE_WRITE_LOCK,
} from "../../../src/core/pulse/constants.ts";
import { foldPulse, readPulseRecords } from "../../../src/core/pulse/fold.ts";
import { LOCK_WAIT_BUDGET_ENV } from "../../../src/core/brain/sync-lockfile.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { openStore, type StoreHandle } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";

const WORKER = join(import.meta.dir, "fixtures", "raise-worker.ts");
const REFRESH_WORKER = join(import.meta.dir, "fixtures", "refresh-worker.ts");
const DEVICE = "dev-a";

let store: TestStore;
let handle: StoreHandle;
let scratch: string;
const children: Array<ReturnType<typeof Bun.spawn>> = [];

beforeEach(() => {
  store = makeTestStore("osb-pulse-procs-");
  handle = openStore({ root: store.root, device: DEVICE });
  scratch = mkdtempSync(join(tmpdir(), "osb-pulse-procs-scratch-"));
});

afterEach(async () => {
  const running = children.splice(0);
  for (const child of running) child.kill("SIGKILL");
  await Promise.all(running.map((child) => child.exited));
  store.cleanup();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** Start a raising worker; it waits for `go` once it wrote its ready file. */
function worker(count: number, label: string, go: string, env: Record<string, string> = {}) {
  const ready = join(scratch, `${label}.ready`);
  const child = Bun.spawn([process.execPath, WORKER, String(count), label, ready, go], {
    env: {
      ...process.env,
      O2B_DEVICE_ID: DEVICE,
      [STORE_ROOT_ENV]: store.root,
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  children.push(child);
  return { child, ready };
}

/** Wait (bounded) until every ready file exists. */
async function allReady(files: ReadonlyArray<string>): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!files.every((f) => existsSync(f))) {
    if (Date.now() > deadline) throw new Error("a worker did not start");
    // oxlint-disable-next-line no-await-in-loop -- polls the workers' ready files
    await Bun.sleep(5);
  }
}

/** The answers a worker printed, after it exited 0. */
async function answers(
  child: ReturnType<typeof Bun.spawn>,
): Promise<Array<Record<string, unknown>>> {
  const [code, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout as ReadableStream).text(),
    new Response(child.stderr as ReadableStream).text(),
  ]);
  expect(err).toBe("");
  expect(code).toBe(0);
  return out
    .trim()
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe("two processes on one device", () => {
  test("20 raises from each process give 40 distinct numbers", async () => {
    const go = join(scratch, "go");
    const a = worker(20, "a", go);
    const b = worker(20, "b", go);
    await allReady([a.ready, b.ready]);
    writeFileSync(go, "go\n");
    const all = [...(await answers(a.child)), ...(await answers(b.child))];
    expect(all.map((x) => x["status"])).toEqual(Array.from({ length: 40 }, () => "ok"));
    const numbers = all.map((x) => (x["results"] as Array<{ number: string }>)[0]!.number);
    expect(new Set(numbers).size).toBe(40);
    const read = readPulseRecords(handle);
    expect(read.unreadable).toEqual([]);
    const fold = foldPulse(read.records, { now: Date.now() });
    const shown = [...fold.items.values()].map((i) => i.number);
    expect(shown.toSorted()).toEqual(numbers.toSorted());
    expect(shown.every((n) => /^[1-9][0-9]*$/.test(n))).toBe(true);
  }, 120_000);

  test("a raise that waits past the store lock wait answers busy and writes nothing", async () => {
    const lockDir = join(handle.deviceStateDir, PULSE_STATE_DIR);
    const target = join(lockDir, PULSE_WRITE_LOCK);
    mkdirSync(lockDir, { recursive: true });
    const release = acquireDirLock(target, {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: 0,
      label: "store lock",
      remedy: "-",
    });
    try {
      const go = join(scratch, "go-busy");
      writeFileSync(go, "go\n");
      const w = worker(1, "busy", go, { [LOCK_WAIT_BUDGET_ENV]: "200" });
      const [answer] = await answers(w.child);
      expect(answer).toMatchObject({ status: "refused", reason: "busy", refusals: [] });
      expect(String(answer!["message"])).toContain("retry");
    } finally {
      release();
    }
    expect(existsSync(join(partitionDir(store.root, "shared"), PULSE_STREAM))).toBe(false);
    expect(readdirSync(partitionDir(store.root, "shared"))).not.toContain(PULSE_STREAM);
  }, 60_000);
});

describe("two processes refreshing at once", () => {
  test("take the change of one new record once", async () => {
    const go = join(scratch, "go-first");
    const first = worker(1, "first", go);
    await allReady([first.ready]);
    writeFileSync(go, "go\n");
    expect((await answers(first.child))[0]).toMatchObject({ status: "ok" });
    // A record the snapshot on disk does not show yet.
    appendRecord(handle, {
      partition: "shared",
      stream: PULSE_STREAM,
      kind: "pulse-lines",
      agent: "agent-1",
      body: { project: "alpha", now: "building", recent: [], next: [], authority: "agent" },
    });
    const goRefresh = join(scratch, "go-refresh");
    const refreshers = ["r1", "r2"].map((label) => {
      const ready = join(scratch, `${label}.ready`);
      const child = Bun.spawn([process.execPath, REFRESH_WORKER, ready, goRefresh], {
        env: { ...process.env, O2B_DEVICE_ID: DEVICE, [STORE_ROOT_ENV]: store.root },
        stdout: "pipe",
        stderr: "pipe",
      });
      children.push(child);
      return { child, ready };
    });
    await allReady(refreshers.map((r) => r.ready));
    writeFileSync(goRefresh, "go\n");
    const results = (await Promise.all(
      refreshers.map(async (r) => (await answers(r.child))[0]!),
    )) as Array<{ rebuilt: boolean; changes: number }>;
    expect(results.some((r) => r.rebuilt)).toBe(true);
    expect(results.reduce((sum, r) => sum + r.changes, 0)).toBe(1);
  }, 60_000);
});
