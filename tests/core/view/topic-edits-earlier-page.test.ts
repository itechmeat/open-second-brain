/**
 * An edit of a topic page that release 2.6.x wrote in other fixed words
 * (`view.language` set to `ru`): the page's saved base holds those words,
 * this release holds none of them. The decorations are read from where
 * the record's own fields stand in the base, so an edit is applied with
 * clean fields; an edit whose text cannot be told apart from them is
 * refused and kept for recovery, never stored with the old words as its
 * text. A status the view does not name is refused on every page.
 */
import { describe, expect, test } from "bun:test";

import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { reviewedEdits } from "../../../src/core/view/corrections.ts";
import { VIEW_STRINGS } from "../../../src/core/view/i18n.ts";
import type { PageLine } from "../../../src/core/view/pages.ts";
import { topicPages } from "../../../src/core/view/topic-pages.ts";
import { rec, seededRandom, seededUlid } from "../store/fixtures/fold-records.ts";
import { as26ru, page26ru } from "./fixtures/topic-page-2-6.ts";

const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);
const ids = seededRandom(7);
const TOPIC = seededUlid(ids, T0);

let clock = T0;
function topicRec(
  kind: string,
  body: Record<string, unknown>,
  authority: "agent" | "human" = "agent",
  agent = "agent-1",
): StoreRecord {
  clock += 60_000;
  return rec({ physical: clock, kind, topic: TOPIC, agent, body: { authority, ...body } });
}

/** A topic with every kind of decorated line; the user's own texts are in Russian. */
function records(): StoreRecord[] {
  clock = T0;
  return [
    topicRec(
      "topic-create",
      {
        title: "Brain store",
        scope: "project:o2b",
        description: "Хранилище вне хранилища",
        goal: "Перенести данные",
      },
      "human",
    ),
    topicRec("milestone", { item: "m1", text: "Ядро хранилища" }),
    topicRec("milestone", { item: "m2", text: "Миграция" }),
    topicRec("milestone-done", { milestone: "m1" }, "human"),
    topicRec("milestone-done", { milestone: "m2" }, "agent", "model"),
    topicRec("decision", { item: "d1", text: "Месячные шарды", serves: ["m1"] }),
    topicRec("log-entry", {
      item: "l1",
      text: "Один файл",
      class: "rejected",
      reason: "смена устройств",
    }),
    topicRec("topic-goal", { goal: "Выпустить всё" }, "agent", "planner"),
  ];
}

/** This release's page of the topic: what the render holds now, by key. */
function current(): ReadonlyArray<PageLine> {
  const pages = topicPages("store", foldTopics(records()), VIEW_STRINGS);
  return pages.find((p) => p.page.endsWith("/topic.md"))!.lines;
}

/** The saved base of the 2.6.x page and its keys, the page as this release renders it, and the 2.6.x line of `key`. */
function earlierPage() {
  const now = current();
  const base = page26ru(now);
  const keys = base.map((l) => l.key);
  const texts = base.map((l) => l.text);
  const currentMap = new Map(now.flatMap((l) => (l.key === null ? [] : [[l.key, l.text]])));
  const lineOf = (suffix: string): number => keys.findIndex((k) => k?.endsWith(suffix) === true);
  return { texts, keys, currentMap, lineOf };
}

/** The base with line `i` replaced by `text`, as the user saved it. */
function edit(texts: ReadonlyArray<string>, i: number, text: string): string[] {
  return texts.map((t, j) => (j === i ? text : t));
}

const bodies = (out: ReturnType<typeof reviewedEdits>) =>
  out.records.map((r) => [r.kind, r.body] as const);

describe("an edit of a topic page 2.6.x wrote in other fixed words", () => {
  test("the fixture is a page in other words: its headings and decorations are not this release's", () => {
    const { texts } = earlierPage();
    expect(texts).toContain("## Журнал");
    expect(texts).toContain(
      "- 2026-11-02, отвергнутый подход: Один файл, потому что смена устройств",
    );
    expect(current().map((l) => l.text)).toContain(
      "- 2026-11-02, rejected approach: Один файл, because смена устройств",
    );
  });

  test("a log line's text and reason are stored clean, the old words left out", () => {
    const { texts, keys, currentMap, lineOf } = earlierPage();
    const i = lineOf(":l:rejected:l1");
    const out = reviewedEdits(
      "topics/x/topic.md",
      texts,
      keys,
      edit(
        texts,
        i,
        "- 2026-11-02, отвергнутый подход: Один файл на машину, потому что смена устройств и сеть",
      ),
      currentMap,
    );
    expect(out.refusal).toBeNull();
    expect(bodies(out)).toEqual([
      [
        "log-entry",
        {
          authority: "human",
          item: "l1",
          text: "Один файл на машину",
          class: "rejected",
          reason: "смена устройств и сеть",
        },
      ],
    ]);
  });

  test("a milestone ticked, a decision and a goal proposal reworded keep no decoration", () => {
    const { texts, keys, currentMap, lineOf } = earlierPage();
    let edited = [...texts];
    const m2 = lineOf(":m:m2");
    edited = edit(edited, m2, edited[m2]!.replace("- [ ]", "- [x]"));
    const d1 = lineOf(":d:d1");
    edited = edit(edited, d1, edited[d1]!.replace("Месячные шарды", "Месячные шарды на машину"));
    const gp = keys.findIndex((k) => k?.includes(":gp:") === true);
    edited = edit(edited, gp, edited[gp]!.replace("Выпустить всё", "Выпустить первую часть"));
    const out = reviewedEdits("topics/x/topic.md", texts, keys, edited, currentMap);
    expect(out.refusal).toBeNull();
    expect(bodies(out)).toEqual([
      ["milestone-done", { authority: "human", milestone: "m2" }],
      ["decision", { authority: "human", item: "d1", text: "Месячные шарды на машину" }],
      ["topic-goal", { authority: "human", goal: "Выпустить первую часть" }],
    ]);
  });

  test("an edit whose text cannot be told apart from the old words is refused and kept, never stored", () => {
    const { texts, keys, currentMap, lineOf } = earlierPage();
    const i = lineOf(":l:rejected:l1");
    // The words between the text and the reason were reworded too.
    const reworded = "- 2026-11-02, отвергнутый подход: Один файл на машину, ибо смена устройств";
    const out = reviewedEdits(
      "topics/x/topic.md",
      texts,
      keys,
      edit(texts, i, reworded),
      currentMap,
    );
    expect(out.records).toEqual([]);
    expect(out.refusal).toBe("refused-line");
    expect(out.detail).toStartWith("an edit was not applied and is kept for o2b view recover: ");
    // A decision's tail of old words deleted: the borders are gone as well.
    const d1 = lineOf(":d:d1");
    const cut = reviewedEdits(
      "topics/x/topic.md",
      texts,
      keys,
      edit(texts, d1, "- Месячные шарды на машину"),
      currentMap,
    );
    expect(cut).toMatchObject({ records: [], refusal: "refused-line" });
  });

  test("a status line in the old words, edited, is refused naming the statuses; unedited, it is left alone", () => {
    const { texts, keys, currentMap, lineOf } = earlierPage();
    const status = lineOf(":status");
    expect(texts[status]).toBe(as26ru("Status: Active"));
    const out = reviewedEdits(
      "topics/x/topic.md",
      texts,
      keys,
      edit(texts, status, "Статус: Готова (решена 2026-12-11)"),
      currentMap,
    );
    expect(out).toMatchObject({ records: [], refusal: "refused-line" });
    expect(out.detail).toContain(
      "Status: followed by one of Active, Waiting, Blocked, On hold, Done, Closed",
    );
    // Another line edited: the status line is no edit and gives no record.
    const d1 = lineOf(":d:d1");
    const other = reviewedEdits(
      "topics/x/topic.md",
      texts,
      keys,
      edit(texts, d1, texts[d1]!.replace("Месячные шарды", "Шарды")),
      currentMap,
    );
    expect(other.refusal).toBeNull();
    expect(other.records.map((r) => r.kind)).toEqual(["decision"]);
  });

  test("a page no longer rendered: its old headings still tell it, and an item edit is refused", () => {
    const { texts, keys, lineOf } = earlierPage();
    const i = lineOf(":l:rejected:l1");
    const out = reviewedEdits(
      "topics/x/topic.md",
      texts,
      keys,
      edit(texts, i, texts[i]!.replace("Один файл", "Один файл на машину")),
      new Map(),
    );
    expect(out).toMatchObject({ records: [], refusal: "refused-line" });
  });

  test("a page this release wrote reads its English decorations as before", () => {
    const now = current();
    const texts = now.map((l) => l.text);
    const keys = now.map((l) => l.key);
    const currentMap = new Map(now.flatMap((l) => (l.key === null ? [] : [[l.key, l.text]])));
    const i = keys.findIndex((k) => k?.endsWith(":l:rejected:l1") === true);
    const out = reviewedEdits(
      "topics/x/topic.md",
      texts,
      keys,
      edit(
        texts,
        i,
        "- 2026-11-02, rejected approach: Один файл на машину, because смена устройств",
      ),
      currentMap,
    );
    const expected: Array<readonly [string, Record<string, unknown>]> = [
      [
        "log-entry",
        {
          authority: "human",
          item: "l1",
          text: "Один файл на машину",
          class: "rejected",
          reason: "смена устройств",
        },
      ],
    ];
    expect(bodies(out)).toEqual(expected);
    // A page no longer rendered, written by this release: its headings are this release's.
    const gone = reviewedEdits(
      "topics/x/topic.md",
      texts,
      keys,
      edit(
        texts,
        i,
        "- 2026-11-02, rejected approach: Один файл на машину, because смена устройств",
      ),
      new Map(),
    );
    expect(bodies(gone)).toEqual(expected);
  });
});
