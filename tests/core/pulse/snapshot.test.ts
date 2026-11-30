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
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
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
import { join, relative, sep } from "node:path";

import {
  PULSE_PAGE_LOCK,
  PULSE_REFRESH_LOCK,
  PULSE_SNAPSHOT_FILE,
  PULSE_STATE_DIR,
  PULSE_STREAM,
} from "../../../src/core/pulse/constants.ts";
import { readPulseRecords } from "../../../src/core/pulse/fold.ts";
import { pulseWrite, type PulseWriteAnswer } from "../../../src/core/pulse/handler.ts";
import type { PulseChangeInput } from "../../../src/core/pulse/outcomes.ts";
import { readPulseSnapshot, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import type { PulseSnapshot } from "../../../src/core/pulse/types.ts";
import { LOCK_WAIT_BUDGET_ENV } from "../../../src/core/brain/sync-lockfile.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { clockFilePath } from "../../../src/core/store/clock-store.ts";
import { parseHlc } from "../../../src/core/store/hlc.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore, type StoreHandle } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
import { DEVICE_HOOK_AUDIT_DIR, VIEW_PULSE_PAGE } from "../../../src/core/view/constants.ts";
import { claimViewWriter } from "../../../src/core/view/writer.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { changesBetween } from "./fixtures/board-store.ts";
import {
  answerRec,
  at,
  checkpointRec,
  claimAndItem,
  closeRec,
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

const DEVICE = "dev-a";
const SECOND = 1000;
const mkTemp = tempDirs();
const stores: TestStore[] = [];
let store: TestStore;
let handle: StoreHandle;

beforeEach(() => {
  store = makeTestStore("osb-pulse-snapshot-");
  stores.push(store);
  handle = openStore({ root: store.root, device: DEVICE });
});
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const caller = { group: "alpha", agent: "agent-1", session: null, authority: "agent" } as const;

function write(changes: ReadonlyArray<PulseChangeInput>): PulseWriteAnswer {
  return withDeviceId(DEVICE, () => pulseWrite({ caller }, { changes }));
}

function raise(summary: string): string {
  const answer = write([{ action: "raise", kind: "question", summary, waiting: "blocked" }]);
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.number!;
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

const refresh = (now: number = Date.now(), h: StoreHandle = handle) =>
  refreshPulse(h, { now: () => now });

const iso = (ms: number): string => new Date(ms).toISOString();

/** Run `fn` as `device` on the store at `root`. */

/** A second store where `dev-b` raises `summary`; its shard folder is returned for delivery. */
function raisedOnDevB(summary: string): string {
  const other = makeTestStore("osb-pulse-snapshot-b-");
  stores.push(other);
  process.env[STORE_ROOT_ENV] = store.root;
  const answer = on(other.root, "dev-b", () =>
    pulseWrite(
      { caller: { ...caller, agent: "agent-b" } },
      { changes: [{ action: "raise", kind: "notice", summary }] },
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
    const vault = mkTemp("osb-pulse-snapshot-vault-");
    const savedVault = process.env["VAULT_DIR"];
    process.env["VAULT_DIR"] = vault;
    const before = new Set(filesUnder(store.root));
    try {
      expect(raise("Which database?")).toBe("1");
    } finally {
      if (savedVault === undefined) delete process.env["VAULT_DIR"];
      else process.env["VAULT_DIR"] = savedVault;
    }
    const snapshot = onDisk();
    expect(snapshot).toMatchObject({ schema: 1, store_id: handle.storeId, device: DEVICE });
    expect(snapshot.groups.map((g) => g.project)).toEqual(["alpha"]);
    expect(snapshot.groups[0]!.items).toEqual([
      expect.objectContaining({
        number: "1",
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
    expect(again.changes).toEqual({ changes: [], line_changes: [] });
    expect(again.snapshot).toEqual(onDisk());
    expect(fileState()).toEqual(kept);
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
    expect(later.changes.changes).toEqual([
      expect.objectContaining({
        op: "archived",
        number,
        state: "done",
        origin: "time",
        at: iso(end),
      }),
    ]);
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
    expect(answer).toMatchObject({ status: "ok", results: [{ number: "2", outcome: "recorded" }] });
    expect(readPulseRecords(handle).records.length).toBeGreaterThan(0);
    const failed = refresh();
    expect(failed.rebuilt).toBe(true);
    expect(failed.changes).toEqual({ changes: [], line_changes: [] });
    expect(failed.snapshot.groups[0]!.items.map((i) => i.number)).toEqual(["1", "2"]);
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
      expect.objectContaining({ op: "raised", number: "2", summary: "during the failure" }),
    ]);
    expect(onDisk().groups[0]!.items.map((i) => i.number)).toEqual(["1", "2"]);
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
      const hook = refreshPulse(handle, { now: Date.now, budgetMs: 0 });
      expect(hook.rebuilt).toBe(false);
      expect(hook.changes).toEqual({ changes: [], line_changes: [] });
      expect(hook.snapshot).toEqual(onDisk());
      process.env[LOCK_WAIT_BUDGET_ENV] = "50";
      const tool = refresh();
      expect(tool.rebuilt).toBe(false);
      expect(tool.changes).toEqual({ changes: [], line_changes: [] });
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
      expect.objectContaining({
        op: "raised",
        number: "1@dev-b",
        summary: "dev-b's",
        origin: "sync",
      }),
    ]);
    expect(onDisk().groups[0]!.items.map((i) => i.summary)).toEqual(["dev-a's", "dev-b's"]);
    // Three seconds after it: folded once more, with no change, and then trusted.
    const second = refresh(stamp + 3 * SECOND);
    expect(second.rebuilt).toBe(true);
    expect(second.changes).toEqual({ changes: [], line_changes: [] });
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
      expect.objectContaining({ op: "raised", number: "1@dev-b", origin: "sync" }),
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
      "a snapshot of another schema",
      (path: string) =>
        writeFileSync(
          path,
          JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), schema: 2 }),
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
    expect(base.changes).toEqual({ changes: [], line_changes: [] });
    expect(base.snapshot.last_change_at).toBe(newestClock());
    expect(onDisk()).toMatchObject({ schema: 1, store_id: handle.storeId, device: DEVICE });
    expect(onDisk().last_change_at).toBe(newestClock());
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
          { caller: { ...caller, agent } },
          { changes: [{ action: "raise", kind: "notice", summary: `raised by ${agent}` }] },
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
    expect(result.changes).toEqual({ changes: [], line_changes: [] });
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
          number: "1",
          previous_number: null,
          kind: "question",
          project: "alpha",
          summary: "Which database?",
          waiting: "blocked",
          state: "open",
          origin: "local",
          at: iso(at(0)),
        },
      ],
      line_changes: [],
    });
  });

  test("an item raised and closed between two rebuilds is raised with its state", () => {
    const base = claimAndItem({ at: at(0) });
    const close = closeRec({ item: base.item, ref: ref(at(5)), at: at(5) });
    expect(between([], [...base.records, close]).changes).toEqual([
      expect.objectContaining({ op: "raised", state: "done", at: iso(at(5)) }),
    ]);
  });

  test("a retention archive takes the retention end and origin time", () => {
    const base = claimAndItem({ at: at(0) });
    const records = [...base.records, closeRec({ item: base.item, ref: ref(at(5)), at: at(5) })];
    const end = at(5) + 7 * DAY;
    expect(between(records, records, at(10), end + MINUTE).changes).toEqual([
      expect.objectContaining({
        op: "archived",
        number: "1",
        state: "done",
        origin: "time",
        at: iso(end),
      }),
    ]);
  });

  test("a checkpoint archive takes the checkpoint record's clock and device", () => {
    const base = claimAndItem({ at: at(0) });
    const closed = [
      ...base.records,
      closeRec({ item: base.item, ref: ref(at(5)), at: at(5), checkpoint: "release 3" }),
    ];
    const reached = checkpointRec({ label: "release 3", at: at(20), device: "dev-b" });
    expect(between(closed, [...closed, reached]).changes).toEqual([
      expect.objectContaining({ op: "archived", origin: "sync", at: iso(at(20)) }),
    ]);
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
        previous_number: null,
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
        number: "2.1",
        previous_number: "1@dev-b",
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
        number: "2.1",
        previous_number: "1@dev-b",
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

  test("a stale mark takes the author's last record plus three days and origin time", () => {
    const base = claimAndItem({ at: at(0) });
    const turns = at(0) + 3 * DAY;
    expect(between(base.records, base.records, turns - MINUTE, turns + MINUTE).changes).toEqual([
      expect.objectContaining({ op: "stale", state: "open", origin: "time", at: iso(turns) }),
    ]);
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
          now: "building",
          recent: [],
          next: ["release"],
          origin: "sync",
          at: iso(at(3)),
        },
      ],
    });
    expect(between([lines], [lines]).line_changes).toEqual([]);
  });
});

/** The budget of each refresh below, and what a return within it may exceed it by. */
const BUDGET_MS = 100;
const MARGIN_MS = 300;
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
      const started = Date.now();
      const result = withLongLockWait(() =>
        refreshPulse(handle, { now: Date.now, budgetMs: BUDGET_MS }),
      );
      expect(Date.now() - started).toBeLessThan(BUDGET_MS + MARGIN_MS);
      expect(result.rebuilt).toBe(true);
      expect(result.snapshot.language).toBe(onDisk().language);
      expect(onDisk().groups[0]!.items.map((i) => i.summary)).toContain("from dev-b");
    } finally {
      release();
    }
  });

  test("a busy page lock does not delay a refresh; the page follows at the next refresh", () => {
    const view = mkTemp("osb-pulse-snapshot-view-");
    const board = () => readFileSync(join(view, VIEW_PULSE_PAGE), "utf8");
    const asWriter = { viewWriter: true as const, viewTarget: view };
    // The first snapshot is a baseline: the page goes with the first change.
    refreshPulse(handle, { now: Date.now, ...asWriter });
    deliver(raisedOnDevB("first from dev-b"));
    refreshPulse(handle, { now: Date.now, ...asWriter });
    expect(board()).toContain("first from dev-b");

    deliver(raisedOnDevB("second from dev-b"));
    const release = hold(join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_PAGE_LOCK));
    try {
      const started = Date.now();
      const result = withLongLockWait(() =>
        refreshPulse(handle, { now: Date.now, ...asWriter, budgetMs: BUDGET_MS }),
      );
      expect(Date.now() - started).toBeLessThan(BUDGET_MS + MARGIN_MS);
      expect(result.rebuilt).toBe(true);
      expect(result.changes.changes.length).toBeGreaterThan(0);
      // The page lock stayed busy: the page was left for the next refresh.
      expect(board()).not.toContain("second from dev-b");
    } finally {
      release();
    }
    // The next refresh has no change of its own to show.
    const next = refreshPulse(handle, { now: Date.now, ...asWriter });
    expect(next.changes.changes).toEqual([]);
    expect(board()).toContain("second from dev-b");
  });
});

/** The budget of a refresh with one deadline, and what a return within it may exceed it by: a second wait of the whole budget is far above it. */
const DEADLINE_MS = 300;
const DEADLINE_MARGIN_MS = 150;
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
    const view = mkTemp("osb-pulse-snapshot-view-");
    const page = join(view, VIEW_PULSE_PAGE);
    const board = () => readFileSync(page, "utf8");
    const asWriter = { viewWriter: true as const, viewTarget: view };
    raise("first");
    refreshPulse(handle, { now: Date.now, ...asWriter });
    writeLines("building");
    const release = hold(pageLock());
    try {
      const started = Date.now();
      const result = withLongLockWait(() =>
        refreshPulse(handle, { now: Date.now, ...asWriter, budgetMs: DEADLINE_MS }),
      );
      expect(Date.now() - started).toBeLessThan(DEADLINE_MS + DEADLINE_MARGIN_MS);
      expect(result.rebuilt).toBe(true);
      expect(result.changes.changes).toEqual([]);
      expect(result.changes.line_changes).toHaveLength(1);
      // The page lock stayed busy: the page, the first this folder would hold, is left for the next refresh.
      expect(existsSync(pendingNote())).toBe(true);
      expect(existsSync(page)).toBe(false);
    } finally {
      release();
    }
    refreshPulse(handle, { now: Date.now, ...asWriter });
    expect(board()).toContain("building");
    expect(existsSync(pendingNote())).toBe(false);
  });

  test("a pending page waits for the refresh lock and the page lock out of one deadline", () => {
    const view = mkTemp("osb-pulse-snapshot-view-");
    const board = () => readFileSync(join(view, VIEW_PULSE_PAGE), "utf8");
    const asWriter = { viewWriter: true as const, viewTarget: view };
    raise("first");
    refreshPulse(handle, { now: Date.now, ...asWriter });
    writeLines("building");
    const releasePage = hold(pageLock());
    let releaseRefresh: (() => void) | null = null;
    try {
      withLongLockWait(() =>
        refreshPulse(handle, { now: Date.now, ...asWriter, budgetMs: DEADLINE_MS }),
      );
      expect(existsSync(pendingNote())).toBe(true);
      // A change of the lines reaches the board: the next refresh waits for the refresh lock, then for the page.
      writeLines("shipping");
      releaseRefresh = hold(refreshLock());
      const started = Date.now();
      const result = withLongLockWait(() =>
        refreshPulse(handle, { now: Date.now, ...asWriter, budgetMs: DEADLINE_MS }),
      );
      expect(Date.now() - started).toBeLessThan(DEADLINE_MS + DEADLINE_MARGIN_MS);
      expect(result.rebuilt).toBe(false);
      expect(existsSync(pendingNote())).toBe(true);
    } finally {
      releaseRefresh?.();
      releasePage();
    }
    refreshPulse(handle, { now: Date.now, ...asWriter });
    expect(board()).toContain("shipping");
    expect(existsSync(pendingNote())).toBe(false);
  });
});

describe("a page left for later", () => {
  test.skipIf(CHMOD_CANNOT_DENY)(
    "a settings shard that cannot be read keeps the note; the next refresh writes the page",
    () => {
      const view = mkTemp("osb-pulse-snapshot-view-");
      const board = () => readFileSync(join(view, VIEW_PULSE_PAGE), "utf8");
      const asConfigured = { viewTarget: view };
      // The role comes from the settings, as for a hook or the CLI.
      expect(claimViewWriter(handle, { agent: "t", now: Date.now }).claimed).toBe(true);
      raise("first");
      refreshPulse(handle, { now: Date.now, ...asConfigured });
      deliver(raisedOnDevB("first from dev-b"));
      refreshPulse(handle, { now: Date.now, ...asConfigured });
      expect(board()).toContain("first from dev-b");
      // A change while the page lock is held: the page is left and noted.
      deliver(raisedOnDevB("second from dev-b"));
      const release = hold(pageLock());
      try {
        // Folded ten seconds ahead, so the synced shard counts as settled and the next refresh has nothing to rebuild.
        const later = () => Date.now() + 10 * SECOND;
        const left = withLongLockWait(() =>
          refreshPulse(handle, { now: later, ...asConfigured, budgetMs: BUDGET_MS }),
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
        const unreadable = refreshPulse(handle, { now: Date.now, ...asConfigured });
        expect(unreadable.rebuilt).toBe(false);
        expect(existsSync(pendingNote())).toBe(true);
      } finally {
        chmodSync(shard!.path, 0o644);
      }
      expect(board()).not.toContain("second from dev-b");
      refreshPulse(handle, { now: Date.now, ...asConfigured });
      expect(board()).toContain("second from dev-b");
      expect(existsSync(pendingNote())).toBe(false);
    },
  );
});
