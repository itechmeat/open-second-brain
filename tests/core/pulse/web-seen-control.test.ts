/**
 * The seen control of a notice (change pulse-notices, D5; spec `pulse-web`
 * "Each notice has a seen control and no other item has one" and the
 * requirements of a press after it): the button of a notice open or
 * answered, no control and no request on an ask, the mark's address and
 * body, the pending state and the one mark at a time, the row that leaves
 * at once with its counts and the live region, the boards that arrive
 * around a mark, the focus that moves to the next notice, and every
 * failure line.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { PULSE_WEB_SHELL_PATH } from "../../../src/core/pages/pulse/web-page.ts";
import { change, webBoard, webGroup, webItem, type PulseWebItem } from "./fixtures/web-boards.ts";
import {
  elementsOf,
  fire,
  runShell,
  textsOf,
  type Browser,
  type BrowserOptions,
  type FakeElement,
} from "./fixtures/web-dom.ts";

const html = (): string => readFileSync(PULSE_WEB_SHELL_PATH, "utf8");

/** An open notice, raised as the newest of a list. */
function notice(
  id: string,
  token: string,
  summary = `Notice ${token}`,
  over: Partial<PulseWebItem> = {},
): PulseWebItem {
  return webItem({
    id,
    token,
    kind: "notice",
    needs_owner: false,
    section: "news",
    summary,
    last_change: change(`c-${id}`, "raised", `Raised ${token}`),
    ...over,
  });
}

/** A project card of two asks and `n` open notices, newest first. */
function burstBoard(n: number, over: Partial<BrowserOptions> = {}): unknown {
  const items = [
    webItem({ id: "ask-1", token: "o2b1", summary: "First ask" }),
    webItem({ id: "ask-2", token: "o2b2", summary: "Second ask" }),
    ...Array.from({ length: n }, (_, i): PulseWebItem => notice(`n${n - i}`, `o2b${n + 2 - i}`)),
  ];
  return webBoard([webGroup({ id: "p-o2b", name: "open-second-brain", items })], {
    counts: { waiting_for_owner: 2, news: n, blocking_work: 0, closed_recently: 0 },
    ...over,
  });
}

/** The project card of two open notices, newest first. */
function twoNoticeBoard(): unknown {
  return webBoard(
    [
      webGroup({
        id: "p-o2b",
        name: "open-second-brain",
        items: [notice("n2", "o2b4", "Notice o2b4"), notice("n1", "o2b3", "Notice o2b3")],
      }),
    ],
    { counts: { waiting_for_owner: 0, news: 2, blocking_work: 0, closed_recently: 0 } },
  );
}

/**
 * The same board with the notice `id` ended from outside, as the service
 * sends it: the notice stands in the closed tail of its project's items
 * and is absent from the news.
 */
function endedInTail(board: unknown, id: string): unknown {
  const copy = JSON.parse(JSON.stringify(board)) as {
    groups: Array<{ items: Array<Record<string, unknown>> }>;
  };
  const group = copy.groups[0]!;
  const item = group.items.find((entry) => entry.id === id)!;
  item.section = "closed";
  item.state = "done";
  item.needs_owner = false;
  item.closed_at = "2026-11-30T11:00:00.000Z";
  group.items = [...group.items.filter((entry) => entry !== item), item];
  return copy;
}

async function open(board: unknown, options: Partial<BrowserOptions> = {}): Promise<Browser> {
  const b = runShell(html(), { board, ...options });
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

/** Every seen control of the page, in document order. */
const controls = (b: Browser): FakeElement[] => withClass(byId(b, "board"), "seen");

/** The control whose text names `summary`. */
const controlOf = (b: Browser, summary: string): FakeElement =>
  controls(b).find((c) => c.textContent === `Mark as seen: ${summary}`)!;

/** The project card element. */
const card = (b: Browser): FakeElement => withClass(byId(b, "board"), "group")[0] as FakeElement;

const press = (b: Browser, summary: string, key = "click"): void => {
  const button = controlOf(b, summary);
  fire(
    button,
    key === "click" ? "click" : "keydown",
    key === "click" ? {} : { key, preventDefault() {} },
  );
};

/** The quiet time after a landed mark, during which no seen control takes a press (the page's `SEEN_QUIET_MS`). */
const QUIET_MS = 400;

/** A pointer press on a control, as a browser sends `pointerdown` before its `click`. */
const pointerDown = (b: Browser, summary: string): void =>
  fire(controlOf(b, summary), "pointerdown", { pointerType: "mouse", button: 0 });

/** Let the quiet time after a landed mark pass, as it does before an owner's next press at a normal pace. */
const afterQuiet = (b: Browser): void => b.runTimers(QUIET_MS);

/** The header's four counts, read off the page. */
const headerCounts = (b: Browser): string =>
  withClass(byId(b, "tally"), "")
    .map(() => "")
    .join("") ||
  textsOf(byId(b, "tally"))
    .map((t) => t.text)
    .join("");

describe("the control of a notice", () => {
  test("a native button named Mark as seen: and the summary as text, with the tooltip", async () => {
    const b = await open(burstBoard(1));
    const button = controlOf(b, "Notice o2b3");
    expect(button.tagName).toBe("button");
    expect(button.fakeAttributes.get("type")).toBe("button");
    expect(button.fakeAttributes.get("title")).toBe("Mark as seen");
    // The name is text: the summary stands in spoken spans, not in an attribute.
    const spoken = withClass(button, "spoken").map((s) => s.textContent);
    expect(spoken[0]).toBe("Mark as seen: ");
    expect(spoken[1]).toBe("Notice o2b3");
    expect(button.textContent).toBe("Mark as seen: Notice o2b3");
    const icon = button.fakeNodes.find(
      (c) => "tagName" in c && (c as FakeElement).tagName === "svg",
    );
    expect(icon).toBeDefined();
    expect(withClass(byId(b, "board"), "seen")).toHaveLength(1);
    // The press of the control it names sends the mark of that notice.
    press(b, "Notice o2b3");
    await b.flush();
    expect(b.posts.map((p) => p.url)).toEqual(["/seen"]);
    expect(JSON.parse(b.posts[0]?.body ?? "")).toEqual({ item: "n1", seen: "c-n1" });
  });

  test("an answered notice keeps its control; a question, an approval and an action carry none", async () => {
    const b = await open(
      webBoard([
        webGroup({
          id: "p-o2b",
          name: "open-second-brain",
          items: [
            notice("n1", "o2b5", "Notice o2b5", {
              section: "answered",
              state: "answered",
              needs_owner: false,
              answer: "The owner's words",
            }),
            webItem({ id: "q1", token: "o2b1" }),
            webItem({ id: "a1", token: "o2b2", kind: "approval" }),
            webItem({ id: "x1", token: "o2b3", kind: "action" }),
          ],
        }),
      ]),
    );
    const summaries = withClass(byId(b, "board"), "seen").map((c) => c.textContent);
    expect(summaries).toEqual(["Mark as seen: Notice o2b5"]);
    // The press of the answered notice's control ends it: one close, and the news count does not move.
    press(b, "Notice o2b5");
    await b.flush();
    expect(b.posts).toHaveLength(1);
    expect(JSON.parse(b.posts[0]?.body ?? "")).toEqual({ item: "n1", seen: "c-n1" });
    expect(withClass(byId(b, "board"), "seen")).toHaveLength(0);
  });

  test("no request reaches /seen from a click, Enter or Space on anything of an ask", async () => {
    const b = await open(
      webBoard([
        webGroup({
          id: "p-o2b",
          name: "open-second-brain",
          items: [
            webItem({ id: "q1", token: "o2b1", details: "a line" }),
            webItem({ id: "a1", token: "o2b2", kind: "approval", blocked: true }),
            webItem({ id: "x1", token: "o2b3", kind: "action" }),
          ],
        }),
      ]),
    );
    const rows = withClass(byId(b, "board"), "item");
    for (const row of rows) {
      fire(row, "click");
      const token = withClass(row, "token")[0] as FakeElement;
      fire(token, "click");
      fire(token, "keydown", { key: "Enter", preventDefault() {} });
      fire(token, "keydown", { key: " ", preventDefault() {} });
      const summary = withClass(row, "item-summary")[0] as FakeElement;
      fire(summary, "click");
      fire(summary, "keydown", { key: "Enter", preventDefault() {} });
      fire(summary, "keydown", { key: " ", preventDefault() {} });
    }
    await b.flush();
    expect(b.posts).toEqual([]);
    expect(controls(b)).toHaveLength(0);
    // The page does answer a press where there is a control: a notice on the
    // same board sends its mark, so the empty result above is the page's own
    // doing and not the test's deafness.
    const shown = notice("n1", "o2b5", "Notice o2b5");
    const board = webBoard([webGroup({ id: "p-o2b", name: "open-second-brain", items: [shown] })]);
    const other = runShell(html(), { board });
    await other.flush();
    press(other, "Notice o2b5");
    await other.flush();
    expect(other.posts).toHaveLength(1);
  });
});

describe("the mark", () => {
  test("one POST to /seen with the item's id and the id of last_change, under the token prefix too", async () => {
    for (const [pathname, base] of [
      ["/", "/seen"],
      ["/s3cret-token-0123456789/", "/s3cret-token-0123456789/seen"],
    ] as const) {
      const b = await open(burstBoard(1), { pathname });
      press(b, "Notice o2b3");
      await b.flush();
      expect(b.posts.map((p) => p.url)).toEqual([base]);
      expect(b.posts[0]?.headers).toEqual({ "Content-Type": "application/json" });
      expect(JSON.parse(b.posts[0]?.body ?? "")).toEqual({ item: "n1", seen: "c-n1" });
    }
  });

  test("the pending state: busy, disabled to a second press, the focus kept", async () => {
    const b = await open(burstBoard(1));
    b.holdPosts = true;
    press(b, "Notice o2b3");
    await b.flush();
    const button = controlOf(b, "Notice o2b3");
    expect(button.classList.contains("is-pending")).toBe(true);
    expect(button.fakeAttributes.get("aria-disabled")).toBe("true");
    expect(button.fakeAttributes.get("aria-busy")).toBe("true");
    expect(b.document.activeElement).toBe(button);
    press(b, "Notice o2b3");
    await b.flush();
    expect(b.posts).toHaveLength(1);
    b.answerPost(204);
    await b.flush();
    expect(controls(b)).toHaveLength(0);
  });

  test("two notices pressed in turn: both pending, the second mark after the first is answered", async () => {
    const b = await open(burstBoard(2));
    b.holdPosts = true;
    press(b, "Notice o2b4");
    press(b, "Notice o2b3");
    await b.flush();
    expect(b.posts).toHaveLength(1);
    expect(controlOf(b, "Notice o2b4").classList.contains("is-pending")).toBe(true);
    expect(controlOf(b, "Notice o2b3").classList.contains("is-pending")).toBe(true);
    b.answerPost(204);
    await b.flush();
    expect(b.posts).toHaveLength(2);
    expect(JSON.parse(b.posts[1]?.body ?? "")).toEqual({ item: "n1", seen: "c-n1" });
    b.answerPost(204);
    await b.flush();
    expect(controls(b)).toHaveLength(0);
  });
});

describe("a successful mark", () => {
  test("the row leaves at once, the counts fall, the closed tail counts one more, and the live region says it", async () => {
    const b = await open(burstBoard(3));
    expect(headerCounts(b)).toBe("waiting for you2news3blocking work0closed recently0");
    expect(card(b).textContent).toContain("News: 3");
    press(b, "Notice o2b5");
    await b.flush();
    expect(controls(b).map((c) => c.textContent)).toEqual([
      "Mark as seen: Notice o2b4",
      "Mark as seen: Notice o2b3",
    ]);
    expect(headerCounts(b)).toBe("waiting for you2news2blocking work0closed recently1");
    expect(card(b).textContent).toContain("News: 2");
    const live = byId(b, "live");
    expect(live.textContent).toBe("Marked as seen. 2 left in open-second-brain.");
    // The project's name is its writer's text: marked language unknown, the fixed words stay English.
    expect(
      live.children.map((c) => [c.textContent, c.getAttribute("lang"), c.getAttribute("dir")]),
    ).toEqual([["open-second-brain", "", "auto"]]);
    // The closed tail: the notice first, marked seen, before the next board arrives.
    const tail = withClass(card(b), "closed")[0] as FakeElement;
    tail.open = true;
    expect(withClass(tail, "closed-state").map((s) => s.textContent)).toEqual(["seen"]);
  });

  test("the last notice: the block and the heading go, and the live region says no news is left", async () => {
    const b = await open(burstBoard(1));
    press(b, "Notice o2b3");
    await b.flush();
    expect(withClass(card(b), "sub-head")).toHaveLength(0);
    expect(listOf(card(b), "items news")).toHaveLength(0);
    expect(headerCounts(b)).toBe("waiting for you2news0blocking work0closed recently1");
    expect(byId(b, "live").textContent).toBe("Marked as seen. No news left in open-second-brain.");
  });

  test("a board that still lists the notice with the same newest change keeps it ended", async () => {
    const b = await open(burstBoard(2));
    press(b, "Notice o2b4");
    await b.flush();
    const before = b.requests.length;
    b.board = burstBoard(2); // fetched before the service's own check
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    expect(b.requests.length).toBeGreaterThan(before);
    expect(controls(b).map((c) => c.textContent)).toEqual(["Mark as seen: Notice o2b3"]);
    expect(headerCounts(b)).toBe("waiting for you2news1blocking work0closed recently1");
  });

  test("a board that lists it with another newest change shows it again", async () => {
    const b = await open(burstBoard(1));
    press(b, "Notice o2b3");
    await b.flush();
    const reopened = JSON.parse(JSON.stringify(burstBoard(1))) as {
      groups: Array<{ items: Array<{ last_change: unknown }> }>;
    };
    reopened.groups[0]!.items[2]!.last_change = change(
      "c-n1-2",
      "reopened",
      "Opened again by an agent",
    );
    b.board = reopened;
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    expect(controls(b).map((c) => c.textContent)).toEqual(["Mark as seen: Notice o2b3"]);
    expect(headerCounts(b)).toBe("waiting for you2news1blocking work0closed recently0");
  });

  test("a board that arrives while a mark is out keeps the row pending", async () => {
    const b = await open(burstBoard(2));
    b.holdPosts = true;
    press(b, "Notice o2b4");
    await b.flush();
    b.board = burstBoard(2);
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    expect(controlOf(b, "Notice o2b4").classList.contains("is-pending")).toBe(true);
    b.answerPost(204);
    await b.flush();
    expect(controls(b).map((c) => c.textContent)).toEqual(["Mark as seen: Notice o2b3"]);
  });
});

describe("the focus after a mark", () => {
  test("moves to the control shown next, and the line N more stays closed", async () => {
    const b = await open(burstBoard(7));
    expect(withClass(card(b), "news-rest")).toHaveLength(1);
    const first = controlOf(b, "Notice o2b9");
    first.focus();
    expect(b.document.activeElement).toBe(first);
    press(b, "Notice o2b9");
    await b.flush();
    expect(b.document.activeElement?.textContent).toBe("Mark as seen: Notice o2b8");
    const rest = withClass(card(b), "news-rest")[0] as FakeElement;
    expect(rest.open).toBe(false);
    expect(b.document.activeElement).not.toBe(null);
    expect(byId(b, "live").textContent).toBe("Marked as seen. 6 left in open-second-brain.");
  });

  test("on the last one shown, to the last one shown before it", async () => {
    const b = await open(burstBoard(2));
    const last = controlOf(b, "Notice o2b3");
    last.focus();
    press(b, "Notice o2b3");
    await b.flush();
    expect(b.document.activeElement?.textContent).toBe("Mark as seen: Notice o2b4");
  });

  test("when the card shows none, to the card's title", async () => {
    const b = await open(burstBoard(1));
    const title = elementsOf(card(b)).find((e) => e.tagName === "h2") as FakeElement;
    controlOf(b, "Notice o2b3").focus();
    press(b, "Notice o2b3");
    await b.flush();
    expect(b.document.activeElement).not.toBe(null);
    const titles = elementsOf(card(b)).filter((e) => e.tagName === "h2");
    expect(b.document.activeElement).toBe(titles[0] ?? null);
    expect(title.tagName).toBe("h2");
  });

  test("twelve of fifteen are cleared with Enter, the focus on the next control after each", async () => {
    const b = await open(burstBoard(15));
    b.holdPosts = true;
    let next = controls(b)[0] as FakeElement;
    next.focus();
    for (let i = 0; i < 12; i += 1) {
      fire(next, "keydown", { key: "Enter", preventDefault() {} });
      await b.flush();
      expect(b.posts).toHaveLength(i + 1);
      b.answerPost(204);
      await b.flush();
      const after = b.document.activeElement;
      expect(after?.classList.contains("seen")).toBe(true);
      expect(after).not.toBe(null);
      expect((after as FakeElement).classList.contains("is-pending")).toBe(false);
      next = after as FakeElement;
      afterQuiet(b);
    }
    expect(headerCounts(b)).toBe("waiting for you2news3blocking work0closed recently12");
    // The two asks still stand first in the card.
    expect(
      listOf(card(b), "items asks").flatMap((l) =>
        withClass(l, "summary").map((s) => s.textContent),
      ),
    ).toEqual(["First ask", "Second ask"]);
  });
});

describe("a failed mark", () => {
  test("409: the line, the board fetched at once with its newer change, the retry names that change", async () => {
    const b = await open(burstBoard(1));
    const before = b.requests.length;
    b.postStatus = 409;
    press(b, "Notice o2b3");
    // The board the fetch at once serves names another newest change of the notice.
    const edited = JSON.parse(JSON.stringify(burstBoard(1))) as {
      groups: Array<{ items: Array<{ last_change: unknown; summary: string }> }>;
    };
    edited.groups[0]!.items[2]!.last_change = change("c-n1-2", "edited", "New words");
    edited.groups[0]!.items[2]!.summary = "Notice o2b3, new words";
    b.board = edited;
    await b.flush();
    expect(byId(b, "live").textContent).toBe(
      "This notice changed while the page showed it. Read it again, then mark it.",
    );
    expect(card(b).textContent).toContain(
      "This notice changed while the page showed it. Read it again, then mark it.",
    );
    expect(b.requests.length).toBeGreaterThan(before);
    const button = controlOf(b, "Notice o2b3, new words");
    expect(button.classList.contains("is-pending")).toBe(false);
    expect(button.fakeAttributes.get("aria-disabled")).toBe("false");
    expect(b.document.activeElement).toBe(button);
    // The retry names the change the new board holds, not the stale one.
    press(b, "Notice o2b3, new words");
    await b.flush();
    expect(b.posts).toHaveLength(2);
    expect(JSON.parse(b.posts[1]?.body ?? "")).toEqual({ item: "n1", seen: "c-n1-2" });
  });

  test("404 and 422: their lines and a fetch of the board", async () => {
    for (const [status, line] of [
      [404, "This notice is no longer on the board."],
      [422, "This item is not a notice any more. Answer it in a session."],
    ] as const) {
      const b = await open(burstBoard(1));
      const before = b.requests.length;
      b.postStatus = status;
      press(b, "Notice o2b3");
      await b.flush();
      expect(byId(b, "live").textContent).toBe(line);
      expect(b.requests.length).toBeGreaterThan(before);
    }
  });

  test("429 answered with its header names the Retry-After seconds", async () => {
    const b = await open(burstBoard(1));
    b.holdPosts = true;
    press(b, "Notice o2b3");
    b.answerPost(429, { headers: { "Retry-After": "20" } });
    await b.flush();
    expect(byId(b, "live").textContent).toBe(
      "Too many marks in a minute. Try again in 20 seconds.",
    );
    expect(controlOf(b, "Notice o2b3").classList.contains("is-pending")).toBe(false);
  });

  test("401 and 403: the page may not write here", async () => {
    for (const status of [401, 403]) {
      const b = await open(burstBoard(1));
      b.postStatus = status;
      press(b, "Notice o2b3");
      await b.flush();
      expect(byId(b, "live").textContent).toBe("The page may not write here. Reload it.");
      expect(b.requests).toHaveLength(1); // the board is not fetched for it
    }
  });

  test("no answer in ten seconds: the line, the control enabled with the focus, and the queued mark tried in its turn", async () => {
    const b = await open(burstBoard(2));
    b.holdPosts = true;
    press(b, "Notice o2b4");
    press(b, "Notice o2b3");
    await b.flush();
    expect(b.posts).toHaveLength(1);
    b.runTimers();
    await b.flush();
    // The first mark failed, and the one that waited is sent without a press.
    expect(byId(b, "live").textContent).toBe("The mark could not be saved. Try again.");
    expect(b.posts).toHaveLength(2);
    const button = controlOf(b, "Notice o2b4");
    expect(button.classList.contains("is-pending")).toBe(false);
    expect(b.document.activeElement).toBe(button);
    expect(controlOf(b, "Notice o2b3").classList.contains("is-pending")).toBe(true);
    // The failed notice keeps its line until its control is pressed again.
    expect(card(b).textContent).toContain("The mark could not be saved. Try again.");
    b.answerPost(204); // the aborted request's slot, then the mark that waited
    b.answerPost(204);
    await b.flush();
    expect(controls(b).map((c) => c.textContent)).toEqual(["Mark as seen: Notice o2b4"]);
    b.holdPosts = false;
    b.postStatus = 204;
    afterQuiet(b);
    press(b, "Notice o2b4");
    await b.flush();
    expect(controls(b)).toHaveLength(0);
    expect(card(b).textContent).not.toContain("The mark could not be saved");
  });

  test("any other answer says the line and keeps the notice", async () => {
    const b = await open(burstBoard(1));
    b.holdPosts = true;
    press(b, "Notice o2b3");
    b.answerPost(500);
    await b.flush();
    expect(byId(b, "live").textContent).toBe("The mark could not be saved. Try again.");
    expect(controls(b)).toHaveLength(1);
  });

  test("the failure line goes at the next press of the control", async () => {
    const b = await open(burstBoard(1));
    b.postStatus = 422;
    press(b, "Notice o2b3");
    await b.flush();
    expect(card(b).textContent).toContain(
      "This item is not a notice any more. Answer it in a session.",
    );
    b.postStatus = 204;
    press(b, "Notice o2b3");
    await b.flush();
    expect(card(b).textContent).not.toContain("This item is not a notice any more");
    expect(controls(b)).toHaveLength(0);
  });
});

describe("a press around a changed page", () => {
  test("a board that replaces the pending row: its answer resets the control now on the page", async () => {
    const b = await open(burstBoard(1));
    b.holdPosts = true;
    press(b, "Notice o2b3");
    await b.flush();
    // A board arrives while the mark is out: the row, with its control, is built again.
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    const old = controlOf(b, "Notice o2b3");
    expect(old.classList.contains("is-pending")).toBe(true);
    b.answerPost(503);
    await b.flush();
    const now = controlOf(b, "Notice o2b3");
    expect(now.isConnected).toBe(true);
    expect(now.classList.contains("is-pending")).toBe(false);
    expect(now.fakeAttributes.get("aria-disabled")).toBe("false");
    expect(now.fakeAttributes.get("aria-busy")).toBe("false");
    expect(byId(b, "live").textContent).toBe("The mark could not be saved. Try again.");
  });

  test("a press on a control no longer on the page, or no longer the current control of its item, sends nothing", async () => {
    const b = await open(burstBoard(1));
    const button = controlOf(b, "Notice o2b3");
    // A board arrives: the control of the notice is built again.
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    expect(button.isConnected).toBe(false);
    fire(button, "click");
    fire(button, "keydown", { key: "Enter", preventDefault() {} });
    fire(button, "keydown", { key: " ", preventDefault() {} });
    await b.flush();
    expect(b.posts).toEqual([]);
    // The current control still works.
    press(b, "Notice o2b3");
    await b.flush();
    expect(b.posts).toHaveLength(1);
  });

  test("with the rest open, a mark of a notice beyond the five keeps the focus and says it", async () => {
    const b = await open(burstBoard(7));
    const rest = withClass(card(b), "news-rest")[0] as FakeElement;
    rest.open = true;
    fire(rest, "toggle");
    await b.flush();
    const sixth = controlOf(b, "Notice o2b4");
    sixth.focus();
    expect(b.document.activeElement).toBe(sixth);
    press(b, "Notice o2b4");
    await b.flush();
    expect(byId(b, "live").textContent).toBe("Marked as seen. 6 left in open-second-brain.");
    const after = b.document.activeElement;
    expect(after?.classList.contains("seen")).toBe(true);
    expect(after?.isConnected).toBe(true);
    expect(withClass(card(b), "news-rest")[0]?.open).toBe(true);
  });

  test("a failure after a successful mark names the line on the row the rebuild holds", async () => {
    const b = await open(burstBoard(2));
    press(b, "Notice o2b4");
    await b.flush();
    afterQuiet(b);
    b.postStatus = 503;
    press(b, "Notice o2b3");
    await b.flush();
    const line = withClass(card(b), "seen-fail")[0] as FakeElement;
    expect(line.textContent).toBe("The mark could not be saved. Try again.");
    // The line stands on the row the page holds: the row that carries the control.
    const row = (line.fakeParent as FakeElement).fakeParent as FakeElement;
    expect(row.isConnected).toBe(true);
    expect(row === controlOf(b, "Notice o2b3").fakeParent).toBe(true);
    expect(byId(b, "live").textContent).toBe("The mark could not be saved. Try again.");
  });

  test("Space marks like Enter does, a double press sends one mark, and mixed presses queue in order", async () => {
    for (const key of ["Enter", " "] as const) {
      const b = await open(burstBoard(1));
      press(b, "Notice o2b3", key);
      await b.flush();
      expect(b.posts.map((p) => JSON.parse(p.body))).toEqual([{ item: "n1", seen: "c-n1" }]);
    }
    const b = await open(burstBoard(2));
    b.holdPosts = true;
    press(b, "Notice o2b4", "Enter");
    press(b, "Notice o2b4", "click");
    press(b, "Notice o2b4", " ");
    press(b, "Notice o2b3", "click");
    await b.flush();
    expect(b.posts).toHaveLength(1);
    b.answerPost(204);
    await b.flush();
    expect(b.posts).toHaveLength(2);
    expect(JSON.parse(b.posts[1]?.body ?? "")).toEqual({ item: "n1", seen: "c-n1" });
  });

  test("a notice with no last change marks with seen null", async () => {
    const b = await open(
      webBoard(
        [
          webGroup({
            id: "p-o2b",
            name: "open-second-brain",
            items: [notice("n1", "o2b3", "Notice o2b3", { last_change: null })],
          }),
        ],
        {
          counts: { waiting_for_owner: 0, news: 1, blocking_work: 0, closed_recently: 0 },
        },
      ),
    );
    press(b, "Notice o2b3");
    await b.flush();
    expect(JSON.parse(b.posts[0]?.body ?? "")).toEqual({ item: "n1", seen: null });
  });

  test("a network rejection says the line and keeps the notice", async () => {
    const b = await open(burstBoard(1));
    b.postReject = true;
    press(b, "Notice o2b3");
    await b.flush();
    expect(byId(b, "live").textContent).toBe("The mark could not be saved. Try again.");
    const button = controlOf(b, "Notice o2b3");
    expect(button.classList.contains("is-pending")).toBe(false);
    expect(b.document.activeElement).toBe(button);
    b.postReject = false;
    press(b, "Notice o2b3");
    await b.flush();
    expect(b.posts).toHaveLength(2);
    expect(controls(b)).toHaveLength(0);
  });

  test("503 with and without Retry-After, 413, 408 and 400 keep the notice with the general line", async () => {
    for (const [status, headers] of [
      [503, {}],
      [503, { "Retry-After": "1" }],
      [413, {}],
      [408, {}],
      [400, {}],
    ] as const) {
      const b = await open(burstBoard(1));
      b.holdPosts = true;
      press(b, "Notice o2b3");
      b.answerPost(status, { headers });
      await b.flush();
      expect(byId(b, "live").textContent).toBe("The mark could not be saved. Try again.");
      expect(card(b).textContent).toContain("The mark could not be saved. Try again.");
      expect(controlOf(b, "Notice o2b3").classList.contains("is-pending")).toBe(false);
    }
  });
});

describe("the remembered mark of a notice", () => {
  test("a board that shows the marked notice closed makes the page forget the mark", async () => {
    const b = await open(burstBoard(1));
    press(b, "Notice o2b3");
    await b.flush();
    expect(controls(b)).toHaveLength(0);
    const ended = JSON.parse(JSON.stringify(burstBoard(1))) as {
      groups: Array<{ items: Array<Record<string, unknown>> }>;
    };
    const item = ended.groups[0]!.items[2]!;
    item.section = "closed";
    item.state = "done";
    item.needs_owner = false;
    item.closed_at = "2026-11-30T11:00:00.000Z";
    b.board = ended;
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    // The notice is open again later, with the same change id: shown.
    b.board = burstBoard(1);
    b.sources.at(-1)?.fakeEmit(3);
    await b.flush();
    expect(controls(b).map((c) => c.textContent)).toEqual(["Mark as seen: Notice o2b3"]);
    expect(headerCounts(b)).toBe("waiting for you2news1blocking work0closed recently0");
  });

  test("a board that no longer lists the marked notice makes the page forget the mark", async () => {
    const b = await open(burstBoard(2));
    press(b, "Notice o2b4");
    await b.flush();
    expect(controls(b).map((c) => c.textContent)).toEqual(["Mark as seen: Notice o2b3"]);
    const gone = burstBoard(1);
    b.board = gone;
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    // The notice is listed again, with the change its mark named: shown.
    b.board = burstBoard(2);
    b.sources.at(-1)?.fakeEmit(3);
    await b.flush();
    expect(controls(b).map((c) => c.textContent)).toEqual([
      "Mark as seen: Notice o2b4",
      "Mark as seen: Notice o2b3",
    ]);
    expect(headerCounts(b)).toBe("waiting for you2news2blocking work0closed recently0");
  });

  test("marking an answered notice leaves the news counts alone", async () => {
    const b = await open(
      webBoard(
        [
          webGroup({
            id: "p-o2b",
            name: "open-second-brain",
            items: [
              notice("n1", "o2b5", "Notice o2b5", {
                section: "answered",
                state: "answered",
                needs_owner: false,
                answer: "The owner's words",
              }),
              notice("n2", "o2b4", "Notice o2b4"),
            ],
          }),
        ],
        {
          counts: { waiting_for_owner: 0, news: 1, blocking_work: 0, closed_recently: 0 },
        },
      ),
    );
    expect(headerCounts(b)).toBe("waiting for you0news1blocking work0closed recently0");
    press(b, "Notice o2b5");
    await b.flush();
    expect(headerCounts(b)).toBe("waiting for you0news1blocking work0closed recently1");
    expect(card(b).textContent).toContain("News: 1");
    expect(withClass(byId(b, "board"), "seen").map((c) => c.textContent)).toEqual([
      "Mark as seen: Notice o2b4",
    ]);
    expect(byId(b, "live").textContent).toBe("Marked as seen. 1 left in open-second-brain.");
    const tail = withClass(card(b), "closed")[0] as FakeElement;
    tail.open = true;
    expect(withClass(tail, "closed-state").map((s) => s.textContent)).toEqual(["seen"]);
  });
});

describe("a press right after a mark landed (a double click ends one notice)", () => {
  test("for 400 ms after a mark lands no seen control takes a press, then each takes one again", async () => {
    const b = await open(burstBoard(3));
    press(b, "Notice o2b5");
    await b.flush();
    expect(b.posts).toHaveLength(1);
    expect(b.timers()).toContain(QUIET_MS);
    // The next row stands where the pressed one stood: a click, Enter and Space reach nothing.
    press(b, "Notice o2b4");
    press(b, "Notice o2b4", "Enter");
    press(b, "Notice o2b3", " ");
    await b.flush();
    expect(b.posts).toHaveLength(1);
    for (const control of controls(b)) {
      expect(control.classList.contains("is-pending")).toBe(false);
      expect(control.getAttribute("aria-busy")).toBe("false");
    }
    afterQuiet(b);
    expect(b.timers()).not.toContain(QUIET_MS);
    press(b, "Notice o2b4");
    await b.flush();
    expect(b.posts).toHaveLength(2);
    expect(JSON.parse(b.posts[1]?.body ?? "")).toEqual({ item: "n2", seen: "c-n2" });
  });

  test("a press inside the quiet time keeps a failure line where it stands", async () => {
    const b = await open(burstBoard(2));
    b.postStatus = 503;
    press(b, "Notice o2b3");
    await b.flush();
    expect(withClass(card(b), "seen-fail")).toHaveLength(1);
    b.postStatus = 204;
    press(b, "Notice o2b4");
    await b.flush();
    press(b, "Notice o2b3");
    await b.flush();
    expect(b.posts).toHaveLength(2);
    expect(withClass(card(b), "seen-fail")).toHaveLength(1);
  });

  test("a mark that failed starts no quiet time: the same control takes the next press at once", async () => {
    const b = await open(burstBoard(1));
    b.postStatus = 503;
    press(b, "Notice o2b3");
    await b.flush();
    expect(b.timers()).not.toContain(QUIET_MS);
    b.postStatus = 204;
    press(b, "Notice o2b3");
    await b.flush();
    expect(b.posts).toHaveLength(2);
    expect(controls(b)).toHaveLength(0);
  });

  test("a mark that waited its turn in the queue is sent inside the quiet time of the one before it", async () => {
    const b = await open(burstBoard(3));
    b.holdPosts = true;
    press(b, "Notice o2b5");
    press(b, "Notice o2b4");
    await b.flush();
    b.answerPost(204);
    await b.flush();
    expect(b.posts).toHaveLength(2);
    b.answerPost(204);
    await b.flush();
    expect(controls(b).map((c) => c.textContent)).toEqual(["Mark as seen: Notice o2b3"]);
    // One quiet time stands, counted from the mark that landed last.
    expect(b.timers().filter((ms) => ms === QUIET_MS)).toHaveLength(1);
  });

  test("the second click of a double click marks nothing, whenever it comes", async () => {
    const b = await open(burstBoard(2));
    fire(controlOf(b, "Notice o2b4"), "click", { detail: 2 });
    fire(controlOf(b, "Notice o2b4"), "click", { detail: 3 });
    await b.flush();
    expect(b.posts).toHaveLength(0);
    // A first click of a pointer press marks the notice it went down on.
    pointerDown(b, "Notice o2b4");
    fire(controlOf(b, "Notice o2b4"), "click", { detail: 1 });
    await b.flush();
    expect(b.posts).toHaveLength(1);
    // A click made by the keyboard or by a script carries the count 0.
    afterQuiet(b);
    fire(controlOf(b, "Notice o2b3"), "click", { detail: 0 });
    await b.flush();
    expect(b.posts).toHaveLength(2);
  });

  test("a key held down repeats no mark", async () => {
    const b = await open(burstBoard(2));
    let prevented = 0;
    const held = { key: "Enter", repeat: true, preventDefault: () => void (prevented += 1) };
    fire(controlOf(b, "Notice o2b4"), "keydown", held);
    fire(controlOf(b, "Notice o2b4"), "keydown", { ...held, key: " " });
    await b.flush();
    expect(b.posts).toHaveLength(0);
    // The repeat is still taken from the browser, so it presses nothing by itself.
    expect(prevented).toBe(2);
  });
});

describe("the live region says a repeated line again", () => {
  test("the same line twice: the region is emptied, then set on the next frame", async () => {
    const b = await open(burstBoard(1));
    b.postStatus = 503;
    press(b, "Notice o2b3");
    await b.flush();
    const live = byId(b, "live");
    expect(live.textContent).toBe("The mark could not be saved. Try again.");
    expect(b.frames()).toBe(0);
    press(b, "Notice o2b3");
    await b.flush();
    // An unchanged text is no change to a screen reader: the region is empty for one frame.
    expect(live.textContent).toBe("");
    expect(b.frames()).toBe(1);
    b.runFrames();
    expect(live.textContent).toBe("The mark could not be saved. Try again.");
  });

  test("another line said before that frame stands, and the frame changes nothing", async () => {
    const b = await open(burstBoard(2));
    b.postStatus = 503;
    press(b, "Notice o2b4");
    await b.flush();
    press(b, "Notice o2b4");
    await b.flush();
    const live = byId(b, "live");
    expect(live.textContent).toBe("");
    b.postStatus = 204;
    press(b, "Notice o2b4");
    await b.flush();
    expect(live.textContent).toBe("Marked as seen. 1 left in open-second-brain.");
    b.runFrames();
    expect(live.textContent).toBe("Marked as seen. 1 left in open-second-brain.");
  });

  test("a line that differs from the one before it is set at once", async () => {
    const b = await open(burstBoard(3));
    press(b, "Notice o2b5");
    await b.flush();
    afterQuiet(b);
    press(b, "Notice o2b4");
    await b.flush();
    expect(byId(b, "live").textContent).toBe("Marked as seen. 1 left in open-second-brain.");
    expect(b.frames()).toBe(0);
  });
});

describe("a click whose pointer went down on another notice's control", () => {
  test("a board rebuilt under a resting pointer: the click on the row that took its place marks nothing", async () => {
    const b = await open(burstBoard(2));
    pointerDown(b, "Notice o2b4");
    // The board arrives while the pointer rests: every row is built again.
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    fire(controlOf(b, "Notice o2b3"), "click", { detail: 1 });
    await b.flush();
    expect(b.posts).toEqual([]);
    // The pointer down and the click on one control still make one mark.
    pointerDown(b, "Notice o2b3");
    fire(controlOf(b, "Notice o2b3"), "click", { detail: 1 });
    await b.flush();
    expect(b.posts).toHaveLength(1);
    expect(JSON.parse(b.posts[0]?.body ?? "")).toEqual({ item: "n1", seen: "c-n1" });
  });

  test("a pointer press the browser cancels marks nothing", async () => {
    const b = await open(burstBoard(1));
    fire(controlOf(b, "Notice o2b3"), "pointerdown", { pointerType: "mouse", button: 0 });
    fire(controlOf(b, "Notice o2b3"), "pointercancel", {});
    fire(controlOf(b, "Notice o2b3"), "click", { detail: 1 });
    await b.flush();
    expect(b.posts).toEqual([]);
  });

  test("a click with no pointer behind it, as from the keyboard or assistive technology, still marks", async () => {
    const b = await open(burstBoard(1));
    fire(controlOf(b, "Notice o2b3"), "click", { detail: 0 });
    await b.flush();
    expect(b.posts).toHaveLength(1);
    expect(JSON.parse(b.posts[0]?.body ?? "")).toEqual({ item: "n1", seen: "c-n1" });
  });
});

describe("a press the quiet time drops", () => {
  test("the live region says the page is working on the mark that is out", async () => {
    const b = await open(burstBoard(2));
    press(b, "Notice o2b4");
    await b.flush();
    expect(byId(b, "live").textContent).toBe("Marked as seen. 1 left in open-second-brain.");
    press(b, "Notice o2b3");
    await b.flush();
    expect(b.posts).toHaveLength(1);
    expect(byId(b, "live").textContent).toBe("One moment.");
  });
});

describe("the focus when the marked row is gone without a success", () => {
  test("404 and a board without the notice: the focus moves to the next control of the card", async () => {
    const b = await open(burstBoard(2));
    const first = controlOf(b, "Notice o2b4");
    first.focus();
    b.postStatus = 404;
    press(b, "Notice o2b4");
    // The board the page fetches no longer lists the notice.
    b.board = burstBoard(1);
    await b.flush();
    expect(byId(b, "live").textContent).toBe("This notice is no longer on the board.");
    const after = b.document.activeElement;
    expect(after?.classList.contains("seen")).toBe(true);
    expect(after?.textContent).toBe("Mark as seen: Notice o2b3");
    expect(withClass(card(b), "seen-fail")).toHaveLength(0);
  });

  test("204 after a board removed the row already: the focus moves and the page still says it", async () => {
    const b = await open(burstBoard(2));
    b.holdPosts = true;
    const first = controlOf(b, "Notice o2b4");
    first.focus();
    press(b, "Notice o2b4");
    await b.flush();
    // A board arrives without the notice while the mark is out: the row and its control are gone.
    b.board = burstBoard(1);
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    expect(first.isConnected).toBe(false);
    b.answerPost(204);
    await b.flush();
    const after = b.document.activeElement;
    expect(after?.classList.contains("seen")).toBe(true);
    expect(after?.textContent).toBe("Mark as seen: Notice o2b3");
    expect(byId(b, "live").textContent).toBe("Marked as seen. 1 left in open-second-brain.");
  });

  test("the last notice of the card: the focus rests on the card's title", async () => {
    const b = await open(burstBoard(1));
    b.postStatus = 404;
    press(b, "Notice o2b3");
    b.board = burstBoard(0);
    await b.flush();
    const titles = elementsOf(card(b)).filter((e) => e.tagName === "h2");
    expect(b.document.activeElement).toBe(titles[0] ?? null);
    expect(byId(b, "live").textContent).toBe("This notice is no longer on the board.");
  });

  test("204 with the notice ended in the closed tail: the focus moves to the next control", async () => {
    const b = await open(twoNoticeBoard());
    b.holdPosts = true;
    const first = controlOf(b, "Notice o2b4");
    first.focus();
    press(b, "Notice o2b4");
    await b.flush();
    // A board arrives with the notice ended from outside: it still stands on
    // the board, in the closed tail of its project, with no live control.
    b.board = endedInTail(twoNoticeBoard(), "n2");
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    expect(first.isConnected).toBe(false);
    b.answerPost(204);
    await b.flush();
    const after = b.document.activeElement;
    expect(after?.classList.contains("seen")).toBe(true);
    expect(after?.textContent).toBe("Mark as seen: Notice o2b3");
    expect(byId(b, "live").textContent).toBe("Marked as seen. 1 left in open-second-brain.");
  });

  test("204 with the notice ended in the closed tail and no control left: the focus rests on the card's title", async () => {
    const b = await open(burstBoard(1));
    b.holdPosts = true;
    const first = controlOf(b, "Notice o2b3");
    first.focus();
    press(b, "Notice o2b3");
    await b.flush();
    b.board = endedInTail(burstBoard(1), "n1");
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    expect(first.isConnected).toBe(false);
    b.answerPost(204);
    await b.flush();
    const titles = elementsOf(card(b)).filter((e) => e.tagName === "h2");
    expect(b.document.activeElement).toBe(titles[0] ?? null);
    expect(byId(b, "live").textContent).toBe("Marked as seen. No news left in open-second-brain.");
  });

  test("409 with the notice ended in the closed tail: the focus moves to the next control, not the body", async () => {
    const b = await open(twoNoticeBoard());
    const first = controlOf(b, "Notice o2b4");
    first.focus();
    b.postStatus = 409;
    press(b, "Notice o2b4");
    // The board the failure fetches shows the notice ended in the closed tail.
    b.board = endedInTail(twoNoticeBoard(), "n2");
    await b.flush();
    expect(byId(b, "live").textContent).toBe(
      "This notice changed while the page showed it. Read it again, then mark it.",
    );
    const after = b.document.activeElement;
    expect(after?.classList.contains("seen")).toBe(true);
    expect(after?.textContent).toBe("Mark as seen: Notice o2b3");
  });
});
