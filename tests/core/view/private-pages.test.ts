/**
 * Private text reaches no page of the view and no shared shard. Each kind
 * of source the pages are built from carries one marked word. The same
 * record without its private mark puts the word on a page, so a source no
 * page reads cannot pass here for one that is held back.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { parseHlc } from "../../../src/core/store-engine/index.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { heldEditsDir } from "./fixtures/held-edits.ts";
import { answerRec, projectRec, raiseRec, ref } from "../pulse/fixtures/records.ts";
import { BOARD_T0, DAY_MS, makeBoardBed, type BoardBed } from "./fixtures/board-family.ts";
import { seedLaneEntry, seedLogEvent, seedPreference, seedTopicRecord } from "./fixtures/seed.ts";

const WORD = "tamarisk";
const AT = BOARD_T0 - DAY_MS;

let bed: BoardBed | undefined;
afterEach(() => {
  bed?.cleanup();
  bed = undefined;
});

/** The files under `dir` that hold the word, relative to it. */
function holding(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((rel) => statSync(join(dir, rel)).isFile())
    .filter((rel) => rel.includes(WORD) || readFileSync(join(dir, rel), "utf8").includes(WORD))
    .map((rel) => rel.replaceAll("\\", "/"))
    .toSorted();
}

/** Board records as a syncer delivers them into the board's stream. */
function putBoard(b: BoardBed, records: ReadonlyArray<StoreRecord>): void {
  for (const record of records) {
    const month = new Date(parseHlc(record.hlc)!.physical).toISOString().slice(0, 7);
    const dir = join(partitionDir(b.a.root, "shared"), "pulse", record.device);
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, `${month}.jsonl`), `${JSON.stringify(record)}\n`);
  }
}

/** A question the owner answered on the board. */
function answered(b: BoardBed, summary: string, answer: string): void {
  const project = ref(AT);
  const item = ref(AT + 1000);
  putBoard(b, [
    projectRec({ at: AT, key: "alpha", id: project, letters: "al" }),
    raiseRec({ at: AT + 1000, item, project_id: project, n: 1, summary }),
    answerRec({ at: AT + 2000, item, text: answer }),
  ]);
}

/** `text` with its word plain, or inside a private region. */
const marked = (hidden: boolean): string =>
  hidden ? `Call <private>${WORD}</private> on Friday` : `Call ${WORD} on Friday`;

const reserved = (hidden: boolean, fields: Record<string, unknown>): Record<string, unknown> =>
  hidden ? { ...fields, visibility: "private" } : fields;

/** An edit of a page as another machine's record delivers it. */
function putEdit(b: BoardBed, kind: string, body: Record<string, unknown>): void {
  appendRecord(
    b.a,
    {
      partition: "shared",
      stream: "events",
      kind,
      agent: "seed",
      body: { authority: "human", ...body },
    },
    { now: () => AT + 1000 },
  );
}

/** Every source of a page, by how it hides its word. */
const SOURCES: ReadonlyArray<readonly [string, (b: BoardBed, hidden: boolean) => void]> = [
  [
    "a rule with a region",
    (b, hidden) =>
      seedPreference(b.a, AT, "pref-a", { principle: marked(hidden), status: "confirmed" }),
  ],
  [
    "a note event with a region",
    (b, hidden) => seedLogEvent(b.a, AT, "note", { text: marked(hidden) }),
  ],
  [
    "a decision event with a region in its choice",
    (b, hidden) =>
      seedLogEvent(b.a, AT, "decision-record", { title: "Whom to call", chosen: marked(hidden) }),
  ],
  [
    "a decision event with a region in its title",
    (b, hidden) =>
      seedLogEvent(b.a, AT, "decision-record", { title: marked(hidden), chosen: "Yes" }),
  ],
  [
    "a report with a region in its text",
    (b, hidden) =>
      seedLaneEntry(b.a, AT, "reports", "plan", { title: "Plan" }, `# Plan\n\n${marked(hidden)}\n`),
  ],
  [
    "a report with a region in its title",
    (b, hidden) =>
      seedLaneEntry(b.a, AT, "reports", "plan", { title: marked(hidden) }, "# Plan\n\nText.\n"),
  ],
  [
    "a report whose fields reserve it",
    (b, hidden) =>
      seedLaneEntry(b.a, AT, "reports", "plan", reserved(hidden, { title: "Plan" }), WORD),
  ],
  [
    "a source with a region in its text",
    (b, hidden) =>
      seedLaneEntry(b.a, AT, "sources", "paper", { source_path: "paper.pdf" }, marked(hidden)),
  ],
  [
    "a source whose fields reserve it",
    (b, hidden) =>
      seedLaneEntry(b.a, AT, "sources", "paper", reserved(hidden, { source_path: "p.pdf" }), WORD),
  ],
  [
    "a topic item with a region",
    (b, hidden) => {
      const topic = b.topic("Garden", "project:alpha");
      seedTopicRecord(b.a, b.tick(), "decision", topic, { text: marked(hidden) });
    },
  ],
  [
    "a topic item in the private partition",
    (b, hidden) => {
      const topic = b.topic("Garden", "project:alpha");
      b.milestone(topic, "m1", `Plant the ${WORD}`, hidden ? "private" : "shared");
    },
  ],
  [
    "a topic in the private partition",
    (b, hidden) =>
      void b.topic(`Plant the ${WORD}`, "project:alpha", hidden ? "private" : "shared"),
  ],
  [
    "a line added to a page, with a region",
    (b, hidden) =>
      putEdit(b, "view-addition", { page: "rules.md", after: null, text: marked(hidden) }),
  ],
  [
    "a line reworded, with a region",
    (b, hidden) => {
      seedPreference(b.a, AT, "pref-call", { principle: "Call on Friday", status: "confirmed" });
      putEdit(b, "view-correction", {
        page: "about-me.md",
        key: "pref:pref-call",
        text: `- ${marked(hidden)}`,
      });
    },
  ],
  [
    "a board question with a region",
    (b, hidden) => answered(b, marked(hidden), "Yes, in the morning"),
  ],
  [
    "a board answer with a region",
    (b, hidden) => answered(b, "Whom do we call first?", marked(hidden)),
  ],
];

function rendered(put: (b: BoardBed, hidden: boolean) => void, hidden: boolean): BoardBed {
  const b = (bed = makeBoardBed("o2b-view-private-"));
  put(b, hidden);
  for (let i = 0; i < 2; i++) expect(b.pass().status).toBe("rendered");
  return b;
}

describe("a marked word of each source", () => {
  test.each(SOURCES.map(([name, put]) => [name, put] as const))("%s", (_name, put) => {
    const open = rendered(put, false);
    expect(holding(open.view())).not.toEqual([]);
    open.cleanup();
    bed = undefined;
    const b = rendered(put, true);
    expect(b.files()).toContain("rules.md");
    // The board refuses such a text when it is written, and its own page shows
    // whatever its stream holds; every other page is the view's to keep clean.
    expect(holding(b.view()).filter((rel) => rel !== "pulse.md")).toEqual([]);
  });
});

describe("a private edit of a page", () => {
  const edit = (b: BoardBed): string => {
    seedPreference(b.a, AT, "pref-a", { principle: "Call the doctor.", status: "confirmed" });
    b.pass();
    b.pass();
    const path = join(b.view(), "about-me.md");
    const text = readFileSync(path, "utf8");
    expect(text).toContain("- Call the doctor.");
    const edited = text.replace("- Call the doctor.", `- Call <private>${WORD}</private>.`);
    writeFileSync(path, edited);
    return edited;
  };

  test("saved while the page is replaced, is put back where the private partition is not held", () => {
    const b = (bed = makeBoardBed("o2b-view-private-", ["dev-a"], { sharedOnly: true }));
    const edited = edit(b);
    const path = join(b.view(), "about-me.md");
    writeFileSync(path, edited.replace(`<private>${WORD}</private>`, "the doctor"));
    seedPreference(b.a, AT + 1, "pref-b", { principle: "Water the garden.", status: "confirmed" });
    const report = b.pass({
      hooks: {
        beforeCapture: (page) => {
          if (page === path) writeFileSync(path, edited);
        },
      },
    });
    expect(
      report.status === "rendered" && report.pages.find((p) => p.page === "about-me.md"),
    ).toMatchObject({ status: "refused", ingested: 0 });
    expect(readFileSync(path, "utf8")).toBe(edited);
    expect(holding(b.a.root)).toEqual([]);
    expect(holding(b.view())).toEqual(["about-me.md"]);
  });

  test("replaced by a newer save before it is back, is kept on this device alone and named once", () => {
    const b = (bed = makeBoardBed("o2b-view-private-", ["dev-a"], { sharedOnly: true }));
    const hidden = edit(b);
    const path = join(b.view(), "about-me.md");
    writeFileSync(path, hidden.replace(`<private>${WORD}</private>`, "the doctor"));
    const newer = hidden.replace(`<private>${WORD}</private>`, "the dentist");
    seedPreference(b.a, AT + 1, "pref-b", { principle: "Water the garden.", status: "confirmed" });
    let saves = 0;
    const report = b.pass({
      hooks: {
        beforeCapture: (page) => {
          if (page !== path) return;
          saves += 1;
          if (saves === 1) writeFileSync(path, hidden);
          if (saves === 2) writeFileSync(path, newer);
        },
      },
    });
    const [held] = readdirSync(heldEditsDir(b.a));
    const file = join(heldEditsDir(b.a), held!);
    expect(readFileSync(file, "utf8")).toBe(hidden);
    if (process.platform !== "win32") expect(statSync(file).mode & 0o077).toBe(0);
    expect(report.status === "rendered" && report.notice).toContain(file);
    expect(readFileSync(path, "utf8")).toBe(newer);
    expect(holding(b.view())).toEqual([]);
    expect(holding(b.a.root)).toEqual([]);

    // The page goes on: the newer save is read, nothing is refused and nothing is said again.
    for (let i = 0; i < 2; i++) {
      const later = b.pass();
      expect(later).toMatchObject({ status: "rendered" });
      expect(later).not.toHaveProperty("notice");
      expect(
        later.status === "rendered" && later.pages.filter((p) => p.status === "refused"),
      ).toEqual([]);
    }
    expect(readFileSync(path, "utf8")).toContain("- Call the dentist.");
    expect(readFileSync(path, "utf8")).toContain("- Water the garden.");
    expect(readFileSync(file, "utf8")).toBe(hidden);
  });

  test("goes to the private partition, and no shared file and no page holds the word", () => {
    const b = (bed = makeBoardBed("o2b-view-private-"));
    edit(b);
    b.pass();
    expect(holding(join(b.a.root, "private"))).not.toEqual([]);
    expect(holding(join(b.a.root, "shared"))).toEqual([]);
    expect(holding(b.view())).toEqual([]);
  });

  test("is refused where the private partition is not held: the page keeps it and no file of the store does", () => {
    const b = (bed = makeBoardBed("o2b-view-private-", ["dev-a"], { sharedOnly: true }));
    const edited = edit(b);
    const report = b.pass();
    expect(
      report.status === "rendered" && report.pages.find((p) => p.page === "about-me.md"),
    ).toMatchObject({ status: "refused", ingested: 0 });
    expect(readFileSync(join(b.view(), "about-me.md"), "utf8")).toBe(edited);
    expect(holding(b.a.root)).toEqual([]);
    expect(existsSync(join(b.a.root, "private"))).toBe(false);
  });
});
