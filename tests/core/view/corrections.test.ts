/**
 * Human edits of a view page as records: a line emptied to its list
 * marker retires the rule, text typed over the id comment is kept, an
 * edit that deletes most of a page or cannot be aligned yields no record,
 * an addition counts only with human authority and once, and a byte order
 * mark is dropped whatever the source spelling.
 */
import { describe, expect, test } from "bun:test";

import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import {
  editRecords,
  foldCorrections,
  pageLines,
  reviewedEdits,
  withFixedLinesRestored,
} from "../../../src/core/view/corrections.ts";

const BASE = [
  "<!-- open-second-brain-view store=s page=about-me.md -->",
  "",
  "# About me",
  "",
  "- Rule A.",
  "- Rule B.",
  "- Rule C.",
  "- Rule D.",
];
const KEYS = [
  "#id",
  null,
  "h:title",
  null,
  "pref:pref-a",
  "pref:pref-b",
  "pref:pref-c",
  "pref:pref-d",
];

describe("editRecords", () => {
  test("a rule line cleared down to its list marker retires the rule", () => {
    const edited = [...BASE];
    edited[5] = "- ";
    expect(editRecords("about-me.md", BASE, KEYS, edited).map((r) => r.body)).toEqual([
      { authority: "human", preference: "pref-b", fields: { status: "retired" } },
    ]);
  });

  test("text typed over the id comment is kept as an addition", () => {
    const edited = ["Call the bank on Monday.", ...BASE.slice(1)];
    expect(editRecords("about-me.md", BASE, KEYS, edited).map((r) => r.body)).toEqual([
      { authority: "human", page: "about-me.md", after: null, text: "Call the bank on Monday." },
    ]);
  });
});

describe("reviewedEdits", () => {
  test("a page truncated to its heading yields no record", () => {
    const truncated = BASE.slice(0, 3);
    const out = reviewedEdits("about-me.md", BASE, KEYS, truncated);
    expect(out).toEqual({
      records: [],
      refusal: "mass-deletion",
      detail:
        "an edit was not applied and is kept for o2b view recover: it deletes most of the page's lines; if you meant it, o2b view accept about-me.md shows what it changes and applies it",
    });
  });

  test("one deleted rule is an ordinary edit", () => {
    const edited = BASE.filter((l) => l !== "- Rule C.");
    expect(reviewedEdits("about-me.md", BASE, KEYS, edited).refusal).toBeNull();
  });
});

function record(id: string, authority: string, text: string): StoreRecord {
  return {
    v: 1,
    id,
    hlc: `${id.length}.0`,
    device: "dev-a",
    agent: "t",
    kind: "view-addition",
    body: { authority, page: "about-me.md", after: "pref:pref-a", text },
  } as unknown as StoreRecord;
}

describe("foldCorrections", () => {
  test("an addition counts only with human authority, and the same addition once", () => {
    const folded = foldCorrections([
      record("r1", "human", "- Milk."),
      record("r22", "human", "- Milk."),
      record("r333", "agent", "- Agent line."),
    ]);
    expect(folded.get("about-me.md")?.additions.map((a) => a.text)).toEqual(["- Milk."]);
  });
});

test("pageLines drops a byte order mark", () => {
  expect(pageLines("\uFEFF# A\r\nb\n")).toEqual(["# A", "b"]);
});

describe("a fixed line deleted with an edit of the line below it", () => {
  // A history page section: its fixed heading, then a line the user added.
  const page = "history/2026-w49.md";
  const base = ["# Week 49", "", "## Topics this week", "my old note", "", "- [[a topic]]"];
  const keys = ["h:title", null, "fixed:h:topics", "add:r1", null, "fixed:w:link:t1"];
  // The heading deleted, the user's line reworded in the same place.
  const edited = ["# Week 49", "", "my new note", "", "- [[a topic]]"];

  test("the reworded line is the user's correction, and nothing of theirs is hidden", () => {
    const records = editRecords(page, base, keys, edited);
    expect(records).toEqual([
      {
        stream: "events",
        kind: "view-correction",
        body: { authority: "human", page, key: "add:r1", text: "my new note" },
      },
    ]);
  });

  test("the heading comes back above the reworded line, which stays", () => {
    expect(withFixedLinesRestored(base, keys, edited)).toEqual([
      "# Week 49",
      "",
      "## Topics this week",
      "my new note",
      "",
      "- [[a topic]]",
    ]);
  });

  test("a fixed line reworded is still written back, and nothing is recorded", () => {
    const reworded = ["# Week 49", "", "## My topics", "my old note", "", "- [[a topic]]"];
    expect(editRecords(page, base, keys, reworded)).toEqual([]);
    expect(withFixedLinesRestored(base, keys, reworded)).toEqual(base);
  });
});
