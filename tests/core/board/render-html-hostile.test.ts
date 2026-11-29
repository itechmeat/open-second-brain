/**
 * Card text can do nothing in the HTML page (task-board WP17, lead brief
 * point 1; design D20.5; spec board-html-page "Card text cannot execute or
 * break the page"): one table of hostile values, each put in a title, a
 * note, a Waiting condition, a topic, a project name and the health line.
 * The rendered file is parsed by Bun's `HTMLRewriter`; the assertion is
 * structural: the elements, attributes and addresses of the page are those
 * of the same page rendered with plain values (choice ids compared by their
 * order of appearance), and the value appears only as text.
 */
import { describe, expect, test } from "bun:test";

import {
  BOARD_HTML_CSP,
  BOARD_HTML_SCRIPT,
  renderBoardHtml,
} from "../../../src/core/board/render-html.ts";
import {
  attr,
  byClass,
  byTag,
  childWithClass,
  choiceId,
  identityOf,
  type PageNode,
  pageAnswer,
  parsePage,
  textOf,
  type ParsedPage,
  visibleItems,
} from "./fixtures/html.ts";
import { FORBIDDEN_IN_ATTRIBUTES, HOSTILE_VALUES, shownText } from "./fixtures/hostile-html.ts";

const PLAIN = "plain value";

/** The page of one item carrying `value` everywhere card text goes, and one without a project. */
function pageWith(value: string): string {
  return renderBoardHtml(
    pageAnswer(
      [
        {
          identity: "c-hhhhhhh1",
          title: value,
          column: "waiting",
          project: value,
          topic: value,
          waitingFor: value,
          note: { progress: value, remainder: value },
        },
        { identity: "c-hhhhhhh2", title: "Other", column: "todo", project: null },
      ],
      { health: { line: `health ${value}` } },
    ),
  );
}

/** The page's item carrying the value. */
function hostileItem(page: ParsedPage): PageNode {
  return byClass(page, "item").find((item) => identityOf(item) === "c-hhhhhhh1")!;
}

/** Each choice id of the selector replaced by its order of first appearance in `text`. */
function choicesByOrder(text: string, seen: Map<string, string>): string {
  return text.replace(/s-[a-z2-7]{12}/gu, (choice) => {
    if (!seen.has(choice)) seen.set(choice, `s-T${seen.size}`);
    return seen.get(choice)!;
  });
}

/** The page's structure: each element's tag and attributes in order, and the style with its choice ids. */
function structure(page: ParsedPage): string[] {
  const seen = new Map<string, string>();
  const out = page.nodes.map(
    (node) =>
      `${node.tag} ${node.attrs.map(([name, value]) => `${name}=${choicesByOrder(value, seen)}`).join(" ")}`,
  );
  out.push(
    ...byTag(page, "style").map((style) => `style-text ${choicesByOrder(style.text, seen)}`),
  );
  return out;
}

describe("hostile values in every place card text goes", () => {
  test.each(HOSTILE_VALUES)(
    "%s: the same elements, attributes and addresses as the plain page, and the value as text only",
    async (_name, value) => {
      const plain = await parsePage(pageWith(PLAIN));
      const hostile = await parsePage(pageWith(value));
      expect(structure(hostile)).toEqual(structure(plain));
      expect(hostile.comments).toEqual([]);
      const shown = shownText(value);
      const item = hostileItem(hostile);
      expect(textOf(childWithClass(item, "title")!)).toBe(shown);
      const facts = textOf(childWithClass(item, "facts")!);
      expect(facts).toContain(`project ${shown}`);
      expect(facts).toContain(`topic ${shown}`);
      expect(facts).toContain(`waiting for ${shown.trim()}`);
      expect(facts).toContain(`progress: ${shown.trim()}`);
      expect(facts).toContain(`left: ${shown.trim()}`);
      expect(textOf(item)).toContain(shown);
      expect(byTag(hostile, "a").map((a) => textOf(a))).toContain(shown);
      expect(textOf(byClass(hostile, "health")[0]!)).toBe(`health ${shown}`);
      // The one script is the renderer's constant, whatever the value.
      expect(byTag(hostile, "script").map((node) => node.text)).toEqual([BOARD_HTML_SCRIPT]);
      for (const node of hostile.nodes) {
        for (const [name, attribute] of node.attrs) {
          expect(name.startsWith("on")).toBe(false);
          // The policy names script-src: the fixed constant, checked whole.
          if (name === "content" && attr(node, "http-equiv") === "Content-Security-Policy") {
            expect(attribute).toBe(BOARD_HTML_CSP);
            continue;
          }
          for (const part of FORBIDDEN_IN_ATTRIBUTES) expect(attribute).not.toContain(part);
          if (shown.length >= 3) expect(attribute).not.toContain(shown);
        }
      }
    },
  );

  test("project keys holding #, a space, a double quote or a colon: each choice's id and fragment is its token, the key is text only, and each fragment shows exactly its project's items (review of WP17, ruling 8)", async () => {
    const keys = ["a#b", "a b", 'a"b', "a:b"];
    const items = keys.map((project, i) => ({
      identity: `c-kkkkkkk${i}`,
      title: `Card ${i}`,
      column: "todo" as const,
      project,
    }));
    const page = await parsePage(renderBoardHtml(pageAnswer(items)));
    const hrefs = byTag(page, "a").map((a) => attr(a, "href"));
    const ids = page.nodes.map((node) => attr(node, "id")).filter((id) => id !== null);
    for (const [i, key] of keys.entries()) {
      const token = `s-${choiceId(key)}`;
      expect(token).toMatch(/^s-[a-z2-7]{12}$/u);
      expect(hrefs).toContain(`#${token}`);
      expect(ids).toContain(token);
      expect(visibleItems(page, token).map((item) => identityOf(item))).toEqual([`c-kkkkkkk${i}`]);
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(byTag(page, "a").map((a) => textOf(a))).toEqual(expect.arrayContaining(keys));
    for (const node of page.nodes) {
      for (const [, value] of node.attrs) for (const key of keys) expect(value).not.toContain(key);
    }
  });

  test("numeric and double-encoded entities in card text stay literal: the page shows &#60;i&#62; and &amp;lt; as written, not as a tag (the table's row holds a named one)", async () => {
    const value = "&#60;i&#62;x&#x3C;/i&#x3E; &amp;lt;b&amp;gt;";
    const page = await parsePage(pageWith(value));
    expect(textOf(childWithClass(hostileItem(page), "title")!)).toBe(value);
    expect(byTag(page, "i")).toHaveLength(0);
    expect(byTag(page, "b")).toHaveLength(0);
  });
});
