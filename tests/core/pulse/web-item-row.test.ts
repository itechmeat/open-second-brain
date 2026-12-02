/**
 * The item row of the pulse web page (change pulse-project-order, design
 * D5, D5a and D6; spec `pulse-web` "Each item shows its kind as an icon",
 * "Blocking work stays visible without colour", "Details open on a click
 * on the summary", "The token draws one boundary at most"), through the
 * page's own script against the fakes of `fixtures/web-dom.ts`.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { PULSE_WEB_SHELL_PATH } from "../../../src/core/pulse/web-page.ts";
import { oneProject, webBoard, webGroup, webItem } from "./fixtures/web-boards.ts";
import { elementsOf, fire, runShell, type Browser, type FakeElement } from "./fixtures/web-dom.ts";

const html = (): string => readFileSync(PULSE_WEB_SHELL_PATH, "utf8");

async function open(board: unknown): Promise<Browser> {
  const browser = runShell(html(), { board });
  await browser.flush();
  browser.sources.at(-1)?.open();
  return browser;
}

async function update(browser: Browser, board: unknown, revision: number): Promise<void> {
  browser.board = board;
  browser.sources.at(-1)?.emit(revision);
  await browser.flush();
}

const byId = (b: Browser, id: string): FakeElement => {
  const el = b.document.byId.get(id);
  if (el === undefined) throw new Error(`no #${id}`);
  return el;
};

const classed = (root: FakeElement, name: string): FakeElement[] =>
  elementsOf(root).filter((e) => (e.attributes.get("class") ?? "").split(" ").includes(name));

/** The row of the item whose token button reads `=<token>`. */
function row(b: Browser, token: string): FakeElement {
  const found = classed(byId(b, "board"), "item").find((li) =>
    classed(li, "token").some((t) => t.textContent === `=${token}`),
  );
  if (found === undefined) throw new Error(`no row of ${token}`);
  return found;
}

const KINDS = [
  ["question", "Question"],
  ["notice", "Notice"],
  ["approval", "Approval"],
  ["action", "Action"],
] as const;

describe("the kind as an icon", () => {
  test("each summary starts with its kind's icon, named by the kind word, and no row writes a kind word", async () => {
    const b = await open(
      oneProject(KINDS.map(([kind], i) => webItem({ id: `i${i}`, token: `osb${i + 1}`, kind }))),
    );
    KINDS.forEach(([kind, word], i) => {
      const r = row(b, `osb${i + 1}`);
      const line = classed(r, "summary-line")[0]!;
      const first = line.childList[0] as FakeElement;
      expect(first.tagName).toBe("svg");
      expect(first.attributes.get("aria-label")).toBe(word);
      expect(first.attributes.get("role")).toBe("img");
      expect(first.attributes.get("class")).toBe(`kind-icon kind-${kind}`);
      expect(first.attributes.has("id")).toBe(false);
      expect(r.textContent).not.toContain(word);
    });
    for (const [kind, word] of KINDS) {
      const template = byId(b, `kind-${kind}`);
      expect(template.attributes.get("aria-label")).toBe(word);
    }
    expect(html()).toMatch(/<svg id="kind-question"[^>]*>\s*<title>Question<\/title>/);
  });

  test("an unknown kind gets no icon and no text", async () => {
    const b = await open(
      oneProject([webItem({ id: "i1", token: "osb1", kind: "other" as never })]),
    );
    expect(elementsOf(row(b, "osb1")).filter((e) => e.tagName === "svg")).toEqual([]);
  });
});

describe("the waiting state and the marks", () => {
  test("a blocking item says blocking work beside its time; work goes on is not written", async () => {
    const b = await open(
      oneProject([
        webItem({ id: "i1", token: "osb1", blocked: true, waiting: "blocked" }),
        webItem({ id: "i2", token: "osb2", waiting: "continuing" }),
      ]),
    );
    const when = classed(row(b, "osb1"), "when")[0]!;
    expect(classed(when, "is-blocking").map((m) => m.textContent)).toEqual(["blocking work"]);
    expect(row(b, "osb2").textContent).not.toContain("blocking work");
    expect(byId(b, "board").textContent).not.toContain("work goes on");
    expect(byId(b, "board").textContent).not.toContain("work stopped");
  });

  test("a changing number and a former token stand under the token; deadline and stale beside the time", async () => {
    const b = await open(
      oneProject([
        webItem({
          id: "i1",
          token: "osb1",
          number_changing: true,
          former_token: "ab1",
          was_until: "2026-12-07T10:00:00.000Z",
          deadline: "2026-12-03",
          stale: true,
        }),
      ]),
    );
    const r = row(b, "osb1");
    const cell = classed(r, "token-cell")[0]!;
    const notes = classed(cell, "token-note").map((n) => n.textContent);
    expect(notes[0]).toBe("number is changing");
    expect(notes[1]?.startsWith("was =ab1 until ")).toBe(true);
    const when = classed(r, "when")[0]!.textContent;
    expect(when).toContain("due 2026-12-03");
    expect(when).toContain("no news for days");
  });

  test("the token reads =<token> with the sign apart, and copies the reply prefix", async () => {
    const b = await open(oneProject([webItem({ id: "i1", token: "osb1" })]));
    const token = classed(row(b, "osb1"), "token")[0]!;
    expect(token.textContent).toBe("=osb1");
    expect(classed(token, "token-sign").map((s) => s.textContent)).toEqual(["="]);
    fire(token, "click");
    await b.flush();
    expect(b.clipboard).toEqual(["=osb1"]);
  });
});

const detailsBoard = (extra: Partial<Parameters<typeof webItem>[0]> = {}) =>
  oneProject([
    webItem({
      id: "i1",
      token: "osb1",
      details: "Line one\nLine two",
      meanwhile: "Writing tests",
    }),
    webItem({ id: "i2", token: "osb2", ...extra }),
  ]);

describe("details open on a click on the summary", () => {
  test("an item with more is a closed details whose summary holds the icon, the text and a mark; one with nothing more has none", async () => {
    const b = await open(detailsBoard());
    const withMore = row(b, "osb1");
    const details = classed(withMore, "item-more")[0]!;
    expect(details.tagName).toBe("details");
    expect(details.open).toBe(false);
    const summary = details.childList[0] as FakeElement;
    expect(summary.tagName).toBe("summary");
    expect(classed(summary, "summary")[0]?.textContent).toBe("Summary of osb1");
    expect(classed(summary, "more-mark")).toHaveLength(1);
    expect(classed(details, "details")[0]?.textContent).toBe("Line one\nLine two");
    expect(classed(details, "meanwhile")[0]?.textContent).toBe("Meanwhile: Writing tests");
    const plain = row(b, "osb2");
    expect(elementsOf(plain).filter((e) => e.tagName === "details")).toEqual([]);
    expect(classed(plain, "more-mark")).toEqual([]);
  });

  test("the open state is kept by item id across a re-render and a reconnect", async () => {
    const b = await open(detailsBoard());
    const details = classed(row(b, "osb1"), "item-more")[0]!;
    details.open = true;
    fire(details, "toggle");
    // The board changes: a new item comes first, so positions move.
    await update(
      b,
      oneProject([
        webItem({ id: "i0", token: "osb3", details: "Other details" }),
        webItem({
          id: "i1",
          token: "osb1",
          details: "Line one\nLine two",
          meanwhile: "Writing tests",
        }),
      ]),
      2,
    );
    expect(classed(row(b, "osb1"), "item-more")[0]?.open).toBe(true);
    expect(classed(row(b, "osb3"), "item-more")[0]?.open).toBe(false);
    b.sources.at(-1)?.fail(true);
    b.runTimers();
    await b.flush();
    b.sources.at(-1)?.open();
    await update(
      b,
      oneProject([
        webItem({
          id: "i1",
          token: "osb1",
          details: "Line one\nLine two",
          meanwhile: "Writing tests",
        }),
      ]),
      0,
    );
    const reopened = classed(row(b, "osb1"), "item-more")[0]!;
    expect(reopened.open).toBe(true);
    reopened.open = false;
    fire(reopened, "toggle");
    await update(
      b,
      oneProject([webItem({ id: "i1", token: "osb1", details: "Line one\nLine two" })]),
      1,
    );
    expect(classed(row(b, "osb1"), "item-more")[0]?.open).toBe(false);
  });
});

const closed = (id: string, token: string) =>
  webItem({
    id,
    token,
    section: "closed",
    state: "done",
    needs_owner: false,
    closed_at: "2026-11-30T11:00:00.000Z",
  });
const closedBoard = (more = 13) =>
  webBoard([
    webGroup({
      id: "p-a",
      name: "alpha",
      items: [
        webItem({ id: "a1", token: "al1" }),
        closed("a2", "al2"),
        closed("a3", "al3"),
        closed("a4", "al4"),
      ],
      closed_count: more,
    }),
    webGroup({ id: "p-b", name: "beta", items: [webItem({ id: "b1", token: "be1" })] }),
  ]);

const tailOf = (b: Browser, name: string): FakeElement | undefined => {
  const section = classed(byId(b, "board"), "group").find((g) =>
    elementsOf(g).some((e) => e.tagName === "h2" && e.textContent.startsWith(name)),
  );
  return section === undefined ? undefined : classed(section, "closed")[0];
};

describe("the closed tail opens on a click (the owner's request)", () => {
  test("collapsed to its one line with the count; the items and the rest inside; none with nothing closed", async () => {
    const b = await open(closedBoard());
    const tail = tailOf(b, "alpha")!;
    expect(tail.tagName).toBe("details");
    expect(tail.open).toBe(false);
    const summary = tail.childList[0] as FakeElement;
    expect(summary.tagName).toBe("summary");
    expect(classed(summary, "closed-title")[0]?.textContent).toBe("Closed: 16");
    expect(classed(summary, "more-mark")).toHaveLength(1);
    expect(classed(tail, "closed-more")[0]?.textContent).toBe("and 13 more");
    expect(elementsOf(tail).filter((e) => e.tagName === "li")).toHaveLength(3);
    expect(tailOf(b, "beta")).toBeUndefined();
  });

  test("its open state is kept per project across a re-render and a reconnect", async () => {
    const b = await open(closedBoard());
    const tail = tailOf(b, "alpha")!;
    tail.open = true;
    fire(tail, "toggle");
    await update(b, closedBoard(14), 2);
    expect(tailOf(b, "alpha")?.open).toBe(true);
    b.sources.at(-1)?.fail(true);
    b.runTimers();
    await b.flush();
    b.sources.at(-1)?.open();
    await update(b, closedBoard(15), 0);
    const again = tailOf(b, "alpha")!;
    expect(again.open).toBe(true);
    again.open = false;
    fire(again, "toggle");
    await update(b, closedBoard(16), 1);
    expect(tailOf(b, "alpha")?.open).toBe(false);
  });
});

/** A project's work lines: `n` session blocks and `more` beyond them. */
const linesBoard = (n: number, more = 0) =>
  webBoard([
    webGroup({
      id: "p-a",
      name: "alpha",
      items: [
        webItem({ id: "a1", token: "al1" }),
        webItem({
          id: "a2",
          token: "al2",
          section: "closed",
          state: "done",
          needs_owner: false,
          closed_at: "2026-11-30T11:00:00.000Z",
        }),
      ],
      sessions: Array.from({ length: n }, (_, i) => ({
        label: `agent-${i}`,
        tag: null,
        lines: { now: `Now of ${i}`, recent: [`Recent of ${i}`], next: [`Next of ${i}`] },
      })),
      more_sessions: more,
    }),
    webGroup({ id: "p-b", name: "beta", items: [webItem({ id: "b1", token: "be1" })] }),
  ]);

const linesOf = (b: Browser, name: string): FakeElement | undefined => {
  const section = classed(byId(b, "board"), "group").find((g) =>
    elementsOf(g).some((e) => e.tagName === "h2" && e.textContent.startsWith(name)),
  );
  return section === undefined ? undefined : classed(section, "lines")[0];
};

describe("the work lines open on a click (the owner's request)", () => {
  test("collapsed to one line naming the live sessions; the blocks and the rest inside; none without lines", async () => {
    const b = await open(linesBoard(2, 1));
    const box = linesOf(b, "alpha")!;
    expect(box.tagName).toBe("details");
    expect(box.open).toBe(false);
    const summary = box.childList[0] as FakeElement;
    expect(summary.tagName).toBe("summary");
    expect(classed(summary, "lines-title")[0]?.textContent).toBe("Work lines: 3 sessions");
    expect(classed(summary, "more-mark")).toHaveLength(1);
    expect(classed(box, "lines-source")).toHaveLength(2);
    expect(classed(box, "lines-more")[0]?.textContent).toBe("1 more session");
    expect(linesOf(b, "beta")).toBeUndefined();
    const one = await open(linesBoard(1));
    expect(classed(linesOf(one, "alpha")!, "lines-title")[0]?.textContent).toBe(
      "Work lines: 1 session",
    );
  });

  test("in the card after what waits for the owner and before the closed line", async () => {
    const b = await open(linesBoard(1));
    const section = classed(byId(b, "board"), "group")[0]!;
    const parts = elementsOf(section)
      .map((e) => e.attributes.get("class") ?? "")
      .filter((c) => ["items asks", "lines", "closed"].includes(c));
    expect(parts).toEqual(["items asks", "lines", "closed"]);
  });

  test("its open state is kept per project across a re-render and a reconnect", async () => {
    const b = await open(linesBoard(2));
    const box = linesOf(b, "alpha")!;
    box.open = true;
    fire(box, "toggle");
    await update(b, linesBoard(3), 2);
    expect(linesOf(b, "alpha")?.open).toBe(true);
    b.sources.at(-1)?.fail(true);
    b.runTimers();
    await b.flush();
    b.sources.at(-1)?.open();
    await update(b, linesBoard(3), 0);
    const again = linesOf(b, "alpha")!;
    expect(again.open).toBe(true);
    again.open = false;
    fire(again, "toggle");
    await update(b, linesBoard(2), 1);
    expect(linesOf(b, "alpha")?.open).toBe(false);
  });
});
