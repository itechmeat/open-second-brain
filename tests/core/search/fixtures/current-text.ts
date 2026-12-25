/**
 * Test helper: brain records written at random, what the readers of the
 * brain show of them, and the texts a search index holds. One word names
 * each write, so a text found names the record it came from.
 */
import { openSearch, type ResolvedSearchConfig } from "../../../../src/core/search/index.ts";
import { appendRecord } from "../../../../src/core/store/appender.ts";
import { foldPinned } from "../../../../src/core/store/fold-pinned.ts";
import { foldPreferences } from "../../../../src/core/store/fold-preferences.ts";
import { foldLaneEntries } from "../../../../src/core/store/lane-records.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import type { StorePartition, StoreRecord } from "../../../../src/core/store-engine/index.ts";
import { openTopics } from "../../../../src/core/topics/index.ts";
import { pick, seededRandom, seededUlid } from "../../store/fixtures/fold-records.ts";
import { LOCAL_DEVICE, type StoreIndexFixture } from "./brain-store-index.ts";

const { Store } = await openSearch().store();
const { foldTopics } = await openTopics().fold();

export const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);
/** The one topic every topic record here is of. */
export const TOPIC = seededUlid(seededRandom(5), T0);

export interface Write {
  readonly kind: string;
  readonly body: Record<string, unknown>;
  readonly partition?: StorePartition;
}

/** A record with the partition it was written to. */
export interface Written {
  readonly record: StoreRecord;
  readonly partition: StorePartition;
}

export type Writer = (w: Write, device?: string, at?: number) => StoreRecord;

const EVENT_KIND_RE = /^(?:lane|pinned|preference|signal|view)(?:-|$)/;

/** The stream a record of `kind` is written to. */
export const streamOf = (kind: string): "events" | "topics" =>
  EVENT_KIND_RE.test(kind) ? "events" : "topics";

/** Append to the store of `fx`, a second later each time unless a time is given. */
export function storeWriter(fx: StoreIndexFixture): Writer {
  const handles = new Map<string, StoreHandle>();
  let clock = 0;
  return (w, device = LOCAL_DEVICE, at = T0 + (clock += 1000)) => {
    const handle = handles.get(device) ?? fx.open(device);
    handles.set(device, handle);
    const stream = streamOf(w.kind);
    return appendRecord(
      handle,
      {
        partition: w.partition ?? "shared",
        stream,
        kind: w.kind,
        agent: "t",
        ...(stream === "topics" ? { topic: TOPIC } : {}),
        body: { authority: "agent", ...w.body },
      },
      { now: () => at },
    ).record;
  };
}

export const wordOf = (n: number): string => `word${n}x`;
const WORD_RE = /word\d+x/g;

/** Every word named anywhere in `value`, once each and sorted. */
export function wordsIn(value: unknown): string[] {
  return [...new Set(JSON.stringify(value).match(WORD_RE) ?? [])].toSorted();
}

/** The first record of every random history: the topic itself. */
export const createTopic = (word: string): Write => ({
  kind: "topic-create",
  body: { title: word, scope: "personal" },
});

/** A write at random, about one in six of a form its readers reject. */
export function randomWrite(rng: () => number, n: number): Write {
  const word = wordOf(n);
  const authority = pick(rng, ["agent", "agent", "human"]);
  const partition: StorePartition = rng() < 0.2 ? "private" : "shared";
  const entry = pick(rng, ["a", "b"]);
  const item = pick(rng, ["i1", "i2"]);
  const lane = "sources";
  const preference = `pref-${entry}`;
  const w = (kind: string, body: Record<string, unknown>): Write => ({
    kind,
    partition,
    body: { authority, ...body },
  });
  if (rng() < 1 / 6) {
    return pick<Write>(rng, [
      w("lane-entry", { lane, entry, fields: "none", text: word }),
      w("lane-entry-remove", { lane, entry, authority: "nobody" }),
      w("pinned-set", { content: [word] }),
      w("preference-set", { preference, fields: { principle: word }, authority: "nobody" }),
      w("topic-rename", { title: `${word}\nand a second line` }),
      w("topic-rename", { title: word, description: 7 }),
      w("decision", { item, text: word, serves: "none" }),
      w("decision", { item, removed: true, authority: "nobody" }),
    ]);
  }
  return pick<Write>(rng, [
    w("lane-entry", { lane, entry, fields: { title: word }, text: word }),
    w("lane-entry", { lane, entry, fields: {}, text: word }),
    w("lane-entry-remove", { lane, entry }),
    w("pinned-set", { content: word }),
    w("pinned-clear", {}),
    w("preference-set", { preference, fields: { principle: word } }),
    w("preference-set", { preference, fields: { scope: word } }),
    w("preference-set", { preference, fields: { status: "retired", retired_at: "2026-11-02" } }),
    w("preference-remove", { preference }),
    w("topic-rename", { title: word }),
    w("decision", { item, text: word }),
    w("decision", { item, removed: true }),
  ]);
}

/**
 * What a search has to find of `written`: `shown`, the words the readers of
 * the brain show, and `rejected`, those of records their readers reject,
 * which replace nothing and are left as they are.
 */
export function wordsOf(written: ReadonlyArray<Written>): {
  readonly shown: string[];
  readonly rejected: string[];
} {
  const records = written.map((w) => w.record);
  const pins = written.filter((w) => w.record.kind.startsWith("pinned-"));
  const pinOf = (partition: StorePartition) =>
    foldPinned(pins.filter((w) => w.partition === partition).map((w) => w.record));
  const lanes = foldLaneEntries(records);
  const rules = foldPreferences(records);
  const topics = foldTopics(records);
  const shown = [
    [...lanes.entries.values()].map((e) => e.value),
    // A pin of this machine only goes before the shared one.
    pinOf(pinOf("private").winner !== null ? "private" : "shared").content,
    [...rules.preferences.values()].map((p) => (p.exists ? p.fields : null)),
    [...topics.topics.values()].map((t) => [t.title, t.items.map((i) => i.text)]),
  ];
  const rejected = new Set(
    [lanes, rules, topics, foldPinned(pins.map((w) => w.record))].flatMap((fold) =>
      fold.rejected.map((r) => r.id),
    ),
  );
  return {
    shown: wordsIn(shown),
    rejected: wordsIn(records.filter((r) => rejected.has(r.id)).map((r) => r.body)),
  };
}

/** Path and text of every store record the index can answer with. */
export async function indexedTexts(config: ResolvedSearchConfig): Promise<Map<string, string>> {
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
