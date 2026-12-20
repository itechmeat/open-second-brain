/**
 * The block of open notices in a project card (change pulse-notices, D6;
 * spec `pulse-web` "Open notices stand in a block of their own"): under
 * the asks and the answered items, headed "News: N", the five most
 * recently raised shown and the rest behind one "N more" line that stays
 * open per project; no block and no heading at none; the four counts of
 * the header, the card's news count, the closed tail's "seen", the footer
 * sentence, and a notice row with no due mark and no stale mark.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { PULSE_WEB_SHELL_PATH } from "../../../src/core/pages/pulse/web-page.ts";
import { webBoard, webGroup, webItem, type PulseWebItem } from "./fixtures/web-boards.ts";
import {
  elementsOf,
  fire,
  runShell,
  textsOf,
  type Browser,
  type FakeElement,
} from "./fixtures/web-dom.ts";

const html = (): string => readFileSync(PULSE_WEB_SHELL_PATH, "utf8");

/** An open notice of the project, raised as the newest of the board. */
function notice(id: string, token: string, over: Partial<PulseWebItem> = {}): PulseWebItem {
  return webItem({
    id,
    token,
    kind: "notice",
    needs_owner: false,
    section: "news",
    summary: `Notice ${token}`,
    last_change: {
      id: `c-${id}`,
      at: "2026-11-30T10:00:00.000Z",
      op: "raised",
      text: `Raised ${token}`,
    },
    ...over,
  });
}

/** Two asks and `n` notices, the most recently raised first in the document. */
function burst(n: number): PulseWebItem[] {
  return [
    webItem({ id: "ask-1", token: "o2b1", summary: "First ask" }),
    webItem({ id: "ask-2", token: "o2b2", summary: "Second ask" }),
    ...Array.from({ length: n }, (_, i): PulseWebItem => notice(`n${n - i}`, `o2b${n + 2 - i}`)),
  ];
}

/** The project card of a board of two asks and `n` notices. */
const burstBoard = (n: number) =>
  webBoard([webGroup({ id: "p-o2b", name: "open-second-brain", items: burst(n) })], {
    counts: { waiting_for_owner: 2, news: n, blocking_work: 0, closed_recently: 0 },
  });

async function open(board: unknown): Promise<Browser> {
  const b = runShell(html(), { board });
  await b.flush();
  b.sources.at(-1)?.fakeOpen();
  return b;
}

const byId = (b: Browser, id: string): FakeElement => {
  const el = b.document.fakeById.get(id);
  if (el === undefined) throw new Error(`no #${id}`);
  return el;
};

const withClass = (root: FakeElement, name: string): FakeElement[] =>
  elementsOf(root).filter((e) => (e.fakeAttributes.get("class") ?? "").split(" ").includes(name));

/** The item lists below `root` whose class is exactly `name` ("items news", "items asks"). */
const listOf = (root: FakeElement, name: string): FakeElement[] =>
  elementsOf(root).filter((e) => (e.fakeAttributes.get("class") ?? "") === name);

/** The summaries of the rows of an item list. */
const rowsOf = (list: FakeElement): string[] =>
  withClass(list, "summary").map((s) => s.textContent);

describe("the news block", () => {
  test("stands under the asks and the answered items, headed News: N, newest first", async () => {
    const b = await open(burstBoard(7));
    const card = withClass(byId(b, "board"), "group")[0] as FakeElement;
    const order = elementsOf(card)
      .filter((e) =>
        ["items asks", "items answered", "items news", "news-rest"].includes(
          e.fakeAttributes.get("class") ?? "",
        ),
      )
      .map((e) => e.fakeAttributes.get("class"));
    expect(order).toEqual(["items asks", "items news", "news-rest", "items news"]);
    const head = withClass(card, "sub-head").map((h) => h.textContent);
    expect(head).toEqual(["News: 7"]);
    const shown = listOf(card, "items news").flatMap((list) => rowsOf(list));
    expect(shown).toEqual([
      "Notice o2b9",
      "Notice o2b8",
      "Notice o2b7",
      "Notice o2b6",
      "Notice o2b5",
      "Notice o2b4",
      "Notice o2b3",
    ]);
    expect(rowsOf(listOf(card, "items asks")[0] as FakeElement)).toEqual([
      "First ask",
      "Second ask",
    ]);
  });

  test("the five newest are shown and the rest stand behind one line N more, kept open per project", async () => {
    const b = await open(burstBoard(7));
    const card = withClass(byId(b, "board"), "group")[0] as FakeElement;
    const rest = withClass(card, "news-rest")[0] as FakeElement;
    expect(rest).toBeDefined();
    const title = withClass(rest, "news-rest-title")[0] as FakeElement;
    expect(title.textContent).toBe("2 more");
    expect(rest.open).toBe(false);
    expect(rowsOf(listOf(rest, "items news")[0] as FakeElement)).toEqual([
      "Notice o2b4",
      "Notice o2b3",
    ]);
    // The owner opens the line, a board arrives, the rebuilt page keeps it open.
    rest.open = true;
    fire(rest, "toggle");
    b.board = burstBoard(7);
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    const kept = withClass(byId(b, "board"), "news-rest")[0] as FakeElement;
    expect(kept.open).toBe(true);
    kept.open = false;
  });

  test("five notices or fewer are shown whole, with no such line", async () => {
    const b = await open(burstBoard(5));
    const card = withClass(byId(b, "board"), "group")[0] as FakeElement;
    expect(withClass(card, "news-rest")).toHaveLength(0);
    expect(listOf(card, "items news").flatMap((list) => rowsOf(list))).toHaveLength(5);
  });

  test("a project with no open notice shows no block and no heading for one", async () => {
    const b = await open(burstBoard(0));
    const card = withClass(byId(b, "board"), "group")[0] as FakeElement;
    expect(withClass(card, "sub-head")).toHaveLength(0);
    expect(listOf(card, "items news")).toHaveLength(0);
    expect(withClass(card, "news-rest")).toHaveLength(0);
  });

  test("no ask, only news: the card says nothing waits and then shows the block", async () => {
    const b = await open(
      webBoard(
        [webGroup({ id: "p-o2b", name: "open-second-brain", items: [notice("n3", "o2b3")] })],
        { counts: { waiting_for_owner: 0, news: 1, blocking_work: 0, closed_recently: 0 } },
      ),
    );
    const card = withClass(byId(b, "board"), "group")[0] as FakeElement;
    const nothing = withClass(card, "nothing-waits")[0] as FakeElement;
    const head = withClass(card, "sub-head").find(
      (h) => h.textContent === "News: 1",
    ) as FakeElement;
    expect(nothing).toBeDefined();
    expect(head).toBeDefined();
    expect(elementsOf(card).indexOf(nothing)).toBeLessThan(elementsOf(card).indexOf(head));
  });
});

describe("the counts of the header and of the card", () => {
  test("the header shows the four counts in their order, news without the accent", async () => {
    const b = await open(burstBoard(7));
    const tally = byId(b, "tally");
    const labels = tally.fakeNodes
      .filter((c): c is FakeElement => "tagName" in c)
      .map((entry) =>
        textsOf(entry)
          .map((t) => t.text)
          .join(""),
      );
    expect(labels).toEqual(["waiting for you2", "news7", "blocking work0", "closed recently0"]);
    const owner = withClass(tally, "is-owner").flatMap((e) => textsOf(e).map((t) => t.text));
    expect(owner).toContain("waiting for you");
    expect(withClass(tally, "is-news")).toHaveLength(1);
  });

  test("the card's summary line reads N waiting for you and N news, each only when not zero", async () => {
    const b = await open(burstBoard(7));
    const sum = withClass(byId(b, "board"), "group-sum")[0] as FakeElement;
    expect(
      textsOf(sum)
        .map((t) => t.text)
        .join(""),
    ).toContain("2 waiting for you");
    expect(
      textsOf(sum)
        .map((t) => t.text)
        .join(""),
    ).toContain("7 news");
    const quiet = await open(webBoard([webGroup({ id: "p", name: "quiet", items: [] })]));
    expect(
      textsOf(withClass(quiet.document.fakeById.get("board")!, "group-sum")[0] as FakeElement),
    ).toEqual([]);
  });
});

describe("the closed tail and the footer", () => {
  const closedBoard = () =>
    webBoard(
      [
        webGroup({
          id: "p-o2b",
          name: "open-second-brain",
          items: [
            webItem({
              id: "c1",
              token: "o2b1",
              kind: "notice",
              section: "closed",
              state: "done",
              needs_owner: false,
              summary: "The import fix is merged",
              closed_at: "2026-11-30T09:00:00.000Z",
            }),
            webItem({
              id: "c2",
              token: "o2b2",
              kind: "notice",
              section: "closed",
              state: "withdrawn",
              withdrawn: true,
              needs_owner: false,
              summary: "The nightly pass was slow",
              closed_at: "2026-11-29T18:00:00.000Z",
            }),
            webItem({
              id: "c3",
              token: "o2b3",
              section: "closed",
              state: "done",
              needs_owner: false,
              summary: "Merge the board fold fixes?",
              closed_at: "2026-11-28T18:00:00.000Z",
            }),
          ],
        }),
      ],
      { counts: { waiting_for_owner: 0, news: 0, blocking_work: 0, closed_recently: 3 } },
    );

  test("a notice the owner ended reads seen in the closed tail, a withdrawn one withdrawn", async () => {
    const b = await open(closedBoard());
    const tail = withClass(byId(b, "board"), "closed")[0] as FakeElement;
    tail.open = true;
    const states = withClass(tail, "closed-state").map((s) => s.textContent);
    expect(states).toEqual(["seen", "withdrawn", "done"]);
  });

  test("the footer says a notice needs no answer and is ended with its check mark", () => {
    expect(html()).toContain(
      "A notice needs no answer: press its check mark once you have read it.",
    );
  });
});

describe("the time of a notice's row (defects seen on the real board)", () => {
  test("a notice shows the time of its newest change and stands above one raised later", async () => {
    const b = await open(
      webBoard([
        webGroup({
          id: "p-o2b",
          name: "open-second-brain",
          items: [
            // The news block is ordered by the newest change, so the notice
            // edited at 15:00 stands first and its row reads 15:00.
            notice("edited", "o2b2", {
              raised_at: "2026-11-30T11:00:00.000Z",
              updated_at: "2026-11-30T15:00:00.000Z",
              last_change: {
                id: "c-edit",
                at: "2026-11-30T15:00:00.000Z",
                op: "edited",
                text: "The fix grew its tests",
              },
            }),
            notice("later", "o2b1", {
              raised_at: "2026-11-30T12:00:00.000Z",
              updated_at: "2026-11-30T12:00:00.000Z",
              last_change: {
                id: "c-raise",
                at: "2026-11-30T12:00:00.000Z",
                op: "raised",
                text: "Raised o2b1",
              },
            }),
          ],
        }),
      ]),
    );
    const rows = withClass(byId(b, "board"), "when") as FakeElement[];
    const shown = rows.map((r) => r.textContent);
    expect(shown[0]).toContain("15:00");
    expect(shown[1]).toContain("12:00");
    // The tooltip names the full date of that same change.
    const time = elementsOf(rows[0]!).find((c) => c.tagName === "time");
    expect(time?.fakeAttributes.get("title")).toContain("30 November 2026");
    expect(time?.fakeAttributes.get("datetime")).toBe("2026-11-30T15:00:00.000Z");
  });

  test("a question's row keeps the time it was raised", async () => {
    const b = await open(
      webBoard([
        webGroup({
          id: "p-o2b",
          name: "open-second-brain",
          items: [
            webItem({
              id: "q1",
              token: "o2b3",
              raised_at: "2026-11-30T09:00:00.000Z",
              updated_at: "2026-11-30T14:00:00.000Z",
              last_change: {
                id: "c-q",
                at: "2026-11-30T14:00:00.000Z",
                op: "edited",
                text: "More facts",
              },
            }),
          ],
        }),
      ]),
    );
    const when = withClass(byId(b, "board"), "when")[0] as FakeElement;
    expect(when.textContent).toContain("09:00");
    expect(when.textContent).not.toContain("14:00");
  });
});

describe("a notice row carries no mark", () => {
  test("no due mark and no no-news-for-days, whatever the document holds, and the time cell keeps since and who", async () => {
    const b = await open(
      webBoard([
        webGroup({
          id: "p-o2b",
          name: "open-second-brain",
          items: [
            notice("n1", "o2b1", {
              deadline: "2026-12-02",
              stale: true,
              raised_at: "2026-11-26T09:12:00.000Z",
              agent: "quiet-agent",
            }),
          ],
        }),
      ]),
    );
    const when = withClass(byId(b, "board"), "when")[0] as FakeElement;
    expect(withClass(when, "mark")).toHaveLength(0);
    expect(when.textContent).toContain("since ");
    expect(when.textContent).toContain("quiet-agent");
    expect(when.textContent).not.toContain("2026-12-02");
    expect(when.textContent).not.toContain("no news for days");
  });
});

describe("an answered notice", () => {
  const board = () =>
    webBoard(
      [
        webGroup({
          id: "p-o2b",
          name: "open-second-brain",
          items: [
            notice("n1", "o2b1"),
            notice("n2", "o2b2", {
              section: "answered",
              state: "answered",
              needs_owner: false,
              answer: "The owner's words on it",
            }),
          ],
        }),
      ],
      { counts: { waiting_for_owner: 0, news: 1, blocking_work: 0, closed_recently: 0 } },
    );

  test("stands under Answered, waiting for the agent, with its answer and its control", async () => {
    const b = await open(board());
    const card = withClass(byId(b, "board"), "group")[0] as FakeElement;
    const answered = listOf(card, "items answered")[0] as FakeElement;
    expect(rowsOf(answered)).toEqual(["Notice o2b2"]);
    expect(answered.textContent).toContain("The owner's words on it");
    expect(withClass(answered, "seen")).toHaveLength(1);
    // Out of the news block and its heading.
    expect(listOf(card, "items news").flatMap((list) => rowsOf(list))).toEqual(["Notice o2b1"]);
    const head = withClass(card, "sub-head").map((h) => h.textContent);
    expect(head).toEqual(["Answered, waiting for the agent", "News: 1"]);
  });
});
