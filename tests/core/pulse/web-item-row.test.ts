/**
 * The item row of the pulse web page (change pulse-project-order, design
 * D5, D5a and D6; spec `pulse-web` "Each item shows its kind as an icon",
 * "Blocking work stays visible without colour", "Details open on a click
 * on the summary", "The token draws one boundary at most"; change
 * pulse-notices, design D6 "The icon of an item that blocks work", spec
 * `pulse-web` "An item that blocks work shows the blocker's icon"),
 * through the page's own script against the fakes of
 * `fixtures/web-dom.ts`.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { PULSE_WEB_SHELL_PATH } from "../../../src/core/pages/pulse/web-page.ts";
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

async function open(
  board: unknown,
  options: { permission?: "default" | "granted" | "denied" } = {},
): Promise<Browser> {
  const browser = runShell(html(), { board, ...options });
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
      oneProject(KINDS.map(([kind], i) => webItem({ id: `i${i}`, token: `o2b${i + 1}`, kind }))),
    );
    KINDS.forEach(([kind, word], i) => {
      const r = row(b, `o2b${i + 1}`);
      const line = classed(r, "summary-line")[0]!;
      const first = line.fakeNodes[0] as FakeElement;
      expect(first.tagName).toBe("svg");
      expect(first.fakeAttributes.get("aria-label")).toBe(word);
      expect(first.fakeAttributes.get("role")).toBe("img");
      expect(first.fakeAttributes.get("class")).toBe(`kind-icon kind-${kind}`);
      expect(first.fakeAttributes.has("id")).toBe(false);
      // The word is the icon's name and tooltip only: no text of the row writes it.
      expect(first.querySelector("title")?.textContent).toBe(word);
      const written = textsOf(r).filter((t) => t.parent.tagName !== "title");
      expect(written.map((t) => t.text).join(" ")).not.toContain(word);
    });
    for (const [kind, word] of KINDS) {
      const template = byId(b, `kind-${kind}`);
      expect(template.fakeAttributes.get("aria-label")).toBe(word);
    }
    expect(html()).toMatch(/<svg id="kind-question"[^>]*>\s*<title>Question<\/title>/);
  });

  test("an unknown kind gets no icon and no text", async () => {
    const b = await open(
      oneProject([webItem({ id: "i1", token: "o2b1", kind: "other" as never })]),
    );
    expect(elementsOf(row(b, "o2b1")).filter((e) => e.tagName === "svg")).toEqual([]);
  });
});

/** The icon that starts the summary line of the row of `token`. */
const iconOf = (b: Browser, token: string): FakeElement => {
  const first = classed(row(b, token), "summary-line")[0]!.fakeNodes[0];
  if (first === undefined || !("tagName" in first)) throw new Error(`no icon on ${token}`);
  return first;
};

const ASKS = [
  ["question", "Question"],
  ["approval", "Approval"],
  ["action", "Action"],
] as const;

/** One blocked and one unblocked item of each kind that can block. */
const asksBoard = () =>
  oneProject(
    ASKS.flatMap(([kind], i) => [
      webItem({ id: `b${i}`, token: `o2b${i + 1}`, kind, blocked: true, waiting: "blocked" }),
      webItem({ id: `u${i}`, token: `o2b${i + 11}`, kind }),
    ]),
  );

describe("the icon of an item that blocks work (change pulse-notices, D6)", () => {
  test("a blocked question, approval and action show the blocker's icon, named by the kind and the state", async () => {
    const b = await open(asksBoard());
    ASKS.forEach(([, word], i) => {
      const icon = iconOf(b, `o2b${i + 1}`);
      expect(icon.tagName).toBe("svg");
      expect(icon.fakeAttributes.get("class")).toBe("kind-icon kind-blocking");
      expect(icon.fakeAttributes.get("role")).toBe("img");
      expect(icon.fakeAttributes.get("aria-label")).toBe(`${word}, blocking work`);
      // The same words are the tooltip: the title element of the icon.
      expect(icon.querySelector("title")?.textContent).toBe(`${word}, blocking work`);
      expect(icon.fakeAttributes.has("id")).toBe(false);
      // One icon in the row: the blocker's stands in the place of the kind's.
      expect(elementsOf(row(b, `o2b${i + 1}`)).filter((e) => e.tagName === "svg")).toHaveLength(1);
      expect(row(b, `o2b${i + 1}`).fakeAttributes.get("class")).toBe("item is-blocked");
    });
  });

  test("an item that does not block keeps the icon of its kind", async () => {
    const b = await open(asksBoard());
    ASKS.forEach(([kind, word], i) => {
      const icon = iconOf(b, `o2b${i + 11}`);
      expect(icon.fakeAttributes.get("class")).toBe(`kind-icon kind-${kind}`);
      expect(icon.fakeAttributes.get("aria-label")).toBe(word);
      expect(icon.querySelector("title")?.textContent).toBe(word);
    });
  });

  test("the blocker's icon is one template beside the four kinds, and a row never renames it", async () => {
    const b = await open(asksBoard());
    const template = byId(b, "kind-blocking");
    expect(template.tagName).toBe("svg");
    expect(template.fakeAttributes.get("class")).toBe("kind-icon kind-blocking");
    expect(template.fakeAttributes.get("aria-label")).toBe("Blocking work");
    expect(template.querySelector("title")?.textContent).toBe("Blocking work");
    const icons = /<div class="kind-icons" hidden>([\s\S]*?)<\/div>/.exec(html())?.[1] ?? "";
    expect([...icons.matchAll(/<svg id="([a-z-]+)"/g)].map((m) => m[1])).toEqual([
      "kind-question",
      "kind-notice",
      "kind-approval",
      "kind-action",
      "kind-blocking",
    ]);
    expect(icons).toMatch(/<svg id="kind-blocking"[^>]*>\s*<title>Blocking work<\/title>/);
    // Every icon is drawn on the same square of 20 by 20.
    expect(icons.match(/viewBox="0 0 20 20"/g)).toHaveLength(5);
  });

  test("an item that stops blocking on the next board gets the icon of its kind back", async () => {
    const b = await open(
      oneProject([
        webItem({ id: "i1", token: "o2b1", kind: "approval", blocked: true, waiting: "blocked" }),
      ]),
    );
    expect(iconOf(b, "o2b1").fakeAttributes.get("aria-label")).toBe("Approval, blocking work");
    await update(b, oneProject([webItem({ id: "i1", token: "o2b1", kind: "approval" })]), 2);
    const icon = iconOf(b, "o2b1");
    expect(icon.fakeAttributes.get("class")).toBe("kind-icon kind-approval");
    expect(icon.fakeAttributes.get("aria-label")).toBe("Approval");
    expect(icon.querySelector("title")?.textContent).toBe("Approval");
    await update(
      b,
      oneProject([
        webItem({ id: "i1", token: "o2b1", kind: "approval", blocked: true, waiting: "blocked" }),
      ]),
      3,
    );
    expect(iconOf(b, "o2b1").fakeAttributes.get("class")).toBe("kind-icon kind-blocking");
  });

  test("a notice never has it, and an answered item keeps the icon of its kind", async () => {
    const b = await open(
      oneProject([
        webItem({ id: "n1", token: "o2b1", kind: "notice", blocked: true, waiting: "blocked" }),
        webItem({
          id: "a1",
          token: "o2b2",
          kind: "approval",
          section: "answered",
          state: "answered",
          needs_owner: false,
          answer: "Yes",
          blocked: true,
          waiting: "blocked",
        }),
      ]),
    );
    expect(iconOf(b, "o2b1").fakeAttributes.get("class")).toBe("kind-icon kind-notice");
    expect(iconOf(b, "o2b1").fakeAttributes.get("aria-label")).toBe("Notice");
    expect(iconOf(b, "o2b2").fakeAttributes.get("class")).toBe("kind-icon kind-approval");
    expect(iconOf(b, "o2b2").fakeAttributes.get("aria-label")).toBe("Approval");
  });

  test("a blocked row that is also highlighted keeps the blocker's icon and its name", async () => {
    const b = await open(
      oneProject([webItem({ id: "i1", token: "o2b1", blocked: true, waiting: "blocked" })]),
      { permission: "granted" },
    );
    await update(
      b,
      oneProject([
        webItem({
          id: "i1",
          token: "o2b1",
          blocked: true,
          waiting: "blocked",
          last_change: {
            id: "c1",
            at: "2026-11-30T11:00:00.000Z",
            op: "edited",
            text: "More facts",
          },
        }),
      ]),
      2,
    );
    expect(b.notifications).toHaveLength(1);
    (b.notifications[0] as unknown as { onclick?: () => void }).onclick?.();
    const r = row(b, "o2b1");
    expect(r.classList.contains("is-blocked")).toBe(true);
    expect(r.classList.contains("is-highlighted")).toBe(true);
    expect(iconOf(b, "o2b1").fakeAttributes.get("aria-label")).toBe("Question, blocking work");
  });

  test("a blocked item of an unknown kind gets the blocker's icon, named with the kind's own word", async () => {
    const b = await open(
      oneProject([webItem({ id: "i1", token: "o2b1", kind: "other" as never, blocked: true })]),
    );
    const icon = iconOf(b, "o2b1");
    expect(icon.tagName).toBe("svg");
    expect(icon.fakeAttributes.get("class")).toBe("kind-icon kind-blocking");
    // The kind's own word names it, the page's table having none.
    expect(icon.fakeAttributes.get("aria-label")).toBe("other, blocking work");
    expect(icon.querySelector("title")?.textContent).toBe("other, blocking work");
    expect(elementsOf(row(b, "o2b1")).filter((e) => e.tagName === "svg")).toHaveLength(1);
  });
});

describe("the waiting state and the marks", () => {
  test("a blocking item says blocking work beside its time; work goes on is not written", async () => {
    const b = await open(
      oneProject([
        webItem({ id: "i1", token: "o2b1", blocked: true, waiting: "blocked" }),
        webItem({ id: "i2", token: "o2b2", waiting: "continuing" }),
      ]),
    );
    const when = classed(row(b, "o2b1"), "when")[0]!;
    expect(classed(when, "is-blocking").map((m) => m.textContent)).toEqual(["blocking work"]);
    expect(row(b, "o2b2").textContent).not.toContain("blocking work");
    expect(byId(b, "board").textContent).not.toContain("work goes on");
    expect(byId(b, "board").textContent).not.toContain("work stopped");
  });

  test("a changing number and a former token stand under the token; deadline and stale beside the time", async () => {
    const b = await open(
      oneProject([
        webItem({
          id: "i1",
          token: "o2b1",
          number_changing: true,
          former_token: "ab1",
          was_until: "2026-12-07T10:00:00.000Z",
          deadline: "2026-12-03",
          stale: true,
        }),
      ]),
    );
    const r = row(b, "o2b1");
    const cell = classed(r, "token-cell")[0]!;
    const notes = classed(cell, "token-note").map((n) => n.textContent);
    expect(notes[0]).toBe("number is changing");
    expect(notes[1]?.startsWith("was =ab1 until ")).toBe(true);
    const when = classed(r, "when")[0]!.textContent;
    expect(when).toContain("due 2026-12-03");
    expect(when).toContain("no news for days");
  });

  test("the token reads =<token> with the sign apart, and copies the reply prefix", async () => {
    const b = await open(oneProject([webItem({ id: "i1", token: "o2b1" })]));
    const token = classed(row(b, "o2b1"), "token")[0]!;
    expect(token.textContent).toBe("=o2b1");
    expect(classed(token, "token-sign").map((s) => s.textContent)).toEqual(["="]);
    fire(token, "click");
    await b.flush();
    expect(b.clipboard).toEqual(["=o2b1"]);
  });
});

const detailsBoard = (extra: Partial<Parameters<typeof webItem>[0]> = {}) =>
  oneProject([
    webItem({
      id: "i1",
      token: "o2b1",
      details: "Line one\nLine two",
      meanwhile: "Writing tests",
    }),
    webItem({ id: "i2", token: "o2b2", ...extra }),
  ]);

describe("details open on a click on the summary", () => {
  test("an item with more is a closed details whose summary holds the icon, the text and a mark; one with nothing more has none", async () => {
    const b = await open(detailsBoard());
    const withMore = row(b, "o2b1");
    const details = classed(withMore, "item-more")[0]!;
    expect(details.tagName).toBe("details");
    expect(details.open).toBe(false);
    const summary = details.fakeNodes[0] as FakeElement;
    expect(summary.tagName).toBe("summary");
    expect(classed(summary, "summary")[0]?.textContent).toBe("Summary of o2b1");
    expect(classed(summary, "more-mark")).toHaveLength(1);
    // The details are a paragraph of two lines: each line as text, a line break between.
    const paragraph = classed(details, "details")[0]!.fakeNodes[0] as FakeElement;
    expect(paragraph.tagName).toBe("p");
    expect(textsOf(paragraph).map((t) => t.text)).toEqual(["Line one", "Line two"]);
    expect(classed(details, "meanwhile")[0]?.textContent).toBe("Meanwhile: Writing tests");
    const plain = row(b, "o2b2");
    expect(elementsOf(plain).filter((e) => e.tagName === "details")).toEqual([]);
    expect(classed(plain, "more-mark")).toEqual([]);
  });

  test("the open state is kept by item id across a re-render and a reconnect", async () => {
    const b = await open(detailsBoard());
    const details = classed(row(b, "o2b1"), "item-more")[0]!;
    details.open = true;
    fire(details, "toggle");
    // The board changes: a new item comes first, so positions move.
    await update(
      b,
      oneProject([
        webItem({ id: "i0", token: "o2b3", details: "Other details" }),
        webItem({
          id: "i1",
          token: "o2b1",
          details: "Line one\nLine two",
          meanwhile: "Writing tests",
        }),
      ]),
      2,
    );
    expect(classed(row(b, "o2b1"), "item-more")[0]?.open).toBe(true);
    expect(classed(row(b, "o2b3"), "item-more")[0]?.open).toBe(false);
    b.sources.at(-1)?.fakeFail(true);
    b.runTimers();
    await b.flush();
    b.sources.at(-1)?.fakeOpen();
    await update(
      b,
      oneProject([
        webItem({
          id: "i1",
          token: "o2b1",
          details: "Line one\nLine two",
          meanwhile: "Writing tests",
        }),
      ]),
      0,
    );
    const reopened = classed(row(b, "o2b1"), "item-more")[0]!;
    expect(reopened.open).toBe(true);
    reopened.open = false;
    fire(reopened, "toggle");
    await update(
      b,
      oneProject([webItem({ id: "i1", token: "o2b1", details: "Line one\nLine two" })]),
      1,
    );
    expect(classed(row(b, "o2b1"), "item-more")[0]?.open).toBe(false);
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
    const summary = tail.fakeNodes[0] as FakeElement;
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
    b.sources.at(-1)?.fakeFail(true);
    b.runTimers();
    await b.flush();
    b.sources.at(-1)?.fakeOpen();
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
    const summary = box.fakeNodes[0] as FakeElement;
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
      .map((e) => e.fakeAttributes.get("class") ?? "")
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
    b.sources.at(-1)?.fakeFail(true);
    b.runTimers();
    await b.flush();
    b.sources.at(-1)?.fakeOpen();
    await update(b, linesBoard(3), 0);
    const again = linesOf(b, "alpha")!;
    expect(again.open).toBe(true);
    again.open = false;
    fire(again, "toggle");
    await update(b, linesBoard(2), 1);
    expect(linesOf(b, "alpha")?.open).toBe(false);
  });
});
