/**
 * The board's static HTML page, rendered (task-board WP17, task 17.1;
 * design D20.2 to D20.5, D9.10; spec board-html-page "The HTML page is
 * rendered from the same projection as the text board", "The HTML page
 * shows the whole local board", "The project selector names a project by
 * its identity", "Card text cannot execute or break the page", "The HTML
 * page loads nothing").
 *
 * The page is parsed by Bun's `HTMLRewriter` and its selector is checked
 * with the CSS engine of `fixtures/html.ts`, never with a browser. The
 * hostile value table of the lead brief is in `render-html-hostile.test.ts`
 * and the census of the file and the renderer's source in
 * `render-html-census.test.ts`.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { BOARD_COLUMNS } from "../../../src/core/board/constants.ts";
import * as projection from "../../../src/core/board/projection.ts";
import * as renderer from "../../../src/core/board/render-html.ts";
import {
  BOARD_HTML_CSP,
  BOARD_HTML_SCRIPT,
  renderBoardHtml,
} from "../../../src/core/board/render-html.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { ok } from "./fixtures/actions.ts";
import {
  attr,
  byClass,
  byTag,
  childWithClass,
  choiceId,
  columnIdentities,
  identityOf,
  pageAnswer,
  parsePage,
  textOf,
  visibleItems,
  type PageItemInput,
} from "./fixtures/html.ts";
import {
  BOLD_CLICK,
  FORBIDDEN_IN_ATTRIBUTES,
  ITALIC,
  LINK_TITLE,
  PACKAGE_TITLE,
} from "./fixtures/hostile-html.ts";
import { cardCreate, writeBoard, writeSource } from "./fixtures/projection.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string): StoreEnv {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  return env;
}

const ids = (items: ReadonlyArray<{ readonly identity: string }>): string[] =>
  items.map((item) => item.identity).toSorted();

/** Two projects and two cards without one, in To do. */
function twoProjects(extra: ReadonlyArray<PageItemInput> = []): PageItemInput[] {
  return [
    { identity: "c-aaaaaaa1", title: "Alpha one", column: "todo", project: "alpha" },
    { identity: "c-aaaaaaa2", title: "Alpha two", column: "doing", project: "alpha" },
    { identity: "c-bbbbbbb1", title: "Beta one", column: "todo", project: "beta" },
    { identity: "c-nnnnnnn1", title: "Loose one", column: "todo", project: null },
    { identity: "c-nnnnnnn2", title: "Loose two", column: "waiting", project: null },
    ...extra,
  ];
}

describe("one answer, every renderer", () => {
  test("sixty items in one column: the page's identities of each column equal the JSON's (sixty), the text of the same answer lists twenty with 40 more, and the request computes one projection", async () => {
    const e = setup("osb-html-sixty-");
    writeBoard(
      e.vault,
      Array.from({ length: 60 }, (_, i) => cardCreate(`Task number ${i}`)),
    );
    const builds = spyOn(projection, "buildBoard");
    try {
      const shown = ok(e.vault, { action: "show" });
      const answer = shown.answer!;
      const page = await parsePage(renderBoardHtml(answer));
      expect(builds).toHaveBeenCalledTimes(1);
      const json = JSON.parse(JSON.stringify(answer)) as {
        items: Array<{ identity: string; column: string }>;
      };
      const columns = columnIdentities(page);
      expect(columns).toHaveLength(BOARD_COLUMNS.length);
      BOARD_COLUMNS.forEach((column, i) => {
        expect(columns[i]!.toSorted()).toEqual(
          ids(json.items.filter((item) => item.column === column)),
        );
      });
      expect(columns[BOARD_COLUMNS.indexOf("todo")]).toHaveLength(60);
      expect(shown.text.match(/^- c-/gmu)).toHaveLength(20);
      expect(shown.text).toContain("40 more");
    } finally {
      builds.mockRestore();
    }
  });
});

describe("card text is text", () => {
  test("a hostile title, a link-like title and a Waiting condition written through the store, and a project name and a health message holding tags, appear only as escaped text", async () => {
    const e = setup("osb-html-escaped-");
    const hostile = cardCreate(PACKAGE_TITLE);
    const link = cardCreate(LINK_TITLE);
    const waiting = cardCreate("Waiting on the landlord");
    writeBoard(e.vault, [hostile, link, waiting]);
    const shownWaiting = ok(e.vault, { action: "show" }).answer!["items"] as Array<{
      identity: string;
      title: string;
    }>;
    const waitingId = shownWaiting.find((i) => i.title === "Waiting on the landlord")!.identity;
    ok(e.vault, {
      action: "move",
      id: waitingId,
      column: "waiting",
      waitingFor: BOLD_CLICK,
      waitingOn: "other",
    });
    const answer = ok(e.vault, { action: "show" }).answer!;
    const items = [...(answer["items"] as Array<Record<string, unknown>>)];
    items.push({ ...items[0]!, identity: "c-ppppppp1", title: "Plain", project: BOLD_CLICK });
    const html = renderBoardHtml({ ...answer, items, health: { line: `health ${ITALIC}` } });
    const page = await parsePage(html);
    const titles = byClass(page, "title").map((node) => textOf(node));
    expect(titles).toContain(PACKAGE_TITLE);
    expect(titles).toContain(LINK_TITLE);
    const facts = byClass(page, "facts").map((node) => textOf(node));
    expect(facts.some((f) => f.includes(`waiting for ${BOLD_CLICK}`))).toBe(true);
    expect(facts.some((f) => f.includes(`project ${BOLD_CLICK}`))).toBe(true);
    expect(textOf(byClass(page, "health")[0]!)).toBe(`health ${ITALIC}`);
    // Nothing of them became an element, an attribute or a link: the one script is the renderer's.
    expect(byTag(page, "script").map((node) => node.text)).toEqual([BOARD_HTML_SCRIPT]);
    expect(byTag(page, "img")).toHaveLength(0);
    expect(byTag(page, "b")).toHaveLength(0);
    expect(byTag(page, "i")).toHaveLength(0);
    for (const node of page.nodes) {
      for (const [name, value] of node.attrs) {
        expect(name.startsWith("on")).toBe(false);
        // The policy names script-src: the fixed constant, checked whole.
        if (name === "content" && attr(node, "http-equiv") === "Content-Security-Policy") {
          expect(value).toBe(BOARD_HTML_CSP);
          continue;
        }
        for (const part of FORBIDDEN_IN_ATTRIBUTES) expect(value).not.toContain(part);
      }
    }
    expect(page.comments).toHaveLength(0);
  });
});

describe("what the file holds", () => {
  test("one script, the renderer's reload constant, and no image, link, frame or form element, no event attribute, no src, every href a fragment of the selector, no url( in its style, no address outside card text and the policy; the refresh, the render time and what rewrites the page are there", async () => {
    const html = renderBoardHtml(pageAnswer(twoProjects()));
    const page = await parsePage(html);
    expect(byTag(page, "script").map((node) => node.text)).toEqual([BOARD_HTML_SCRIPT]);
    for (const tag of ["img", "link", "iframe", "form", "object", "embed", "base"]) {
      expect(byTag(page, tag)).toHaveLength(0);
    }
    for (const node of page.nodes) {
      for (const [name, value] of node.attrs) {
        expect(name.startsWith("on")).toBe(false);
        expect(name).not.toBe("src");
        if (name === "href") expect(value).toMatch(/^#s-([a-z2-7]{12}|none|all)$/u);
        if (node.tag !== "meta" || attr(node, "http-equiv") !== "Content-Security-Policy") {
          expect(value).not.toMatch(/https?:|\/\//u);
        }
      }
    }
    const style = byTag(page, "style")
      .map((node) => node.text)
      .join("\n");
    expect(style).not.toContain("url(");
    expect(style).not.toContain("@import");
    const policy = byTag(page, "meta").filter(
      (node) => attr(node, "http-equiv") === "Content-Security-Policy",
    );
    expect(policy).toHaveLength(1);
    expect(attr(policy[0]!, "content")).toBe(BOARD_HTML_CSP);
    expect(BOARD_HTML_CSP).toMatch(
      /^default-src 'none'; script-src 'sha256-[A-Za-z0-9+/]{43}='; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'$/u,
    );
    // The browser's own refresh, the fallback with scripts switched off (two minutes).
    const refresh = byTag(page, "meta").filter((node) => attr(node, "http-equiv") === "refresh");
    expect(refresh.map((node) => attr(node, "content"))).toEqual(["120"]);
    const rendered = textOf(byClass(page, "rendered")[0]!);
    expect(rendered).toContain("2026-06-19T12:00:00.000Z");
    // No session start rewrites the page (lead ruling 2.4 on the WP17 report).
    expect(rendered).not.toContain("session start");
    expect(rendered).toContain("dream pass");
    expect(rendered).toContain("board command");
    expect(page.comments).toHaveLength(0);
  });
});

describe("the project selector", () => {
  test("with two projects and cards without one, each fragment shows exactly that project's items, s-none the items without a project, no fragment all; no project name is in an attribute", async () => {
    const items = twoProjects();
    const page = await parsePage(renderBoardHtml(pageAnswer(items)));
    const shown = (fragment: string | null): string[] =>
      visibleItems(page, fragment)
        .map((item) => identityOf(item))
        .toSorted();
    expect(shown(null)).toEqual(ids(items));
    expect(shown(`s-${choiceId("alpha")}`)).toEqual(["c-aaaaaaa1", "c-aaaaaaa2"]);
    expect(shown(`s-${choiceId("beta")}`)).toEqual(["c-bbbbbbb1"]);
    expect(shown("s-none")).toEqual(["c-nnnnnnn1", "c-nnnnnnn2"]);
    expect(shown("s-all")).toEqual(ids(items));
    // The links: all, each project in order, then no project; their text names the choice.
    const links = byTag(page, "a");
    expect(links.map((a) => attr(a, "href"))).toEqual([
      "#s-all",
      `#s-${choiceId("alpha")}`,
      `#s-${choiceId("beta")}`,
      "#s-none",
    ]);
    expect(links.map((a) => textOf(a))).toEqual(["All", "alpha", "beta", "No project"]);
    for (const node of page.nodes) {
      for (const [, value] of node.attrs) {
        expect(value).not.toContain("alpha");
        expect(value).not.toContain("beta");
      }
    }
    // Every item carries its choice's class, and every choice its marker element.
    for (const item of byClass(page, "item")) {
      const project = items.find((i) => i.identity === identityOf(item))!.project ?? null;
      expect(attr(item, "class")).toBe(`item s-${choiceId(project)}`);
    }
    const markers = page.nodes.filter((node) => (attr(node, "id") ?? "").startsWith("s-"));
    expect(markers.map((node) => attr(node, "id"))).toEqual([
      "s-all",
      `s-${choiceId("alpha")}`,
      `s-${choiceId("beta")}`,
      "s-none",
    ]);
  });

  test("a choice is named by the project's identity: B's choice id is the same after a project that sorts before B is added, the fragment of B still shows B's items only, and a fragment whose project left the page shows the whole board", async () => {
    // The renderer's own function (design D20.4's fixed name) gives the ids computed here.
    const rendered = Object.entries(renderer).find(([name]) => name.startsWith("selector"))!;
    const idOf = rendered[1] as (key: string | null) => string;
    for (const key of ["beta", "alpha", "aardvark", "caf\u00e9", null]) {
      expect(idOf(key)).toBe(choiceId(key));
    }
    expect(choiceId("beta")).toMatch(/^[a-z2-7]{12}$/u);
    const first = await parsePage(renderBoardHtml(pageAnswer(twoProjects())));
    const later = twoProjects([
      { identity: "c-0000000a", title: "Early", column: "todo", project: "aardvark" },
    ]).filter((item) => item.project !== "alpha");
    const second = await parsePage(renderBoardHtml(pageAnswer(later)));
    const beta = `s-${choiceId("beta")}`;
    const hrefs = (page: typeof first): Array<string | null> =>
      byTag(page, "a").map((a) => attr(a, "href"));
    expect(hrefs(first)).toContain(`#${beta}`);
    expect(hrefs(second)).toContain(`#${beta}`);
    expect(hrefs(second).indexOf(`#${beta}`)).toBe(hrefs(first).indexOf(`#${beta}`));
    expect(visibleItems(second, beta).map((item) => identityOf(item))).toEqual(["c-bbbbbbb1"]);
    // alpha left the page: its fragment matches no marker, so every item shows.
    const alpha = `s-${choiceId("alpha")}`;
    expect(visibleItems(second, alpha)).toHaveLength(later.length);
  });

  test("every card without a project: the page shows each in its column, and the no-project choice shows them alone", async () => {
    const items: PageItemInput[] = [
      { identity: "c-nnnnnnn1", title: "One", column: "inbox" },
      { identity: "c-nnnnnnn2", title: "Two", column: "done" },
    ];
    const page = await parsePage(renderBoardHtml(pageAnswer(items)));
    const columns = columnIdentities(page);
    expect(columns[BOARD_COLUMNS.indexOf("inbox")]).toEqual(["c-nnnnnnn1"]);
    expect(columns[BOARD_COLUMNS.indexOf("done")]).toEqual(["c-nnnnnnn2"]);
    expect(visibleItems(page, "s-none")).toHaveLength(2);
    expect(byTag(page, "a").map((a) => attr(a, "href"))).toEqual(["#s-all", "#s-none"]);
    const first = byClass(page, "item")[0]!;
    expect(textOf(childWithClass(first, "title")!)).toBe("One");
  });
});
