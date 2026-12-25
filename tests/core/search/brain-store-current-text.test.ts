/**
 * A search answers with the text a reader of the brain sees now: the store
 * keeps every version of a page, a rule, a topic, a pin and a line of the
 * human view as a record of its own, and the words a later version took
 * out are found neither by a live index nor after a rebuild. The versions
 * themselves stay in the store and in the index's record list.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { openSearch, type ResolvedSearchConfig } from "../../../src/core/search/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import type { StorePartition, StoreRecord } from "../../../src/core/store-engine/index.ts";
import { shardPath } from "../../../src/core/store/store-paths.ts";
import { foldPinned } from "../../../src/core/store/fold-pinned.ts";
import { foldPreferences } from "../../../src/core/store/fold-preferences.ts";
import { foldLaneEntries } from "../../../src/core/store/lane-records.ts";
import { openTopics } from "../../../src/core/topics/index.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { pick, seededRandom, seededUlid, shuffled } from "../store/fixtures/fold-records.ts";
import {
  LOCAL_DEVICE,
  makeStoreIndexFixture,
  REMOTE_DEVICE,
  type StoreIndexFixture,
} from "./fixtures/brain-store-index.ts";

const { search } = await openSearch().search();
const { reindexVault } = await openSearch().index();
const { Store } = await openSearch().store();
const { foldTopics } = await openTopics().fold();

/** Zero: every search looks at the store at once. */
const CATCH_UP_INTERVAL_ENV = "OPEN_SECOND_BRAIN_STORE_CATCHUP_INTERVAL_MS";

let fx: StoreIndexFixture;
let savedInterval: string | undefined;
beforeEach(() => {
  savedInterval = process.env[CATCH_UP_INTERVAL_ENV];
  process.env[CATCH_UP_INTERVAL_ENV] = "0";
  fx = makeStoreIndexFixture("o2b-store-current-");
  handles = new Map();
});
afterEach(() => {
  if (savedInterval === undefined) delete process.env[CATCH_UP_INTERVAL_ENV];
  else process.env[CATCH_UP_INTERVAL_ENV] = savedInterval;
  fx.cleanup();
});

const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);
const TOPIC = seededUlid(seededRandom(5), T0);

interface Write {
  readonly kind: string;
  readonly body: Record<string, unknown>;
  readonly partition?: StorePartition;
}

let clock = 0;
let handles: Map<string, StoreHandle>;
function handle(device: string): StoreHandle {
  const open = handles.get(device) ?? fx.open(device);
  handles.set(device, open);
  return open;
}

function write(w: Write, device = LOCAL_DEVICE, at = T0 + (clock += 1000)): StoreRecord {
  const topical = !/^(?:lane|pinned|preference|signal|view)(?:-|$)/.test(w.kind);
  return appendRecord(
    handle(device),
    {
      partition: w.partition ?? "shared",
      stream: topical ? "topics" : "events",
      kind: w.kind,
      agent: "t",
      ...(topical ? { topic: TOPIC } : {}),
      body: { authority: "agent", ...w.body },
    },
    { now: () => at },
  ).record;
}

const page = (text: string, partition: StorePartition = "shared", authority = "agent"): Write => ({
  kind: "lane-entry",
  partition,
  body: { authority, lane: "sources", entry: "tern", fields: { title: "Terns" }, text },
});
const pin = (content: string, partition: StorePartition = "shared"): Write => ({
  kind: "pinned-set",
  partition,
  body: { content },
});
const rule = (fields: Record<string, unknown>): Write => ({
  kind: "preference-set",
  body: { preference: "pref-terns", fields },
});
const topic = (kind: string, body: Record<string, unknown>): Write => ({ kind, body });

async function hits(
  config: ResolvedSearchConfig,
  query: string,
  transportReach: (typeof TRANSPORT_REACH)[keyof typeof TRANSPORT_REACH] = TRANSPORT_REACH.local,
): Promise<number> {
  const outcome = await search(config, {
    query,
    limit: 20,
    transportReach,
    backgroundBuild: hostReindexStartInput(),
  });
  return outcome.results.filter((r) => r.content.includes(query)).length;
}

/** Bring the index level with the store, as any search does first. */
async function catchUp(config: ResolvedSearchConfig): Promise<void> {
  await hits(config, "anything");
}

/** What each kind of brain text is written as, first and then again. */
const REWRITES: ReadonlyArray<readonly [string, ReadonlyArray<Write>, ReadonlyArray<Write>]> = [
  ["a page", [page("says oldword")], [page("says newword")]],
  ["the pinned context", [pin("oldword")], [pin("newword")]],
  ["a pin written on this machine only", [pin("oldword")], [pin("newword", "private")]],
  [
    "a rule",
    [rule({ principle: "oldword", status: "confirmed" })],
    [rule({ principle: "newword" })],
  ],
  [
    "a topic's title",
    [topic("topic-create", { title: "oldword", scope: "personal" })],
    [topic("topic-rename", { title: "newword" })],
  ],
  [
    "a topic's goal",
    [topic("topic-create", { title: "Terns", scope: "personal", goal: "oldword" })],
    [topic("topic-goal", { goal: "newword" })],
  ],
  [
    "an item of a topic",
    [topic("log-entry", { item: "i1", text: "oldword", class: "routine" })],
    [topic("log-entry", { item: "i1", text: "newword", class: "routine" })],
  ],
  [
    "a signal's principle",
    [
      {
        kind: "signal",
        body: {
          id: "sig-t",
          path: "Brain/inbox/sig-t.md",
          staged: false,
          frontmatter: { kind: "brain-signal", id: "sig-t", principle: "oldword" },
        },
      },
    ],
    [{ kind: "signal-state", body: { signal: "sig-t", fields: { principle: "newword" } } }],
  ],
  [
    "a line of the human view",
    [{ kind: "view-correction", body: { page: "decisions.md", key: "k", text: "oldword" } }],
    [{ kind: "view-correction", body: { page: "decisions.md", key: "k", text: "newword" } }],
  ],
];

describe("the text a later version replaced", () => {
  test.each(REWRITES)(
    "%s: found by its new words only, live and after a rebuild",
    async (...row) => {
      const [, before, after] = row;
      for (const w of before) write(w);
      const config = fx.config();
      await reindexVault(config);
      expect(await hits(config, "oldword")).toBe(1);
      for (const w of after) write(w);
      expect(await hits(config, "oldword")).toBe(0);
      expect(await hits(config, "newword")).toBe(1);
      await reindexVault(config);
      expect(await hits(config, "oldword")).toBe(0);
      expect(await hits(config, "newword")).toBe(1);
    },
  );

  test("of a page made private is found by nobody, its new text on this machine only", async () => {
    write(page("says oldword"));
    const config = fx.config();
    await reindexVault(config);
    write(page("says newword", "private"));
    for (const reach of [TRANSPORT_REACH.local, TRANSPORT_REACH.remote]) {
      expect(await hits(config, "oldword", reach)).toBe(0);
    }
    expect(await hits(config, "newword")).toBe(1);
    expect(await hits(config, "newword", TRANSPORT_REACH.remote)).toBe(0);
  });

  test("of a rule leaves the fields that still hold, in the same record, found", async () => {
    write(rule({ principle: "oldword", scope: "keepword" }));
    const config = fx.config();
    await reindexVault(config);
    write(rule({ principle: "newword" }));
    expect(await hits(config, "oldword")).toBe(0);
    expect(await hits(config, "keepword")).toBe(1);
  });

  test("comes back when what replaced it is undone", async () => {
    write(topic("topic-create", { title: "Terns", scope: "personal" }));
    write(topic("decision", { item: "i1", text: "oldword" }));
    const later = write(topic("decision", { item: "i1", text: "newword" }));
    const config = fx.config();
    await reindexVault(config);
    expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([0, 1]);
    write(topic("undo", { record: later.id }));
    expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([1, 0]);
  });

  test("comes back when the file that replaced it is gone, and leaves with it again", async () => {
    write(page("says oldword"));
    const config = fx.config();
    await reindexVault(config);
    write(page("says newword"), REMOTE_DEVICE);
    expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([0, 1]);
    const shard = shardPath(fx.root, "shared", { stream: "events" }, REMOTE_DEVICE, "2026-11");
    const bytes = readFileSync(shard);
    rmSync(shard);
    expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([1, 0]);
    writeFileSync(shard, bytes);
    expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([0, 1]);
  });

  test("a weaker authority wrote later replaces nothing and is not found itself", async () => {
    write(page("says oldword", "shared", "human"));
    const config = fx.config();
    await reindexVault(config);
    write(page("says newword"));
    expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([1, 0]);
  });

  test("of a damaged stream is not decided, and the other stream is", async () => {
    write(page("says oldword"));
    write(topic("topic-create", { title: "gulltopic", scope: "personal" }));
    const config = fx.config();
    await reindexVault(config);
    const shardOf = (stream: "events" | "topics"): string =>
      shardPath(fx.root, "shared", { stream }, LOCAL_DEVICE, "2026-11");

    // A line of the topics cannot be read: no topic is shown, pages are, and are settled.
    const topics = readFileSync(shardOf("topics"));
    appendFileSync(shardOf("topics"), "this line is no record\n");
    write(topic("topic-goal", { goal: "goalword" }));
    write(topic("topic-rename", { title: "ternstopic" }));
    write(page("says newword"));
    expect([await hits(config, "gulltopic"), await hits(config, "goalword")]).toEqual([0, 0]);
    expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([0, 1]);
    expect([await textsWith(config, "oldword"), await textsWith(config, "gulltopic")]).toEqual([
      0, 1,
    ]);
    writeFileSync(shardOf("topics"), topics);
    expect(await hits(config, "gulltopic")).toBe(1);

    // And the other way round.
    appendFileSync(shardOf("events"), "this line is no record\n");
    write(page("says lastword"));
    expect([await hits(config, "newword"), await hits(config, "lastword")]).toEqual([0, 0]);
    expect(await hits(config, "gulltopic")).toBe(1);
  });

  test("stays a record the change probe can list, with the place it had", async () => {
    const first = write(page("says oldword"));
    const config = fx.config();
    await reindexVault(config);
    const second = write(page("says newword"));
    await catchUp(config);
    expect((await indexedRecords(config)).map((r) => r.id)).toEqual([first.id, second.id]);
  });
});

/** Path and text of every store record the index can answer with. */
async function indexedTexts(config: ResolvedSearchConfig): Promise<Map<string, string>> {
  const index = await Store.open(config, { mode: "read" });
  try {
    return new Map(
      index
        .rawQuery<{ path: string; text: string }>(
          "SELECT d.path AS path, group_concat(c.content, char(10)) AS text " +
            "FROM documents d JOIN chunks c ON c.document_id = d.id " +
            "WHERE d.path LIKE '.brain-store/%' GROUP BY d.id ORDER BY d.path",
          [],
        )
        .map((r) => [r.path, r.text]),
    );
  } finally {
    await index.close();
  }
}

/** How many texts of the index hold `word`, whatever a search would show. */
async function textsWith(config: ResolvedSearchConfig, word: string): Promise<number> {
  return [...(await indexedTexts(config)).values()].filter((text) => text.includes(word)).length;
}

interface IndexedRecord {
  readonly id: string;
  readonly partition: string;
  readonly body_pending: number;
}

/** Every record the index lists, in the order it met them. */
async function indexedRecords(config: ResolvedSearchConfig): Promise<IndexedRecord[]> {
  const index = await Store.open(config, { mode: "read" });
  try {
    return index.rawQuery("SELECT id, partition, body_pending FROM records ORDER BY seq", []);
  } finally {
    await index.close();
  }
}

const byId = (records: ReadonlyArray<IndexedRecord>): IndexedRecord[] =>
  records.toSorted((a, b) => (a.id < b.id ? -1 : 1));

/** One word per write, so a text found names the write it came from. */
const wordOf = (n: number): string => `word${n}x`;
const WORD_RE = /word\d+x/g;

function randomWrite(rng: () => number, n: number): Write {
  const word = wordOf(n);
  const authority = pick(rng, ["agent", "agent", "human"]);
  const partition: StorePartition = rng() < 0.2 ? "private" : "shared";
  const entry = pick(rng, ["a", "b"]);
  const item = pick(rng, ["i1", "i2"]);
  const w = (kind: string, body: Record<string, unknown>): Write => ({
    kind,
    partition,
    body: { authority, ...body },
  });
  return pick<() => Write>(rng, [
    () => w("lane-entry", { lane: "sources", entry, fields: { title: word }, text: word }),
    () => w("lane-entry", { lane: "sources", entry, fields: {}, text: word }),
    () => w("lane-entry-remove", { lane: "sources", entry }),
    () => w("pinned-set", { content: word }),
    () => w("pinned-clear", {}),
    () => w("preference-set", { preference: `pref-${entry}`, fields: { principle: word } }),
    () => w("preference-set", { preference: `pref-${entry}`, fields: { scope: word } }),
    () => w("preference-remove", { preference: `pref-${entry}` }),
    () => w("topic-rename", { title: word }),
    () => w("decision", { item, text: word }),
    () => w("decision", { item, removed: true }),
  ])();
}

/** The words the readers of the brain show for `records`. */
function shownWords(written: ReadonlyArray<{ record: StoreRecord; partition: string }>): string[] {
  const records = written.map((w) => w.record);
  const pins = written.filter((w) => w.record.kind.startsWith("pinned-"));
  const own = pins.filter((w) => w.partition === "private");
  const shown: unknown[] = [
    [...foldLaneEntries(records).entries.values()].map((e) => e.value),
    foldPinned((own.length > 0 ? own : pins).map((w) => w.record)).content,
    [...foldPreferences(records).preferences.values()].map((p) => (p.exists ? p.fields : null)),
    [...foldTopics(records).topics.values()].map((t) => [t.title, t.items.map((i) => i.text)]),
  ];
  return [...new Set(JSON.stringify(shown).match(WORD_RE) ?? [])].toSorted();
}

describe("whatever was written, in whatever order", () => {
  test.each([1, 2, 3, 4, 5, 6])(
    "seed %i: the index holds the words the readers show and no others, caught up or rebuilt",
    async (seed) => {
      const rng = seededRandom(seed);
      const written = [
        {
          record: write(topic("topic-create", { title: wordOf(0), scope: "personal" })),
          partition: "shared",
        },
      ];
      const config = fx.config();
      await reindexVault(config);
      for (let n = 1; n <= 40; n++) {
        const w = randomWrite(rng, n);
        // Two machines whose clocks disagree: what arrives later may be older.
        const at = T0 + 1_000_000 + Math.floor(rng() * 100_000);
        const device = pick(rng, [LOCAL_DEVICE, REMOTE_DEVICE]);
        const record = write(
          { ...w, partition: device === REMOTE_DEVICE ? "shared" : w.partition! },
          device,
          at,
        );
        written.push({ record, partition: device === REMOTE_DEVICE ? "shared" : w.partition! });
        if (rng() < 0.15) await catchUp(config);
      }
      await catchUp(config);
      const live = await indexedTexts(config);
      const words = [...new Set([...live.values()].join("\n").match(WORD_RE) ?? [])].toSorted();
      expect(words).toEqual(shownWords(written));
      await reindexVault(config);
      expect(await indexedTexts(config)).toEqual(live);
    },
  );

  test.each([11, 12, 13, 14, 15, 16, 17, 18])(
    "seed %i: a store whose files sync delivers in pieces ends as the whole store does",
    async (seed) => {
      const rng = seededRandom(seed);
      const written: Array<{ record: StoreRecord; partition: string }> = [];
      for (let n = 0; n <= 40; n++) {
        const w =
          n === 0
            ? topic("topic-create", { title: wordOf(0), scope: "personal" })
            : randomWrite(rng, n);
        // Some page texts are long enough to be kept in a file of their own.
        const text = w.body["text"];
        const long = typeof text === "string" && w.kind === "lane-entry" && rng() < 0.4;
        const device = pick(rng, [LOCAL_DEVICE, REMOTE_DEVICE]);
        const partition = device === REMOTE_DEVICE ? "shared" : (w.partition ?? "shared");
        const at = T0 + 1_000_000 + Math.floor(rng() * 100_000);
        const body = long ? { ...w.body, text: `${text}\n${"sand ".repeat(5000)}` } : w.body;
        written.push({ record: write({ ...w, partition, body }, device, at), partition });
      }
      // The whole store is set aside, and an empty one is filled from it.
      const whole = join(fx.parent, "whole");
      renameSync(fx.root, whole);
      cpSync(whole, fx.root, { recursive: true });
      const files = readdirSync(whole, { recursive: true, encoding: "utf8" }).filter((rel) =>
        /[/\\](?:[0-9a-f]{64}|\d{4}-\d{2}\.jsonl)$/.test(rel),
      );
      for (const rel of files) rmSync(join(fx.root, rel));
      const config = fx.config();
      await reindexVault(config);
      const deliver = (rel: string, upTo?: number): void => {
        mkdirSync(dirname(join(fx.root, rel)), { recursive: true });
        writeFileSync(join(fx.root, rel), readFileSync(join(whole, rel)).subarray(0, upTo));
      };
      const isShard = (rel: string): boolean => rel.endsWith(".jsonl");
      expect(files.some(isShard)).toBe(true);
      expect(files.some((rel) => !isShard(rel))).toBe(true);
      // Half of the shards arrive cut anywhere, a line in the middle included.
      for (const rel of shuffled(rng, files.filter(isShard))) {
        if (rng() < 0.5) continue;
        deliver(rel, Math.floor(rng() * readFileSync(join(whole, rel)).length));
        await catchUp(config);
      }
      for (const rel of shuffled(rng, files)) {
        deliver(rel);
        if (rng() < 0.6) await catchUp(config);
      }
      await catchUp(config);
      const live = await indexedTexts(config);
      const records = byId(await indexedRecords(config));
      const words = [...new Set([...live.values()].join("\n").match(WORD_RE) ?? [])].toSorted();
      expect(words).toEqual(shownWords(written));
      await reindexVault(config);
      expect(await indexedTexts(config)).toEqual(live);
      expect(byId(await indexedRecords(config))).toEqual(records);
    },
  );
});
