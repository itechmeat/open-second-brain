/**
 * `cardSnippet` truncates a layer-1 card snippet on CODE POINTS, not
 * UTF-16 units. A raw `.slice(0, 240)` can cut an astral character (emoji,
 * rare ideographs) mid-surrogate-pair, shipping a lone surrogate that renders as
 * U+FFFD to the MCP `cards` disclosure surface. These fixtures place an
 * astral character exactly on the boundary and assert it survives whole.
 */

import { describe, expect, test } from "bun:test";

import {
  cardSnippet,
  hitDates,
  hitHeadingPath,
  readStoredNote,
  sectionsOfHit,
  type HitDatesInput,
} from "../../../src/core/search/cards.ts";

const CARD_SNIPPET_CHARS = 240;
const REPLACEMENT_CHAR = "�";

describe("cardSnippet", () => {
  test("does not split a surrogate pair straddling the char boundary", () => {
    // 239 ASCII chars, then an emoji whose two UTF-16 units are at index
    // 239 and 240 — a raw UTF-16 slice(0, 240) would keep only the high
    // surrogate. The emoji is followed by more text so truncation fires.
    const content = "a".repeat(CARD_SNIPPET_CHARS - 1) + "😀" + "b".repeat(50);
    const snippet = cardSnippet(content);

    expect(snippet.endsWith("...")).toBe(true);
    expect(snippet).not.toContain(REPLACEMENT_CHAR);
    // The whole emoji is retained (both code units present, none dangling).
    expect(snippet).toContain("😀");
    // Round-tripping through the code-point iterator is lossless — no lone
    // surrogate survived (a lone surrogate re-encodes to U+FFFD).
    expect([...snippet].every((cp) => cp !== REPLACEMENT_CHAR)).toBe(true);
    // Kept 240 code points of body + the "..." marker.
    expect([...snippet].length).toBe(CARD_SNIPPET_CHARS + 3);
  });

  test("returns short content unchanged (no marker, whitespace collapsed)", () => {
    expect(cardSnippet("  hello   world  ")).toBe("hello world");
    expect(cardSnippet("plain 😀 emoji")).toBe("plain 😀 emoji");
  });

  test("measures the cap in code points, not UTF-16 units", () => {
    // 240 emoji = 480 UTF-16 units but exactly 240 code points, so it is at
    // the cap and must pass through untruncated.
    const content = "😀".repeat(CARD_SNIPPET_CHARS);
    const snippet = cardSnippet(content);
    expect(snippet.endsWith("...")).toBe(false);
    expect([...snippet].length).toBe(CARD_SNIPPET_CHARS);
    expect(snippet).not.toContain(REPLACEMENT_CHAR);
  });
});

/** A note as the index holds it: the text of its chunks, cut with an overlap of `overlap` tokens. */
function stored(chunks: ReadonlyArray<string>, overlap = 0, page?: string | null) {
  let line = 1;
  const rows = chunks.map((content) => {
    const startLine = line;
    line += content.split("\n").length;
    return { content, startLine, endLine: line - 1 };
  });
  return readStoredNote(rows, overlap, page);
}

describe("the section of a hit", () => {
  const install =
    "### Install\nRun the installer once.\n```sh\n# not a heading\nfetch the package\n```";
  const guide = [
    "# Guide\n## Setup",
    install,
    "### Usage\nOpen the window.",
    "## Limits\nNothing.",
  ];

  test("is the one the first word of the query stands in, not the last of the chunk", () => {
    const note = stored([guide.join("\n")]);
    const path = (query: string) => hitHeadingPath(note, 0, query);
    expect(path("installer")).toBe("Guide > Setup > Install");
    expect(path("window")).toBe("Guide > Setup > Usage");
    expect(path("nothing")).toBe("Guide > Limits");
    // The line in the fence is no part of a path.
    expect(path("package")).toBe("Guide > Setup > Install");
    // A word of the heading itself stands in the section it opens.
    expect(path("usage")).toBe("Guide > Setup > Usage");
  });

  test("is what all text of the chunk shares when no word of the query is in it", () => {
    expect(hitHeadingPath(stored([guide.join("\n")]), 0, "elsewhere")).toBe("Guide");
    const note = stored([guide[0]!, `${guide[1]}\n${guide[2]}`, guide[3]!]);
    const paths = [0, 1, 2].map((i) => hitHeadingPath(note, i, "elsewhere"));
    expect(paths).toEqual(["Guide", "Guide > Setup", "Guide > Limits"]);
    expect(hitHeadingPath(stored(["Before.\n# One\na\n# Two\nb"]), 0, "elsewhere")).toBe("");
  });

  test("a match in the part a chunk repeats has the section it first stood in", () => {
    const note = stored(["# One\nfirst\nrepeated words", "repeated words\n# Two\nlast"], 2);
    expect(hitHeadingPath(note, 1, "repeated")).toBe("One");
    expect(hitHeadingPath(note, 1, "last")).toBe("Two");
  });

  test("a path over 240 characters loses its front, and still names its section", () => {
    const deep = stored([`# ${"a".repeat(150)}\n## ${"b".repeat(100)}\n### Fin 😀\nword`]);
    const path = hitHeadingPath(deep, 0, "word");
    expect([...path]).toHaveLength(CARD_SNIPPET_CHARS);
    expect(path).toStartWith("...a");
    expect(path).toEndWith(" > Fin 😀");
    expect(sectionsOfHit(deep, 0, path)).toEqual([{ from: 2, to: 4 }]);
    const atLimit = (letters: number) =>
      hitHeadingPath(stored([`# ${"a".repeat(letters)}\n## b\nword`]), 0, "word");
    expect(atLimit(236)).toBe(`${"a".repeat(236)} > b`);
    expect(atLimit(237)).toBe(`...${"a".repeat(233)} > b`);
  });

  test("of two sections with one path, those that touch the chunk are meant", () => {
    const note = stored(["# Log\n## Notes\nfirst", "first\n# Log\n## Notes\nsecond"], 1);
    const text = (chunk: number, section = "Log > Notes") =>
      sectionsOfHit(note, chunk, section).map((s) => note.replay.lines.slice(s.from, s.to));
    expect(text(0)).toEqual([["## Notes", "first"]]);
    // The second chunk repeats a line of the first section, where a match may stand.
    expect(text(1)).toEqual([
      ["## Notes", "first"],
      ["## Notes", "second"],
    ]);
    expect(text(1, "Notes")).toEqual([]);
    expect(text(1, "")).toEqual([]);
  });

  test("two sections with one path in the chunk are both meant, one inside another once", () => {
    const note = stored(["# Log\n## Notes\nfirst\n## Notes\nsecond"]);
    expect(hitHeadingPath(note, 0, "second")).toBe("Log > Notes");
    expect(sectionsOfHit(note, 0, "Log > Notes")).toEqual([
      { from: 1, to: 3 },
      { from: 3, to: 5 },
    ]);
    // Cut to their length, the path of a section and that of its subsection are equal.
    const same = `${"a > ".repeat(80)}a`;
    const deep = stored([`# ${same}\n## a\nword`]);
    expect(sectionsOfHit(deep, 0, hitHeadingPath(deep, 0, "word"))).toEqual([{ from: 0, to: 3 }]);
  });

  test("a heading inside a private region is no part of a path and names no section", () => {
    const text =
      "# Open\n<private>\n## Hidden plan\nhush\n</private>\n### Below\nword\n" +
      "## Talk with <private>someone</private>\nmore";
    const own = stored([text]);
    const other = stored([text], 0, text);
    expect(other.hidden.size).toBe(2);
    expect(other.holdsPrivate).toBe(true);
    expect(hitHeadingPath(own, 0, "word")).toBe("Open > Hidden plan > Below");
    expect(hitHeadingPath(other, 0, "word")).toBe("Open > Below");
    expect(hitHeadingPath(other, 0, "more")).toBe("Open");
    expect(sectionsOfHit(own, 0, "Open > Hidden plan")).toHaveLength(1);
    expect(sectionsOfHit(other, 0, "Open > Hidden plan")).toEqual([]);
    expect(sectionsOfHit(other, 0, "Open > Below")).toHaveLength(1);
    // The region is open at the end of one chunk, and without its end it runs on.
    expect(stored(["# A\n<private>\nx", "## B\ny", "## C\nz"], 0, "").hidden.size).toBe(2);
  });

  test("a region put around a heading since the last run counts, and a page nobody can read hides all", () => {
    const hidden = (page: string | null) =>
      [...stored(["# Open\n## Plan\nword\n## Rest\nmore"], 0, page).hidden].map((h) => h.text);
    expect(hidden("# Open\n\n## Plan\n")).toEqual([]);
    expect(hidden("# Open\n<private>\n## Plan\r\n\nword\n</private>\n## Rest\n")).toEqual(["Plan"]);
    expect(hidden("# Open\n\n## <private>Plan</private>\n\nword\n")).toEqual(["Plan"]);
    expect(hidden(null)).toEqual(["Open", "Plan", "Rest"]);
    // One of two equal headings was private already; now the other one is as well.
    const twice = "<private>\n## Plan\n</private>\n## Plan\nword";
    const left = (page: string) => stored([twice], 0, page).hidden.size;
    expect(left(twice)).toBe(1);
    expect(left("<private>\n## Plan\n## Plan\nword\n</private>")).toBe(2);
  });

  // Well under a second. A reading in square time would run past the limit of the test.
  test("the time grows with the length of a note, not with its square", () => {
    const oneLine = "<private>x</private> ".repeat(80_000);
    expect(stored([oneLine], 0, oneLine).holdsPrivate).toBe(true);
    const alternating = "## A\n<private>x</private>\n".repeat(80_000);
    expect(stored([alternating], 0, alternating).hidden.size).toBe(0);
    const headings = stored(["## A\nword\n".repeat(160_000)]);
    expect(sectionsOfHit(headings, 0, "elsewhere")).toEqual([]);
    expect(sectionsOfHit(headings, 0, "A")).toHaveLength(160_000);
    expect(hitHeadingPath(headings, 0, "elsewhere")).toBe("");
  }, 15_000);
});

describe("the dates of a hit", () => {
  const MARCH_15 = Date.UTC(2026, 2, 15);
  const DAY = 24 * 60 * 60 * 1000;
  const FILE_TIME = Date.UTC(2026, 4, 6, 7, 8, 9) / 1000;
  const dates = (given: Partial<HitDatesInput>) =>
    hitDates({
      path: "notes/a.md",
      mtime: FILE_TIME,
      authoredAt: null,
      anchor: null,
      frontmatter: {},
      withoutBodyDate: false,
      nowMs: Date.UTC(2026, 5, 1),
      ...given,
    });
  const span = (startMs: number | null, endMs: number | null, source: "validity" | "body") =>
    ({ startMs, endMs, source }) as const;
  const inText = span(MARCH_15, MARCH_15 + DAY - 1, "body");

  test("a note that states nothing is filed by the time of its file, and its author's time is unknown", () => {
    expect(dates({})).toEqual({
      filed: "2026-05-06T07:08:09Z",
      filed_source: "file_time",
      authored: "unknown",
    });
    // Stated, it is given with its own source and changes no other date.
    expect(dates({ authoredAt: MARCH_15 / 1000 })).toEqual({
      filed: "2026-05-06T07:08:09Z",
      filed_source: "file_time",
      authored: "2026-03-15T00:00:00Z",
      authored_source: "authored_at",
    });
  });

  test("created_at is the filed date and never content, and the date beside it is", () => {
    const anchor = { startMs: 1, endMs: 1, source: "created_at" } as const;
    const created_at = "2026-04-02T10:00:00+02:00";
    expect(dates({ anchor, frontmatter: { created_at, date: "2026-03-15" } })).toEqual({
      filed: "2026-04-02T08:00:00Z",
      filed_source: "created_at",
      authored: "unknown",
      content: "2026-03-15",
      content_source: "date",
    });
    expect(dates({ anchor, frontmatter: { created_at: "2026-04-02" } })).toEqual({
      filed: "2026-04-02",
      filed_source: "created_at",
      authored: "unknown",
    });
  });

  test("a created_at that cannot be read is no date", () => {
    expect(dates({ frontmatter: { created_at: "last spring" } }).filed_source).toBe("file_time");
  });

  test("the declared validity goes before the date, and the date before the text", () => {
    const frontmatter = { date: "2026-03-20" };
    const content = (anchor: HitDatesInput["anchor"], rest: Partial<HitDatesInput> = {}) => {
      const { content: date, content_source: source } = dates({ anchor, ...rest });
      return [date, source];
    };
    const validity = span(MARCH_15, null, "validity");
    expect(content(validity, { frontmatter })).toEqual(["2026-03-15/..", "validity"]);
    expect(content(inText, { frontmatter })).toEqual(["2026-03-20", "date"]);
    expect(content(inText)).toEqual(["2026-03-15", "body"]);
    // A date only the text states may stand in a private region alone.
    const withoutBodyDate = true;
    expect(content(inText, { withoutBodyDate })).toEqual([undefined, undefined]);
    expect(content(inText, { withoutBodyDate, frontmatter })).toEqual(["2026-03-20", "date"]);
    expect(content(validity, { withoutBodyDate })).toEqual(["2026-03-15/..", "validity"]);
  });

  test("an interval keeps its open side and its times", () => {
    const content = (startMs: number | null, endMs: number | null) =>
      dates({ anchor: span(startMs, endMs, "validity") }).content;
    expect(content(null, MARCH_15 + DAY - 1)).toBe("../2026-03-15");
    expect(content(MARCH_15 + 1000, MARCH_15 + 3 * DAY - 1)).toBe(
      "2026-03-15T00:00:01Z/2026-03-17",
    );
  });

  test("a stored authoring instant is given, one after the reading clock is not", () => {
    const stated = dates({ authoredAt: MARCH_15 / 1000 });
    expect([stated.authored, stated.authored_source]).toEqual([
      "2026-03-15T00:00:00Z",
      "authored_at",
    ]);
    const later = dates({ authoredAt: Date.UTC(2999, 0, 1) / 1000 });
    expect([later.authored, later.authored_source]).toEqual(["unknown", undefined]);
  });

  test("a store record has no file: it is filed by its own clock", () => {
    const { filed, filed_source } = dates({ path: ".brain-store/events/01ABC" });
    expect([filed, filed_source]).toEqual(["2026-05-06T07:08:09Z", "record_time"]);
  });
});
