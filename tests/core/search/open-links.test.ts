/**
 * What a page names outside its private regions: the names the indexer
 * takes of a page, less the ones that stand in a region alone.
 */
import { describe, expect, test } from "bun:test";

import { openSearch } from "../../../src/core/search/index.ts";
import { LINEAR_CEILING_MS } from "../../helpers/linear-time.ts";

const { openNamesOf } = await openSearch().openLinks();

const names = (text: string) => {
  const { wikilinks, markdownLinks, aliases } = openNamesOf(text);
  return {
    wikilinks: [...wikilinks].toSorted(),
    markdownLinks: [...markdownLinks].toSorted(),
    aliases: [...aliases].toSorted(),
  };
};

describe("the names a page shows outside its private regions", () => {
  test("a name that stands in a region alone is not one, one that also stands outside is", () => {
    const page = "[[Alpha]] <private>[[Beta]] [[Alpha]] [c](c.md)</private> [d](d.md)";
    expect(names(page)).toEqual({ wikilinks: ["Alpha"], markdownLinks: ["d.md"], aliases: [] });
  });

  test("a relation counts by its target and not by a word that holds it", () => {
    const page = (related: string, note: string) =>
      `---\nrelated: ${related}\ntitle: ${note}\n---\n\n<private>[[Echo]]</private>\n`;
    expect(names(page("[[Echo]]", "x")).wikilinks).toEqual(["Echo"]);
    expect(names(page("Other", "Echoes of the hall")).wikilinks).toEqual(["Other"]);
  });

  test("an alias counts in the form the index compares, and not from a region", () => {
    const page = "---\naliases:\n  - Two Words\n  - <private>Codename</private>\n---\n\ntext\n";
    expect(names(page).aliases).toContain("two words");
    expect(names(page).aliases.join(" ")).not.toContain("codename");
  });

  test("a region that opens in the front matter and never closes shows nothing behind it", () => {
    expect(names("---\ntitle: x <private>\nrelated: Echo\n---\n[[Echo]]\n").wikilinks).toEqual([]);
  });

  test("line ends of either kind are read alike", () => {
    const page = "---\nrelated: Echo\naliases: [One]\n---\n[[Foxtrot]]\n";
    expect(names(page.replaceAll("\n", "\r\n"))).toEqual(names(page));
  });

  test("a page is read in a time that grows with its length, whatever ends its lines", () => {
    const lines = ["\r", "\u2028", "\u2029"].flatMap((end) => [`${end}[`, `${end}[a]:<`]);
    for (const part of ["[[", "[a](", ...lines]) {
      const page = `[[Alpha]]\n${part.repeat(Math.ceil((256 * 1024) / part.length))}`;
      const started = performance.now();
      expect(names(page).wikilinks).toEqual(["Alpha"]);
      expect(performance.now() - started, JSON.stringify(part)).toBeLessThan(LINEAR_CEILING_MS);
    }
  });

  test("a reference link is read behind any line end", () => {
    for (const end of ["\n", "\r\n", "\r", "\u2028"]) {
      expect(names(`text${end}[a]: note.md${end}[a]`).markdownLinks).toEqual(["note.md"]);
    }
  });

  test("a line end inside code or brackets hides no link", () => {
    for (const end of ["\r", "\u2028", "\u2029"]) {
      const page = `\`a${end}[b\` [[Echo]] \`c\` [[Foxtrot${end}[Hall]] [a](b.md)`;
      expect(names(page)).toEqual({
        wikilinks: ["Echo", `Foxtrot${end}[Hall`],
        markdownLinks: ["b.md"],
        aliases: [],
      });
    }
  });
});
