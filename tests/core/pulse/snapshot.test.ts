import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The snapshot of the pulse board (design D5, the diff of D7; spec
 * `pulse-page` "Every machine keeps a snapshot of the board", "The
 * snapshot is replaced atomically after every local change", "A change
 * that arrives by sync is noticed without a daemon", "A shard of another
 * device is trusted only once its stamp has settled", "The refresh reads
 * the board's stream whole or writes nothing"; spec `pulse-trigger`
 * "Each item change has one op", "Change times are the times the changes
 * took effect", "The first snapshot on a machine is a baseline").
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import {
  PULSE_INDEX_FILE,
  PULSE_INDEX_SUMMARY,
  PULSE_PAGE_LOCK,
  PULSE_REFRESH_LOCK,
  PULSE_SNAPSHOT_FILE,
  PULSE_OUTSIDE_GROUP,
  PULSE_SNAPSHOT_SCHEMA,
  PULSE_STATE_DIR,
  PULSE_STREAM,
  PULSE_SUMMARY_MAX,
} from "../../../src/core/pulse/constants.ts";
import { foldPulse, readPulseRecords } from "../../../src/core/pulse/fold.ts";
import { pulseWrite, type PulseWriteAnswer } from "../../../src/core/pulse/handler.ts";
import type { PulseChangeInput } from "../../../src/core/pulse/outcomes.ts";
import { itemsBySpellings } from "../../../src/core/pulse/read.ts";
import {
  pulseIndexPath,
  readPulseIndex,
  readPulseSnapshot,
  refreshPulse,
} from "../../../src/core/pulse/snapshot.ts";
import type { PulseSnapshot } from "../../../src/core/pulse/types.ts";
import { LOCK_WAIT_BUDGET_ENV } from "../../../src/core/brain/sync-lockfile.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { clockFilePath } from "../../../src/core/store/clock-store.ts";
import { parseHlc } from "../../../src/core/store-engine/index.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { DEVICE_HOOK_AUDIT_DIR, VIEW_PULSE_PAGE } from "../../../src/core/view/constants.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { boardStore, changesBetween, snapshotOfRecords } from "./fixtures/board-store.ts";
import { appendForeignItem } from "./fixtures/foreign-item.ts";
import {
  answerRec,
  archiveRec,
  at,
  checkpointRec,
  claimAndItem,
  closeRec,
  projectRec,
  raiseRec,
  DAY,
  editRec,
  itemRec,
  linesRec,
  MINUTE,
  numberRec,
  ref,
  reopenRec,
  slotRec,
} from "./fixtures/records.ts";
import { on, streamDir } from "./fixtures/store-on.ts";
import { readPulseSnapshot230 } from "./fixtures/snapshot-230-reader.ts";
import { repoProject } from "./fixtures/project.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const DEVICE = "dev-a";
const SECOND = 1000;
const mkTemp = tempDirs();
const stores: TestStore[] = [];
let store: TestStore;
let handle: StoreHandle;

beforeEach(() => {
  store = makeTestStore("o2b-pulse-snapshot-");
  stores.push(store);
  handle = openStore({ root: store.root, device: DEVICE });
});
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const caller = {
  project: repoProject("alpha"),
  agent: "agent-1",
  session: null,
  authority: "agent",
} as const;

function write(changes: ReadonlyArray<PulseChangeInput>): PulseWriteAnswer {
  return withDeviceId(DEVICE, () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText({ changes }),
    ),
  );
}

function raise(summary: string): string {
  const answer = write([{ action: "raise", kind: "question", summary, waiting: "blocked" }]);
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.token!;
}

const snapshotPath = (h: StoreHandle = handle): string =>
  join(h.deviceStateDir, PULSE_STATE_DIR, PULSE_SNAPSHOT_FILE);

const onDisk = (h: StoreHandle = handle): PulseSnapshot =>
  JSON.parse(readFileSync(snapshotPath(h), "utf8")) as PulseSnapshot;

const fileState = (path: string = snapshotPath()) => ({
  bytes: readFileSync(path, "utf8"),
  mtimeMs: statSync(path).mtimeMs,
});

/** Every file under `dir`, as paths relative to it. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)));
}

const refresh = (
  now: number = Date.now(),
  h: StoreHandle = handle,
  more: { viewWriter?: true; viewTarget?: string } = {},
) => refreshPulse(h, { view: PULSE_VIEW_OPERATIONS, now: () => now, ...more });

const iso = (ms: number): string => new Date(ms).toISOString();

describe("the required view operations", () => {
  test("refreshPulse refuses a missing input before it writes the snapshot", () => {
    expect(() =>
      refreshPulse(handle, { now: Date.now } as unknown as Parameters<typeof refreshPulse>[1]),
    ).toThrow(/view operations/);
    expect(existsSync(snapshotPath())).toBe(false);
  });

  test("pulseWrite refuses a missing input before it writes a record", () => {
    const call = { caller } as unknown as Parameters<typeof pulseWrite>[0];
    expect(() =>
      pulseWrite(
        call,
        withChangeText({
          changes: [{ action: "raise", kind: "notice", summary: "No view operations" }],
        }),
      ),
    ).toThrow(/view operations/);
    expect(readPulseRecords(handle).records).toEqual([]);
  });
});

/** Run `fn` as `device` on the store at `root`. */

/** A second store where `dev-b` raises `summary`; its shard folder is returned for delivery. */
function raisedOnDevB(summary: string): string {
  const other = makeTestStore("o2b-pulse-snapshot-b-");
  stores.push(other);
  process.env[STORE_ROOT_ENV] = store.root;
  const answer = on(other.root, "dev-b", () =>
    pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        caller: { ...caller, agent: "agent-b" },
        configPath: defaultConfigPath(),
      },
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary }] }),
    ),
  );
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return join(streamDir(other.root), "dev-b");
}

/** Copy a device's shard folder into this store, as sync would; the newest stamp of its shard. */
function deliver(folder: string): number {
  cpSync(folder, join(streamDir(store.root), "dev-b"), { recursive: true });
  const shard = listShards(partitionDir(store.root, "shared"), { stream: PULSE_STREAM }).find(
    (s) => s.device === "dev-b",
  );
  const stat = statSync(shard!.path);
  return Math.max(stat.mtimeMs, stat.ctimeMs);
}

const shardBytes = (): string[] =>
  listShards(partitionDir(store.root, "shared"), { stream: PULSE_STREAM }).map((s) =>
    readFileSync(s.path, "utf8"),
  );

describe("the snapshot file", () => {
  test("after a raise it holds the item under its group, outside the vault and the store", () => {
    const vault = mkTemp("o2b-pulse-snapshot-vault-");
    const savedVault = process.env["VAULT_DIR"];
    process.env["VAULT_DIR"] = vault;
    const before = new Set(filesUnder(store.root));
    try {
      expect(raise("Which database?")).toBe("al1");
    } finally {
      if (savedVault === undefined) delete process.env["VAULT_DIR"];
      else process.env["VAULT_DIR"] = savedVault;
    }
    const snapshot = onDisk();
    expect(snapshot).toMatchObject({ schema: 2, store_id: handle.storeId, device: DEVICE });
    expect(snapshot.groups.map((g) => g.project)).toEqual(["alpha"]);
    expect(snapshot.groups[0]!.items).toEqual([
      expect.objectContaining({
        number: "al1",
        kind: "question",
        state: "open",
        waiting: "blocked",
        summary: "Which database?",
      }),
    ]);
    expect(filesUnder(vault)).toEqual([]);
    const added = filesUnder(store.root).filter((f) => !before.has(f));
    const shardFolder = join("shared", PULSE_STREAM, DEVICE) + sep;
    expect(added.length).toBeGreaterThan(0);
    expect(added.every((f) => f.startsWith(shardFolder))).toBe(true);
    expect(snapshotPath().startsWith(store.root + sep)).toBe(false);
  });

  test("a refresh with nothing changed rebuilds nothing and keeps the file as it is", () => {
    raise("first");
    const kept = fileState();
    const again = refresh();
    expect(again.rebuilt).toBe(false);
    expect(again.changes).toEqual({ changes: [], line_changes: [], project_changes: [] });
    expect(again.snapshot).toEqual(onDisk());
    expect(fileState()).toEqual(kept);
  });

  test("it carries no index: the index of every spelling, archived items included, is a file of its own beside it", () => {
    const kept = raise("Still here");
    const gone = raise("Long gone");
    const goneShown = onDisk().groups[0]!.items.find((i) => i.number === gone)!;
    const yesterday = new Date(Date.now() - DAY).toISOString().slice(0, 10);
    write([{ action: "close", number: gone, keep_until: yesterday }]);
    // An item dev-b raised under 2.2.0, numbered 1 there.
    appendForeignItem(openStore({ root: store.root, device: "dev-b" }), {
      project: "beta",
      summary: "From dev-b",
    });
    const snapshot = refresh().snapshot;
    const onBoard = snapshot.groups.flatMap((g) => g.items);
    const byNumber = (number: string) => onBoard.find((i) => i.number === number)!;
    expect(snapshot.groups.map((g) => g.project)).toEqual(["alpha", "beta"]);
    expect(onBoard.map((i) => i.number)).toEqual([kept, "1"]);
    // The snapshot document carries no index.
    expect(JSON.parse(readFileSync(snapshotPath(), "utf8"))).not.toHaveProperty("spellings");
    expect(pulseIndexPath(handle)).toBe(join(dirname(snapshotPath()), PULSE_INDEX_FILE));
    const index = readPulseIndex(handle);
    // Each item's metadata once, keyed by its id; each spelling maps to item ids in fold order.
    expect(index.items).toEqual({
      [byNumber(kept).id]: {
        number: kept,
        project: "alpha",
        summary: "Still here",
        raised_at: byNumber(kept).raised_at,
      },
      [byNumber("1").id]: {
        number: "1",
        project: "beta",
        summary: "From dev-b",
        raised_at: byNumber("1").raised_at,
      },
      // The archived item is on no page and still resolves.
      [goneShown.id]: {
        number: gone,
        project: "alpha",
        summary: "Long gone",
        raised_at: goneShown.raised_at,
      },
    });
    expect(index.spellings).toEqual({
      "1": [byNumber("1").id],
      [kept]: [byNumber(kept).id],
      [gone]: [goneShown.id],
    });
    expect(readFileSync(pulseIndexPath(handle), "utf8").split("Long gone")).toHaveLength(2);
  });

  test("the index keeps 120 code points of a summary; the read of the item keeps the whole", () => {
    // A summary an earlier release stored: a new write holds no more than the index keeps.
    expect(PULSE_SUMMARY_MAX).toBe(PULSE_INDEX_SUMMARY);
    const summary = "\u{1F600}".repeat(400);
    appendForeignItem(handle, { project: "alpha", summary });
    refresh();
    const index = readPulseIndex(handle);
    const [id] = index.spellings["1"]!;
    const kept = index.items[id!]!.summary;
    expect([...kept].length).toBe(PULSE_INDEX_SUMMARY);
    expect(kept.endsWith("…")).toBe(true);
    const fold = foldPulse(readPulseRecords(handle).records, { now: Date.now() });
    expect(itemsBySpellings(fold, ["1"]).items[0]!.summary).toBe(summary);
  });

  test("a retention end passing rebuilds without the item", () => {
    const number = raise("kept seven days");
    const closed = write([{ action: "close", number }]);
    expect(closed.status).toBe("ok");
    const shown = onDisk().groups[0]!.items[0]!;
    expect(shown.state).toBe("done");
    const end = Date.parse(shown.updated_at) + 7 * DAY;
    const before = shardBytes();
    const later = refresh(end + MINUTE);
    expect(later.rebuilt).toBe(true);
    expect(later.snapshot.groups.flatMap((g) => g.items)).toEqual([]);
    expect(onDisk().groups.flatMap((g) => g.items)).toEqual([]);
    // The board's housekeeping is no change (change pulse-causal-scope).
    expect(later.changes).toEqual({ changes: [], line_changes: [], project_changes: [] });
    expect(shardBytes()).toEqual(before);
  });

  test("a snapshot file that cannot be replaced leaves the write ok and its change for later", () => {
    raise("before the failure");
    const path = snapshotPath();
    // The snapshot the failed rebuilds cannot replace: set aside while a
    // directory holds its name (the locks beside it keep working).
    const old = readFileSync(path, "utf8");
    rmSync(path);
    mkdirSync(path);

    const answer = write([{ action: "raise", kind: "notice", summary: "during the failure" }]);
    expect(answer).toMatchObject({
      status: "ok",
      results: [{ token: "al2", outcome: "recorded" }],
    });
    expect(readPulseRecords(handle).records.length).toBeGreaterThan(0);
    const failed = refresh();
    expect(failed.rebuilt).toBe(true);
    expect(failed.changes).toEqual({ changes: [], line_changes: [], project_changes: [] });
    expect(failed.snapshot.groups[0]!.items.map((i) => i.number)).toEqual(["al1", "al2"]);
    expect(statSync(path).isDirectory()).toBe(true);
    const audit = join(handle.deviceStateDir, DEVICE_HOOK_AUDIT_DIR);
    expect(
      filesUnder(audit)
        .map((f) => readFileSync(join(audit, f), "utf8"))
        .join(""),
    ).toContain(PULSE_SNAPSHOT_FILE);

    rmSync(path, { recursive: true });
    writeFileSync(path, old);
    const next = refresh();
    expect(next.rebuilt).toBe(true);
    expect(next.changes.changes).toEqual([
      expect.objectContaining({ op: "raised", token: "al2", summary: "during the failure" }),
    ]);
    expect(onDisk().groups[0]!.items.map((i) => i.number)).toEqual(["al1", "al2"]);
    const once = refresh();
    expect(once.rebuilt).toBe(false);
    expect(once.changes.changes).toEqual([]);
  });

  test("a busy refresh lock writes nothing: a budget gets the file, a wait a fold in memory", () => {
    raise("first");
    const kept = fileState();
    deliver(raisedOnDevB("from dev-b"));
    const release = acquireDirLock(
      join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_REFRESH_LOCK),
      { staleMs: STORE_LOCK_STALE_MS, budgetMs: 0, label: "store lock", remedy: "-" },
    );
    const savedWait = process.env[LOCK_WAIT_BUDGET_ENV];
    try {
      const hook = refreshPulse(handle, {
        view: PULSE_VIEW_OPERATIONS,
        now: Date.now,
        budgetMs: 0,
      });
      expect(hook.rebuilt).toBe(false);
      expect(hook.changes).toEqual({ changes: [], line_changes: [], project_changes: [] });
      expect(hook.snapshot).toEqual(onDisk());
      process.env[LOCK_WAIT_BUDGET_ENV] = "50";
      const tool = refresh();
      expect(tool.rebuilt).toBe(false);
      expect(tool.changes).toEqual({ changes: [], line_changes: [], project_changes: [] });
      expect(tool.snapshot.groups[0]!.items.map((i) => i.summary)).toEqual(["first", "from dev-b"]);
    } finally {
      if (savedWait === undefined) delete process.env[LOCK_WAIT_BUDGET_ENV];
      else process.env[LOCK_WAIT_BUDGET_ENV] = savedWait;
      release();
    }
    expect(fileState()).toEqual(kept);
  });
});

describe("a shard from another device", () => {
  test("is folded in, appending nothing, and settles on the next rebuild", () => {
    raise("dev-a's");
    const stamp = deliver(raisedOnDevB("dev-b's"));
    const before = shardBytes();
    // Folded less than two seconds after the shard's stamp: not yet trusted.
    const first = refresh(stamp + 500);
    expect(first.rebuilt).toBe(true);
    expect(first.changes.changes).toEqual([
      // dev-b raised its first item of the project offline: it claimed the number dev-a holds.
      expect.objectContaining({
        op: "raised",
        token: "al1",
        summary: "dev-b's",
        origin: "sync",
      }),
    ]);
    expect(onDisk().groups[0]!.items.map((i) => i.summary)).toEqual(["dev-a's", "dev-b's"]);
    // Three seconds after it: folded once more, with no change, and then trusted.
    const second = refresh(stamp + 3 * SECOND);
    expect(second.rebuilt).toBe(true);
    expect(second.changes).toEqual({ changes: [], line_changes: [], project_changes: [] });
    const kept = fileState();
    const third = refresh(stamp + 3 * SECOND);
    expect(third.rebuilt).toBe(false);
    expect(fileState()).toEqual(kept);
    expect(shardBytes()).toEqual(before);
  });

  test("folded three seconds after its stamp, it is trusted at once", () => {
    raise("dev-a's");
    const stamp = deliver(raisedOnDevB("dev-b's"));
    const first = refresh(stamp + 3 * SECOND);
    expect(first.rebuilt).toBe(true);
    expect(first.changes.changes).toEqual([
      expect.objectContaining({ op: "raised", token: "al1", origin: "sync" }),
    ]);
    const kept = fileState();
    const next = refresh(stamp + 4 * SECOND);
    expect(next.rebuilt).toBe(false);
    expect(fileState()).toEqual(kept);
  });
});

/** The newest clock among the board's records. */
function newestClock(): string {
  const records = readPulseRecords(handle).records;
  return iso(Math.max(...records.map((r) => parseHlc(r.hlc)!.physical)));
}

describe("a baseline", () => {
  test.each([
    ["no snapshot on disk", (path: string) => rmSync(path)],
    ["a snapshot that does not parse", (path: string) => writeFileSync(path, "{ not json")],
    [
      "a snapshot of schema 1, as 2.2.0 wrote it",
      (path: string) =>
        writeFileSync(
          path,
          JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), schema: 1 }),
        ),
    ],
    [
      "a snapshot of another store",
      (path: string) =>
        writeFileSync(
          path,
          JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), store_id: "another-store" }),
        ),
    ],
    [
      "a snapshot of another device",
      (path: string) =>
        writeFileSync(
          path,
          JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), device: "dev-z" }),
        ),
    ],
    [
      "a snapshot whose item has no answers",
      (path: string) => {
        const doc = JSON.parse(readFileSync(path, "utf8")) as {
          groups: { items: Record<string, unknown>[] }[];
        };
        delete doc.groups[0]!.items[0]!["answers"];
        writeFileSync(path, JSON.stringify(doc));
      },
    ],
    [
      "a snapshot whose last change is not a date",
      (path: string) =>
        writeFileSync(
          path,
          JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), last_change_at: "soon" }),
        ),
    ],
  ] as const)("%s gives a baseline", (_name, spoil) => {
    raise("first");
    spoil(snapshotPath());
    // A new record the diff would otherwise report.
    appendRecord(handle, {
      partition: "shared",
      stream: PULSE_STREAM,
      kind: "pulse-lines",
      agent: "agent-1",
      body: { project: "alpha", now: "building", recent: [], next: [], authority: "agent" },
    });
    const base = refresh();
    expect(base.rebuilt).toBe(true);
    expect(base.changes).toEqual({ changes: [], line_changes: [], project_changes: [] });
    expect(base.snapshot.last_change_at).toBe(newestClock());
    expect(onDisk()).toMatchObject({ schema: 2, store_id: handle.storeId, device: DEVICE });
    expect(onDisk().last_change_at).toBe(newestClock());
  });

  test("a snapshot of the previous build, which wrote no index, is no baseline: the diff goes on", () => {
    raise("first");
    rmSync(pulseIndexPath(handle));
    const first = readPulseSnapshot(handle);
    expect(first).not.toBeNull();
    expect(readPulseIndex(handle)).toEqual({ items: {}, spellings: {} });
    // A record the diff would otherwise report.
    appendRecord(handle, {
      partition: "shared",
      stream: PULSE_STREAM,
      kind: "pulse-lines",
      agent: "agent-1",
      body: { project: "alpha", now: "building", recent: [], next: [], authority: "agent" },
    });
    const next = refresh();
    expect(next.rebuilt).toBe(true);
    expect(next.changes.line_changes).toHaveLength(1);
    expect(Object.keys(readPulseIndex(handle).spellings)).toEqual(["al1"]);
  });
});

describe("a snapshot of the previous build while no rebuild is possible", () => {
  test("it is a valid snapshot, answered with an empty index, and replaced with its index by the next rebuild", () => {
    expect(raise("Kept on disk")).toBe("al1");
    const id = onDisk().groups[0]!.items[0]!.id;
    // The previous build wrote the snapshot and no index file.
    rmSync(pulseIndexPath(handle));
    // A shard that cannot be read whole: no rebuild.
    const [shard] = listShards(partitionDir(store.root, "shared"), { stream: PULSE_STREAM });
    const bytes = readFileSync(shard!.path, "utf8");
    rmSync(shard!.path);
    mkdirSync(shard!.path);
    const kept = fileState();
    const result = refresh();
    expect(result.rebuilt).toBe(false);
    expect(result.incomplete).toEqual([shard!.rel]);
    expect(fileState()).toEqual(kept);
    expect(existsSync(pulseIndexPath(handle))).toBe(false);
    const disk = readPulseSnapshot(handle);
    expect(disk).not.toBeNull();
    expect(disk!.groups[0]!.items[0]).toMatchObject({ id, number: "al1", summary: "Kept on disk" });
    expect(readPulseIndex(handle)).toEqual({ items: {}, spellings: {} });
    // Readable again: the rebuild replaces the snapshot and writes the index beside it.
    rmSync(shard!.path, { recursive: true });
    writeFileSync(shard!.path, bytes);
    const next = refresh();
    expect(next.rebuilt).toBe(true);
    expect(next.incomplete).toEqual([]);
    expect(fileState()).not.toEqual(kept);
    expect(readPulseIndex(handle)).toEqual({
      items: {
        [id]: {
          number: "al1",
          project: "alpha",
          summary: "Kept on disk",
          raised_at: expect.any(String),
        },
      },
      spellings: { al1: [id] },
    });
  });
});

/** Counts by agent as sorted pairs: a literal `{ __proto__: 1 }` would set a prototype. */
const pairs = (counts: Readonly<Record<string, number>>) =>
  Object.entries(counts).toSorted(([a], [b]) => a.localeCompare(b));

describe("agents named like members of Object.prototype", () => {
  const NAMES = ["constructor", "__proto__", "toString", "hasOwnProperty"] as const;

  test("count like any other name, keep the snapshot valid, and a refresh after reports the change", () => {
    for (const agent of NAMES) {
      const answer = withDeviceId(DEVICE, () =>
        pulseWrite(
          {
            view: PULSE_VIEW_OPERATIONS,
            caller: { ...caller, agent },
            configPath: defaultConfigPath(),
          },
          withChangeText({
            changes: [{ action: "raise", kind: "notice", summary: `raised by ${agent}` }],
          }),
        ),
      );
      expect(answer.status).toBe("ok");
    }
    const answer = write([{ action: "raise", kind: "notice", summary: "raised by agent-1" }]);
    if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
    const expected = pairs(
      Object.fromEntries([...NAMES, "agent-1"].map((name) => [name, 1] as const)),
    );
    expect(pairs(answer.open_by_agent)).toEqual(expected);
    // The snapshot on disk passes its own shape check, with the same counts.
    const disk = readPulseSnapshot(handle);
    expect(disk).not.toBeNull();
    expect(pairs(disk!.groups[0]!.open_by_agent)).toEqual(expected);
    // So the next refresh diffs against it: a change is reported, no baseline.
    appendRecord(handle, {
      partition: "shared",
      stream: PULSE_STREAM,
      kind: "pulse-lines",
      agent: "constructor",
      body: { project: "alpha", now: "building", recent: [], next: [], authority: "agent" },
    });
    const next = refresh();
    expect(next.rebuilt).toBe(true);
    expect(next.changes.line_changes).toHaveLength(1);
    expect(next.changes.line_changes[0]).toMatchObject({ project: "alpha", now: "building" });
  });
});

describe("an unreadable board shard", () => {
  test("leaves the file unchanged and is named", () => {
    raise("first");
    const kept = fileState();
    const [shard] = listShards(partitionDir(store.root, "shared"), { stream: PULSE_STREAM });
    rmSync(shard!.path);
    mkdirSync(shard!.path);
    const result = refresh();
    expect(result.rebuilt).toBe(false);
    expect(result.incomplete).toEqual([shard!.rel]);
    expect(result.changes).toEqual({ changes: [], line_changes: [], project_changes: [] });
    expect(fileState()).toEqual(kept);
  });
});

/**
 * The changes `refreshPulse` reports at `nowAfter` once the records of
 * `after` that `before` lacks arrive, after a refresh of `before` at
 * `nowBefore`, on a test store of its own (the public route).
 */
const between = (
  before: StoreRecord[],
  after: StoreRecord[],
  nowBefore: number = at(60),
  nowAfter: number = nowBefore,
) => changesBetween(before, after, nowBefore, nowAfter);

/** dev-a's item 1, and dev-b's item displaced from 1 (`1@dev-b`) by a lost claim. */
function displaced() {
  const a = claimAndItem({ at: at(0) });
  const lost = ref(at(1));
  const b = ref(at(2));
  return {
    b,
    lost,
    records: [
      ...a.records,
      slotRec({ ref: lost, at: at(1), device: "dev-b", agent: "agent-b" }),
      itemRec({ ref: b, claim: lost, n: 1, at: at(2), device: "dev-b", agent: "agent-b" }),
    ],
  };
}
function renumbered(d: ReturnType<typeof displaced>) {
  const claim = ref(at(10));
  return [
    slotRec({ ref: claim, slot: 2, replaces: d.lost, at: at(10), device: "dev-b" }),
    numberRec({ item: d.b, claim, n: 1, at: at(11), device: "dev-b" }),
  ];
}

describe("changes between two snapshots", () => {
  test("a new item is raised, with its fields as the new snapshot shows them", () => {
    const base = claimAndItem({ at: at(0), summary: "Which database?" });
    expect(between([], base.records)).toEqual({
      changes: [
        {
          op: "raised",
          token: "1",
          previous_token: null,
          item: base.item,
          kind: "question",
          project: "alpha",
          // A 2.2.0 group has no display name (change pulse-project-names).
          project_name: null,
          // Its label, and who made the change (change pulse-spoken-name).
          project_spoken_name: "alpha",
          actor: "agent",
          summary: "Which database?",
          waiting: "blocked",
          state: "open",
          origin: "local",
          at: iso(at(0)),
          // A 2.2.0 record: its id and time, and the fixed sentence (design D15).
          id: base.records.find((r) => r.kind === "pulse-item")!.id,
          text: "Raised by an earlier version.",
          // The record carries no sentence: an agent made it, so the
          // summary's first sentence is spoken, never the fixed one
          // (change pulse-writing-language).
          spoken_text: null,
          spoken: "Which database?",
          // The key of the fixed sentence and its values, and what the
          // voice says after it (change pulse-sentence-key).
          sentence_key: "item.raised_by_earlier_version",
          sentence_values: {},
          spoken_summary: "Which database?",
          // No tag: a record of 2.2.0 states none (change pulse-writing-language).
          language: null,
          // The item's details (none here), and no edited fields, answer
          // or reason on a raise (change pulse-whole-item).
          details: null,
          changed: null,
          answer: null,
          reason: null,
        },
      ],
      line_changes: [],
      project_changes: [],
    });
  });

  test("an item raised and closed between two rebuilds makes no change: it is first seen already over (change pulse-causal-scope)", () => {
    const base = claimAndItem({ at: at(0) });
    const close = closeRec({ item: base.item, ref: ref(at(5)), at: at(5) });
    expect(between([], [...base.records, close]).changes).toEqual([]);
    // One raised and still open is its newest entry, whole (design D15).
    expect(between([], base.records).changes).toEqual([
      expect.objectContaining({ op: "raised", state: "open", id: base.records[1]!.id }),
    ]);
  });

  test("a retention end makes no change: the board's housekeeping (change pulse-causal-scope)", () => {
    const base = claimAndItem({ at: at(0) });
    const records = [...base.records, closeRec({ item: base.item, ref: ref(at(5)), at: at(5) })];
    const end = at(5) + 7 * DAY;
    expect(between(records, records, at(10), end + MINUTE)).toEqual({
      changes: [],
      line_changes: [],
      project_changes: [],
    });
  });

  test("a close of a group's last item names the group as the page shows it; its archive makes no change", () => {
    // The project is named `My App`, no display override: the page shows
    // the name. The archive empties the group, so the snapshot holds none
    // of it — the change still says `My App`, not the key.
    const projectId = ref(at(0));
    const base = claimAndItem({ at: at(1), project: "my-app" });
    const records = [
      projectRec({ at: at(0), key: "my-app", id: projectId, letters: "ma", name: "My App" }),
      ...base.records,
      closeRec({ item: base.item, ref: ref(at(5)), at: at(5) }),
    ];
    const end = at(5) + 7 * DAY;
    const recordsBeforeClose = records.slice(0, -1);
    const [beforeArchive] = between(recordsBeforeClose, records, at(6), at(7)).changes;
    expect(beforeArchive).toMatchObject({
      op: "closed",
      project: "my-app",
      project_spoken_name: "My App",
    });
    // The archive that empties the group is the board's housekeeping: no change.
    expect(between(records, records, at(10), end + MINUTE).changes).toEqual([]);
  });

  test("an archive record another machine wrote a day after the retention end makes no change", () => {
    const base = claimAndItem({ at: at(0) });
    const closeRef = ref(at(5));
    const closed = [...base.records, closeRec({ item: base.item, ref: closeRef, at: at(5) })];
    const end = at(5) + 7 * DAY;
    const archive = archiveRec({
      item: base.item,
      closes: closeRef,
      at: end + DAY,
      device: "dev-b",
    });
    expect(between(closed, [...closed, archive], at(10), end + DAY + MINUTE)).toEqual({
      changes: [],
      line_changes: [],
      project_changes: [],
    });
  });

  test("a checkpoint archive is the checkpoint's, a record of the project: no change of the item (change pulse-causal-scope)", () => {
    const base = claimAndItem({ at: at(0) });
    const closed = [
      ...base.records,
      closeRec({ item: base.item, ref: ref(at(5)), at: at(5), checkpoint: "release 3" }),
    ];
    const reached = checkpointRec({ label: "release 3", at: at(20), device: "dev-b" });
    expect(between(closed, [...closed, reached])).toEqual({
      changes: [],
      line_changes: [],
      project_changes: [],
    });
  });

  test("a reopen is reopened, and so is an archived item brought back", () => {
    const base = claimAndItem({ at: at(0) });
    const closeRef = ref(at(5));
    const closed = [...base.records, closeRec({ item: base.item, ref: closeRef, at: at(5) })];
    const reopen = reopenRec({ item: base.item, closes: closeRef, at: at(30) });
    expect(between(closed, [...closed, reopen]).changes).toEqual([
      expect.objectContaining({ op: "reopened", state: "open", origin: "local", at: iso(at(30)) }),
    ]);
    const late = at(5) + 8 * DAY;
    const back = reopenRec({ item: base.item, closes: closeRef, at: late, device: "dev-b" });
    expect(between(closed, [...closed, back], late - MINUTE, late + MINUTE).changes).toEqual([
      expect.objectContaining({
        op: "reopened",
        previous_token: null,
        state: "open",
        origin: "sync",
        at: iso(late),
      }),
    ]);
  });

  test("a close is closed and a withdrawal withdrawn", () => {
    const base = claimAndItem({ at: at(0) });
    const done = closeRec({ item: base.item, ref: ref(at(5)), at: at(5) });
    const gone = closeRec({ item: base.item, ref: ref(at(5)), at: at(5), state: "withdrawn" });
    expect(between(base.records, [...base.records, done]).changes).toEqual([
      expect.objectContaining({ op: "closed", state: "done" }),
    ]);
    expect(between(base.records, [...base.records, gone]).changes).toEqual([
      expect.objectContaining({ op: "withdrawn", state: "withdrawn" }),
    ]);
  });

  test("answered and renumbered in one rebuild is one answered change", () => {
    const d = displaced();
    const answer = answerRec({ item: d.b, text: "use B", at: at(12) });
    expect(between(d.records, [...d.records, ...renumbered(d), answer]).changes).toEqual([
      expect.objectContaining({
        op: "answered",
        token: "2.1",
        previous_token: "1",
        state: "answered",
        origin: "local",
        at: iso(at(12)),
      }),
    ]);
  });

  test("a renumbering alone is renumbered", () => {
    const d = displaced();
    expect(between(d.records, [...d.records, ...renumbered(d)]).changes).toEqual([
      expect.objectContaining({
        op: "renumbered",
        token: "2.1",
        previous_token: "1",
        origin: "sync",
        at: iso(at(11)),
      }),
    ]);
  });

  test("an owner's second answer is answered", () => {
    const base = claimAndItem({ at: at(0) });
    const first = [...base.records, answerRec({ item: base.item, text: "A", at: at(5) })];
    const second = answerRec({ item: base.item, text: "no, B", at: at(6), device: "dev-b" });
    expect(between(first, [...first, second]).changes).toEqual([
      expect.objectContaining({
        op: "answered",
        state: "answered",
        origin: "sync",
        at: iso(at(6)),
      }),
    ]);
  });

  test("an edit is edited", () => {
    const base = claimAndItem({ at: at(0) });
    const edit = editRec({ item: base.item, fields: { deadline: "2026-12-01" }, at: at(5) });
    expect(between(base.records, [...base.records, edit]).changes).toEqual([
      expect.objectContaining({ op: "edited", at: iso(at(5)) }),
    ]);
  });

  test("a stale mark is one agent_stale change at the author's last record plus three days, origin time", () => {
    const base = claimAndItem({ at: at(0) });
    const turns = at(0) + 3 * DAY;
    const changes = between(base.records, base.records, turns - MINUTE, turns + MINUTE);
    // The agent's silence, told once for its group (change pulse-causal-scope).
    expect(changes.changes).toEqual([]);
    expect(changes.project_changes).toEqual([
      expect.objectContaining({
        op: "agent_stale",
        project: "alpha",
        agent: "agent-1",
        origin: "time",
        actor: "product",
        at: iso(turns),
      }),
    ]);
  });

  test("a notice of a silent author is never stale: no change, and the stale count counts the question alone (change pulse-notices)", () => {
    const base = claimAndItem({ at: at(0), kind: "notice" });
    const question = itemRec({ ref: ref(at(0) + 1), claim: base.claim, n: 2, at: at(0) });
    const records = [...base.records, question];
    const turns = at(0) + 3 * DAY;
    const changes = between(records, records, turns - MINUTE, turns + MINUTE);
    expect(changes.changes).toEqual([]);
    expect(changes.project_changes).toEqual([
      expect.objectContaining({ op: "agent_stale", agent: "agent-1", at: iso(turns) }),
    ]);
    const late = snapshotOfRecords(records, at(0) + 4 * DAY);
    expect(late.groups[0]!.items.map((i) => [i.number, i.kind, i.state, i.stale])).toEqual([
      ["2", "question", "open", true],
      ["1", "notice", "open", false],
    ]);
    // The schema and the other counts are as before: `open` counts the notice too.
    expect(late.schema).toBe(PULSE_SNAPSHOT_SCHEMA);
    expect(late.counts).toEqual({
      groups: 1,
      open: 2,
      answered: 0,
      blocked: 1,
      stale: 1,
      closed: 0,
    });
    // With no new record the board has nothing left to change in time for the notice.
    expect(late.next_change_at).toBeNull();
  });

  test("the records behind a snapshot of an earlier release fold to the same states, kinds and texts: only a notice's stale mark differs", () => {
    const base = claimAndItem({ at: at(0), kind: "notice", summary: "Merged: the import fix" });
    const asked = ref(at(1));
    const ended = ref(at(2));
    const records = [
      ...base.records,
      itemRec({ ref: asked, claim: base.claim, n: 2, at: at(1), summary: "Which schema?" }),
      itemRec({ ref: ended, claim: base.claim, n: 3, at: at(2), kind: "notice", summary: "Old" }),
      // An agent's close of a notice with no owner answer, and a deadline on one: both as 2.3.1 wrote them.
      closeRec({ item: ended, ref: ref(at(3)), at: at(3) }),
      editRec({ item: base.item, fields: { deadline: "2026-12-20" }, at: at(4) }),
    ];
    const now = at(4) + 4 * DAY;
    const board = boardStore();
    stores.push({ root: board.root, cleanup: board.cleanup });
    board.put(records);
    const built = board.refresh(now).snapshot;
    // What 2.3.1 showed for these records: every item of the silent agent stale, the notice too.
    type Shown = Pick<
      PulseSnapshot["groups"][number]["items"][number],
      "number" | "kind" | "state" | "summary" | "deadline" | "stale"
    >;
    const earlier: Shown[] = [
      {
        number: "1",
        kind: "notice",
        state: "open",
        summary: "Merged: the import fix",
        deadline: "2026-12-20",
        stale: true,
      },
      {
        number: "2",
        kind: "question",
        state: "open",
        summary: "Which schema?",
        deadline: null,
        stale: true,
      },
      { number: "3", kind: "notice", state: "done", summary: "Old", deadline: null, stale: false },
    ];
    const shown = (number: string): Shown => {
      const i = built.groups[0]!.items.find((item) => item.number === number)!;
      return {
        number: i.number,
        kind: i.kind,
        state: i.state,
        summary: i.summary,
        deadline: i.deadline,
        stale: i.stale,
      };
    };
    expect(earlier.map((e) => shown(e.number))).toEqual(
      earlier.map((e) => (e.kind === "notice" ? { ...e, stale: false } : e)),
    );
    expect(built.counts.stale).toBe(1);
    // The snapshot is still one the reader of the earlier release takes.
    expect(readPulseSnapshot230(board.handle)).not.toBeNull();
  });

  test("an item that stops being stale, an older round's answer and an update time are no change", () => {
    const base = claimAndItem({ at: at(0) });
    const turns = at(0) + 3 * DAY;
    const lines = linesRec({ now: "back at it", at: turns + 2 * MINUTE });
    const back = between(
      base.records,
      [...base.records, lines],
      turns + MINUTE,
      turns + 3 * MINUTE,
    );
    expect(back.changes).toEqual([]);
    expect(back.line_changes).toHaveLength(1);

    const closeRef = ref(at(5));
    // An answer of round 1 the closing agent had seen: it is no change.
    const older = answerRec({ item: base.item, text: "late", at: at(3) });
    const reopened = [
      ...base.records,
      closeRec({ item: base.item, ref: closeRef, at: at(5), sees: older.id }),
      reopenRec({ item: base.item, closes: closeRef, at: at(10) }),
    ];
    expect(between(reopened, [...reopened, older]).changes).toEqual([]);

    const same = editRec({ item: base.item, fields: { summary: "item 1" }, at: at(5) });
    expect(between(base.records, [...base.records, same]).changes).toEqual([]);
  });

  test("work lines that differ are one line change", () => {
    const lines = linesRec({ now: "building", next: ["release"], at: at(3), device: "dev-b" });
    expect(between([], [lines])).toEqual({
      changes: [],
      line_changes: [
        {
          project: "alpha",
          project_name: null,
          project_spoken_name: "alpha",
          // The lines 2.2.0 wrote name no session and carry no sentence.
          session: null,
          now: "building",
          recent: [],
          next: ["release"],
          text: null,
          spoken_text: null,
          spoken: null,
          language: null,
          origin: "sync",
          at: iso(at(3)),
        },
      ],
      project_changes: [],
    });
    expect(between([lines], [lines]).line_changes).toEqual([]);
  });
});

/** The budget of each refresh below, and what a wait within it may exceed it by: the sleep it ends in. */
const BUDGET_MS = 100;
const MARGIN_MS = 25;
/** The store's lock wait, far above the budget, so a wait that ignores the budget shows. */
const withLongLockWait = <T>(fn: () => T): T => {
  const savedWait = process.env[LOCK_WAIT_BUDGET_ENV];
  process.env[LOCK_WAIT_BUDGET_ENV] = "1200";
  try {
    return fn();
  } finally {
    if (savedWait === undefined) delete process.env[LOCK_WAIT_BUDGET_ENV];
    else process.env[LOCK_WAIT_BUDGET_ENV] = savedWait;
  }
};
/**
 * What `fn` returns, and how long it waited: on a clock of its own, which
 * only the sleep between two attempts at a lock moves, so the work of a
 * busy machine is no wait.
 */
const waitOf = <T>(fn: () => T): { readonly result: T; readonly waitedMs: number } => {
  const started = Date.now();
  let at = started;
  const clock = spyOn(Date, "now").mockImplementation(() => at);
  const sleep = spyOn(Atomics, "wait").mockImplementation(((
    _cell: unknown,
    _index: number,
    _value: unknown,
    ms: number,
  ) => {
    at += ms;
    return "timed-out";
  }) as typeof Atomics.wait);
  try {
    return { result: withLongLockWait(fn), waitedMs: at - started };
  } finally {
    sleep.mockRestore();
    clock.mockRestore();
  }
};
/** Hold the lock at `target` until the returned function is called. */
const hold = (target: string) =>
  acquireDirLock(target, {
    staleMs: STORE_LOCK_STALE_MS,
    budgetMs: 0,
    label: "store lock",
    remedy: "-",
  });

describe("a hook's refresh stays within its budget", () => {
  test("a busy device clock lock does not delay a refresh that reads the settings", () => {
    raise("first");
    expect(claimViewWriter(handle, { agent: "t", now: Date.now }).claimed).toBe(true);
    expect(
      listShards(partitionDir(store.root, "shared"), { stream: "settings" }).length,
    ).toBeGreaterThan(0);
    deliver(raisedOnDevB("from dev-b"));
    const release = hold(clockFilePath(handle.deviceStateDir, DEVICE));
    try {
      const { result, waitedMs } = waitOf(() =>
        refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now, budgetMs: BUDGET_MS }),
      );
      expect(waitedMs).toBeLessThan(BUDGET_MS + MARGIN_MS);
      expect(result.rebuilt).toBe(true);
      expect(result.snapshot.language).toBe(onDisk().language);
      expect(onDisk().groups[0]!.items.map((i) => i.summary)).toContain("from dev-b");
    } finally {
      release();
    }
  });

  test("a busy page lock does not delay a refresh; the page follows at the next refresh", () => {
    const view = mkTemp("o2b-pulse-snapshot-view-");
    const board = () => readFileSync(join(view, VIEW_PULSE_PAGE), "utf8");
    const asWriter = { viewWriter: true as const, viewTarget: view };
    // The first snapshot is a baseline: the page goes with the first change.
    refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now, ...asWriter });
    deliver(raisedOnDevB("first from dev-b"));
    refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now, ...asWriter });
    expect(board()).toContain("first from dev-b");

    deliver(raisedOnDevB("second from dev-b"));
    const release = hold(join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_PAGE_LOCK));
    try {
      const { result, waitedMs } = waitOf(() =>
        refreshPulse(handle, {
          view: PULSE_VIEW_OPERATIONS,
          now: Date.now,
          ...asWriter,
          budgetMs: BUDGET_MS,
        }),
      );
      expect(waitedMs).toBeLessThan(BUDGET_MS + MARGIN_MS);
      expect(result.rebuilt).toBe(true);
      expect(result.changes.changes.length).toBeGreaterThan(0);
      // The page lock stayed busy: the page was left for the next refresh.
      expect(board()).not.toContain("second from dev-b");
    } finally {
      release();
    }
    // The next refresh has no change of its own to show.
    const next = refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now, ...asWriter });
    expect(next.changes.changes).toEqual([]);
    expect(board()).toContain("second from dev-b");
  });
});

/**
 * A `pulse.language` record as a release through 2.6.2 wrote it: a change
 * of the settings shards alone, which this release reads and ignores
 * (change pulse-writing-language).
 */
function setLanguage(value: string): void {
  appendRecord(handle, {
    partition: "shared",
    stream: "settings",
    kind: "setting-set",
    agent: "owner",
    body: { key: "pulse.language", value, authority: "human" },
  });
}

describe("a change of the settings alone (A9, A11)", () => {
  test("rebuilds the snapshot, names no language, and appends no board record", () => {
    const view = mkTemp("o2b-pulse-snapshot-view-");
    const asWriter = { viewWriter: true as const, viewTarget: view };
    const board = () => readFileSync(join(view, VIEW_PULSE_PAGE), "utf8");
    raise("First item");
    // A work line appended by this device: the next refresh rebuilds with a
    // change and writes the page.
    writeLines("a line of work");
    const first = refresh(Date.now() + SECOND, handle, asWriter);
    expect(first.changes.line_changes.length).toBeGreaterThan(0);
    expect(board()).toContain("First item");
    expect(board()).toContain("# Pulse board");
    const pulseShards = shardBytes();
    setLanguage("fr");
    const result = refresh(Date.now() + 5 * SECOND, handle, asWriter);
    expect(result.rebuilt).toBe(true);
    expect(result.changes).toEqual({ changes: [], line_changes: [], project_changes: [] });
    // The compatibility constants, whatever the store holds.
    expect(onDisk()).toMatchObject({ language: "en", language_seeded: false });
    expect(board()).toContain("# Pulse board");
    expect(board()).not.toContain("Language");
    expect(shardBytes()).toEqual(pulseShards);
    expect(listShards(partitionDir(store.root, "shared"), { stream: PULSE_STREAM }).length).toBe(
      pulseShards.length,
    );
    // Nothing changed since: the next refresh rebuilds nothing.
    const kept = fileState();
    expect(refresh(Date.now() + 6 * SECOND).rebuilt).toBe(false);
    expect(fileState()).toEqual(kept);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "settings that cannot be read whole are read again at the next entry point",
    () => {
      raise("first");
      setLanguage("fr-CA");
      expect(refresh(Date.now() + SECOND).snapshot.language).toBe("en");
      const [shard] = listShards(partitionDir(store.root, "shared"), { stream: "settings" });
      chmodSync(shard!.path, 0o000);
      try {
        const unreadable = refresh(Date.now() + 2 * SECOND);
        expect(unreadable.rebuilt).toBe(true);
        expect(onDisk().language).toBe("en");
        // Not trusted by its stamp: the next entry point reads it again.
        expect(refresh(Date.now() + 3 * SECOND).rebuilt).toBe(true);
      } finally {
        chmodSync(shard!.path, 0o644);
      }
      expect(refresh(Date.now() + 4 * SECOND).snapshot.language).toBe("en");
      expect(refresh(Date.now() + 5 * SECOND).rebuilt).toBe(false);
    },
  );

  test("the cheap check alone sees the new settings shard, with no board entry point", () => {
    raise("first");
    expect(refresh().rebuilt).toBe(false);
    setLanguage("fr-BE");
    const result = refresh(Date.now() + 5 * SECOND);
    expect(result.rebuilt).toBe(true);
    expect(result.snapshot.language).toBe("en");
  });
});

/** The budget of a refresh with one deadline, and what a return within it may exceed it by: a second wait of the whole budget is far above it. */
const DEADLINE_MS = 300;
const pageLock = () => join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_PAGE_LOCK);
const refreshLock = () => join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_REFRESH_LOCK);
/** The device-local note of a page a refresh left for later. */
const pendingNote = () => join(handle.deviceStateDir, PULSE_STATE_DIR, "page-pending");
/** A work-line change of this device, which rebuilds the snapshot with no item change. */
function writeLines(now: string): void {
  appendRecord(handle, {
    partition: "shared",
    stream: PULSE_STREAM,
    kind: "pulse-lines",
    agent: "agent-1",
    body: { project: "alpha", now, recent: [], next: [], authority: "agent" },
  });
}

describe("a budgeted refresh has one deadline", () => {
  test("a rebuild with only line changes waits for a busy page lock once", () => {
    const view = mkTemp("o2b-pulse-snapshot-view-");
    const page = join(view, VIEW_PULSE_PAGE);
    const board = () => readFileSync(page, "utf8");
    const asWriter = { viewWriter: true as const, viewTarget: view };
    raise("first");
    refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now, ...asWriter });
    writeLines("building");
    const release = hold(pageLock());
    try {
      const { result, waitedMs } = waitOf(() =>
        refreshPulse(handle, {
          view: PULSE_VIEW_OPERATIONS,
          now: Date.now,
          ...asWriter,
          budgetMs: DEADLINE_MS,
        }),
      );
      expect(waitedMs).toBeGreaterThanOrEqual(DEADLINE_MS);
      expect(waitedMs).toBeLessThan(DEADLINE_MS + MARGIN_MS);
      expect(result.rebuilt).toBe(true);
      expect(result.changes.changes).toEqual([]);
      expect(result.changes.line_changes).toHaveLength(1);
      // The page lock stayed busy: the page, the first this folder would hold, is left for the next refresh.
      expect(existsSync(pendingNote())).toBe(true);
      expect(existsSync(page)).toBe(false);
    } finally {
      release();
    }
    refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now, ...asWriter });
    expect(board()).toContain("building");
    expect(existsSync(pendingNote())).toBe(false);
  });

  test("a pending page waits for the refresh lock and the page lock out of one deadline", () => {
    const view = mkTemp("o2b-pulse-snapshot-view-");
    const board = () => readFileSync(join(view, VIEW_PULSE_PAGE), "utf8");
    const asWriter = { viewWriter: true as const, viewTarget: view };
    raise("first");
    refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now, ...asWriter });
    writeLines("building");
    const releasePage = hold(pageLock());
    let releaseRefresh: (() => void) | null = null;
    try {
      withLongLockWait(() =>
        refreshPulse(handle, {
          view: PULSE_VIEW_OPERATIONS,
          now: Date.now,
          ...asWriter,
          budgetMs: DEADLINE_MS,
        }),
      );
      expect(existsSync(pendingNote())).toBe(true);
      // A change of the lines reaches the board: the next refresh waits for the refresh lock, then for the page.
      writeLines("shipping");
      releaseRefresh = hold(refreshLock());
      const { result, waitedMs } = waitOf(() =>
        refreshPulse(handle, {
          view: PULSE_VIEW_OPERATIONS,
          now: Date.now,
          ...asWriter,
          budgetMs: DEADLINE_MS,
        }),
      );
      expect(waitedMs).toBeGreaterThanOrEqual(DEADLINE_MS);
      expect(waitedMs).toBeLessThan(DEADLINE_MS + MARGIN_MS);
      expect(result.rebuilt).toBe(false);
      expect(existsSync(pendingNote())).toBe(true);
    } finally {
      releaseRefresh?.();
      releasePage();
    }
    refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now, ...asWriter });
    expect(board()).toContain("shipping");
    expect(existsSync(pendingNote())).toBe(false);
  });
});

describe("a page left for later", () => {
  test.skipIf(CHMOD_CANNOT_DENY)(
    "a settings shard that cannot be read keeps the note; the next refresh writes the page",
    () => {
      const view = mkTemp("o2b-pulse-snapshot-view-");
      const board = () => readFileSync(join(view, VIEW_PULSE_PAGE), "utf8");
      const asConfigured = { viewTarget: view };
      // The role comes from the settings, as for a hook or the CLI.
      expect(claimViewWriter(handle, { agent: "t", now: Date.now }).claimed).toBe(true);
      raise("first");
      refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now, ...asConfigured });
      deliver(raisedOnDevB("first from dev-b"));
      refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now, ...asConfigured });
      expect(board()).toContain("first from dev-b");
      // A change while the page lock is held: the page is left and noted.
      deliver(raisedOnDevB("second from dev-b"));
      const release = hold(pageLock());
      try {
        // Folded ten seconds ahead, so the synced shard counts as settled and the next refresh has nothing to rebuild.
        const later = () => Date.now() + 10 * SECOND;
        const left = withLongLockWait(() =>
          refreshPulse(handle, {
            view: PULSE_VIEW_OPERATIONS,
            now: later,
            ...asConfigured,
            budgetMs: BUDGET_MS,
          }),
        );
        expect(left.rebuilt).toBe(true);
        expect(left.changes.changes.length).toBeGreaterThan(0);
      } finally {
        release();
      }
      expect(board()).not.toContain("second from dev-b");
      expect(existsSync(pendingNote())).toBe(true);
      // The settings cannot be read at the refresh that follows: whether
      // this machine writes the page is unknown, so the page stays pending.
      const [shard] = listShards(partitionDir(store.root, "shared"), { stream: "settings" });
      chmodSync(shard!.path, 0o000);
      try {
        // The mode change is a new stamp of a settings shard, which the cheap
        // check covers (design D10.3): the board is folded again with the
        // language on disk, and the page stays pending.
        const unreadable = refreshPulse(handle, {
          view: PULSE_VIEW_OPERATIONS,
          now: Date.now,
          ...asConfigured,
        });
        expect(unreadable.rebuilt).toBe(true);
        expect(unreadable.snapshot.language).toBe("en");
        expect(existsSync(pendingNote())).toBe(true);
      } finally {
        chmodSync(shard!.path, 0o644);
      }
      expect(board()).not.toContain("second from dev-b");
      refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now, ...asConfigured });
      expect(board()).toContain("second from dev-b");
      expect(existsSync(pendingNote())).toBe(false);
    },
  );
});

/** The owner names the project of `key` `name` (change pulse-project-names, design D1). */
function nameProject(key: string, name: string): void {
  appendRecord(handle, {
    partition: "shared",
    stream: "settings",
    kind: "setting-entry",
    agent: "owner",
    body: {
      key: "pulse.project_names",
      entry: `${key} ${name}`,
      present: true,
      authority: "human",
    },
  });
}

/** A notice of project `project` raised by an agent of its repository. */
function raiseIn(project: string | "outside", summary: string): void {
  const answer = withDeviceId(DEVICE, () =>
    pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        caller: {
          ...caller,
          project: project === "outside" ? "outside" : repoProject(project),
        },
        configPath: defaultConfigPath(),
      },
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary }] }),
    ),
  );
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
}

/** A group 2.2.0 wrote under `key`, which no write adopted. */
function oldGroup(key: string): void {
  const records = claimAndItem({
    at: Date.now() - DAY,
    device: "dev-old",
    project: key,
    kind: "notice",
  });
  withDeviceId(DEVICE, () => {
    for (const r of records.records) {
      const month = new Date(parseHlc(r.hlc)!.physical).toISOString().slice(0, 7);
      const dir = join(streamDir(store.root), r.device);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${month}.jsonl`), `${JSON.stringify(r)}\n`, { flag: "a" });
    }
  });
}

const displayNames = (snapshot: PulseSnapshot) =>
  Object.fromEntries(snapshot.groups.map((g) => [g.project, g.display_name]));

describe("the display names of the projects (change pulse-project-names, D6)", () => {
  test("a named group carries display_name; one without a name, an old group and outside carry null", () => {
    raiseIn("alpha", "of alpha");
    raiseIn("beta", "of beta");
    raiseIn("outside", "of nobody");
    oldGroup("notes");
    nameProject("alpha", "Alpha Site");
    const snapshot = refresh(Date.now() + SECOND).snapshot;
    expect(displayNames(snapshot)).toEqual({
      alpha: "Alpha Site",
      beta: null,
      notes: null,
      "outside projects": null,
    });
    // The record's name stays the folder's, and nothing sorts by the name.
    expect(snapshot.groups.find((g) => g.project === "alpha")?.name).toBe("alpha");
    expect(snapshot.groups.map((g) => g.project)).toEqual([
      "alpha",
      "beta",
      "notes",
      "outside projects",
    ]);
  });

  test("a settings-only shard change rebuilds the snapshot and the page, and writes no board record", () => {
    const view = mkTemp("o2b-pulse-snapshot-names-view-");
    const asWriter = { viewWriter: true as const, viewTarget: view };
    raiseIn("alpha", "of alpha");
    writeLines("a line of work");
    refresh(Date.now() + SECOND, handle, asWriter);
    const page = () => readFileSync(join(view, VIEW_PULSE_PAGE), "utf8");
    expect(page()).toContain("## alpha");
    const pulseShards = shardBytes();
    nameProject("alpha", "Alpha Site");
    const result = refresh(Date.now() + 5 * SECOND, handle, asWriter);
    expect(result.rebuilt).toBe(true);
    expect(onDisk().groups[0]?.display_name).toBe("Alpha Site");
    expect(page()).toContain("## Alpha Site");
    expect(page()).not.toContain("## alpha");
    expect(shardBytes()).toEqual(pulseShards);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a rebuild with an unreadable settings shard keeps the names of the snapshot on disk",
    () => {
      raiseIn("alpha", "of alpha");
      nameProject("alpha", "Alpha Site");
      expect(refresh(Date.now() + SECOND).snapshot.groups[0]?.display_name).toBe("Alpha Site");
      const [shard] = listShards(partitionDir(store.root, "shared"), { stream: "settings" });
      chmodSync(shard!.path, 0o000);
      try {
        raiseIn("alpha", "another of alpha");
        const rebuilt = refresh(Date.now() + 2 * SECOND);
        expect(rebuilt.rebuilt).toBe(true);
        expect(onDisk().groups[0]?.display_name).toBe("Alpha Site");
      } finally {
        chmodSync(shard!.path, 0o644);
      }
    },
  );

  test("settings_applied lists the settings the build applies, and pulse.language kept for an earlier release", () => {
    raiseIn("alpha", "of alpha");
    expect(refresh(Date.now() + SECOND).snapshot.settings_applied).toEqual([
      "pulse.language",
      "pulse.project_order",
      "pulse.project_names",
    ]);
  });

  test("a snapshot of 2.3.0 with every stamp unchanged is rebuilt once with the name and the order", () => {
    raiseIn("alpha", "of alpha");
    raiseIn("beta", "of beta");
    nameProject("beta", "Beta Site");
    const first = refresh(Date.now() + SECOND).snapshot;
    const betaId = first.groups.find((g) => g.project === "beta")!.id!;
    appendRecord(handle, {
      partition: "shared",
      stream: "settings",
      kind: "setting-set",
      agent: "owner",
      body: { key: "pulse.project_order", value: [betaId], authority: "human" },
    });
    refresh(Date.now() + 2 * SECOND);
    // The file as 2.3.0 wrote it over the same shards: no field 2.3.0 does not write.
    const old = onDisk() as unknown as Record<string, unknown>;
    delete old["settings_applied"];
    delete old["project_order"];
    old["groups"] = (old["groups"] as Array<Record<string, unknown>>)
      .map(({ display_name: _shown, ...group }) => group)
      .toSorted((a, b) => String(a["project"]).localeCompare(String(b["project"])));
    writeFileSync(snapshotPath(), `${JSON.stringify(old, null, 2)}\n`);
    expect(readPulseSnapshot(handle)).not.toBeNull();
    const upgraded = refresh(Date.now() + 3 * SECOND);
    expect(upgraded.rebuilt).toBe(true);
    expect(onDisk().project_order).toEqual([betaId]);
    expect(onDisk().groups.map((g) => [g.project, g.display_name])).toEqual([
      ["beta", "Beta Site"],
      ["alpha", null],
    ]);
    expect(onDisk().settings_applied).toHaveLength(3);
    const kept = fileState();
    expect(refresh(Date.now() + 4 * SECOND).rebuilt).toBe(false);
    expect(fileState()).toEqual(kept);
  });

  test("the reader of 2.3.0 takes a snapshot this release wrote as its previous one", () => {
    raiseIn("alpha", "of alpha");
    nameProject("alpha", "Alpha Site");
    refresh(Date.now() + SECOND);
    expect(onDisk().groups[0]?.display_name).toBe("Alpha Site");
    expect(readPulseSnapshot230(handle)).not.toBeNull();
  });
});

/** The records of the board put into the pulse stream, as sync would store them. */
function put(records: ReadonlyArray<StoreRecord>): void {
  for (const record of records) {
    const month = new Date(parseHlc(record.hlc)!.physical).toISOString().slice(0, 7);
    const dir = join(partitionDir(store.root, "shared"), PULSE_STREAM, record.device);
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, `${month}.jsonl`), `${JSON.stringify(record)}\n`);
  }
}

/** The shared setting `key` set to `value` by the owner. */
function setSetting(key: string, value: string): void {
  appendRecord(handle, {
    partition: "shared",
    stream: "settings",
    kind: "setting-set",
    agent: "owner",
    body: { key, value, authority: "human" },
  });
}

describe("the spoken name and the actor of a change (change pulse-spoken-name)", () => {
  test("a named project carries its display name; an agent's write is the agent's change", () => {
    const id = ref(at(1));
    put([projectRec({ at: at(1), key: "my-app", id, letters: "ma", name: "my-app" })]);
    put([
      raiseRec({
        at: at(2),
        item: ref(at(2)),
        project_id: id,
        n: 1,
        summary: "of my-app",
      }),
    ]);
    expect(refresh(at(3)).changes.changes).toEqual([]);
    nameProject("my-app", "My App");
    expect(refresh(at(4)).changes.changes).toEqual([]);
    put([
      editRec({ at: at(5), item: onDisk().groups[0]!.items[0]!.id, fields: { summary: "edited" } }),
    ]);
    const [change] = refresh(at(6)).changes.changes;
    expect(change).toMatchObject({
      project: "my-app",
      project_name: "My App",
      project_spoken_name: "My App",
      actor: "agent",
    });
  });

  test("an unnamed project, an old group and outside projects carry the labels the page shows", () => {
    put(claimAndItem({ at: at(1), project: "notes", kind: "notice" }).records);
    put([
      raiseRec({ at: at(2), item: ref(at(2)), project_id: "outside", n: 1, summary: "of nobody" }),
    ]);
    expect(refresh(at(3)).changes.changes).toEqual([]);
    put([
      raiseRec({
        at: at(4),
        item: ref(at(4)),
        project_id: "outside",
        n: 2,
        summary: "another of nobody",
      }),
    ]);
    put(claimAndItem({ at: at(5), project: "notes", kind: "notice" }).records);
    const changes = refresh(at(6)).changes.changes;
    expect(changes.map((c) => [c.project, c.project_name, c.project_spoken_name, c.actor])).toEqual(
      [
        ["notes", null, "notes", "agent"],
        ["outside projects", null, "Outside projects", "agent"],
      ],
    );
  });

  test("outside projects is spoken by its English name, whatever language an earlier release stored", () => {
    put([
      raiseRec({ at: at(1), item: ref(at(1)), project_id: "outside", n: 1, summary: "of nobody" }),
    ]);
    expect(refresh(at(2)).changes.changes).toEqual([]);
    setSetting("pulse.language", "fr");
    put([
      raiseRec({
        at: at(3),
        item: ref(at(3)),
        project_id: "outside",
        n: 2,
        summary: "another of nobody",
      }),
    ]);
    const [change] = refresh(at(4)).changes.changes;
    expect(change).toMatchObject({
      project: PULSE_OUTSIDE_GROUP,
      project_spoken_name: "Outside projects",
    });
  });

  test("an owner verb is the owner's change", () => {
    const base = claimAndItem({ at: at(1) });
    put(base.records);
    expect(refresh(at(2)).changes.changes).toEqual([]);
    put([
      closeRec({ at: at(3), item: base.item, ref: ref(at(3)), state: "done", authority: "human" }),
    ]);
    const [closed] = refresh(at(4)).changes.changes;
    expect(closed).toMatchObject({ op: "closed", actor: "owner" });
    put([
      editRec({ at: at(5), item: base.item, fields: { summary: "again" }, authority: "agent" }),
    ]);
    const [edited] = refresh(at(6)).changes.changes;
    expect(edited).toMatchObject({ op: "edited", actor: "agent" });
  });

  test("a snapshot whose diff entries carry no authority is rebuilt once, with no change replayed", () => {
    const base = claimAndItem({ at: at(1) });
    put(base.records);
    expect(refresh(at(2)).changes.changes).toEqual([]);
    // A snapshot an earlier release wrote: its diff entries name no
    // authority, and the board has not changed since.
    const legacy = JSON.parse(readFileSync(snapshotPath(), "utf8")) as Record<string, unknown>;
    for (const group of legacy["groups"] as Array<Record<string, unknown>>)
      for (const item of group["items"] as Array<Record<string, unknown>>)
        for (const entry of item["diff"] as Array<Record<string, unknown>>)
          delete entry["authority"];
    writeFileSync(snapshotPath(), `${JSON.stringify(legacy)}\n`);
    const result = refresh(at(2) + SECOND);
    expect(result.rebuilt).toBe(true);
    expect(result.changes.changes).toEqual([]);
    expect(onDisk().groups[0]!.items[0]!.diff[0]!.authority).toBe("agent");
  });

  test("a stale mark is the product's change", () => {
    const base = claimAndItem({ at: at(1) });
    put(base.records);
    expect(refresh(at(2)).changes.changes).toEqual([]);
    const { changes, project_changes } = refresh(at(1) + 4 * DAY).changes;
    expect(changes).toEqual([]);
    expect(project_changes).toEqual([
      expect.objectContaining({ op: "agent_stale", id: null, actor: "product" }),
    ]);
  });
});
