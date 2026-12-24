/**
 * An edit of a page an earlier version rendered (its render record
 * carries no `fixed_words` stamp), such as a topic page release 2.6.x
 * rendered in another language: its words may be another language's,
 * so no line of it is read. The whole edit is kept for
 * `o2b view recover`, nothing reaches the store, and the render report
 * says so in one line. An edit of a page this release rendered is read
 * by this release's English words, a status the view does not name
 * refused.
 */
import { describe, expect, test } from "bun:test";

import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { VIEW_STRINGS } from "../../../src/core/view/i18n.ts";
import type { PageLine } from "../../../src/core/view/pages.ts";
import { rec, seededRandom, seededUlid } from "../store/fixtures/fold-records.ts";
import { page26 } from "./fixtures/topic-page-2-6.ts";
import * as viewCorrections from "../../../src/core/view/corrections.ts";
import * as viewTopicPageFile from "../../../src/core/view/topic-pages.ts";
import { VIEW_TOPICS } from "../../helpers/view-ports.ts";

// The functions of the view with the operations of the topics as production fills them.
function reviewedEdits(
  page: string,
  base: ReadonlyArray<string>,
  keys: ReadonlyArray<string | null>,
  edited: ReadonlyArray<string>,
  options?: Parameters<typeof viewCorrections.reviewedEdits>[5],
): ReturnType<typeof viewCorrections.reviewedEdits> {
  return viewCorrections.reviewedEdits(page, base, keys, edited, VIEW_TOPICS, options);
}

function topicPages(
  storeId: string,
  fold: Parameters<typeof viewTopicPageFile.topicPages>[1],
  strings: Parameters<typeof viewTopicPageFile.topicPages>[2],
  options?: Parameters<typeof viewTopicPageFile.topicPages>[4],
): ReturnType<typeof viewTopicPageFile.topicPages> {
  return viewTopicPageFile.topicPages(storeId, fold, strings, VIEW_TOPICS, options);
}

const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);
const ids = seededRandom(7);
const TOPIC = seededUlid(ids, T0);
const PAGE = "topics/x/topic.md";
const PARKED =
  "an edit made on a page an earlier version rendered was kept for recovery and not applied; " +
  `o2b view recover ${PAGE} shows it`;

let clock = T0;
function topicRec(
  kind: string,
  body: Record<string, unknown>,
  authority: "agent" | "human" = "agent",
): StoreRecord {
  clock += 60_000;
  return rec({ physical: clock, kind, topic: TOPIC, body: { authority, ...body } });
}

/** A topic with decorated lines; the user's own texts are plain English, whatever words decorate them. */
const RECORDS: ReadonlyArray<StoreRecord> = [
  topicRec("topic-create", { title: "Brain store", scope: "project:o2b" }, "human"),
  topicRec("milestone", { item: "m1", text: "Migration" }),
  topicRec("log-entry", {
    item: "l1",
    text: "One file",
    class: "rejected",
    reason: "devices churn",
  }),
];

/** The topic page this release renders. */
function english(): ReadonlyArray<PageLine> {
  const pages = topicPages("store", foldTopics(RECORDS), VIEW_STRINGS);
  return pages.find((p) => p.topic !== undefined && !p.page.endsWith("-archive.md"))!.lines;
}

/** The page's lines and keys: as this release renders it, or as 2.6.x wrote it in another language. */
function page(lines: ReadonlyArray<PageLine>) {
  const texts = lines.map((l) => l.text);
  const keys = lines.map((l) => l.key);
  const lineOf = (suffix: string): number => keys.findIndex((k) => k?.endsWith(suffix) === true);
  return { texts, keys, lineOf };
}

/** The lines with line `i` replaced by `text`, as the user saved them. */
function edit(texts: ReadonlyArray<string>, i: number, text: string): string[] {
  return texts.map((t, j) => (j === i ? text : t));
}

describe("an edit of a page an earlier version rendered", () => {
  test("in other words: kept whole for recovery, nothing for the store, one report line", () => {
    const { texts, keys, lineOf } = page(page26(english()));
    const i = lineOf(":l:rejected:l1");
    expect(texts[i]).toBe("- 2026-11-02, approche rejetée: One file, parce que devices churn");
    const out = reviewedEdits(
      PAGE,
      texts,
      keys,
      edit(texts, i, texts[i]!.replace("One file", "One file per device")),
      { earlierVersion: true },
    );
    expect(out).toEqual({ records: [], refusal: "earlier-version", detail: PARKED });
  });

  test("in other words, a status line edited: kept the same way", () => {
    const { texts, keys, lineOf } = page(page26(english()));
    const status = lineOf(":status");
    const out = reviewedEdits(PAGE, texts, keys, edit(texts, status, "Status: Done"), {
      earlierVersion: true,
    });
    expect(out).toEqual({ records: [], refusal: "earlier-version", detail: PARKED });
  });

  test("in English words: kept the same way, since nothing proves its words", () => {
    const { texts, keys, lineOf } = page(english());
    const m1 = lineOf(":m:m1");
    const out = reviewedEdits(PAGE, texts, keys, edit(texts, m1, "- [ ] Data migration"), {
      earlierVersion: true,
    });
    expect(out).toEqual({ records: [], refusal: "earlier-version", detail: PARKED });
  });
});

describe("an edit of a page this release rendered", () => {
  test("is read by this release's English words", () => {
    const { texts, keys, lineOf } = page(english());
    const i = lineOf(":l:rejected:l1");
    const out = reviewedEdits(
      PAGE,
      texts,
      keys,
      edit(texts, i, "- 2026-11-02, rejected approach: One file per device, because devices churn"),
    );
    expect(out.refusal).toBeNull();
    expect(out.records.map((r) => [r.kind, r.body])).toEqual([
      [
        "log-entry",
        {
          authority: "human",
          item: "l1",
          text: "One file per device",
          class: "rejected",
          reason: "devices churn",
        },
      ],
    ]);
  });

  test("a status the view does not name is refused, naming the statuses", () => {
    const { texts, keys, lineOf } = page(english());
    const out = reviewedEdits(PAGE, texts, keys, edit(texts, lineOf(":status"), "Status: someday"));
    expect(out).toMatchObject({ records: [], refusal: "refused-line" });
    expect(out.detail).toContain(
      "Status: followed by one of Active, Waiting, Blocked, On hold, Done, Closed",
    );
  });
});
