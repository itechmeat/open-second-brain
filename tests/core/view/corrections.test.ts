/**
 * Human edits of a view page as records: a line emptied to its list
 * marker retires the rule, text typed over the id comment is kept, an
 * edit that deletes most of a page or cannot be aligned yields no record,
 * an addition counts only with human authority and once, and a byte order
 * mark is dropped whatever the source spelling.
 */
import { describe, expect, test } from "bun:test";

import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import {
  additionTopics,
  foldCorrections,
  pageLines,
  withEarlierPages,
  withFixedLinesRestored,
  withinTopics,
} from "../../../src/core/view/corrections.ts";
import * as viewCorrections from "../../../src/core/view/corrections.ts";
import { VIEW_TOPICS } from "../../helpers/view-ports.ts";

// The functions of the view with the operations of the topics as production fills them.
function editRecords(
  page: string,
  base: ReadonlyArray<string>,
  keys: ReadonlyArray<string | null>,
  edited: ReadonlyArray<string>,
): ReturnType<typeof viewCorrections.editRecords> {
  return viewCorrections.editRecords(page, base, keys, edited, VIEW_TOPICS);
}

function reviewedEdits(
  page: string,
  base: ReadonlyArray<string>,
  keys: ReadonlyArray<string | null>,
  edited: ReadonlyArray<string>,
  options?: Parameters<typeof viewCorrections.reviewedEdits>[5],
): ReturnType<typeof viewCorrections.reviewedEdits> {
  return viewCorrections.reviewedEdits(page, base, keys, edited, VIEW_TOPICS, options);
}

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
        "an edit was not applied and is kept for o2b view recover: it deletes most of the page's lines; if you meant it, o2b view accept about-me.md --as-owner shows what it changes and applies it",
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

  test("a fixed heading reworded and the user's line below it deleted: the line is deleted", () => {
    // Two base lines, one edited line: the edited line is the heading
    // reworded (a heading of the same level), so it stands in the fixed
    // heading's place and the user's line is the one deleted.
    const headingReworded = ["# Week 49", "", "## My topics", "", "- [[a topic]]"];
    expect(editRecords(page, base, keys, headingReworded)).toEqual([
      {
        stream: "events",
        kind: "view-correction",
        body: { authority: "human", page, key: "add:r1", hidden: true },
      },
    ]);
    expect(withFixedLinesRestored(base, keys, headingReworded)).toEqual([
      "# Week 49",
      "",
      "## Topics this week",
      "",
      "- [[a topic]]",
    ]);
  });

  test("a user's own heading kept while the fixed heading is deleted stays the user's", () => {
    const own = ["# Week 49", "", "## Topics this week", "## My own heading", "", "- [[a topic]]"];
    const ownKeys = ["h:title", null, "fixed:h:topics", "add:r1", null, "fixed:w:link:t1"];
    const edited2 = ["# Week 49", "", "## My own heading", "", "- [[a topic]]"];
    expect(editRecords(page, own, ownKeys, edited2)).toEqual([]);
    expect(withFixedLinesRestored(own, ownKeys, edited2)).toEqual(own);
  });

  test("a fixed line reworded is still written back, and nothing is recorded", () => {
    const reworded = ["# Week 49", "", "## My topics", "my old note", "", "- [[a topic]]"];
    expect(editRecords(page, base, keys, reworded)).toEqual([]);
    expect(withFixedLinesRestored(base, keys, reworded)).toEqual(base);
  });
});

describe("the same line added on one path by two topics", () => {
  const P = "topics/a-topic.md";
  const Q = "topics/b-topic-2.md";
  function stored(
    id: string,
    hlc: string,
    kind: string,
    body: Record<string, unknown>,
  ): StoreRecord {
    return { v: 1, id, hlc, device: "dev-a", agent: "t", kind, body } as unknown as StoreRecord;
  }
  // Topic B held path P and the user added a line at its top; topic A then
  // took P (B moved to Q), and the user added the same text at A's top.
  const records = [
    stored("r1", "1.0", "view-render", { page: P, topic: "topic-b" }),
    stored("r2", "2.0", "view-addition", {
      authority: "human",
      page: P,
      after: null,
      text: "- Same.",
    }),
    stored("r3", "3.0", "view-render", { page: P, topic: "topic-a" }),
    stored("r4", "4.0", "view-addition", {
      authority: "human",
      page: P,
      after: null,
      text: "- Same.",
    }),
  ];

  test("each topic's page keeps its own copy", () => {
    const owners = additionTopics(records);
    const carried = withinTopics(
      withEarlierPages(foldCorrections(records, owners), new Map([[Q, [P]]]), owners),
      new Map([
        [P, "topic-a"],
        [Q, "topic-b"],
      ]),
      owners,
    );
    expect(carried.get(P)?.additions.map((a) => a.id)).toEqual(["r4"]);
    expect(carried.get(Q)?.additions.map((a) => a.id)).toEqual(["r2"]);
  });

  test("the same line added twice for one topic is still one addition", () => {
    const again = [
      ...records,
      stored("r5", "5.0", "view-addition", {
        authority: "human",
        page: P,
        after: null,
        text: "- Same.",
      }),
    ];
    const owners = additionTopics(again);
    expect(
      foldCorrections(again, owners)
        .get(P)
        ?.additions.map((a) => a.id),
    ).toEqual(["r2", "r4"]);
  });
});

describe("a topic page that returns to a path it had before", () => {
  const P = "topics/b-topic.md";
  const Q = "topics/b-topic-2.md";
  function stored(id: string, hlc: string, body: Record<string, unknown>): StoreRecord {
    return {
      v: 1,
      id,
      hlc,
      device: "dev-a",
      agent: "t",
      kind: "view-correction",
      body: { authority: "human", key: "t:topic-b:item:1", ...body },
    } as unknown as StoreRecord;
  }

  test("a newer correction made on the other path wins over an older one on the live path", () => {
    // Topic B stood at P and the user reworded a line there; B moved to Q
    // and the user hid the same line there; B is back at P.
    const records = [
      stored("r1", "1.0", { page: P, text: "- Reworded." }),
      stored("r2", "2.0", { page: Q, hidden: true }),
    ];
    const carried = withEarlierPages(foldCorrections(records), new Map([[P, [Q]]]));
    expect(carried.get(P)?.overrides.get("t:topic-b:item:1")).toBeNull();
  });

  test("a newer correction on the live path still wins over an older one carried", () => {
    const records = [
      stored("r1", "1.0", { page: Q, hidden: true }),
      stored("r2", "2.0", { page: P, text: "- Reworded." }),
    ];
    const carried = withEarlierPages(foldCorrections(records), new Map([[P, [Q]]]));
    expect(carried.get(P)?.overrides.get("t:topic-b:item:1")).toBe("- Reworded.");
  });

  test("a stronger authority wins whatever its path and age", () => {
    const records = [
      stored("r1", "1.0", { page: Q, text: "- Mine.", authority: "human" }),
      stored("r2", "2.0", { page: P, text: "- An agent's.", authority: "agent" }),
    ];
    const carried = withEarlierPages(foldCorrections(records), new Map([[P, [Q]]]));
    expect(carried.get(P)?.overrides.get("t:topic-b:item:1")).toBe("- Mine.");
  });
});
