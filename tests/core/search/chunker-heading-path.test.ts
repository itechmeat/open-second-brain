/**
 * Header-anchored chunking: each chunk carries the breadcrumb of the
 * headings in effect at its start ("Top > Section A"), so a mid-document
 * chunk that split off from its section still records its topical
 * anchor. The breadcrumb is metadata - it never appears in the chunk's
 * display content.
 */

import { test, expect } from "bun:test";
import * as fc from "fast-check";

import { chunkMarkdown, replayChunks, sharedHeadings } from "../../../src/core/search/chunker.ts";
import {
  headingBreadcrumb,
  headingSections,
  headingsAt,
  noteSections,
} from "../../../src/core/text/index.ts";

test("chunks carry the ancestor heading breadcrumb", () => {
  const md = [
    "# Top",
    "",
    "Intro paragraph under the top heading.",
    "",
    "## Section A",
    "",
    "Body text that lives under section A and should be anchored.",
    "",
    "## Section B",
    "",
    "Different body under section B.",
  ].join("\n");

  // Small token budget forces each section to split into its own chunk
  // so a body chunk is anchored by its heading rather than swallowing
  // the whole document into one chunk.
  const { chunks } = chunkMarkdown(md, "doc", { maxTokens: 8, minTokens: 1, overlapTokens: 0 });
  expect(chunks.length).toBeGreaterThan(0);
  for (const c of chunks) {
    expect(typeof c.headingPath).toBe("string");
  }
  // The chunk containing Section A body is anchored under Top > Section A.
  const aChunk = chunks.find((c) => c.content.includes("under section A"));
  expect(aChunk).toBeDefined();
  expect(aChunk!.headingPath).toBe("Top > Section A");
  // Section B body is anchored under Top > Section B.
  const bChunk = chunks.find((c) => c.content.includes("under section B"));
  expect(bChunk!.headingPath).toBe("Top > Section B");
});

test("a document with no headings yields an empty breadcrumb", () => {
  const { chunks } = chunkMarkdown("Just a flat paragraph with no headings at all.", "flat");
  expect(chunks.length).toBeGreaterThan(0);
  expect(chunks[0]!.headingPath).toBe("");
});

test("breadcrumb pops to the correct level when heading depth decreases", () => {
  const md = [
    "# Root",
    "",
    "## Child",
    "",
    "### Grandchild",
    "",
    "deep content here",
    "",
    "## Sibling",
    "",
    "sibling content here",
  ].join("\n");
  const { chunks } = chunkMarkdown(md, "doc", { maxTokens: 8, minTokens: 1, overlapTokens: 0 });
  const deep = chunks.find((c) => c.content.includes("deep content"));
  expect(deep!.headingPath).toBe("Root > Child > Grandchild");
  const sibling = chunks.find((c) => c.content.includes("sibling content"));
  // The deeper "Grandchild" must have been popped when "## Sibling" opened.
  expect(sibling!.headingPath).toBe("Root > Sibling");
});

// --- The replay of the headings over stored chunks ---------------------------

const HEADINGS = ["Setup", "Install", "Usage", "Limits", "État des lieux"];

/** A small deterministic generator, so a failing note can be built again from its seed. */
function randomFrom(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
}

/** A note with front matter, repeated headings, both kinds of fence, lists and lines that recur. */
function generatedNote(seed: number): string[] {
  const below = randomFrom(seed);
  const out: string[] = [];
  let word = 0;
  const words = (count: number): string =>
    Array.from({ length: count }, () => `w${word++}`).join(" ");
  if (below(3) === 0) {
    out.push("---", "title: A note", "# a comment of the front matter", "kind: note", "---");
    // A rule right behind it is no repeated line of it.
    if (below(2) === 0) out.push("---", "");
  } else if (below(4) === 0) {
    out.push("---", "an opening line without its end");
  }
  for (let block = 5 + below(25); block > 0; block--) {
    const kind = below(8);
    if (kind < 3) {
      out.push(`${"#".repeat(1 + below(4))} ${HEADINGS[below(HEADINGS.length)]!}`);
      if (below(2) === 0) out.push("");
    } else if (kind === 3) {
      const fence = below(2) === 0 ? "```" : "~~~";
      const other = fence === "```" ? "~~~" : "```";
      out.push(`${fence}sh`, `# ${words(2)}`, "", other, `## ${words(1 + below(9))}`, words(3));
      out.push(below(2) === 0 ? fence : `  ${fence}`, "");
    } else if (kind === 4) {
      out.push(`- ${words(2)}`, `  # ${words(2)}`, `- ${words(1 + below(6))}`, "");
    } else if (kind === 5) {
      out.push("the same line", "the same line", "");
    } else if (kind === 6) {
      out.push("# ", `####### ${words(2)}`, "#no heading", "");
    } else {
      for (let lines = 1 + below(4); lines > 0; lines--) out.push(words(1 + below(9)));
      out.push("");
    }
  }
  if (below(5) === 0) out.push("```", `# ${words(2)}`, words(4));
  return out;
}

/** The path above each line of a note, read line by line over the whole text. */
function pathsByLine(lines: ReadonlyArray<string>): string[] {
  const open: Array<{ level: number; text: string }> = [];
  let start = 0;
  if (lines[0] === "---") start = Math.max(1, lines.indexOf("---", 1) + 1);
  let fence = "";
  return lines.map((line, i) => {
    if (i >= start) {
      const mark = line.trim().slice(0, 3);
      if (fence !== "") {
        if (mark === fence) fence = "";
      } else if (/^(```|~~~)/.test(line)) {
        fence = mark;
      } else {
        const heading = /^(#{1,6})\s+(\S.*)$/.exec(line);
        if (heading !== null) {
          while (open.length > 0 && open[open.length - 1]!.level >= heading[1]!.length) open.pop();
          open.push({ level: heading[1]!.length, text: heading[2]!.trim() });
        }
      }
    }
    return open.map((h) => h.text).join(" > ");
  });
}

test("the replay of the stored chunks equals a reading of the whole note, line by line", () => {
  let repeated = 0;
  let fences = 0;
  for (let seed = 1; seed <= 600; seed++) {
    const note = generatedNote(seed);
    const below = randomFrom(seed + 7919);
    const maxTokens = 24 + below(40);
    const overlapTokens = below(1 + Math.floor(maxTokens / 2));
    const { chunks } = chunkMarkdown(note.join("\n"), "note", {
      maxTokens,
      minTokens: 1 + below(12),
      overlapTokens,
    });
    const replay = replayChunks(chunks, overlapTokens);

    // An opening line without its end is dropped by the chunker.
    const dropped = note[0] === "---" && note.indexOf("---", 1) < 0;
    const paths = pathsByLine(note);
    const expected = note
      .map((text, i) => ({ text, path: paths[i]! }))
      .filter((l, i) => l.text.trim() !== "" && !(dropped && i === 0));
    const actual = replay.lines
      .map((text, i) => ({ text, path: headingBreadcrumb(headingsAt(replay.headings, i)) }))
      .filter((l) => l.text.trim() !== "");
    expect({ seed, lines: actual }).toEqual({ seed, lines: expected });

    // Each chunk stands on its own lines, and at its end the replay gives the stored path.
    expect(replay.chunks.length).toBe(chunks.length);
    for (const [i, place] of replay.chunks.entries()) {
      expect(replay.lines.slice(place.from, place.to).join("\n")).toEndWith(
        chunks[i]!.content.split("\n").slice(1).join("\n"),
      );
      expect(headingBreadcrumb(headingsAt(replay.headings, place.to - 1))).toBe(
        chunks[i]!.headingPath,
      );
      repeated += place.bodyFrom - place.from;
    }
    fences += note.filter((l) => l.startsWith("```")).length;
  }
  // The corpus holds what the comparison is about.
  expect(repeated).toBeGreaterThan(1000);
  expect(fences).toBeGreaterThan(300);
});

test("a chunk that opens in the middle of a cut line or of a fence starts no section there", () => {
  const long = Array.from({ length: 120 }, (_, i) => (i % 10 === 5 ? "#" : `w${i}`)).join(" ");
  const note = ["# Top", "", long, "", "```sh", ...Array(40).fill("# in the fence"), "```", "end"];
  const options = { maxTokens: 20, minTokens: 5, overlapTokens: 5 };
  const { chunks } = chunkMarkdown(note.join("\n"), "note", options);
  expect(chunks.some((c) => c.startLine === 3 && c.endLine === 3)).toBe(true);
  const replay = replayChunks(chunks, options.overlapTokens);
  expect(replay.headings.map((h) => h.text)).toEqual(["Top"]);
  expect(replay.lines.filter((l) => l === "# in the fence")).toHaveLength(40);
});

test("an overlap that was trimmed, or cut under another setting, is still found", () => {
  const note = Array.from({ length: 60 }, (_, i) =>
    i % 7 === 0 ? `## Part ${i}` : `line ${i} of the note with some words`,
  );
  const read = (chunked: number, assumed: number) => {
    const { chunks } = chunkMarkdown(note.join("\n"), "note", {
      maxTokens: 40,
      minTokens: 5,
      overlapTokens: chunked,
    });
    return replayChunks(chunks, assumed).lines;
  };
  expect(read(30, 30)).toEqual(note);
  expect(read(16, 30)).toEqual(note);
  expect(read(30, 8)).toEqual(note);
});

test("the shared headings of a stretch, and the end of a section with its subsections", () => {
  const { chunks } = chunkMarkdown(
    "# Guide\n\nintro\n\n## Setup\n\n### Install\n\na\n\n### Usage\n\nb\n\n## Limits\n\nc\n",
    "guide",
  );
  const replay = replayChunks(chunks);
  const { headings, lines } = replay;
  expect(lines).toHaveLength(9);
  const shared = (from: number, to: number) =>
    sharedHeadings(headings, from, to).map((h) => h.text);
  expect(shared(0, 9)).toEqual(["Guide"]);
  expect(shared(3, 7)).toEqual(["Guide", "Setup"]);
  expect(shared(3, 5)).toEqual(["Guide", "Setup", "Install"]);
  expect(shared(6, 9)).toEqual(["Guide"]);
  const section = (text: string) => {
    const found = headingSections(replay.headings, replay.lines.length).find(
      ({ path }) => path.at(-1)!.text === text,
    )!;
    return lines.slice(found.path.at(-1)!.line, found.to);
  };
  expect(section("Setup")).toEqual(["## Setup", "### Install", "a", "### Usage", "b"]);
  expect(section("Usage")).toEqual(["### Usage", "b"]);
  expect(section("Limits")).toEqual(["## Limits", "c"]);
  expect(section("Guide")).toHaveLength(9);
  expect(replayChunks([])).toEqual({ lines: [], chunks: [], headings: [] });
});

const LIMITS = { maxTokens: 12, minTokens: 1, overlapTokens: 0 };

test("on ordinary pages the sections are those the index gives its hits", async () => {
  const line = fc.oneof(
    fc
      .tuple(fc.integer({ min: 1, max: 4 }), fc.constantFrom("A", "B", "C d", "x/y"))
      .map(([level, name]) => `${"#".repeat(level)} ${name}`),
    fc.constantFrom("some words", "", "- item", "```\n# in code\n```", "~~~\n## in code\n~~~"),
  );
  await fc.assert(
    fc.asyncProperty(fc.array(line, { minLength: 1, maxLength: 25 }), async (blocks) => {
      const text = blocks.join("\n\n");
      const sections = noteSections(text.split("\n"), 1);
      for (const chunk of chunkMarkdown(text, null, LIMITS).chunks) {
        const headings = sections.map((s) => s.path.at(-1)!);
        const path = headingBreadcrumb(headingsAt(headings, chunk.endLine));
        expect(path).toBe(chunk.headingPath);
        const innermost = sections.findLast(
          (s) => s.path.at(-1)!.line <= chunk.endLine && chunk.endLine < s.to,
        );
        expect(innermost === undefined ? "" : headingBreadcrumb(innermost.path)).toBe(path);
      }
    }),
    { numRuns: 300, seed: 20261225 },
  );
});
