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
import { LINEAR_CEILING_MS } from "../../helpers/linear-time.ts";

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
      "> ```\n> [[in]]\n> ```\n[[out]]",
      [["> ```".indexOf("```"), "> ```\n> [[in]]\n> ```".length]],
    ],
    [
      "a fence inside a list item keeps its block masked",
      "- ```\n  [[in]]\n  ```\n[[out]]",
      [["- ```".indexOf("```"), "- ```\n  [[in]]\n  ```".length]],
    ],
  ])("%s", (_name, text, expected) => {
    expect(codeRegions(text)).toEqual(expected);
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
