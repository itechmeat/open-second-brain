/**
 * One seeded-fault check against a copy of the store engine door:
 * `fault-check.ts <door-index-path> <work-dir> <scenario>` prints one
 * JSON verdict line. `ok: true` means the door kept the invariant the
 * scenario names; `ok: false` carries the discrepancy the seeded fault
 * is expected to produce. The parent test runs every scenario against
 * the checkout's door (must pass) and against a staged copy with one
 * rule removed by patch (must fail with the named discrepancy).
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { withLocalLock } from "../../../src/core/store/local-lock.ts";
import { processLockHeld } from "../../../src/core/store/process-lock.ts";
import { waitForRelocation } from "../../../src/core/store/relocation-marker.ts";

/** The folder of the host lock modules, for the child processes of the concurrent scenario. */
const HOST_DIR = join(import.meta.dir, "..", "..", "..", "src", "core", "store");

const [doorPath, workDir, scenario] = process.argv.slice(2);
if (doorPath === undefined || workDir === undefined || scenario === undefined) {
  throw new Error("usage: fault-check.ts <door-index-path> <work-dir> <scenario>");
}
const door = (await import(pathToFileURL(doorPath).href)) as Record<string, unknown>;

const BASE = Date.UTC(2026, 0, 15, 12, 0, 0);
const STORE_A = "01HZX5K6V3N1A2B3C4D5E6F7G8";
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function recordId(n: number): string {
  return `01J0000000000000000000${ALPHABET[(n >> 5) & 31]}${ALPHABET[n & 31]}00`;
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function context(
  place: { root: string; storesStateDir: string },
  resources: unknown,
  nowCell: { ms: number },
  idBase: number,
) {
  let issued = 0;
  return {
    root: place.root,
    storesStateDir: place.storesStateDir,
    resources,
    now: () => nowCell.ms,
    prefixTrust: "off" as const,
    device: "dev-a",
    // The host lock the production composition binds, as the contract
    // fixtures bind it.
    withLock: <T>(target: string, fn: () => T, budgetMs?: number): T =>
      withLocalLock(target, fn, budgetMs),
    processLockHeld: (target: string) => processLockHeld(target),
    awaitProcessLock: (target: string) => waitForRelocation(dirname(target)),
    processId: process.pid,
    assertWriteAllowed: () => true as const,
    nextRecordId: () => recordId(idBase + (issued += 1)),
  };
}

type Door = {
  initStore: (loc: never, opts: never) => unknown;
  openStore: (ctx: never) => never;
  openStoreReadOnly: (ctx: never) => never;
  createStoreResources: () => unknown;
  appendRecords: (h: never, inputs: never[]) => Array<{ record: { hlc: string } }>;
  readShard: (h: never, p: string, rel: string) => { records: Array<{ record: { id: string } }> };
  readStreamRecords: (
    h: never,
    p: string,
    ref: never,
  ) => {
    records: Array<{ id: string }>;
    skippedPending: boolean;
    pendingBlobs: ReadonlyArray<string>;
  };
  parseHlc: (s: string) => { physical: number; counter: number } | null;
  compareHlc: (a: never, b: never) => number;
  HLC_MAX_DRIFT_MS: number;
};
const D = door as unknown as Door;

const WD: string = workDir;

function place(name: string): { root: string; storesStateDir: string } {
  return { root: join(WD, name, "store"), storesStateDir: join(WD, name, "state", "stores") };
}

function init(placeValue: { root: string; storesStateDir: string }, partitions?: string[]): void {
  D.initStore(
    placeValue as never,
    {
      ...(partitions !== undefined ? { partitions } : {}),
      storeId: STORE_A,
      newStoreId: () => STORE_A,
    } as never,
  );
}

function shardFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else out.push(abs);
    }
  };
  walk(root);
  return out;
}

function verdict(ok: boolean, discrepancy?: string): void {
  process.stdout.write(`${JSON.stringify(ok ? { ok: true } : { ok: false, discrepancy })}\n`);
  process.exit(ok ? 0 : 3);
}

function input(partition: string, text: string) {
  return { partition, stream: "events", kind: "note-set", agent: "tester", body: { text } };
}

if (scenario === "unheld") {
  const p = place("unheld");
  init(p, ["shared"]);
  const resources = D.createStoreResources();
  const handle = D.openStore(context(p, resources, { ms: BASE }, 0) as never);
  let caught: unknown;
  try {
    D.appendRecords(handle, [
      input("shared", "z".repeat(20_000)) as never,
      input("private", "small") as never,
    ]);
  } catch (err) {
    caught = err;
  }
  const leaked =
    shardFiles(p.root).filter(
      (f) => f.endsWith(".jsonl") || f.replaceAll("\\", "/").includes("/blobs/"),
    ).length > 0 || existsSync(join(p.storesStateDir, STORE_A, "clock", "dev-a.json"));
  (handle as { close(): void }).close();
  (resources as { close(): void }).close();
  if (caught === undefined) verdict(false, "unheld-input-accepted");
  else if (leaked) verdict(false, "unheld-input-written");
  else verdict(true);
} else if (scenario === "restart") {
  const p = place("restart");
  init(p);
  const first = (() => {
    const resources = D.createStoreResources();
    const handle = D.openStore(context(p, resources, { ms: BASE }, 0) as never);
    const stamp = D.parseHlc(
      D.appendRecords(handle, [input("shared", "one") as never])[0]!.record.hlc,
    )!;
    (handle as { close(): void }).close();
    (resources as { close(): void }).close();
    return stamp;
  })();
  const second = (() => {
    const resources = D.createStoreResources();
    const handle = D.openStore(context(p, resources, { ms: BASE }, 100) as never);
    const stamp = D.parseHlc(
      D.appendRecords(handle, [input("shared", "two") as never])[0]!.record.hlc,
    )!;
    (handle as { close(): void }).close();
    (resources as { close(): void }).close();
    return stamp;
  })();
  if (D.compareHlc(second as never, first as never) <= 0) {
    verdict(false, "stamp-not-advanced-after-restart");
  } else verdict(true);
} else if (scenario === "concurrent") {
  const p = place("concurrent");
  init(p);
  const childSource = `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
const door = await import(process.env["FAULT_DOOR"]);
const host = process.env["FAULT_HOST"];
const { withLocalLock } = await import(host + "/local-lock.ts");
const { processLockHeld } = await import(host + "/process-lock.ts");
const { waitForRelocation } = await import(host + "/relocation-marker.ts");
const [root, storesStateDir, workDir, base] = process.argv.slice(2);
const resources = door.createStoreResources();
let issued = 0;
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const recordId = (n) => \`01J0000000000000000000\${ALPHABET[(n >> 5) & 31]}\${ALPHABET[n & 31]}00\`;
function sleepSync(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
const handle = door.openStore({
  root, storesStateDir, resources, now: () => Number("${BASE}"), prefixTrust: "off",
  device: "dev-a", withLock: (t, fn, budgetMs) => withLocalLock(t, fn, budgetMs),
  processLockHeld: (t) => processLockHeld(t), awaitProcessLock: (t) => waitForRelocation(dirname(t)),
  processId: process.pid, assertWriteAllowed: () => true,
  nextRecordId: () => recordId(Number(base) + (issued += 1)),
});
writeFileSync(workDir + "/ready-" + base, "1");
while (!existsSync(workDir + "/go")) sleepSync(5);
for (let i = 0; i < 3; i++) {
  door.appendRecords(handle, [{ partition: "shared", stream: "events", kind: "note-set", agent: "tester", body: { text: "child" + base + "-" + i } }]);
}
handle.close(); resources.close();
void readFileSync;
`;
  const childPath = join(WD, "fault-child.ts");
  writeFileSync(childPath, childSource);
  // The barrier the seeded clock fault waits on: each child marks the
  // saved clock it read before the lock, and the patched reservation
  // proceeds only once both marks stand, so both children stamp from
  // the same saved clock deterministically, with no sleep to widen a
  // race. The clean door never reads the barrier.
  const barrierDir = join(WD, "clock-barrier");
  mkdirSync(barrierDir, { recursive: true });
  const runChild = (base: number) =>
    new Promise<void>((resolvePromise, rejectPromise) => {
      const child = spawn(
        process.execPath,
        ["run", childPath, p.root, p.storesStateDir, WD, String(base)],
        {
          env: {
            ...process.env,
            FAULT_DOOR: pathToFileURL(doorPath).href,
            FAULT_HOST: pathToFileURL(HOST_DIR).href,
            FAULT_CLOCK_BARRIER: barrierDir,
          },
          stdio: "inherit",
        },
      );
      child.on("exit", (code) =>
        code === 0 ? resolvePromise() : rejectPromise(new Error(`child ${base} exited ${code}`)),
      );
    });
  const children = [runChild(0), runChild(100)];
  const deadline = Date.now() + 30_000;
  while (!(existsSync(join(WD, "ready-0")) && existsSync(join(WD, "ready-100")))) {
    if (Date.now() > deadline) throw new Error("children never became ready");
    sleepSync(10);
  }
  writeFileSync(join(WD, "go"), "1");
  await Promise.all(children);
  const shard = join(
    p.root,
    "shared",
    "events",
    "dev-a",
    `${new Date(BASE).toISOString().slice(0, 7)}.jsonl`,
  );
  const lines = readFileSync(shard, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as { id: string; hlc: string });
  const expected = [0, 100].flatMap((base) => [1, 2, 3].map((n) => recordId(base + n)));
  const found = lines.map((l) => l.id).toSorted();
  if (new Set(lines.map((l) => l.hlc)).size !== lines.length) verdict(false, "duplicate-stamp");
  else if (JSON.stringify(found) !== JSON.stringify(expected.toSorted())) {
    verdict(false, "acknowledged-line-missing");
  } else verdict(true);
} else if (scenario === "reply") {
  const p = place("reply");
  init(p);
  const drift = D.HLC_MAX_DRIFT_MS;
  const peerPhysical = BASE + drift;
  const body = { text: "peer" };
  const sum = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const record = {
    v: 1,
    id: recordId(700),
    hlc: `${peerPhysical}.0`,
    device: "dev-peer",
    agent: "peer",
    kind: "note-set",
    scope: null,
    topic: null,
    sum,
    body,
  };
  const rel = `events/dev-peer/${new Date(peerPhysical).toISOString().slice(0, 7)}.jsonl`;
  const shardPath = join(p.root, "shared", ...rel.split("/"));
  mkdirSync(dirname(shardPath), { recursive: true });
  writeFileSync(shardPath, `${JSON.stringify(record)}\n`);
  const resources = D.createStoreResources();
  const reader = D.openStoreReadOnly({
    root: p.root,
    storesStateDir: p.storesStateDir,
    resources,
    now: () => BASE,
    prefixTrust: "off",
  } as never);
  D.readShard(reader, "shared", rel);
  (reader as { close(): void }).close();
  const handle = D.openStore(context(p, resources, { ms: BASE }, 0) as never);
  const stamp = D.parseHlc(
    D.appendRecords(handle, [input("shared", "reply") as never])[0]!.record.hlc,
  )!;
  (handle as { close(): void }).close();
  (resources as { close(): void }).close();
  if (D.compareHlc(stamp as never, { physical: peerPhysical, counter: 0 } as never) <= 0) {
    verdict(false, "reply-not-after-peer");
  } else verdict(true);
} else if (scenario === "pending") {
  const p = place("pending");
  init(p);
  const text = "spilled body";
  const canonical = JSON.stringify(body0(text));
  const sha = createHash("sha256").update(canonical).digest("hex");
  const record = {
    v: 1,
    id: recordId(800),
    hlc: `${BASE}.0`,
    device: "dev-peer",
    agent: "peer",
    kind: "note-set",
    scope: null,
    topic: null,
    sum: sha,
    body: { $blob: sha, bytes: Buffer.byteLength(canonical, "utf8") },
  };
  const rel = `events/dev-peer/${new Date(BASE).toISOString().slice(0, 7)}.jsonl`;
  const shardPath = join(p.root, "shared", ...rel.split("/"));
  mkdirSync(dirname(shardPath), { recursive: true });
  writeFileSync(shardPath, `${JSON.stringify(record)}\n`);
  const resources = D.createStoreResources();
  const reader = D.openStoreReadOnly({
    root: p.root,
    storesStateDir: p.storesStateDir,
    resources,
    now: () => BASE,
    prefixTrust: "off",
  } as never);
  const read = D.readStreamRecords(reader, "shared", { stream: "events" } as never);
  (reader as { close(): void }).close();
  (resources as { close(): void }).close();
  const complete = read.records.some((r) => r.id === recordId(800));
  if (complete || !read.skippedPending || !read.pendingBlobs.includes(sha)) {
    verdict(false, "pending-treated-complete");
  } else verdict(true);
} else if (scenario === "blob") {
  const p = place("blob");
  init(p);
  const resources = D.createStoreResources();
  const handle = D.openStore(context(p, resources, { ms: BASE }, 0) as never);
  D.appendRecords(handle, [input("shared", "z".repeat(20_000)) as never]);
  const rel = `events/dev-a/${new Date(BASE).toISOString().slice(0, 7)}.jsonl`;
  const read = D.readShard(handle, "shared", rel) as {
    records: ReadonlyArray<{ bodyState?: string }>;
  };
  (handle as { close(): void }).close();
  (resources as { close(): void }).close();
  if (read.records[0]?.bodyState !== "blob") verdict(false, "blob-missing");
  else verdict(true);
} else {
  throw new Error(`unknown scenario ${scenario}`);
}

function body0(text: string): Record<string, unknown> {
  return { text };
}
