/**
 * An edit of a topic page an earlier release rendered (its render record
 * carries no `fixed_words` stamp) in other fixed words: release 2.6.x with
 * `view.language` set to `ru`. The page's saved base holds those words,
 * this release holds none of them. The edit is read only from what the
 * store holds about that render: the saved base and the values each item
 * has held. An edit is applied with clean fields, or refused and kept for
 * recovery: never stored with the old words as its text, never split at
 * the borders of a value the item took after the render. A status the
 * view does not name is refused on every page.
 */
import { describe, expect, test } from "bun:test";

import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { reviewedEdits, type PageEditContext } from "../../../src/core/view/corrections.ts";
import { VIEW_STRINGS } from "../../../src/core/view/i18n.ts";
import type { PageLine } from "../../../src/core/view/pages.ts";
import { topicLineVersions } from "../../../src/core/view/topic-edits.ts";
import { topicPages } from "../../../src/core/view/topic-pages.ts";
import { rec, seededRandom, seededUlid } from "../store/fixtures/fold-records.ts";
import { as26ru, page26ru } from "./fixtures/topic-page-2-6.ts";

const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);
const ids = seededRandom(7);
const TOPIC = seededUlid(ids, T0);
const PAGE = "topics/x/topic.md";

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
const RECORDS: ReadonlyArray<StoreRecord> = makeRecords();

/** The records the page was rendered from: one store, the same ids every time. */
const records = (): ReadonlyArray<StoreRecord> => RECORDS;

function makeRecords(): StoreRecord[] {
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
    topicRec("milestone", { item: "m3", text: "Ship tests" }),
    topicRec("milestone-done", { milestone: "m1" }, "human"),
    topicRec("milestone-done", { milestone: "m2" }, "agent", "model"),
    topicRec("milestone-done", { milestone: "m3" }, "agent", "model"),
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

/** The topic page this release renders for `of`. */
function render(of: ReadonlyArray<StoreRecord>): ReadonlyArray<PageLine> {
  const pages = topicPages("store", foldTopics(of), VIEW_STRINGS);
  return pages.find((p) => p.page.endsWith("/topic.md"))!.lines;
}

/**
 * The saved base of the page 2.6.x rendered from `records()` in `ru`, its
 * keys, and the context of an edit read against the store `later` (the
 * records at the time of the edit; by default those of the render).
 */
function earlierPage(later: ReadonlyArray<StoreRecord> = records()) {
  const base = page26ru(render(records()));
  const keys = base.map((l) => l.key);
  const texts = base.map((l) => l.text);
  const context: PageEditContext = {
    earlierRender: true,
    versionsOf: topicLineVersions(later),
  };
  const lineOf = (suffix: string): number => keys.findIndex((k) => k?.endsWith(suffix) === true);
  return { texts, keys, context, lineOf };
}

/** The base with line `i` replaced by `text`, as the user saved it. */
function edit(texts: ReadonlyArray<string>, i: number, text: string): string[] {
  return texts.map((t, j) => (j === i ? text : t));
}

const bodies = (out: ReturnType<typeof reviewedEdits>) =>
  out.records.map((r) => [r.kind, r.body] as const);

describe("an edit of a topic page an earlier release rendered in other fixed words", () => {
  test("the fixture is a page in other words: its headings and decorations are not this release's", () => {
    const { texts } = earlierPage();
    expect(texts).toContain("## Журнал");
    expect(texts).toContain(
      "- 2026-11-02, отвергнутый подход: Один файл, потому что смена устройств",
    );
    expect(render(records()).map((l) => l.text)).toContain(
      "- 2026-11-02, rejected approach: Один файл, because смена устройств",
    );
  });

  test("a log line's text and reason are stored clean, the old words left out", () => {
    const { texts, keys, context, lineOf } = earlierPage();
    const i = lineOf(":l:rejected:l1");
    const out = reviewedEdits(
      PAGE,
      texts,
      keys,
      edit(
        texts,
        i,
        "- 2026-11-02, отвергнутый подход: Один файл на машину, потому что смена устройств и сеть",
      ),
      context,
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
    const { texts, keys, context, lineOf } = earlierPage();
    let edited = [...texts];
    const m2 = lineOf(":m:m2");
    edited = edit(edited, m2, edited[m2]!.replace("- [ ]", "- [x]"));
    const d1 = lineOf(":d:d1");
    edited = edit(edited, d1, edited[d1]!.replace("Месячные шарды", "Месячные шарды на машину"));
    const gp = keys.findIndex((k) => k?.includes(":gp:") === true);
    edited = edit(edited, gp, edited[gp]!.replace("Выпустить всё", "Выпустить первую часть"));
    const out = reviewedEdits(PAGE, texts, keys, edited, context);
    expect(out.refusal).toBeNull();
    expect(bodies(out)).toEqual([
      ["milestone-done", { authority: "human", milestone: "m2" }],
      ["decision", { authority: "human", item: "d1", text: "Месячные шарды на машину" }],
      ["topic-goal", { authority: "human", goal: "Выпустить первую часть" }],
    ]);
  });

  test("an item an agent reworded after the render, to a part of its old text, is refused, never split at the new text", () => {
    const later = [...records(), topicRec("milestone", { item: "m3", text: "tests" })];
    const { texts, keys, context, lineOf } = earlierPage(later);
    const m3 = lineOf(":m:m3");
    expect(texts[m3]).toBe("- [ ] Ship tests (похоже, готово, подтвердите)");
    const out = reviewedEdits(
      PAGE,
      texts,
      keys,
      edit(texts, m3, "- [ ] Ship better tests (похоже, готово, подтвердите)"),
      context,
    );
    expect(out).toMatchObject({ records: [], refusal: "refused-line" });
  });

  test("an item an agent reworded after the render, to text the base does not hold, is read at the saved value's borders", () => {
    const later = [...records(), topicRec("milestone", { item: "m3", text: "Deploy tests" })];
    const { texts, keys, context, lineOf } = earlierPage(later);
    const m3 = lineOf(":m:m3");
    const out = reviewedEdits(
      PAGE,
      texts,
      keys,
      edit(texts, m3, "- [ ] Ship better tests (похоже, готово, подтвердите)"),
      context,
    );
    expect(bodies(out)).toEqual([
      ["milestone", { authority: "human", item: "m3", text: "Ship better tests" }],
    ]);
  });

  test("an edit whose text cannot be told apart from the old words is refused and kept, never stored", () => {
    const { texts, keys, context, lineOf } = earlierPage();
    const i = lineOf(":l:rejected:l1");
    // The words between the text and the reason were reworded too.
    const reworded = "- 2026-11-02, отвергнутый подход: Один файл на машину, ибо смена устройств";
    const out = reviewedEdits(PAGE, texts, keys, edit(texts, i, reworded), context);
    expect(out.records).toEqual([]);
    expect(out.refusal).toBe("refused-line");
    expect(out.detail).toStartWith("an edit was not applied and is kept for o2b view recover: ");
    // A decision's tail of old words deleted: the borders are gone as well.
    const d1 = lineOf(":d:d1");
    const cut = reviewedEdits(
      PAGE,
      texts,
      keys,
      edit(texts, d1, "- Месячные шарды на машину"),
      context,
    );
    expect(cut).toMatchObject({ records: [], refusal: "refused-line" });
  });

  test("an item the store holds no value for is refused", () => {
    const { texts, keys, lineOf } = earlierPage();
    const i = lineOf(":l:rejected:l1");
    const out = reviewedEdits(
      PAGE,
      texts,
      keys,
      edit(texts, i, texts[i]!.replace("Один файл", "Один файл на машину")),
      { earlierRender: true, versionsOf: () => [] },
    );
    expect(out).toMatchObject({ records: [], refusal: "refused-line" });
  });

  test("headings the owner set to this release's words do not make an earlier render a page of this release", () => {
    const { texts, keys, context, lineOf } = earlierPage();
    const english = render(records());
    // Every heading reads as this release writes it, as a correction would make it.
    const headed = texts.map((t, j) => (t.startsWith("## ") ? english[j]!.text : t));
    const m2 = lineOf(":m:m2");
    const out = reviewedEdits(
      PAGE,
      headed,
      keys,
      edit(headed, m2, headed[m2]!.replace("Миграция", "Миграция данных")),
      context,
    );
    expect(bodies(out)).toEqual([
      ["milestone", { authority: "human", item: "m2", text: "Миграция данных" }],
    ]);
  });

  test("a status line in the old words, edited, is refused naming the statuses; unedited, it is left alone", () => {
    const { texts, keys, context, lineOf } = earlierPage();
    const status = lineOf(":status");
    expect(texts[status]).toBe(as26ru("Status: Active"));
    const out = reviewedEdits(
      PAGE,
      texts,
      keys,
      edit(texts, status, "Статус: Готова (решена 2026-12-11)"),
      context,
    );
    expect(out).toMatchObject({ records: [], refusal: "refused-line" });
    expect(out.detail).toContain(
      "Status: followed by one of Active, Waiting, Blocked, On hold, Done, Closed",
    );
    // Another line edited: the status line is no edit and gives no record.
    const d1 = lineOf(":d:d1");
    const other = reviewedEdits(
      PAGE,
      texts,
      keys,
      edit(texts, d1, texts[d1]!.replace("Месячные шарды", "Шарды")),
      context,
    );
    expect(other.refusal).toBeNull();
    expect(other.records.map((r) => r.kind)).toEqual(["decision"]);
  });
});

describe("an edit of a topic page this release rendered", () => {
  test("its English decorations are read as before, whatever its headings say", () => {
    const now = render(records());
    const keys = now.map((l) => l.key);
    // The owner gave the headings words of their own.
    const texts = now.map((l) =>
      l.text.startsWith("## ") ? `## ${l.text.slice(3)} (mine)` : l.text,
    );
    const i = keys.findIndex((k) => k?.endsWith(":l:rejected:l1") === true);
    const out = reviewedEdits(
      PAGE,
      texts,
      keys,
      edit(
        texts,
        i,
        "- 2026-11-02, rejected approach: Один файл на машину, because смена устройств",
      ),
    );
    expect(bodies(out)).toEqual([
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
    ]);
  });
});
