/**
 * The code regions every link and mention reader masks out
 * (`codeRegions` / `maskCodeRegions` in src/core/brain/wikilink.ts).
 *
 * A fence opens on a line of its own, after supported quote and list
 * containers, and closes inside them; a mid-line run of tildes is literal
 * text, while a backtick run of any length is an inline code span.
 */

import { describe, expect, test } from "bun:test";

import { codeRegions, maskCodeRegions } from "../../../src/core/brain/wikilink.ts";
import { openLinkGraph } from "../../../src/core/brain/link-graph/index.ts";
import { extractWikilinks } from "../../../src/core/vault.ts";
import { LINEAR_CEILING_MS, expectLinear } from "../../helpers/linear-time.ts";

const { normalizeWikilinks } = await openLinkGraph().links();

/** Runs of `ch` of strictly decreasing length from `longest` down to 3, one per line. */
function decreasingRuns(ch: string, longest: number): string {
  const runs: string[] = [];
  for (let len = longest; len >= 3; len--) runs.push(ch.repeat(len));
  return runs.join("\nx\n");
}

/** About 4 MiB: the largest run length whose decreasing series fits. */
const DECREASING_LONGEST = 2_896;

describe("codeRegions", () => {
  test.each([
    [
      "a longer closer ends the fence",
      "```\n[[in]]\n`````\n[[out]]",
      [[0, "```\n[[in]]\n`````".length]],
    ],
    [
      "a shorter run inside a longer fence stays masked",
      "````\n```\n[[in]]\n````\n[[out]]",
      [[0, "````\n```\n[[in]]\n````".length]],
    ],
    [
      "a tilde fence closes on a longer tilde run",
      "~~~~\n[[a]]\n~~~\n[[b]]\n~~~~\n[[out]]",
      [[0, "~~~~\n[[a]]\n~~~\n[[b]]\n~~~~".length]],
    ],
    ["an unclosed fence is not a region", "~~~\n[[kept]]", []],
    ["no mark of an unclosed run opens an inline span", "```x`[[out]]", []],
    [
      "a double-backtick span closes on a double run",
      "``a `b` [[in]]``[[out]]",
      [[0, "``a `b` [[in]]``".length]],
    ],
    ["strikethrough is not a fence", "~~strike~~ [[out]]", []],
    [
      "mid-line tildes are literal text",
      "Use ~~~ as a separator.\n![[photo.png]]\nEnd ~~~ here.",
      [],
    ],
    [
      "a mid-line backtick triple is an inline span",
      "a ```code``` [[out]]",
      [["a ```code```".indexOf("```"), "a ```code```".length]],
    ],
    [
      "a fence inside a blockquote keeps its block masked",
      "> ~~~\n> [[in]]\n> ~~~\n[[out]]",
      [["> ~~~".indexOf("~~~"), "> ~~~\n> [[in]]\n> ~~~".length]],
    ],
    [
      "a fence inside a list item keeps its block masked",
      "- ~~~\n  [[in]]\n  ~~~\n[[out]]",
      [["- ~~~".indexOf("~~~"), "- ~~~\n  [[in]]\n  ~~~".length]],
    ],
    [
      "nested quote and list containers keep their fence masked",
      "> - ~~~\n>   [[in]]\n>   ~~~\n[[out]]",
      [["> - ~~~".indexOf("~~~"), "> - ~~~\n>   [[in]]\n>   ~~~".length]],
    ],
    [
      "a CRLF fence keeps its offsets",
      "~~~\r\n[[in]]\r\n~~~\r\n[[out]]",
      [[0, "~~~\r\n[[in]]\r\n~~~".length]],
    ],
    [
      "tab-indented container lines keep their fence masked",
      "- ~~~\n\t[[in]]\n\t~~~\n[[out]]",
      [[2, "- ~~~\n\t[[in]]\n\t~~~".length]],
    ],
    [
      "a tab after a list marker opens a fence",
      "-\t~~~\n\t[[in]]\n\t~~~\n[[out]]",
      [[2, "-\t~~~\n\t[[in]]\n\t~~~".length]],
    ],
    [
      "a trailing tab on a closing fence still closes it",
      "~~~\n[[in]]\n~~~\t\n[[out]]",
      [[0, "~~~\n[[in]]\n~~~".length]],
    ],
  ])("%s", (_name, text, expected) => {
    expect(codeRegions(text)).toEqual(expected as Array<[number, number]>);
  });

  test("a fence that leaves its blockquote is not a region", () => {
    const text = "> ~~~\n> [[in]]\n\n> ~~~\n> [[out]]\n> ~~~";
    const start = text.indexOf("~~~", text.indexOf("[[in]]"));
    const end = text.lastIndexOf("~~~") + "~~~".length;
    const regions: Array<[number, number]> = [[start, end]];
    expect(codeRegions(text)).toEqual(regions);
    expect(extractWikilinks(text)).toEqual(["in"]);
  });

  test("a fence continued inside a nested list item keeps its block masked", () => {
    const text = "- a\n  - b\n\n    ~~~\n    [[in]]\n    ~~~\n[[out]]";
    const start = text.indexOf("~~~");
    const end = text.lastIndexOf("~~~") + "~~~".length;
    const regions: Array<[number, number]> = [[start, end]];
    expect(codeRegions(text)).toEqual(regions);
    expect(extractWikilinks(text)).toEqual(["out"]);
  });

  test("inline spans between fences keep their order and offsets", () => {
    const text = "a `x` b\n~~~\n[[in]]\n~~~\nc `y` d\n";
    const x = text.indexOf("`x`");
    const fenceStart = text.indexOf("~~~");
    const fenceEnd = text.indexOf("~~~", fenceStart + 3) + 3;
    const y = text.indexOf("`y`");
    const regions: Array<[number, number]> = [
      [x, x + 3],
      [fenceStart, fenceEnd],
      [y, y + 3],
    ];
    expect(codeRegions(text)).toEqual(regions);
  });

  test("an unclosed backtick run leaves the links after it unmasked", () => {
    const text = "Intro ```\nsee [[Alpha]]\nthen `x`";
    const single = text.indexOf("`x`");
    expect(codeRegions(text)).toEqual([[single, single + 3]]);
    expect(extractWikilinks(text)).toEqual(["Alpha"]);
  });

  test("tildes on a line do not hide a media embed from link readers", () => {
    const text = "Use ~~~ as a separator.\n![[photo.png]]\nEnd ~~~ here.";
    expect(maskCodeRegions(text, (region) => " ".repeat(region.length))).toBe(text);
  });

  test("stays linear on a long list container run with blank lines", () => {
    expectLinear(
      (size) => `${"- ".repeat(size)}~~~\n${"\n".repeat(size)}`,
      (text) => {
        codeRegions(text);
      },
      500,
      { ceilingMs: LINEAR_CEILING_MS },
    );
  });

  test.each([
    ["tilde", "~"],
    ["backtick", "`"],
  ])("stays linear on unclosed %s runs of decreasing length", (_name, ch) => {
    const content = `${decreasingRuns(ch, DECREASING_LONGEST)}\n[[after]]`;
    let started = performance.now();
    const links = extractWikilinks(content);
    expect(performance.now() - started).toBeLessThan(LINEAR_CEILING_MS);
    expect(links).toEqual(["after"]);

    started = performance.now();
    normalizeWikilinks(content, "full", ["after.md"]);
    expect(performance.now() - started).toBeLessThan(LINEAR_CEILING_MS);
  });
});
