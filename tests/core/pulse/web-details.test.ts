/**
 * The details of an item on the pulse web page (changes pulse-notices,
 * design D6 "The details of an item as blocks", and pulse-short-titles,
 * design D3 to D7; spec `pulse-web` "The details of an item are drawn as
 * paragraphs and lists", "Links open where they say"): the page's own
 * script, run against the fakes of `fixtures/web-dom.ts`, draws the blocks
 * and marks of `details-blocks.ts` with real elements and every text as
 * text, and the functions it carries are the module's on one table of
 * cases.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";

import {
  pulseDetailsBlocks,
  pulseDetailsSpans,
  type PulseDetailsBlock,
  type PulseDetailsSpan,
} from "../../../src/core/pulse/details-blocks.ts";
import { PULSE_WEB_SHELL_PATH } from "../../../src/core/pages/pulse/web-page.ts";
import {
  DETAILS_CASES,
  FULL_STOP,
  HOSTILE_ADDRESSES,
  CONTROL_LINKS,
  LINE_CASES,
  OWNER_SHAPE,
  generatedDetails,
} from "./fixtures/details-cases.ts";
import { change, oneProject, webItem } from "./fixtures/web-boards.ts";
import {
  FakeElement,
  FakeText,
  elementsOf,
  fire,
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

/** The attributes that tell what an element is; those of direction and language are tested below. */
const TOLD = ["class", "href", "target", "rel", "title", "role", "tabindex", "aria-label"];

/** What stands inside `el` as one line of markup, each text of the record quoted as JSON. */
const drawn = (el: FakeElement | undefined): string =>
  (el?.fakeNodes ?? [])
    .map((node) => {
      if (node instanceof FakeText) return JSON.stringify(node.data);
      const told = TOLD.filter((name) => node.fakeAttributes.has(name)).map(
        (name) => ` ${name}=${node.fakeAttributes.get(name)}`,
      );
      return `<${node.tagName}${told.join("")}>${drawn(node)}</>`;
    })
    .join("");

/** What a screen reader hears behind the text of a link. */
const NEW_TAB = '<span class=spoken>" (opens in a new tab)"</>';

/** The spans of the module as {@link drawn} reads them back; an address in these cases is short. */
const expectedSpans = (spans: ReadonlyArray<PulseDetailsSpan>): string =>
  spans
    .map((span) => {
      if (span.kind === "text") return JSON.stringify(span.text);
      if (span.kind === "code") return `<code>${JSON.stringify(span.text)}</>`;
      const inside = expectedSpans(span.spans);
      if (span.kind === "strong") return `<strong>${inside}</>`;
      if (span.kind === "emphasis") return `<em>${inside}</>`;
      const { target, host } = span;
      const link = `<a href=${target} target=_blank rel=noopener noreferrer title=${target}>`;
      return `${link}${inside}${NEW_TAB}</>${host === null ? "" : `" "<span class=link-host>"(${host})"</>`}`;
    })
    .join("");
const expectedLine = (line: string): string => expectedSpans(pulseDetailsSpans(line));

/** The text of `spans` without their marks. */
const wordsIn = (spans: ReadonlyArray<PulseDetailsSpan>): string =>
  spans.map((span) => ("spans" in span ? wordsIn(span.spans) : span.text)).join("");

/** The blocks of the module as {@link drawn} reads them back. */
const expectedDrawing = (blocks: ReadonlyArray<PulseDetailsBlock>): string =>
  blocks
    .map((block, i) => {
      if (block.kind === "paragraph") {
        const lines = block.lines.map(expectedLine);
        return `<p>${lines.length === 1 ? lines[0] : lines.map((l) => `<span>${l}</>`).join("<br></>")}</>`;
      }
      if (block.kind === "heading") return `<h4>${expectedLine(block.text)}</>`;
      if (block.kind === "quote") return `<blockquote>${expectedDrawing(block.blocks)}</>`;
      if (block.kind === "code") {
        const text = block.lines.join("\n");
        return `<pre role=group tabindex=0 aria-label=Code><code>${text === "" ? "" : JSON.stringify(text)}</></>`;
      }
      if (block.kind === "table") {
        const row = (tag: string, cells: ReadonlyArray<string>): string =>
          `<tr>${cells
            .map((cell, i) => {
              const align = block.align[i];
              return `<${tag}${align === null ? "" : ` class=is-${align}`}>${expectedLine(cell)}</>`;
            })
            .join("")}</>`;
        const body = block.rows.map((cells) => row("td", cells)).join("");
        const before = blocks[i - 1];
        const line =
          before?.kind === "heading"
            ? before.text
            : before?.kind === "paragraph"
              ? before.lines.at(-1)!
              : "Table";
        const name = wordsIn(pulseDetailsSpans(line));
        const box = "<div class=table-box role=group tabindex=0 aria-label=Scrollable table>";
        return `${box}<table aria-label=${name}><thead>${row("th", block.header)}</>${
          body === "" ? "" : `<tbody>${body}</>`
        }</></>`;
      }
      const items = block.items.map((item) => {
        const number = "number" in item ? `<span class=num>"${item.number}."</>` : "";
        const tag = item.blocks === undefined ? "span" : "div";
        const lines = item.lines.map(expectedLine).join("<br></>");
        return `<li>${number}<${tag}>${lines}${expectedDrawing(item.blocks ?? [])}</></>`;
      });
      return `${block.kind === "ordered" ? "<ol role=list>" : "<ul>"}${items.join("")}</>`;
    })
    .join("");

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
    expect(intro?.textContent).toBe("Quelle forme doit prendre le rapport :");
    expect(list?.tagName).toBe("ol");
    expect(kids(list!).map((li) => numberIn(li))).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(kids(list!)[1]?.textContent).toBe("2.tenir sur une page");
    expect(kids(list!)[6]?.textContent).toBe(
      "7.disparaître complètement. Écrivez le numéro et je continue.",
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

  test("HTML and images in the details stay text: no element is built from them", async () => {
    const text = '<b>x</b> and ![a](x.png) <img src="//e/p.png" onerror="x()">\n- <i>item</i> a|b';
    const b = await openWith(text);
    const details = detailsOf(b)!;
    expect(elementsOf(details).map((el) => el.tagName)).toEqual(["div", "p", "ul", "li", "span"]);
    expect(textsOf(details).map((t) => t.text)).toEqual([
      '<b>x</b> and ![a](x.png) <img src="//e/p.png" onerror="x()">',
      "<i>item</i> a|b",
    ]);
    for (const el of elementsOf(details)) {
      for (const name of el.fakeAttributes.keys()) expect(["class", "dir", "lang"]).toContain(name);
    }
    for (const tag of ["b", "i", "img"]) {
      expect(b.document.fakeCreated.map((el) => el.tagName)).not.toContain(tag);
    }
  });

  test("each part of the details takes its direction from its own text; code and an address run left to right", async () => {
    const b = await openWith(
      "# H **b**\none\ntwo `c` https://e.fr\n\n| a |\n|---|\n| [x](https://e.fr) |\n\n- a\n  - b\n\n```\nx\n```",
    );
    const seen = elementsOf(detailsOf(b)!)
      .filter((el) => el.fakeAttributes.has("dir"))
      .map(
        (el) => `${el.tagName} ${el.fakeAttributes.get("dir")} ${el.fakeAttributes.get("lang")}`,
      );
    expect(seen).toEqual([
      "h4 auto ",
      "p auto ",
      "span auto ",
      "span auto ",
      "code ltr undefined",
      "a ltr undefined",
      "th auto ",
      "td auto ",
      "a auto ",
      "li auto ",
      "li auto ",
      "code ltr undefined",
    ]);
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
  const text = "Why:\n1) the lock is **stale**\n2) the cache is cold, see https://e.fr/a.";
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
    expect(drawn(detailsOf(b))).toBe(expected);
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
    expect(drawn(classed(body, "details")[0])).toBe(expected);
  });
});

describe("a link of the details", () => {
  /** The links of the page's one item with `details`. */
  const linksOf = (b: Browser): FakeElement[] =>
    elementsOf(detailsOf(b)!).filter((el) => el.tagName === "a");
  /** The text of a link as it is seen. */
  const seenOf = (link: FakeElement | undefined): string =>
    link!.textContent.replace(/ \(opens in a new tab\)$/u, "");

  test("a long bare address is shortened to the eye alone", async () => {
    const target = `https://e.fr/${"é".repeat(100)}`;
    const b = await openWith(`See ${target}.`);
    const [link] = linksOf(b);
    expect(seenOf(link)).toBe(`https://e.fr/${"é".repeat(46)}…`);
    expect([...seenOf(link)]).toHaveLength(60);
    expect(link?.fakeAttributes.get("href")).toBe(target);
    expect(link?.fakeAttributes.get("title")).toBe(target);
  });

  test("its host is never cut, however long, and sixty characters are whole", async () => {
    const host = `https://${"a.".repeat(38)}fr:8080`;
    const b = await openWith(`${host}/${"x".repeat(100)} ${host} https://e.fr/${"y".repeat(47)}`);
    expect(linksOf(b).map(seenOf)).toEqual([`${host}…`, host, `https://e.fr/${"y".repeat(47)}`]);
  });

  test.each(HOSTILE_ADDRESSES.map(([name, address]) => [name, address] as const))(
    "%s: the page draws it as text",
    async (_name, address) => {
      const b = await openWith(`[Good](${address})\n${address}`);
      expect(linksOf(b)).toEqual([]);
      expect(classed(detailsOf(b)!, "link-host")).toEqual([]);
    },
  );

  test("it stands outside the line that opens the item, and nothing listens to a click on it", async () => {
    const b = await openWith("See [the page](https://e.fr/a)");
    const [link] = linksOf(b);
    for (let at: FakeElement | null = link!; at !== null; at = at.parentNode) {
      expect(at.tagName).not.toBe("summary");
      expect([...at.fakeListeners.keys()].filter((type) => type === "click")).toEqual([]);
      if (at.tagName === "details") break;
    }
  });

  test("a live update leaves the focus on the same link and the item open", async () => {
    const board = (text: string) =>
      oneProject([
        webItem({
          id: "i1",
          token: "o2b1",
          details: "https://a.fr and https://b.fr",
          last_change: change(`c-${text}`, "edited", text),
        }),
      ]);
    const b = await open(board("one"));
    const holder = elementsOf(b.document.body).find((el) =>
      (el.fakeAttributes.get("class") ?? "").includes("item-more"),
    )!;
    holder.open = true;
    fire(holder, "toggle");
    const before = linksOf(b)[1]!;
    before.focus();
    expect(b.document.activeElement).toBe(before);
    b.board = board("two");
    b.sources.at(-1)!.fakeEmit(9);
    await b.flush();
    const after = linksOf(b)[1]!;
    expect(after).not.toBe(before);
    expect(b.document.activeElement).toBe(after);
    expect(after.fakeAttributes.get("href")).toBe("https://b.fr");
  });

  test("an edit that puts a link before it, or takes it out, never gives the focus to another address", async () => {
    const board = (details: string) =>
      oneProject([
        webItem({
          id: "i1",
          token: "o2b1",
          details,
          last_change: change(`c-${details}`, "edited", "An edit."),
        }),
      ]);
    const b = await open(board("https://a.fr and https://b.fr, https://b.fr"));
    const holder = classed(b.document.body, "item-more")[0]!;
    holder.open = true;
    fire(holder, "toggle");
    linksOf(b)[2]!.focus();
    const update = async (details: string): Promise<void> => {
      b.board = board(details);
      b.sources.at(-1)!.fakeEmit(b.sources.length + details.length);
      await b.flush();
    };
    await update("https://c.fr, https://a.fr and https://b.fr, https://b.fr");
    expect(b.document.activeElement).toBe(linksOf(b)[3]!);
    await update("https://c.fr, https://a.fr or https://b.fr");
    expect(b.document.activeElement).toBe(linksOf(b)[2]!);
    await update("https://c.fr, https://a.fr and https://d.fr, https://e.fr");
    expect(linksOf(b)).toHaveLength(4);
    expect(linksOf(b).some((link) => link === b.document.activeElement)).toBe(false);
  });

  test("a live update leaves a closed item open, and the focus on its link", async () => {
    const board = (label: string) =>
      oneProject([
        webItem({
          id: "i1",
          token: "o2b1",
          section: "closed",
          state: "done",
          needs_owner: false,
          closed_at: "2026-11-30T11:00:00.000Z",
          details: "https://a.fr",
          last_change: change(`c-${label}`, "closed", label),
        }),
      ]);
    const b = await open(board("one"));
    for (const name of ["closed", "closed-item"]) {
      const holder = classed(b.document.body, name)[0]!;
      holder.open = true;
      fire(holder, "toggle");
    }
    const before = linksOf(b)[0]!;
    before.focus();
    b.board = board("two");
    b.sources.at(-1)!.fakeEmit(9);
    await b.flush();
    expect(linksOf(b)[0]).not.toBe(before);
    expect(classed(b.document.body, "closed-item")[0]!.open).toBe(true);
    expect(b.document.activeElement).toBe(linksOf(b)[0]!);
  });
});

describe("the boxes that scroll", () => {
  const text = "Costs of **a week**:\n\n| a | b |\n|---|---|\n| c | d |\n\n```\nrun\n```";
  const boxesOf = (b: Browser): FakeElement[] =>
    elementsOf(detailsOf(b)!).filter((el) => el.fakeAttributes.get("tabindex") === "0");

  test("the keyboard reaches each, and each has a role and a name; a table is named by the text before it", async () => {
    const b = await openWith(text);
    expect(
      boxesOf(b).map((el) => ["role", "aria-label"].map((name) => el.fakeAttributes.get(name))),
    ).toEqual([
      ["group", "Scrollable table"],
      ["group", "Code"],
    ]);
    const table = elementsOf(detailsOf(b)!).find((el) => el.tagName === "table")!;
    expect(table.fakeAttributes.get("aria-label")).toBe("Costs of a week:");
    // Its name is a text of the record, in a language the page does not know.
    expect(table.fakeAttributes.get("lang")).toBe("");
  });

  test("a table with no text before it, or a long one, has a fixed name", async () => {
    const table = "| a | b |\n|---|---|\n| c | d |";
    for (const before of ["", `${"é".repeat(121)}\n\n`, "- a\n- b\n\n"]) {
      const b = await openWith(`${before}${table}`);
      const el = elementsOf(detailsOf(b)!).find((node) => node.tagName === "table")!;
      expect(el.fakeAttributes.get("aria-label")).toBe("Table");
      expect(el.fakeAttributes.has("lang")).toBe(false);
    }
  });

  test("a live update leaves the focus on the same box", async () => {
    const board = (label: string) =>
      oneProject([
        webItem({
          id: "i1",
          token: "o2b1",
          details: text,
          last_change: change(`c-${label}`, "edited", label),
        }),
      ]);
    const b = await open(board("one"));
    const holder = elementsOf(b.document.body).find((el) =>
      (el.fakeAttributes.get("class") ?? "").includes("item-more"),
    )!;
    holder.open = true;
    fire(holder, "toggle");
    const before = boxesOf(b)[1]!;
    before.focus();
    b.board = board("two");
    b.sources.at(-1)!.fakeEmit(9);
    await b.flush();
    expect(boxesOf(b)[1]).not.toBe(before);
    expect(b.document.activeElement).toBe(boxesOf(b)[1]!);
  });
});

/** The functions the page's script carries, cut out between its two marks and compiled alone. */
function scriptMirror(): {
  blocks: (text: string) => PulseDetailsBlock[];
  spans: (line: string) => PulseDetailsSpan[];
} {
  const script = scriptOf(html());
  const from = script.indexOf("/* Details as blocks: the mirror");
  const to = script.indexOf("/* The end of the mirror of details-blocks.ts. */");
  if (from < 0 || to < from) throw new Error("the script holds no mirror of details-blocks.ts");
  const make = compileFunction(
    `"use strict";\n${script.slice(from, to)}\nreturn { blocks: detailsBlocks, spans: detailsSpans };`,
  );
  return make() as ReturnType<typeof scriptMirror>;
}

describe("the page's script holds the functions of details-blocks.ts", () => {
  const texts = [...DETAILS_CASES.map((c) => c.text), ...generatedDetails(600, 5)];

  test("the mirror gives the module's blocks for every case of the table and for generated texts", () => {
    const mirror = scriptMirror();
    for (const text of texts) {
      expect({ text, blocks: mirror.blocks(text) }).toEqual({
        text,
        blocks: pulseDetailsBlocks(text),
      });
    }
  });

  test("and for texts of signs, dots, unseen characters and tables, the module's blocks and marks", () => {
    const mirror = scriptMirror();
    const atoms = ["a", "é", "good", "fr", ".", FULL_STOP, "\uff0e", "\u00b7", "\u200b", "\u200a"]
      .concat([":", "80", "::", "1", "/", "@", "localhost", "www.", " ", "\u00a0", "**", "_", "`"])
      .concat(["[", "](https://fr.good)", "](https://a)", "https://a.b", "\n", "|", "\n|-|-|\n"])
      .concat([`\n${"|a".repeat(30)}\n${"|-".repeat(30)}\n${"|a\n".repeat(20)}`, "\n> "]);
    let state = 97;
    const next = (bound: number): number => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return (state >>> 16) % bound;
    };
    for (let i = 0; i < 4000; i += 1) {
      const text = Array.from({ length: 2 + next(14) }, () => atoms[next(atoms.length)]!).join("");
      expect({ text, blocks: mirror.blocks(text) }).toEqual({
        text,
        blocks: pulseDetailsBlocks(text),
      });
      expect({ text, spans: mirror.spans(text) }).toEqual({ text, spans: pulseDetailsSpans(text) });
    }
  });

  test("and the module's marks for every line of the table, of generated texts and for hostile addresses", () => {
    const mirror = scriptMirror();
    for (const line of [
      ...LINE_CASES.map((c) => c.line),
      ...CONTROL_LINKS,
      ...HOSTILE_ADDRESSES.flatMap(([, address]) => [address, `[x](${address})`]),
      ...texts.flatMap((text) => text.split("\n")),
    ]) {
      expect({ line, spans: mirror.spans(line) }).toEqual({ line, spans: pulseDetailsSpans(line) });
    }
  });

  test.each(DETAILS_CASES.map((c) => [c.name, c] as const))(
    "%s: the page draws the blocks of the table",
    async (_name, c) => {
      const b = await openWith(c.text);
      expect(drawn(detailsOf(b))).toBe(expectedDrawing(c.blocks));
    },
  );

  test.each(LINE_CASES.map((c) => [c.name, c] as const))(
    "%s: the page draws the marks of the table",
    async (_name, c) => {
      const b = await openWith(`- one\n- ${c.line}`);
      const [, li] = kids(kids(detailsOf(b)!)[0]!);
      expect(drawn(kids(li!)[0])).toBe(expectedSpans(c.spans));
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
