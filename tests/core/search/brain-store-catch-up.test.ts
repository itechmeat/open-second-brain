/**
 * Catch-up before reads (design D5, task 1.8): records appended to the
 * brain store become searchable without a reindex, an unchanged store
 * opens no store file, a replaced or truncated shard is re-read once and
 * holds each record once, and a notes-only search returns no brain record.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { dirname, join } from "node:path";

import {
  STORE_CATCH_UP_INTERVAL_ENV,
  STORE_FOLD_CLEANUP_KEY,
  STORE_FOLD_SETTLED_KEY,
  STORE_LEFT_OUT_KEY,
} from "../../../src/core/search/brain-store/constants.ts";
import {
  catchUpBrainStore,
  forgetCatchUpState,
} from "../../../src/core/search/brain-store/catch-up.ts";
import { brainChanges } from "../../../src/core/search/brain-store/changes.ts";
import { REMOTE_DENY_VISIBILITY_TOKEN } from "../../../src/core/paths/index.ts";
import {
  ingestRecord,
  removeRecord,
  rewriteRecordText,
  storeRecordPath,
  type RecordPlace,
} from "../../../src/core/search/brain-store/ingest.ts";
import { indexVault, reindexVault } from "../../../src/core/search/indexer.ts";
import { search } from "../../../src/core/search/search.ts";
import { Store } from "../../../src/core/search/store.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { buildRecord } from "../../../src/core/store/envelope.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { shardPath } from "../../../src/core/store/store-paths.ts";
import type { ResolvedSearchConfig } from "../../../src/core/search/types.ts";
import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import {
  LOCAL_DEVICE,
  makeStoreIndexFixture,
  REMOTE_DEVICE,
  type StoreIndexFixture,
} from "./fixtures/brain-store-index.ts";
import { seededRandom } from "../store/fixtures/fold-records.ts";
import {
  createTopic,
  indexedTexts,
  randomWrite,
  storeWriter,
  streamOf,
  T0,
  wordOf,
  wordsIn,
  wordsOf,
  type Written,
} from "./fixtures/current-text.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";

let fx: StoreIndexFixture;
let savedInterval: string | undefined;

beforeEach(() => {
  savedInterval = process.env[STORE_CATCH_UP_INTERVAL_ENV];
  process.env[STORE_CATCH_UP_INTERVAL_ENV] = "0";
  fx = makeStoreIndexFixture();
});
afterEach(() => {
  if (savedInterval === undefined) delete process.env[STORE_CATCH_UP_INTERVAL_ENV];
  else process.env[STORE_CATCH_UP_INTERVAL_ENV] = savedInterval;
  fx.cleanup();
});

async function readyIndex(): Promise<ResolvedSearchConfig> {
  fx.open(LOCAL_DEVICE);
  fx.writeNote("notes/heron.md", "# Heron note\n\nThe user wrote about herons at the lake.\n");
  const config = fx.config();
  await indexVault(config);
  return config;
}

function remoteAppend(
  text: string,
  extra: { scope?: string; topic?: string } = {},
): StoreRecord & { shardFile: string } {
  const b = fx.open(REMOTE_DEVICE);
  const result = appendRecord(b, {
    partition: "shared",
    stream: "events",
    kind: "decision",
    agent: "agent-b",
    ...extra,
    body: { text },
  });
  return { ...result.record, shardFile: result.path };
}

async function paths(config: ResolvedSearchConfig, query: string, source?: "notes" | "brain") {
  const outcome = await search(config, {
    query,
    limit: 10,
    transportReach: TRANSPORT_REACH.local,
    ...(source ? { source } : {}),
    backgroundBuild: hostReindexStartInput(),
  });
  return outcome.results.map((r) => r.path);
}

async function recordCount(config: ResolvedSearchConfig): Promise<number> {
  const store = await Store.open(config, { mode: "read" });
  try {
    return store.rawQuery<{ n: number }>("SELECT COUNT(*) AS n FROM records")[0]!.n;
  } finally {
    await store.close();
  }
}

const line = (record: StoreRecord): string => `${JSON.stringify(record)}\n`;

function remoteRecord(text: string, physical: number): StoreRecord {
  return buildRecord({
    hlc: { physical, counter: 0 },
    device: REMOTE_DEVICE,
    agent: "agent-b",
    kind: "decision",
    body: { text },
  });
}

const NOV_2026 = Date.UTC(2026, 10, 3);

function remoteShard(): string {
  return shardPath(fx.root, "shared", { stream: "events" }, REMOTE_DEVICE, "2026-11");
}

describe("catch-up before reads", () => {
  test("a record from another machine is searchable without a reindex", async () => {
    const config = await readyIndex();
    const record = remoteAppend("Kingfisher nesting decision for the north bank");
    const found = await paths(config, "kingfisher nesting");
    expect(found).toContain(storeRecordPath("shared", record.id));
  });

  test("notes-only search returns no brain record, brain-only no note", async () => {
    const config = await readyIndex();
    const record = remoteAppend("Herons were seen at the lake again");
    const all = await paths(config, "herons lake");
    expect(all).toContain("notes/heron.md");
    expect(all).toContain(storeRecordPath("shared", record.id));
    const notes = await paths(config, "herons lake", "notes");
    expect(notes).toEqual(["notes/heron.md"]);
    const brain = await paths(config, "herons lake", "brain");
    expect(brain).toEqual([storeRecordPath("shared", record.id)]);
  });

  test("an unchanged store opens no store file", async () => {
    const config = await readyIndex();
    remoteAppend("First record");
    remoteAppend("Second record");
    const first = await catchUpBrainStore(config);
    expect(first.skipped).toBeNull();
    expect(first.added).toBe(2);
    const open = spyOn(fs, "openSync");
    const readFile = spyOn(fs, "readFileSync");
    const touched = (): string[] =>
      [...open.mock.calls, ...readFile.mock.calls]
        .map((call) => String(call[0]))
        .filter((p) => p.startsWith(fx.root));
    try {
      const again = await catchUpBrainStore(config);
      expect(again).toMatchObject({ skipped: null, shardsRead: 0, added: 0 });
      expect(touched()).toEqual([]);
      // The spy does see the reader: one more record is read through it.
      remoteAppend("Third record");
      open.mockClear();
      readFile.mockClear();
      expect((await catchUpBrainStore(config)).added).toBe(1);
      expect(touched().length).toBeGreaterThan(0);
    } finally {
      open.mockRestore();
      readFile.mockRestore();
    }
  });

  test("a shard replaced by a same-size file is re-read once and holds each record once", async () => {
    const config = await readyIndex();
    const shard = remoteShard();
    fs.mkdirSync(dirname(shard), { recursive: true });
    const a = remoteRecord("alpha plover", NOV_2026);
    const b = remoteRecord("gamma plover", NOV_2026);
    expect(line(a).length).toBe(line(b).length);
    fs.writeFileSync(shard, line(a));
    expect((await catchUpBrainStore(config)).added).toBe(1);

    const replacement = join(dirname(shard), "replacement.tmp");
    fs.writeFileSync(replacement, line(b));
    fs.renameSync(replacement, shard);
    const reread = await catchUpBrainStore(config);
    expect(reread).toMatchObject({ shardsRead: 1, added: 1, removed: 1 });
    expect(await recordCount(config)).toBe(1);
    expect(await paths(config, "plover")).toEqual([storeRecordPath("shared", b.id)]);
    expect((await catchUpBrainStore(config)).shardsRead).toBe(0);
  });

  test("a same-size rewrite in place is found by the prefix hash once its mtime moves", async () => {
    const config = await readyIndex();
    const shard = remoteShard();
    fs.mkdirSync(dirname(shard), { recursive: true });
    const a = remoteRecord("alpha sandpiper", NOV_2026);
    const b = remoteRecord("gamma sandpiper", NOV_2026);
    fs.writeFileSync(shard, line(a));
    await catchUpBrainStore(config);
    const before = fs.statSync(shard);
    fs.writeFileSync(shard, line(b));
    // Same inode, same size; only the mtime says something happened.
    fs.utimesSync(shard, before.atime, new Date(before.mtimeMs + 5000));
    expect(fs.statSync(shard).ino).toBe(before.ino);
    expect(fs.statSync(shard).size).toBe(before.size);
    const reread = await catchUpBrainStore(config);
    expect(reread).toMatchObject({ shardsRead: 1, added: 1, removed: 1 });
    expect(await paths(config, "sandpiper")).toEqual([storeRecordPath("shared", b.id)]);
  });

  test("a truncated shard is re-read from the start once, then resumes from its offset", async () => {
    const config = await readyIndex();
    const shard = remoteShard();
    fs.mkdirSync(dirname(shard), { recursive: true });
    const a = remoteRecord("first curlew", NOV_2026);
    const b = remoteRecord("second curlew", NOV_2026 + 1);
    fs.writeFileSync(shard, line(a) + line(b));
    expect((await catchUpBrainStore(config)).added).toBe(2);

    fs.truncateSync(shard, Buffer.byteLength(line(a)));
    const reread = await catchUpBrainStore(config);
    expect(reread).toMatchObject({ shardsRead: 1, added: 0, removed: 1 });
    expect(await recordCount(config)).toBe(1);
    expect((await catchUpBrainStore(config)).shardsRead).toBe(0);

    const c = remoteRecord("third curlew", NOV_2026 + 2);
    fs.appendFileSync(shard, line(c));
    expect(await catchUpBrainStore(config)).toMatchObject({ shardsRead: 1, added: 1, removed: 0 });
    expect(await recordCount(config)).toBe(2);
  });

  test("a half-delivered last line is read once the rest arrives, and only once", async () => {
    const config = await readyIndex();
    const shard = remoteShard();
    fs.mkdirSync(dirname(shard), { recursive: true });
    const a = remoteRecord("first lapwing", NOV_2026);
    const b = remoteRecord("second lapwing", NOV_2026 + 1);
    const cut = 30;
    fs.writeFileSync(shard, line(a) + line(b).slice(0, cut));
    expect(await catchUpBrainStore(config)).toMatchObject({ shardsRead: 1, added: 1 });
    expect(await paths(config, "second lapwing")).not.toContain(storeRecordPath("shared", b.id));

    fs.appendFileSync(shard, line(b).slice(cut));
    expect(await catchUpBrainStore(config)).toMatchObject({ shardsRead: 1, added: 1, removed: 0 });
    expect(await recordCount(config)).toBe(2);
    const found = await paths(config, "second lapwing");
    expect(found.filter((p) => p === storeRecordPath("shared", b.id))).toHaveLength(1);
    expect((await catchUpBrainStore(config)).shardsRead).toBe(0);
  });

  test("a complete last line that fails its checksum is read once a good copy replaces it", async () => {
    const config = await readyIndex();
    const shard = remoteShard();
    fs.mkdirSync(dirname(shard), { recursive: true });
    const a = remoteRecord("first stint", NOV_2026);
    const b = remoteRecord("second stint", NOV_2026 + 1);
    const damaged = { ...b, sum: "0".repeat(b.sum.length) };
    fs.writeFileSync(shard, line(a) + line(damaged));
    expect(await catchUpBrainStore(config)).toMatchObject({ shardsRead: 1, added: 1 });
    expect(await recordCount(config)).toBe(1);

    // The sync tool delivers the good copy over the damaged one.
    const before = fs.statSync(shard);
    fs.writeFileSync(shard, line(a) + line(b));
    fs.utimesSync(shard, before.atime, new Date(before.mtimeMs + 5000));
    expect(await catchUpBrainStore(config)).toMatchObject({ shardsRead: 1, added: 1, removed: 0 });
    expect(await recordCount(config)).toBe(2);
    expect(await paths(config, "second stint")).toContain(storeRecordPath("shared", b.id));
  });

  test("a deleted shard takes its records out of the index", async () => {
    const config = await readyIndex();
    const record = remoteAppend("Avocet survey decision");
    expect(await paths(config, "avocet")).toContain(storeRecordPath("shared", record.id));
    fs.rmSync(record.shardFile);
    expect(await paths(config, "avocet")).toEqual([]);
    expect(await recordCount(config)).toBe(0);
  });

  test("the incremental vault index keeps store records", async () => {
    const config = await readyIndex();
    const record = remoteAppend("Dunlin roost decision");
    await catchUpBrainStore(config);
    await indexVault(config);
    expect(await paths(config, "dunlin roost")).toContain(storeRecordPath("shared", record.id));
  });
});

describe("the private partition on the read side", () => {
  test("a private record is found locally, reserved as private, and grouped apart", async () => {
    const config = await readyIndex();
    const b = fx.open(REMOTE_DEVICE);
    const append = (partition: "shared" | "private", text: string) =>
      appendRecord(b, {
        partition,
        stream: "events",
        kind: "decision",
        agent: "agent-b",
        body: { text },
      }).record;
    const secret = append("private", "Garganey private decision");
    const open = append("shared", "Garganey shared decision");
    const found = await paths(config, "garganey");
    expect(found).toContain(storeRecordPath("private", secret.id));
    expect(found).toContain(storeRecordPath("shared", open.id));

    const store = await Store.open(config, { mode: "read" });
    try {
      const visibility = (path: string) =>
        store.rawQuery<{ v: string }>(
          `SELECT visibility AS v FROM documents WHERE path = '${path}'`,
        )[0]?.v;
      expect(JSON.parse(visibility(storeRecordPath("private", secret.id))!)).toEqual([
        REMOTE_DENY_VISIBILITY_TOKEN,
      ]);
      expect(JSON.parse(visibility(storeRecordPath("shared", open.id))!)).toEqual([]);
    } finally {
      await store.close();
    }

    const changes = await brainChanges(config);
    expect(changes.groups.map((g) => [g.partition, g.ids])).toEqual(
      expect.arrayContaining([
        ["private", [secret.id]],
        ["shared", [open.id]],
      ]),
    );
    expect(changes.groups).toHaveLength(2);
  });
});

describe("the throttle at its default interval", () => {
  test("a second look inside the window is skipped; a forced one still reads", async () => {
    delete process.env[STORE_CATCH_UP_INTERVAL_ENV];
    const config = await readyIndex();
    remoteAppend("Pratincole decision");
    expect(await catchUpBrainStore(config)).toMatchObject({ skipped: null, added: 1 });
    const late = remoteAppend("Courser decision");
    expect(await catchUpBrainStore(config)).toMatchObject({ skipped: "throttled", shardsRead: 0 });
    expect(await catchUpBrainStore(config, { force: true })).toMatchObject({
      skipped: null,
      added: 1,
    });
    expect(await paths(config, "courser")).toContain(storeRecordPath("shared", late.id));
  });
});

describe("reach", () => {
  test("a store record is withheld from a remote caller", async () => {
    const config = await readyIndex();
    const record = remoteAppend("Shelduck count decision");
    expect(await paths(config, "shelduck")).toContain(storeRecordPath("shared", record.id));
    // A note with the same word comes back, so the reach filter, not an
    // empty answer, is what withholds the record.
    fx.writeNote("notes/shelduck.md", "# Shelduck\n\nShelduck count at the estuary.\n");
    await indexVault(config);
    const remote = await search(config, {
      query: "shelduck",
      limit: 10,
      backgroundBuild: hostReindexStartInput(),
    });
    expect(remote.results.map((r) => r.path)).toEqual(["notes/shelduck.md"]);
  });
});

describe("an index shared by both modes", () => {
  test("drops the store records once the vault reads no store", async () => {
    const config = await readyIndex();
    const record = remoteAppend("Oystercatcher decision");
    expect(await paths(config, "oystercatcher")).toContain(storeRecordPath("shared", record.id));
    // Same index file (an explicit search_db_path), the store no longer resolves.
    const storeless: ResolvedSearchConfig = Object.freeze({ ...config, brainStore: null });
    await indexVault(storeless);
    expect(await paths(storeless, "oystercatcher")).toEqual([]);
    expect(await paths(storeless, "heron")).toEqual(["notes/heron.md"]);
    expect(await recordCount(storeless)).toBe(0);
    // Back on the store: everything is read again.
    expect(await paths(config, "oystercatcher")).toContain(storeRecordPath("shared", record.id));
  });

  test("keeps the store records when a run cannot tell whether a store is in use", async () => {
    const config = await readyIndex();
    const record = remoteAppend("Turnstone decision");
    expect(await paths(config, "turnstone")).toContain(storeRecordPath("shared", record.id));
    // A store.json mid-rewrite: the run neither found the store nor its absence.
    const unsure: ResolvedSearchConfig = Object.freeze({
      ...config,
      brainStore: null,
      brainStoreUnknown: true,
    });
    await indexVault(unsure);
    expect(await recordCount(unsure)).toBeGreaterThan(0);
  });
});

/**
 * An index an earlier release built holds the text of every version. The
 * first search on the store takes the replaced texts out, without a
 * rebuild: the texts that hold keep their chunks, and with them their
 * embeddings.
 */
describe("replaced texts an index still holds", () => {
  const write = (kind: string, body: Record<string, unknown>): StoreRecord =>
    appendRecord(fx.open(LOCAL_DEVICE), {
      partition: "shared",
      stream: "events",
      kind,
      agent: "t",
      body: { authority: "agent", ...body },
    }).record;
  const page = (entry: string, text: string): StoreRecord =>
    write("lane-entry", { lane: "sources", entry, fields: { title: entry }, text });
  const rule = (fields: Record<string, unknown>): StoreRecord =>
    write("preference-set", { preference: "pref-terns", fields });

  /** Write the whole text of `records` into the index, then change its state. */
  async function holdWhole(
    config: ResolvedSearchConfig,
    records: ReadonlyArray<StoreRecord>,
    state: (index: Store) => void,
  ): Promise<void> {
    const index = await Store.open(config, { mode: "write" });
    try {
      for (const record of records) {
        const [row] = index.rawQuery<{ shard: string; stream: "events" | "topics" }>(
          `SELECT shard, stream FROM records WHERE id = '${record.id}'`,
        );
        if (row === undefined) continue;
        const place = { key: row.shard, partition: "shared", stream: row.stream, ledger: null };
        rewriteRecordText(index, config, record, place as RecordPlace, undefined);
      }
      state(index);
    } finally {
      await index.close();
    }
    forgetCatchUpState(config.dbPath);
  }
  /** What an earlier release left: every record whole, nothing said of versions. */
  const asBuiltEarlier = (config: ResolvedSearchConfig, records: ReadonlyArray<StoreRecord>) =>
    holdWhole(config, records, (index) => {
      index.deleteState(STORE_LEFT_OUT_KEY);
      index.deleteState(STORE_FOLD_SETTLED_KEY);
    });

  /**
   * What a server of an earlier release that still runs leaves behind when
   * it reads `records` first: their whole text, the reading marks moved on,
   * and what this release says of versions as it was before.
   */
  async function readByEarlierRelease(
    config: ResolvedSearchConfig,
    records: ReadonlyArray<StoreRecord>,
  ): Promise<void> {
    const keys = [STORE_LEFT_OUT_KEY, STORE_FOLD_SETTLED_KEY];
    const before = await Store.open(config, { mode: "read" });
    const said = keys.map((key) => before.getState(key));
    await before.close();
    await catchUpBrainStore(config);
    await holdWhole(config, records, (index) => {
      keys.forEach((key, i) => {
        if (said[i] === null) index.deleteState(key);
        else index.setState(key, said[i]!);
      });
    });
  }

  async function chunkIds(config: ResolvedSearchConfig): Promise<Map<string, number[]>> {
    const index = await Store.open(config, { mode: "read" });
    try {
      const out = new Map<string, number[]>();
      for (const row of index.rawQuery<{ path: string; id: number }>(
        "SELECT d.path AS path, c.id AS id FROM documents d " +
          "JOIN chunks c ON c.document_id = d.id ORDER BY c.id",
      )) {
        out.set(row.path, [...(out.get(row.path) ?? []), row.id]);
      }
      return out;
    } finally {
      await index.close();
    }
  }

  async function hits(config: ResolvedSearchConfig, query: string, selfHeal = true) {
    const outcome = await search(config, {
      query,
      limit: 20,
      selfHeal,
      transportReach: TRANSPORT_REACH.local,
      backgroundBuild: hostReindexStartInput(),
    });
    return outcome.results.filter((r) => r.content.includes(query)).length;
  }

  const path = (r: StoreRecord): string => storeRecordPath("shared", r.id);

  test("leave it at the first search after an update, and the others keep their chunks", async () => {
    const old = page("tern", "says oldword");
    const now = page("tern", "says newword");
    const other = page("crane", "says craneword");
    const oldRule = rule({ principle: "oldword", scope: "keepword" });
    const newRule = rule({ principle: "newword" });
    const config = fx.config();
    await reindexVault(config);
    await asBuiltEarlier(config, [old, now, other, oldRule, newRule]);
    const before = await chunkIds(config);
    expect(before.has(path(old))).toBe(true);

    expect(await hits(config, "oldword")).toBe(0);
    const after = await chunkIds(config);
    expect(after.has(path(old))).toBe(false);
    for (const kept of [now, other, newRule]) {
      expect(after.get(path(kept))).toEqual(before.get(path(kept))!);
    }
    expect(await hits(config, "newword")).toBe(2);
    expect(await hits(config, "keepword")).toBe(1);
    // Cured once: a later look finds nothing to do and opens nothing for writing.
    expect(await catchUpBrainStore(config)).toMatchObject({
      skipped: null,
      shardsRead: 0,
      removed: 0,
    });
  });

  test("are left out of the answer of a search that may not write the index", async () => {
    const records = [
      page("tern", "says oldword"),
      page("tern", "says newword"),
      rule({ principle: "staleword", scope: "sandword" }),
      rule({ principle: "newword" }),
    ];
    const config = fx.config();
    await reindexVault(config);
    await asBuiltEarlier(config, records);
    expect(await hits(config, "oldword", false)).toBe(0);
    // What still holds of a record is not lost with the part that was replaced.
    expect(await hits(config, "sandword", false)).toBe(1);
    expect(await hits(config, "newword", false)).toBe(2);
    expect((await chunkIds(config)).has(path(records[0]!))).toBe(true);
  });

  test.each(["holds a damaged line", ...(CHMOD_CANNOT_DENY ? [] : ["cannot be opened"])])(
    "are looked for once while a file %s, not at every search",
    async (state) => {
      const old = page("tern", "says oldword");
      const config = fx.config();
      await reindexVault(config);
      const late = remoteRecord("Another device's decision", NOV_2026);
      const shard = remoteShard();
      fs.mkdirSync(dirname(shard), { recursive: true });
      fs.writeFileSync(shard, `${line(late)}this line is no record\n`);
      await catchUpBrainStore(config);
      if (state === "cannot be opened") fs.chmodSync(shard, 0o000);
      page("tern", "says newword");
      await catchUpBrainStore(config);
      const open = spyOn(fs, "openSync");
      try {
        expect(await catchUpBrainStore(config)).toMatchObject({ skipped: null, shardsRead: 0 });
        const opened = open.mock.calls.map((call) => String(call[0]));
        // Neither the store nor, for a pass that writes, the lock of the index.
        expect(opened.filter((p) => p.startsWith(fx.parent))).toEqual([]);
      } finally {
        open.mockRestore();
        fs.chmodSync(shard, 0o644);
      }
      expect(await hits(config, "oldword")).toBe(0);
      expect(await hits(config, "newword")).toBe(1);
      expect((await chunkIds(config)).has(path(old))).toBe(false);
    },
  );

  test("leave it after a server of an earlier release read the new version first", async () => {
    const oldPage = page("tern", "says oldword");
    rule({ principle: "staleword", scope: "sandword" });
    const config = fx.config();
    await reindexVault(config);
    expect(await hits(config, "oldword")).toBe(1);

    const later = [page("tern", "says newword"), rule({ principle: "newword" })];
    await readByEarlierRelease(config, [oldPage, ...later]);
    for (const heal of [false, true, false]) {
      expect(await hits(config, "newword", heal)).toBe(2);
      expect(await hits(config, "sandword", heal)).toBe(1);
      expect(await hits(config, "oldword", heal)).toBe(0);
    }
    expect(await hits(config, "staleword")).toBe(0);
    expect((await chunkIds(config)).has(path(oldPage))).toBe(false);
    expect(await catchUpBrainStore(config)).toMatchObject({ skipped: null, shardsRead: 0 });

    await readByEarlierRelease(config, [rule({ status: "retired" })]);
    expect(await hits(config, "newword")).toBe(2);
    expect(await hits(config, "sandword")).toBe(1);
  });

  test("leaves an index that was settled by other rules, with no new record", async () => {
    const first = rule({ principle: "oldword", scope: "sandword" });
    rule({ principle: "newword" });
    const config = fx.config();
    await reindexVault(config);
    await holdWhole(config, [first], (index) => {
      index.deleteState(STORE_LEFT_OUT_KEY);
      const settled = index.getState(STORE_FOLD_SETTLED_KEY)!;
      index.setState(STORE_FOLD_SETTLED_KEY, settled.replace(/^\d+:/, ""));
    });
    expect(await hits(config, "oldword")).toBe(0);
    expect(await hits(config, "sandword")).toBe(1);
  });

  test("leaves again when it was written whole after the index said it was left out", async () => {
    const first = rule({ principle: "oldword", scope: "sandword" });
    rule({ principle: "newword" });
    const config = fx.config();
    await reindexVault(config);
    expect(await hits(config, "oldword")).toBe(0);
    await holdWhole(config, [first], (index) => {
      expect(index.getState(STORE_LEFT_OUT_KEY)).toContain(first.id);
      index.deleteState(STORE_FOLD_SETTLED_KEY);
    });
    expect(await hits(config, "oldword")).toBe(0);
    expect(await hits(config, "sandword")).toBe(1);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "is left out of the records a rebuild did not reach for a file it could not read",
    async () => {
      rule({ principle: "oldword", scope: "sandword" });
      rule({ principle: "newword" });
      // A later month is read first, so the rebuild stops before the rule.
      const later = remoteRecord("Another device's decision", Date.UTC(2099, 0, 1));
      const shard = shardPath(fx.root, "shared", { stream: "events" }, REMOTE_DEVICE, "2099-01");
      fs.mkdirSync(dirname(shard), { recursive: true });
      fs.writeFileSync(shard, line(later));
      fs.chmodSync(shard, 0o000);
      const config = fx.config();
      try {
        await reindexVault(config);
      } finally {
        fs.chmodSync(shard, 0o644);
      }
      expect(await hits(config, "sandword")).toBe(1);
      expect(await hits(config, "newword")).toBe(1);
      expect(await hits(config, "oldword")).toBe(0);
    },
  );

  test("take no place in the index when the body arrives after the version that replaced it", async () => {
    const record = page("tern", `says oldword ${"sand ".repeat(5000)}`);
    const config = fx.config();
    await reindexVault(config);
    const index = await Store.open(config, { mode: "write" });
    const documents = (): number =>
      index.rawQuery<{ n: number }>("SELECT count(*) AS n FROM documents")[0]!.n;
    try {
      const [row] = index.rawQuery<{ shard: string; documentId: number }>(
        "SELECT shard, document_id AS documentId FROM records",
      );
      const place = { key: row!.shard, partition: "shared", stream: "events", ledger: null };
      const ingest = (pending: boolean, replaced: Parameters<typeof ingestRecord>[5]) =>
        ingestRecord(index, config, record, place as RecordPlace, pending, replaced);
      removeRecord(index, {
        id: record.id,
        partition: "shared",
        documentId: row!.documentId,
        bodyPending: false,
      });
      const without = { ...record, body: { $blob: record.sum } };
      // Its fields were read a moment ago, and its body is gone since.
      ingestRecord(index, config, without, place as RecordPlace, true, new Set(["fields.title"]));
      expect(documents()).toBe(1);
      expect(ingest(false, null)).toBe("refreshed");
      expect(documents()).toBe(0);
    } finally {
      await index.close();
    }
  });

  test("a change of a rule's status keeps the chunk of its words", async () => {
    const words = rule({ principle: "ternword", scope: "sandword", status: "confirmed" });
    const config = fx.config();
    await reindexVault(config);
    await catchUpBrainStore(config);
    const before = (await chunkIds(config)).get(path(words))!;
    expect(before.length).toBe(1);
    rule({ status: "retired", retired_at: "2026-11-02" });
    rule({ status: "confirmed", retired_at: null, confidence: 0.4, applied_count: 3 });
    expect(await hits(config, "ternword")).toBe(1);
    expect((await chunkIds(config)).get(path(words))).toEqual(before);
    // A word replaced beside it is another matter: the text is written anew.
    rule({ scope: "gullword" });
    expect(await hits(config, "sandword")).toBe(0);
    expect((await chunkIds(config)).get(path(words))).not.toEqual(before);
  });

  test.each([21, 22, 23, 24, 25, 26])(
    "seed %i: the readers' words are found when an earlier release reads the store in between",
    async (seed) => {
      const rng = seededRandom(seed);
      const put = storeWriter(fx);
      const written: Written[] = [{ record: put(createTopic(wordOf(0))), partition: "shared" }];
      const config = fx.config();
      await reindexVault(config);
      let read = 0;
      for (let n = 1; n <= 40; n++) {
        const w = { ...randomWrite(rng, n), partition: "shared" as const };
        const at = T0 + 1_000_000 + Math.floor(rng() * 100_000);
        written.push({ record: put(w, LOCAL_DEVICE, at), partition: "shared" });
        if (rng() < 0.1) {
          const stream = streamOf(w.kind);
          const shard = shardPath(fx.root, "shared", { stream }, LOCAL_DEVICE, "2026-11");
          fs.appendFileSync(shard, "this line is no record\n");
        }
        const turn = rng();
        if (turn > 0.3) continue;
        if (turn < 0.2) {
          const seen = written.slice(read).map((e) => e.record);
          await readByEarlierRelease(config, seen);
        }
        read = written.length;
        const { shown } = wordsOf(written);
        for (const word of shown) {
          expect([word, await hits(config, word, turn > 0.1)]).not.toEqual([word, 0]);
        }
      }
      await catchUpBrainStore(config);
      const { shown, rejected } = wordsOf(written);
      const texts = await indexedTexts(config);
      expect(wordsIn([...texts.values()])).toEqual(
        [...new Set([...shown, ...rejected])].toSorted(),
      );
    },
  );

  test("leave it at the next pass when the one that read the new version stopped", async () => {
    const old = page("tern", "says oldword");
    page("tern", "says newword");
    const config = fx.config();
    await reindexVault(config);
    // What such a pass leaves: every shard read, the old text still there, the fold owed.
    await holdWhole(config, [old], (index) => index.setState(STORE_FOLD_CLEANUP_KEY, "1"));
    expect((await chunkIds(config)).has(path(old))).toBe(true);
    expect(await catchUpBrainStore(config)).toMatchObject({ skipped: null, shardsRead: 0 });
    expect((await chunkIds(config)).has(path(old))).toBe(false);
  });
});
