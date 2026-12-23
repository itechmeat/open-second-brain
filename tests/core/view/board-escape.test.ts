/**
 * Card text is written as literal text (task-board WP15, task 15.2; design
 * D13.7; spec board-vault-view "Card text is written as literal text";
 * review of WP15 and WP16, findings 1 and 4).
 *
 * Every hostile title renders on one line, with each character that could
 * open Markdown structure, an Obsidian, Kanban plugin or Dataview form, a
 * comment, a math span or a bare-URL link behind a backslash, and a
 * record's own middle dot as its numeric character reference, so nothing
 * but the title's own words reaches the reader, and the facts after the
 * title stay apart from it. Two colons in a row never stand side by side in
 * a written line (lead's ruling on the Dataview run of WP20): in Markdown
 * text a word joiner, as its numeric character reference, stands between
 * them, and in a frontmatter value the second is the YAML escape `\u003a`,
 * since Dataview reads inline fields from the raw frontmatter line and
 * renders fields from text whose backslashes are already gone. Asserted on
 * the unit and on the written files: `board.md`, the project page and the
 * item note.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { boardYamlString, escapeBoardText } from "../../../src/core/view/board-escape.ts";
import { VIEW_BOARD } from "../../helpers/pulse-operations.ts";
import { isFamilyFile, makeBoardBed, type BoardBed } from "./fixtures/board-family.ts";

const { boardItemKey } = VIEW_BOARD;

let bed: BoardBed | undefined;
afterEach(() => {
  bed?.cleanup();
  bed = undefined;
});

/** The characters D13.7 puts behind a backslash wherever they stand. */
const SPECIALS = new Set(["\\", "`", "*", "_", "[", "]", "<", ">", "#", "|", "^", "@", "="]);
for (const c of ["~", "%", "$", "(", ")", ":", "&", "!", ".", "+"]) SPECIALS.add(c);

/** The form a record's own middle dot takes: its numeric character reference. */
const DOT_ENTITY = "&#183;";

/** The word joiner written between two neighbouring colons of Markdown text: its numeric character reference. */
const JOINER_ENTITY = "&#8288;";

/** Every special character of `text` that is not behind a backslash (an escaped backslash counts as escaped). */
function bareSpecials(text: string): string[] {
  const bare: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const entity = [DOT_ENTITY, JOINER_ENTITY].find((e) => text.startsWith(e, i));
    if (entity !== undefined) {
      i += entity.length - 1;
      continue;
    }
    const c = text[i]!;
    if (c === "\\") {
      const next = text[i + 1];
      if (next !== undefined && (SPECIALS.has(next) || next === "-")) {
        i++;
        continue;
      }
      bare.push(c);
      continue;
    }
    if (SPECIALS.has(c) || c === "·") bare.push(c);
  }
  return bare;
}

/**
 * The text a reader sees, less the invisible word joiner: every backslash
 * escape of ASCII punctuation undone, the middle dot's reference read, the
 * word joiner's reference removed.
 */
function readerText(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])|&#183;|&#8288;/gu, (whole, c: string | undefined) =>
    c !== undefined ? c : whole === DOT_ENTITY ? "·" : "",
  );
}

/** A URL built from its parts, so that no file of the repository holds one whole. */
const url = (scheme: string, rest: string) => [scheme, rest].join(":");

/** The values of the review of WP15 and WP16, finding 1: Dataview fields and bare URLs. */
const FIELDS_AND_URLS = [
  "due:: 2099-12-31",
  "Report (due:: 2099-12-31)",
  "[due:: x]",
  `see ${url("https", "//example.invalid/x")}`,
  ["www", "example", "invalid"].join("."),
  url("obsidian", "//open?vault=x"),
  "a::b",
  "::",
  ":::",
];

const HOSTILE = [
  ["@o2b", "task do it twice"].join(" "),
  "# heading",
  "[open](javascript:x)",
  "<b>x</b>",
  "a | b",
  "due @{2026-01-01}",
  "#tag",
  "[k:: v]",
  "Plan · draft",
  "back\\slash",
  "cost 5$ %% draft %%",
  "R&amp;D &#183; done",
  "![[embed]]",
  `mail ${url("mailto", "someone@example.invalid")}`,
  "- a list item",
  "1. first",
  "2) second",
  "+ plus",
  ...FIELDS_AND_URLS,
];

/** A scheme, `www.` or `mailto:` as a bare URL starts: the letters and the colon side by side. */
const BARE_URL = /[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:/iu;

/** Whether `text` holds a Dataview inline field's `::` or a link a bare URL would make. */
function fieldOrUrl(text: string): boolean {
  return text.includes("::") || BARE_URL.test(text);
}

describe("escapeBoardText", () => {
  for (const title of HOSTILE) {
    test(`${JSON.stringify(title)} is literal text on one line`, () => {
      const out = escapeBoardText(title);
      expect(out).not.toMatch(/[\r\n\t]/u);
      expect(bareSpecials(out)).toEqual([]);
      expect(fieldOrUrl(out)).toBe(false);
      expect(readerText(out)).toBe(title);
    });
  }

  test("a line break, a tab and a run of them become one space", () => {
    const out = escapeBoardText("first\nsecond\r\nthird\t\tfourth\u2028fifth");
    expect(out).toBe("first second third fourth fifth");
  });

  test("leading spaces are dropped, so no value opens indented code behind its prefix", () => {
    expect(escapeBoardText("     code")).toBe("code");
    expect(escapeBoardText("\t- item")).toBe("\\- item");
  });

  test("no link, tag, date trigger, inline field, HTML, comment, math span or bare URL forms", () => {
    const all = HOSTILE.map(escapeBoardText).join(" ");
    expect(all).not.toMatch(/(^|[^\\])\[[^\]]*\]\(/u);
    expect(all).not.toMatch(/(^|[\s])#[a-z]/u);
    expect(all).not.toMatch(/(^|[^\\])@\{/u);
    expect(all).not.toMatch(/(^|[^\\])[[(]/u);
    expect(all).not.toContain("::");
    expect(all).not.toMatch(/(^|[^\\])<[a-z/]/u);
    expect(all).not.toMatch(/(^|[^\\])%%/u);
    expect(all).not.toMatch(/(^|[^\\])\$/u);
    expect(all).not.toMatch(/(^|[^\\])&(?!#183;|#8288;)/u);
    expect(all).not.toMatch(BARE_URL);
  });

  test("two neighbouring colons get the word joiner's reference between them; a lone colon only its backslash", () => {
    expect(escapeBoardText("::")).toBe(`\\:${JOINER_ENTITY}\\:`);
    expect(escapeBoardText(":::")).toBe(`\\:${JOINER_ENTITY}\\:${JOINER_ENTITY}\\:`);
    expect(escapeBoardText("Report (due:: 2099-12-31)")).toBe(
      `Report \\(due\\:${JOINER_ENTITY}\\: 2099-12-31\\)`,
    );
    expect(escapeBoardText("a: b :c")).toBe("a\\: b \\:c");
    expect(escapeBoardText(": :")).toBe("\\: \\:");
  });

  test("the facts after a title are never part of it: a record's middle dot is its reference, the separator the one bare dot", () => {
    const title = escapeBoardText("Plan · draft");
    expect(title).toBe(`Plan ${DOT_ENTITY} draft`);
    expect(title).not.toContain("\\");
    const line = `${title} · due 2026-06-25`;
    expect([...line.matchAll(/·/gu)].length).toBe(1);
    const [first] = line.split(" · ");
    expect(readerText(first!)).toBe("Plan · draft");
  });
});

describe("boardYamlString", () => {
  test("every colon that follows a colon is the YAML escape \\u003a, and the parsed value is the value", () => {
    expect(boardYamlString("::")).toBe('":\\u003a"');
    expect(boardYamlString(":::")).toBe('":\\u003a\\u003a"');
    expect(boardYamlString("Report (due:: 2099-12-31)")).toBe('"Report (due:\\u003a 2099-12-31)"');
    expect(boardYamlString("a: b :c")).toBe('"a: b :c"');
    for (const value of [...FIELDS_AND_URLS, "(due:: x)", "a: b :c"]) {
      const scalar = boardYamlString(value);
      expect(scalar).not.toMatch(/::/u);
      expect(JSON.parse(scalar)).toBe(value);
      expect(Bun.YAML.parse(`v: ${scalar}\n`)).toEqual({ v: value });
    }
  });
});

/** The body of a family file: the text after its frontmatter. */
function bodyOf(text: string): string {
  return text.slice(text.indexOf("\n---\n", 3) + 5);
}

/** The frontmatter of a family file, without its fences, as a YAML parser reads it. */
function frontmatterOf(text: string): Record<string, unknown> {
  return Bun.YAML.parse(text.slice(4, text.indexOf("\n---\n", 3) + 1)) as Record<string, unknown>;
}

/** The scalar of the frontmatter line `key: <scalar>` of a family file, as written. */
function scalarOf(text: string, key: string): string {
  const line = text.split("\n").find((l) => l.startsWith(`${key}: `))!;
  return line.slice(key.length + 2);
}

/** The item lines of a page: `- [ ] ` or `- [x] ` and the rest. */
function itemLines(text: string): string[] {
  return bodyOf(text)
    .split("\n")
    .filter((line) => line.startsWith("- [ ] ") || line.startsWith("- [x] "));
}

describe("the written files", () => {
  test("every hostile title and topic name is literal text on board.md, the project page and the note", () => {
    const b = (bed = makeBoardBed("o2b-board-escape-files-"));
    b.setting("board.vault_board", "on");
    const topicName = `Plan · draft (k:: v) ${url("https", "//example.invalid/t")}`;
    const topic = b.topic(topicName, "project:app");
    const titles = [...FIELDS_AND_URLS, "Plan · draft", "R&amp;D", "- a list item"];
    const identities = titles.map((title, i) => b.milestone(topic, `m${i}`, title));
    b.pass();
    const page = b.files().find((rel) => rel.startsWith("board-projects/"))!;
    for (const rel of ["board.md", page]) {
      const text = b.read(rel);
      expect(fieldOrUrl(bodyOf(text))).toBe(false);
      const lines = itemLines(text);
      const parts = lines.map((line) => line.slice(6).split(" · "));
      expect(parts.map((p) => readerText(p[0]!)).toSorted()).toEqual(titles.toSorted());
      for (const p of parts) {
        const topicFact = p.find((part) => part.startsWith("topic "))!;
        expect(readerText(topicFact.slice(6))).toBe(topicName);
      }
      expect(text).not.toContain("\\·");
    }
    titles.forEach((title, i) => {
      const note = b.read(`board-cards/o2b-${boardItemKey(identities[i]!)}.md`);
      const body = bodyOf(note);
      expect(fieldOrUrl(body)).toBe(false);
      expect(body).not.toContain("\\·");
      const heading = body.split("\n").find((line) => line.startsWith("# "))!;
      expect(readerText(heading.slice(2))).toBe(title);
      const front = frontmatterOf(note);
      expect(front["title"]).toBe(title);
      expect(front["topic"]).toBe(topicName);
      expect(JSON.parse(scalarOf(note, "title"))).toBe(title);
      expect(JSON.parse(scalarOf(note, "topic"))).toBe(topicName);
    });
  });

  test("two colons in a row reach no line of any written file, frontmatter included, and every value reads back", () => {
    const b = (bed = makeBoardBed("o2b-board-escape-colons-"));
    b.setting("board.vault_board", "on");
    const titles = [
      "due:: 2099-12-31",
      "Report (due:: 2099-12-31)",
      "[due:: x]",
      "a::b",
      ":::",
      "::",
    ];
    const topic = b.topic("Topic (k:: v)", "project:app");
    const identities = titles.map((title, i) => b.milestone(topic, `m${i}`, title));
    const quote = "(due:: x)";
    const pledgeTitle = "Send (due:: 2099-12-31)";
    const pledge = b.pledge("send", { title: pledgeTitle, due: "2026-06-25", evidence: [quote] });
    b.pass();
    const written = b.files().filter(isFamilyFile);
    const page = written.find((rel) => rel.startsWith("board-projects/"))!;
    expect(written).toContain("board.md");
    expect(written).toContain("board.base");
    expect(page).toBeDefined();
    for (const rel of written) {
      const offending = b
        .read(rel)
        .split("\n")
        .filter((line) => /::/u.test(line));
      expect({ rel, offending }).toEqual({ rel, offending: [] });
    }
    const pageTitles = (rel: string) =>
      itemLines(b.read(rel)).map((line) => readerText(line.slice(6).split(" · ")[0]!));
    expect(pageTitles("board.md").toSorted()).toEqual([...titles, pledgeTitle].toSorted());
    expect(pageTitles(page).toSorted()).toEqual(titles.toSorted());
    expect(frontmatterOf(b.read(page))["o2b_project"]).toBe("app");
    const notes: Array<[string, string]> = [
      ...titles.map((title, i): [string, string] => [identities[i]!, title]),
      [pledge, pledgeTitle],
    ];
    for (const [identity, title] of notes) {
      const note = b.read(`board-cards/o2b-${boardItemKey(identity)}.md`);
      expect(frontmatterOf(note)["title"]).toBe(title);
      expect(JSON.parse(scalarOf(note, "title"))).toBe(title);
      const heading = bodyOf(note)
        .split("\n")
        .find((line) => line.startsWith("# "))!;
      expect(readerText(heading.slice(2))).toBe(title);
    }
    const pledgeNote = b.read(`board-cards/o2b-${boardItemKey(pledge)}.md`);
    const quoted = bodyOf(pledgeNote)
      .split("\n")
      .filter((line) => line.startsWith("> "));
    expect(quoted.map((line) => readerText(line.slice(2)))).toEqual([quote]);
    expect(quoted).toEqual([`> \\(due\\:${JOINER_ENTITY}\\: x\\)`]);
    expect(scalarOf(pledgeNote, "title")).toBe('"Send (due:\\u003a 2099-12-31)"');
  });
});
