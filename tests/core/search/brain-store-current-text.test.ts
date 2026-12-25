/**
 * A search answers with the text a reader of the brain sees now: the store
 * keeps every version of a page, a rule, a topic, a pin and a line of the
 * human view as a record of its own, and the words a later version took
 * out are found neither by a live index nor after a rebuild. The versions
 * themselves stay in the store and in the index's record list.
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
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { openSearch, type ResolvedSearchConfig } from "../../../src/core/search/index.ts";
import type { StorePartition } from "../../../src/core/store-engine/index.ts";
import { blobPath, shardPath } from "../../../src/core/store/store-paths.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { pick, seededRandom, shuffled } from "../store/fixtures/fold-records.ts";
import {
  LOCAL_DEVICE,
  makeStoreIndexFixture,
  REMOTE_DEVICE,
  type StoreIndexFixture,
} from "./fixtures/brain-store-index.ts";
import {
  createTopic,
  indexedTexts,
  randomWrite,
  storeWriter,
  T0,
  TOPIC,
  wordOf,
  wordsIn,
  wordsOf,
  type Write,
  type Writer,
  type Written,
} from "./fixtures/current-text.ts";

const { search } = await openSearch().search();
const { reindexVault } = await openSearch().index();
const { Store } = await openSearch().store();

/** Zero: every search looks at the store at once. */
const CATCH_UP_INTERVAL_ENV = "OPEN_SECOND_BRAIN_STORE_CATCHUP_INTERVAL_MS";

let fx: StoreIndexFixture;
let write: Writer;
let savedInterval: string | undefined;
beforeEach(() => {
  savedInterval = process.env[CATCH_UP_INTERVAL_ENV];
  process.env[CATCH_UP_INTERVAL_ENV] = "0";
  fx = makeStoreIndexFixture("o2b-store-current-");
  write = storeWriter(fx);
});
afterEach(() => {
  if (savedInterval === undefined) delete process.env[CATCH_UP_INTERVAL_ENV];
  else process.env[CATCH_UP_INTERVAL_ENV] = savedInterval;
  fx.cleanup();
});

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

const YEAR_PAGE = "decisions/2026.md";
const TOPIC_LINE = `t:${TOPIC}:heading`;
const line = (page: string, key: string, said: string | null, authority = "human"): Write => ({
  kind: "view-correction",
  body: { authority, page, key, ...(said === null ? { hidden: true } : { text: said }) },
});
const added = (text: string): Write => ({
  kind: "view-addition",
  body: { authority: "human", page: "decisions.md", after: null, text },
});

/** Lines of the human view, each history with the words its pages show. */
const VIEW_LINES: ReadonlyArray<
  readonly [string, ReadonlyArray<Write | ((earlier: string) => Write)>, ReadonlyArray<string>]
> = [
  [
    "a decision reworded again on its year page",
    [line("decisions.md", "k", "word1x"), line(YEAR_PAGE, "k", "word2x")],
    ["word2x"],
  ],
  [
    "a decision whose year page was reworded first",
    [line(YEAR_PAGE, "k", "word1x"), line("decisions.md", "k", "word2x")],
    ["word1x"],
  ],
  [
    "a decision deleted on its year page",
    [line("decisions.md", "k", "word1x"), line(YEAR_PAGE, "k", null)],
    [],
  ],
  [
    "the intro of the decisions and that of a year page",
    [line("decisions.md", "p:intro", "word1x"), line(YEAR_PAGE, "p:intro", "word2x")],
    ["word1x", "word2x"],
  ],
  [
    "a heading of the decisions kept while the same one of a year page is deleted",
    [line("decisions.md", "h:month:2026-10", "word1x"), line(YEAR_PAGE, "h:month:2026-10", null)],
    ["word1x"],
  ],
  [
    "the same key on two pages of other kinds",
    [line("about-me.md", "k", "word1x"), line("lanes.md", "k", "word2x")],
    ["word1x", "word2x"],
  ],
  [
    "a line of a topic whose page has a new path",
    [
      line("topics/2026-11-02-terns/topic.md", TOPIC_LINE, "word1x"),
      line("topics/terns.md", TOPIC_LINE, "word2x"),
    ],
    ["word2x"],
  ],
  [
    "an added line that was reworded",
    [added("word1x"), (id) => line("decisions.md", `add:${id}`, "word2x")],
    ["word2x"],
  ],
  [
    "an added line reworded with a weaker authority",
    [added("word1x"), (id) => line("decisions.md", `add:${id}`, "word2x", "agent")],
    ["word2x"],
  ],
  [
    "an added line that was deleted",
    [added("word1x"), (id) => line("decisions.md", `add:${id}`, null)],
    [],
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

  test.each(VIEW_LINES)("%s: the index holds the words the pages show", async (...row) => {
    const [, history, shown] = row;
    let earlier = "";
    for (const w of history) earlier = write(typeof w === "function" ? w(earlier) : w).id;
    const config = fx.config();
    await reindexVault(config);
    expect(wordsIn([...(await indexedTexts(config)).values()])).toEqual([...shown]);
  });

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

  const shardOf = (stream: "events" | "topics", device = LOCAL_DEVICE): string =>
    shardPath(fx.root, "shared", { stream }, device, "2026-11");
  const damage = (stream: "events" | "topics"): void =>
    appendFileSync(shardOf(stream), "this line is no record\n");

  test("is told by the lines that can be read, in a store with a damaged one", async () => {
    write(page("says oldword"));
    write(topic("topic-create", { title: "gulltopic", scope: "personal" }));
    const config = fx.config();
    await reindexVault(config);
    damage("topics");
    damage("events");
    expect([await hits(config, "gulltopic"), await hits(config, "oldword")]).toEqual([1, 1]);
    write(topic("topic-rename", { title: "ternstopic" }));
    write(page("says newword"));
    for (let rebuilt = 0; rebuilt < 2; rebuilt++) {
      expect([await hits(config, "gulltopic"), await hits(config, "ternstopic")]).toEqual([0, 1]);
      expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([0, 1]);
      await reindexVault(config);
    }
    // The damaged line may have made any page private: nobody else is shown one.
    expect(await hits(config, "newword", TRANSPORT_REACH.remote)).toBe(0);
  });

  test("comes back when the line that replaced it is damaged, as every reader shows it", async () => {
    write(page("says oldword"));
    write(page("says newword"), REMOTE_DEVICE);
    const config = fx.config();
    await reindexVault(config);
    expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([0, 1]);
    writeFileSync(shardOf("events", REMOTE_DEVICE), "this line is no record\n");
    write(pin("craneword"), REMOTE_DEVICE);
    expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([1, 0]);
  });

  test("a signal approved in a store with a damaged line is found", async () => {
    const frontmatter = { kind: "brain-signal", id: "sig-t", principle: "ternword" };
    write({
      kind: "signal",
      body: { id: "sig-t", path: "Brain/inbox/sig-t.md", staged: true, frontmatter },
    });
    const config = fx.config();
    await reindexVault(config);
    damage("events");
    expect(await hits(config, "ternword")).toBe(0);
    write({ kind: "signal-state", body: { signal: "sig-t", state: "approved" } });
    expect(await hits(config, "ternword")).toBe(1);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "of a topic is as the index holds it while a file of the topics cannot be read",
    async () => {
      write(topic("topic-create", { title: "gulltopic", scope: "personal" }));
      write(topic("topic-rename", { title: "ternstopic" }), REMOTE_DEVICE);
      const config = fx.config();
      await reindexVault(config);
      chmodSync(shardOf("topics", REMOTE_DEVICE), 0o000);
      try {
        write(topic("topic-goal", { goal: "goalword" }));
        for (const [word, found] of [
          ["gulltopic", 0],
          ["ternstopic", 1],
          ["goalword", 1],
        ] as const) {
          expect([word, await hits(config, word)]).toEqual([word, found]);
        }
      } finally {
        chmodSync(shardOf("topics", REMOTE_DEVICE), 0o644);
      }
      write(topic("topic-goal", { goal: "lastword" }));
      expect([await hits(config, "goalword"), await hits(config, "lastword")]).toEqual([0, 1]);
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "of a topic is found when the undo that brought it back cannot be read",
    async () => {
      write(topic("topic-create", { title: "gulltopic", scope: "personal" }));
      const later = write(topic("topic-rename", { title: "ternstopic" }));
      write(topic("undo", { record: later.id }), REMOTE_DEVICE);
      const config = fx.config();
      await reindexVault(config);
      chmodSync(shardOf("topics", REMOTE_DEVICE), 0o000);
      try {
        expect([await hits(config, "gulltopic"), await hits(config, "ternstopic")]).toEqual([1, 0]);
      } finally {
        chmodSync(shardOf("topics", REMOTE_DEVICE), 0o644);
      }
    },
  );

  test("of a topic does not come back while its file is replaced by a folder", async () => {
    write(topic("topic-create", { title: "gulltopic", scope: "personal" }));
    write(topic("topic-rename", { title: "ternstopic" }), REMOTE_DEVICE);
    const config = fx.config();
    await reindexVault(config);
    const shard = shardOf("topics", REMOTE_DEVICE);
    const bytes = readFileSync(shard);
    rmSync(shard);
    mkdirSync(shard);
    expect(await hits(config, "gulltopic")).toBe(0);
    // The debt stays, and no later search opens the index for writing over it.
    const open = spyOn(Store, "open");
    try {
      expect(await hits(config, "gulltopic")).toBe(0);
      expect(open.mock.calls.filter(([, opts]) => opts?.mode === "write")).toEqual([]);
    } finally {
      open.mockRestore();
    }
    rmSync(shard, { recursive: true });
    writeFileSync(shard, bytes);
    expect([await hits(config, "gulltopic"), await hits(config, "ternstopic")]).toEqual([0, 1]);
  });

  test("of a rule leaves again once the long text that replaced it is back", async () => {
    write(rule({ principle: "oldword", scope: "keepword" }));
    const later = write(rule({ principle: `newword ${"sand ".repeat(5000)}` }));
    const config = fx.config();
    await reindexVault(config);
    const blob = blobPath(join(fx.root, "shared"), later.sum);
    const bytes = readFileSync(blob);
    rmSync(blob);
    write(pin("craneword"));
    // As every reader shows it while the later text is away.
    expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([1, 0]);
    writeFileSync(blob, bytes);
    expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([0, 1]);
    expect(await hits(config, "keepword")).toBe(1);
  });

  test("of a long body that is lost with no other change is not found until it is back", async () => {
    write(rule({ principle: "oldword" }));
    const later = write(rule({ principle: `newword ${"sand ".repeat(5000)}` }));
    const config = fx.config();
    await reindexVault(config);
    expect(await hits(config, "newword")).toBe(1);
    const blob = blobPath(join(fx.root, "shared"), later.sum);
    const bytes = readFileSync(blob);
    rmSync(blob);
    // No record arrived, so the index is not settled again: the earlier text waits for that.
    expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([0, 0]);
    writeFileSync(blob, bytes);
    expect([await hits(config, "oldword"), await hits(config, "newword")]).toEqual([0, 1]);
  });

  /** A valid text, and a later record of the same thing that its readers reject. */
  const REJECTED: ReadonlyArray<readonly [string, Write, Write]> = [
    [
      "a topic's title of two lines",
      topic("topic-create", { title: "keepword", scope: "personal" }),
      topic("topic-rename", { title: "badword\nsecond line" }),
    ],
    [
      "a topic's goal in a record with a bad title",
      topic("topic-create", { title: "Terns", scope: "personal", goal: "keepword" }),
      topic("topic-create", { title: "", scope: "personal", goal: "badword" }),
    ],
    [
      "an item of no known class",
      topic("log-entry", { item: "i1", text: "keepword", class: "routine" }),
      topic("log-entry", { item: "i1", text: "badword", class: "unheard" }),
    ],
    [
      "a page whose fields are no object",
      page("says keepword"),
      { ...page("says badword"), body: { ...page("says badword").body, fields: [] } },
    ],
    [
      "a rule of an unknown author",
      rule({ principle: "keepword" }),
      { kind: "preference-set", body: { ...rule({ principle: "badword" }).body, authority: "x" } },
    ],
    ["a pin that is no text", pin("keepword"), { kind: "pinned-set", body: { content: 7 } }],
  ];
  test.each(REJECTED)("is not told by %s", async (...row) => {
    const [, valid, rejected] = row;
    write(valid);
    const config = fx.config();
    await reindexVault(config);
    write(rejected);
    expect(await hits(config, "keepword")).toBe(1);
    await reindexVault(config);
    expect(await hits(config, "keepword")).toBe(1);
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

describe("whatever was written, in whatever order", () => {
  test.each([1, 2, 3, 4, 5, 6])(
    "seed %i: the index holds the words the readers show and no others, caught up or rebuilt",
    async (seed) => {
      const rng = seededRandom(seed);
      const written: Written[] = [{ record: write(createTopic(wordOf(0))), partition: "shared" }];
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
        // A line sync or a disk left damaged, in the middle of a file.
        if (rng() < 0.1) {
          const stream = pick(rng, ["events", "topics"] as const);
          const shard = shardPath(fx.root, "shared", { stream }, device, "2026-11");
          if (existsSync(shard)) appendFileSync(shard, "this line is no record\n");
        }
        if (rng() < 0.15) await catchUp(config);
      }
      await catchUp(config);
      const live = await indexedTexts(config);
      const { shown, rejected } = wordsOf(written);
      expect(wordsIn([...live.values()])).toEqual([...new Set([...shown, ...rejected])].toSorted());
      for (const word of shown) expect([word, await hits(config, word)]).not.toEqual([word, 0]);
      await reindexVault(config);
      expect(await indexedTexts(config)).toEqual(live);
    },
  );

  test.each([11, 12, 13, 14, 15, 16, 17, 18])(
    "seed %i: a store whose files sync delivers in pieces ends as the whole store does",
    async (seed) => {
      const rng = seededRandom(seed);
      const written: Written[] = [];
      for (let n = 0; n <= 40; n++) {
        const w = n === 0 ? createTopic(wordOf(0)) : randomWrite(rng, n);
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
      const { shown, rejected } = wordsOf(written);
      expect(wordsIn([...live.values()])).toEqual([...new Set([...shown, ...rejected])].toSorted());
      await reindexVault(config);
      expect(await indexedTexts(config)).toEqual(live);
      expect(byId(await indexedRecords(config))).toEqual(records);
    },
  );
});
