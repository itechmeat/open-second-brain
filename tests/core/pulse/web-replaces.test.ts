/**
 * The line "Replaces ..." under a successor's summary and the "replaced
 * by" word of the closed tail (change pulse-notices, D9.2; spec
 * `pulse-web` "A successor shows the notices it replaced"), through the
 * page's own script against the fakes of `fixtures/web-dom.ts`.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { PULSE_WEB_SHELL_PATH } from "../../../src/core/pages/pulse/web-page.ts";
import type { PulseWebReplacedNotice } from "../../../src/core/pages/pulse/web-page.ts";
import { oneProject, webBoard, webGroup, webItem } from "./fixtures/web-boards.ts";
import {
  elementsOf,
  fire,
  runShell,
  textsOf,
  type Browser,
  type FakeElement,
} from "./fixtures/web-dom.ts";

const html = (): string => readFileSync(PULSE_WEB_SHELL_PATH, "utf8");

async function open(board: unknown): Promise<Browser> {
  const browser = runShell(html(), { board });
  await browser.flush();
  browser.sources.at(-1)?.fakeOpen();
  return browser;
}

async function update(browser: Browser, board: unknown, revision: number): Promise<void> {
  browser.board = board;
  browser.sources.at(-1)?.fakeEmit(revision);
  await browser.flush();
}

const byId = (b: Browser, id: string): FakeElement => {
  const el = b.document.fakeById.get(id);
  if (el === undefined) throw new Error(`no #${id}`);
  return el;
};

const classed = (root: FakeElement, name: string): FakeElement[] =>
  elementsOf(root).filter((e) => (e.fakeAttributes.get("class") ?? "").split(" ").includes(name));

const board = (b: Browser): FakeElement => byId(b, "board");

/** The row of the item whose token button reads `=<token>`. */
function row(b: Browser, token: string): FakeElement {
  const found = classed(board(b), "item")
    .concat(classed(board(b), "item is-blocked"))
    .find((li) => classed(li, "token").some((t) => t.textContent === `=${token}`));
  if (found === undefined) throw new Error(`no row of ${token}`);
  return found;
}

/** The closed item of `token` in the closed tail. */
function closedItem(b: Browser, token: string): FakeElement {
  const found = classed(board(b), "closed-item").find((li) =>
    classed(li, "closed-token").some((t) => t.textContent === `=${token}`),
  );
  if (found === undefined) throw new Error(`no closed item of ${token}`);
  return found;
}

const replaced = (
  token: string,
  over: Partial<PulseWebReplacedNotice> = {},
): PulseWebReplacedNotice => ({
  token,
  summary: `Summary of ${token}`,
  details: "Why:\n1) the lock is stale\n2) the cache is cold",
  replaced_at: "2026-11-30T11:00:00.000Z",
  ...over,
});

const successor = (replaces: ReadonlyArray<PulseWebReplacedNotice>) =>
  webItem({
    id: "s1",
    token: "o2b9",
    kind: "notice",
    section: "news",
    needs_owner: false,
    summary: "The import fix is merged",
    replaces,
  });

describe("the Replaces line of a successor", () => {
  test("one predecessor: a closed disclosure under the summary, the token, the summary, the details as blocks", async () => {
    const b = await open(oneProject([successor([replaced("o2b7")])]));
    const box = classed(row(b, "o2b9"), "replaces")[0];
    expect(box?.tagName).toBe("details");
    expect(box?.open).toBe(false);
    const summary = classed(box!, "replaces-summary")[0]!;
    // The token is written with its sign, as everywhere on the page, and
    // the line carries the chevron of the page's other disclosures.
    expect(summary.textContent).toBe("Replaces =o2b7");
    const marks = classed(summary, "more-mark");
    expect(marks).toHaveLength(1);
    expect(marks[0]!.getAttribute("aria-hidden")).toBe("true");
    expect(marks[0]!.textContent).toBe("");
    box!.open = true;
    fire(box!, "toggle");
    await b.flush();
    const entries = classed(box!, "replaced");
    expect(entries).toHaveLength(1);
    const [token, text] = entries[0]!.fakeNodes as [FakeElement, FakeElement];
    expect(token.textContent).toBe("=o2b7");
    expect(text.textContent).toBe("Summary of o2b7");
    // The predecessor's details are drawn as the blocks are, a paragraph
    // and an ordered list of two items.
    const details = classed(entries[0]!, "details")[0]!;
    expect(elementsOf(details).map((e) => e.tagName)).toContain("ol");
    // Every record text is a text node: no element is built from it.
    expect(textsOf(box!).map((t) => t.text)).toContain("Summary of o2b7");
  });

  test("three predecessors: the line names all three tokens in order", async () => {
    const b = await open(
      oneProject([successor([replaced("fx26"), replaced("fx29"), replaced("fx31")])]),
    );
    const box = classed(row(b, "o2b9"), "replaces")[0]!;
    expect(classed(box, "replaces-summary")[0]!.textContent).toBe("Replaces =fx26, =fx29, =fx31");
    box.open = true;
    await b.flush();
    expect(classed(box, "replaced")).toHaveLength(3);
  });

  test("markup in a predecessor's text stays text", async () => {
    const b = await open(
      oneProject([
        successor([replaced("o2b7", { summary: "<b>x</b> and [a](http://x)", details: null })]),
      ]),
    );
    const box = classed(row(b, "o2b9"), "replaces")[0]!;
    box.open = true;
    await b.flush();
    expect(textsOf(box!).map((t) => t.text)).toContain("<b>x</b> and [a](http://x)");
    for (const tag of ["b", "a", "img"]) {
      expect(elementsOf(box!).map((el) => el.tagName)).not.toContain(tag);
    }
  });

  test("the open state is kept across a board update, and a closed one is not opened", async () => {
    const item = successor([replaced("o2b7")]);
    const b = await open(oneProject([item]));
    const box = classed(row(b, "o2b9"), "replaces")[0]!;
    box.open = true;
    fire(box, "toggle");
    await b.flush();
    await update(b, oneProject([item]), 2);
    expect(classed(row(b, "o2b9"), "replaces")[0]!.open).toBe(true);
    await update(b, oneProject([item]), 3);
    const again = classed(row(b, "o2b9"), "replaces")[0]!;
    again.open = false;
    fire(again, "toggle");
    await b.flush();
    await update(b, oneProject([item]), 4);
    expect(classed(row(b, "o2b9"), "replaces")[0]!.open).toBe(false);
  });

  test("no item without replaces draws the line, and the earlier shape draws as before", async () => {
    const b = await open(
      oneProject([
        successor([]),
        webItem({ id: "q1", token: "o2b2", summary: "A plain question" }),
      ]),
    );
    expect(classed(board(b), "replaces")).toEqual([]);
    expect(board(b).textContent).not.toContain("Replaces");
    const earlier = webItem({
      id: "s2",
      token: "o2b3",
      kind: "notice",
      section: "news",
      needs_owner: false,
      replaces: [],
      replaced_by: null,
    });
    const b2 = await open(oneProject([earlier]));
    expect(classed(board(b2), "replaces")).toEqual([]);
  });

  test("a summary is reachable from the keyboard: a focusable summary of a native disclosure", async () => {
    const b = await open(oneProject([successor([replaced("o2b7")])]));
    const summary = classed(row(b, "o2b9"), "replaces-summary")[0]!;
    expect(summary.tagName).toBe("summary");
  });
});

/** A closed tail of four: a replaced notice, a notice the owner ended, an ask that is done and a withdrawn ask. */
const closedPair = (): unknown =>
  webBoard([
    webGroup({
      id: "g",
      name: "open-second-brain",
      items: [
        webItem({
          id: "r1",
          token: "o2b7",
          kind: "notice",
          section: "closed",
          state: "withdrawn",
          withdrawn: true,
          needs_owner: false,
          closed_at: "2026-11-30T11:00:00.000Z",
          summary: "The old notice",
          replaced_by: "o2b9",
        }),
        webItem({
          id: "r2",
          token: "o2b6",
          kind: "notice",
          section: "closed",
          state: "done",
          needs_owner: false,
          closed_at: "2026-11-30T10:00:00.000Z",
          summary: "The owner's notice",
        }),
        webItem({
          id: "r3",
          token: "o2b5",
          kind: "question",
          section: "closed",
          state: "done",
          needs_owner: false,
          closed_at: "2026-11-30T09:00:00.000Z",
          summary: "An answered question",
        }),
        webItem({
          id: "r4",
          token: "o2b4",
          kind: "approval",
          section: "closed",
          state: "withdrawn",
          withdrawn: true,
          needs_owner: false,
          closed_at: "2026-11-30T08:00:00.000Z",
          summary: "A withdrawn approval",
        }),
      ],
    }),
  ]);

describe("the closed tail of a replaced notice", () => {
  test("reads replaced by the successor's token, and never seen", async () => {
    const b = await open(closedPair());
    const replacedItem = closedItem(b, "o2b7");
    expect(classed(replacedItem, "closed-state")[0]!.textContent).toBe("replaced by o2b9");
    const seen = closedItem(b, "o2b6");
    expect(classed(seen, "closed-state")[0]!.textContent).toBe("seen");
    expect(board(b).textContent).not.toContain("replaced by o2b9 seen");
  });

  test("the successor's token is a part of its own in the state, and the row is marked as replaced", async () => {
    const b = await open(closedPair());
    const replacedItem = closedItem(b, "o2b7");
    // The token keeps its case and stays beside its words: the style reads this class.
    const by = classed(classed(replacedItem, "closed-state")[0]!, "closed-by");
    expect(by.map((e) => e.textContent)).toEqual(["o2b9"]);
    expect(by[0]!.getAttribute("dir")).toBe("ltr");
    const rows = classed(board(b), "closed-item");
    expect(rows.map((r) => r.classList.contains("is-replaced"))).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  test("an opened closed item says its state as its first line: replaced by, seen, done and withdrawn", async () => {
    const b = await open(closedPair());
    const lines = classed(board(b), "closed-item").map((item) => {
      const body = classed(item, "closed-body")[0]!;
      const first = body.children[0]!;
      return { cls: first.getAttribute("class"), text: first.textContent };
    });
    expect(lines).toEqual([
      { cls: "closed-outcome", text: "replaced by o2b9" },
      { cls: "closed-outcome", text: "seen" },
      { cls: "closed-outcome", text: "done" },
      { cls: "closed-outcome", text: "withdrawn" },
    ]);
    // The state of the row is one of the page's fixed words: the token is its only record text.
    const first = classed(board(b), "closed-outcome")[0]!;
    expect(classed(first, "closed-by").map((e) => e.textContent)).toEqual(["o2b9"]);
  });
});
