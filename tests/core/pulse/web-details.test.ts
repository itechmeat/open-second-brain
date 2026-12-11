/**
 * The details of an item on the pulse web page (change pulse-notices,
 * design D6 "The details of an item as blocks"; spec `pulse-web` "The
 * details of an item are drawn as paragraphs and lists"): the page's own
 * script, run against the fakes of `fixtures/web-dom.ts`, draws the blocks
 * of `pulseDetailsBlocks` with real elements and every text as text, and
 * the function it carries is the module's on one table of cases.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";

import {
  pulseDetailsBlocks,
  type PulseDetailsBlock,
} from "../../../src/core/pulse/details-blocks.ts";
import { PULSE_WEB_SHELL_PATH } from "../../../src/core/pulse/web-page.ts";
import { DETAILS_CASES, OWNER_SHAPE, generatedDetails } from "./fixtures/details-cases.ts";
import { oneProject, webItem } from "./fixtures/web-boards.ts";
import {
  FakeElement,
  FakeText,
  elementsOf,
  runShell,
  scriptOf,
  textsOf,
  type Browser,
} from "./fixtures/web-dom.ts";

const html = (): string => readFileSync(PULSE_WEB_SHELL_PATH, "utf8");

async function open(board: unknown): Promise<Browser> {
  const browser = runShell(html(), { board });
  await browser.flush();
  browser.sources.at(-1)?.fakeOpen();
  return browser;
}

const classed = (root: FakeElement, name: string): FakeElement[] =>
  elementsOf(root).filter((e) => (e.fakeAttributes.get("class") ?? "").split(" ").includes(name));

const board = (b: Browser): FakeElement => {
  const el = b.document.fakeById.get("board");
  if (el === undefined) throw new Error("no #board");
  return el;
};

/** The details element of the page's one item with details. */
const detailsOf = (b: Browser): FakeElement | undefined => classed(board(b), "details")[0];

/** The children of `el`, its elements only. */
const kids = (el: FakeElement): FakeElement[] =>
  el.fakeNodes.filter((c): c is FakeElement => c instanceof FakeElement);

/** One line's node: the text itself, or a span of its own when the paragraph has several. */
function lineNodeOf(child: FakeText | FakeElement): string {
  if (child instanceof FakeText) return child.data;
  expect(child.tagName).toBe("span");
  expect(child.fakeAttributes.get("dir")).toBe("auto");
  expect(child.fakeNodes).toHaveLength(1);
  expect(child.fakeNodes[0]).toBeInstanceOf(FakeText);
  return (child.fakeNodes[0] as FakeText).data;
}

/** The lines of a paragraph: a line and a line break, one after the other. */
function paragraphLines(p: FakeElement): string[] {
  const lines: string[] = [];
  p.fakeNodes.forEach((child, i) => {
    if (i % 2 === 0) lines.push(lineNodeOf(child as FakeText | FakeElement));
    else if (!(child instanceof FakeElement) || child.tagName !== "br") {
      throw new Error("two lines are separated by a line break element");
    }
  });
  return lines;
}

/** The lines behind one node: one text node per line, a line break between two. */
function plainLines(text: FakeElement): string[] {
  const lines: string[] = [];
  text.fakeNodes.forEach((child, i) => {
    if (i % 2 === 0) {
      if (!(child instanceof FakeText)) throw new Error("a line is one text node");
      lines.push(child.data);
    } else if (!(child instanceof FakeElement) || child.tagName !== "br") {
      throw new Error("two lines are separated by a line break element");
    }
  });
  return lines;
}

/** The lines of a list item: its text behind one node, after its number when it has one. */
function itemLines(li: FakeElement): string[] {
  const rest = li.fakeNodes.filter(
    (c) => !(c instanceof FakeElement && c.fakeAttributes.get("class") === "num"),
  );
  expect(rest).toHaveLength(1);
  expect(rest[0]).toBeInstanceOf(FakeElement);
  expect((rest[0] as FakeElement).tagName).toBe("span");
  return plainLines(rest[0] as FakeElement);
}

/** The number span of an ordered item: the author's number as text, with a full stop after it as the Markdown page writes it. */
function numberIn(li: FakeElement): string {
  const [num] = kids(li);
  expect(num?.tagName).toBe("span");
  expect(num?.fakeAttributes.get("class")).toBe("num");
  expect(num?.textContent).toMatch(/^\d{1,3}\.$/u);
  return num!.textContent.slice(0, -1);
}

/** What the page drew, read back as blocks: the tags, the numbers and the lines. */
function drawn(details: FakeElement | undefined): unknown[] {
  if (details === undefined) return [];
  return kids(details).map((el) => {
    if (el.tagName === "p") return { kind: "paragraph", lines: paragraphLines(el) };
    if (el.tagName === "ol") {
      return {
        kind: "ordered",
        items: kids(el).map((li) => ({
          tag: li.tagName,
          number: Number(numberIn(li)),
          lines: itemLines(li),
        })),
      };
    }
    if (el.tagName === "ul") {
      return {
        kind: "unordered",
        items: kids(el).map((li) => ({ tag: li.tagName, lines: itemLines(li) })),
      };
    }
    throw new Error(`an element the details may not hold: ${el.tagName}`);
  });
}

/** The blocks of the module in the form `drawn` reads back. */
const expectedDrawing = (blocks: ReadonlyArray<PulseDetailsBlock>): unknown[] =>
  blocks.map((block) => {
    if (block.kind === "paragraph") return { kind: "paragraph", lines: [...block.lines] };
    if (block.kind === "ordered") {
      return {
        kind: "ordered",
        items: block.items.map((item) => ({
          tag: "li",
          number: item.number,
          lines: [...item.lines],
        })),
      };
    }
    return {
      kind: "unordered",
      items: block.items.map((item) => ({ tag: "li", lines: [...item.lines] })),
    };
  });

const openWith = (details: string): Promise<Browser> =>
  open(oneProject([webItem({ id: "i1", token: "o2b1", details })]));

describe("the details of an open item are drawn as blocks", () => {
  test("a paragraph of several lines wraps each line, a paragraph of one does not", async () => {
    const b = await openWith("The first line\nthe second line\n\nAnother paragraph");
    const details = detailsOf(b)!;
    expect(details.tagName).toBe("div");
    expect(kids(details).map((el) => el.tagName)).toEqual(["p", "p"]);
    const [first, second] = kids(details) as [FakeElement, FakeElement];
    expect(first.fakeNodes.map((c) => (c instanceof FakeText ? c.data : c.tagName))).toEqual([
      "span",
      "br",
      "span",
    ]);
    expect((first.fakeNodes[0] as FakeElement).textContent).toBe("The first line");
    expect((first.fakeNodes[2] as FakeElement).textContent).toBe("the second line");
    // A paragraph of one line keeps its text alone.
    expect(second.fakeNodes.map((c) => (c instanceof FakeText ? c.data : c.tagName))).toEqual([
      "Another paragraph",
    ]);
    for (const el of kids(details)) expect(el.fakeAttributes.get("dir")).toBe("auto");
    // Each line of the paragraph of several isolates its direction.
    for (const line of [first.fakeNodes[0], first.fakeNodes[2]] as FakeElement[]) {
      expect(line.fakeAttributes.get("dir")).toBe("auto");
    }
  });

  test("a list numbered 3, 7 and 120 shows exactly those numbers as text", async () => {
    const b = await openWith("3. third\n7. seventh\n   and more of it\n120. the last");
    const [list] = kids(detailsOf(b)!);
    expect(list?.tagName).toBe("ol");
    // The numbers are no list markers any more: the list names its own role.
    expect(list?.fakeAttributes.get("role")).toBe("list");
    expect(list?.fakeAttributes.has("dir")).toBe(false);
    expect(
      kids(list!).map((li) => [
        li.tagName,
        li.fakeAttributes.has("value"),
        li.fakeAttributes.get("dir"),
        numberIn(li),
      ]),
    ).toEqual([
      ["li", false, "auto", "3"],
      ["li", false, "auto", "7"],
      ["li", false, "auto", "120"],
    ]);
    expect(itemLines(kids(list!)[1]!)).toEqual(["seventh", "and more of it"]);
    // The number stands as text before the item's text, so a screen reader reads it.
    expect(textsOf(list!).map((t) => t.text)).toEqual([
      "3.",
      "third",
      "7.",
      "seventh",
      "and more of it",
      "120.",
      "the last",
    ]);
  });

  test("an unordered list is a ul whose items hold the text without the marker", async () => {
    const b = await openWith("- a dash\n* a star\n• a bullet");
    const [list] = kids(detailsOf(b)!);
    expect(list?.tagName).toBe("ul");
    expect(list?.fakeAttributes.has("dir")).toBe(false);
    expect(
      kids(list!).map((li) => [li.tagName, li.fakeAttributes.get("dir"), li.textContent]),
    ).toEqual([
      ["li", "auto", "a dash"],
      ["li", "auto", "a star"],
      ["li", "auto", "a bullet"],
    ]);
  });

  test("the owner's text shape is an intro and a numbered list of seven options", async () => {
    const b = await openWith(OWNER_SHAPE);
    const [intro, list] = kids(detailsOf(b)!);
    expect(intro?.tagName).toBe("p");
    expect(intro?.textContent).toBe("Welche Form soll der Bericht bekommen:");
    expect(list?.tagName).toBe("ol");
    expect(kids(list!).map((li) => numberIn(li))).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(kids(list!)[1]?.textContent).toBe("2.auf eine Seite kürzen");
    expect(kids(list!)[6]?.textContent).toBe(
      "7.ganz streichen. Schreiben Sie die Nummer, dann mache ich weiter.",
    );
  });

  test("an ordered block of one item is a paragraph with its text as written", async () => {
    for (const text of ["1. 5 May 2026", "01. 02. 2026", "1) only one marker"]) {
      const b = await openWith(text);
      const [paragraph] = kids(detailsOf(b)!);
      expect({ text, tag: paragraph?.tagName, textContent: paragraph?.textContent }).toEqual({
        text,
        tag: "p",
        textContent: text,
      });
    }
  });

  test("markup in the details stays text: no element is built from it", async () => {
    const text =
      '<b>x</b> and [a](http://x) <img src="//e/p.png" onerror="x()">\n- <i>item</i> **bold**';
    const b = await openWith(text);
    const details = detailsOf(b)!;
    expect(elementsOf(details).map((el) => el.tagName)).toEqual(["div", "p", "ul", "li", "span"]);
    expect(textsOf(details).map((t) => t.text)).toEqual([
      '<b>x</b> and [a](http://x) <img src="//e/p.png" onerror="x()">',
      "<i>item</i> **bold**",
    ]);
    for (const el of elementsOf(details)) {
      for (const name of el.fakeAttributes.keys()) expect(["class", "dir", "lang"]).toContain(name);
    }
    for (const tag of ["b", "i", "img"]) {
      expect(b.document.fakeCreated.map((el) => el.tagName)).not.toContain(tag);
    }
  });

  test("details of white space only draw nothing", async () => {
    const b = await open(
      oneProject([webItem({ id: "i1", token: "o2b1", details: " \n ", meanwhile: "Waiting" })]),
    );
    expect(detailsOf(b)).toBeUndefined();
    expect(classed(board(b), "meanwhile")).toHaveLength(1);
  });
});

describe("the details of an answered and of a closed item are drawn the same way", () => {
  const text = "Why:\n1) the lock is stale\n2) the cache is cold";
  const expected = expectedDrawing(pulseDetailsBlocks(text));

  test("an answered item", async () => {
    const b = await open(
      oneProject([
        webItem({
          id: "i1",
          token: "o2b1",
          section: "answered",
          state: "answered",
          needs_owner: false,
          answer: "The first",
          details: text,
        }),
      ]),
    );
    expect(classed(board(b), "answered")).toHaveLength(1);
    expect(drawn(detailsOf(b))).toEqual(expected);
  });

  test("a closed item", async () => {
    const b = await open(
      oneProject([
        webItem({ id: "i0", token: "o2b9" }),
        webItem({
          id: "i1",
          token: "o2b1",
          section: "closed",
          state: "done",
          needs_owner: false,
          closed_at: "2026-11-30T11:00:00.000Z",
          details: text,
        }),
      ]),
    );
    const body = classed(board(b), "closed-body")[0]!;
    expect(drawn(classed(body, "details")[0])).toEqual(expected);
  });
});

/** The function the page's script carries, cut out between its two marks and compiled alone. */
function scriptBlocks(): (text: string) => PulseDetailsBlock[] {
  const script = scriptOf(html());
  const from = script.indexOf("/* Details as blocks: the mirror");
  const to = script.indexOf("/* The end of the mirror of details-blocks.ts. */");
  if (from < 0 || to < from) throw new Error("the script holds no mirror of details-blocks.ts");
  const make = compileFunction(`"use strict";\n${script.slice(from, to)}\nreturn detailsBlocks;`);
  return make() as (text: string) => PulseDetailsBlock[];
}

describe("the page's script holds the function of details-blocks.ts", () => {
  const texts = [...DETAILS_CASES.map((c) => c.text), ...generatedDetails(600, 5)];

  test("the mirror gives the module's blocks for every case of the table and for generated texts", () => {
    const mirror = scriptBlocks();
    for (const text of texts) {
      expect({ text, blocks: mirror(text) }).toEqual({ text, blocks: pulseDetailsBlocks(text) });
    }
  });

  test.each(DETAILS_CASES.map((c) => [c.name, c] as const))(
    "%s: the page draws the blocks of the table",
    async (_name, c) => {
      const b = await openWith(c.text);
      expect(drawn(detailsOf(b))).toEqual(expectedDrawing(c.blocks));
    },
  );

  test("the mirror reads no page state: it is a function of its text alone", () => {
    const script = scriptOf(html());
    const from = script.indexOf("/* Details as blocks: the mirror");
    const to = script.indexOf("/* The end of the mirror of details-blocks.ts. */");
    const mirror = script.slice(from, to);
    expect(mirror).not.toMatch(/\bdocument\b|\bstate\b|\bwindow\b|\bel\(/);
  });
});
