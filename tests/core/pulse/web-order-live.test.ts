/**
 * The project chips under live updates, as a browser runs them (the
 * acceptance pass of change pulse-project-order in a real browser; spec
 * `pulse-web` "A live update keeps the keyboard focus", "A keyboard move
 * ends when the focus leaves the chip", "A board during a press waits",
 * "The order after a save series is the service's"). The fakes model what
 * the browser does: rebuilding or moving children blurs a focused
 * descendant with a `focusout`, a focus moved elsewhere fires `focusout`
 * naming its new target, and a board can arrive between a pointer press
 * and its first move.
 */
import { describe, expect, test } from "bun:test";

import { webBoard, webGroup, webItem } from "./fixtures/web-boards.ts";
import {
  START,
  boardIn,
  byId,
  chip,
  chipNames,
  ev,
  groups,
  hasClass,
  liveUpdate,
  mouse,
  nudgeLeft,
  open,
  posted,
} from "./fixtures/web-chips.ts";
import { elementsOf, fire, type Browser, type FakeElement } from "./fixtures/web-dom.ts";

const withGamma = () =>
  webBoard([
    ...groups(),
    webGroup({
      id: "p-c",
      name: "gamma",
      letters: "ga",
      items: [webItem({ id: "c1", token: "ga1" })],
    }),
  ]);

const classed = (b: Browser, cls: string): FakeElement[] =>
  elementsOf(byId(b, "board")).filter((e) =>
    (e.fakeAttributes.get("class") ?? "").split(" ").includes(cls),
  );

const focused = (b: Browser): FakeElement | null => b.document.activeElement;

/** The board with an item that has details and a closed tail in alpha. */
const withDisclosures = () =>
  webBoard([
    webGroup({
      id: "p-a",
      name: "alpha",
      letters: "al",
      items: [
        webItem({ id: "a1", token: "al1", details: "More about it." }),
        webItem({ id: "a2", token: "al2", section: "closed", state: "done", needs_owner: false }),
      ],
      closed_count: 0,
    }),
    ...groups().slice(1),
  ]);

/** A keyboard move of notes one place left, with a board update waiting behind it. */
async function liftedWithBoardWaiting(b: Browser): Promise<FakeElement> {
  const notes = chip(b, "notes");
  notes.focus();
  fire(notes, "keydown", ev({ key: " " }));
  fire(notes, "keydown", ev({ key: "ArrowLeft" }));
  expect(chipNames(b)[1]).toBe("notes");
  expect(focused(b)).toBe(notes);
  await liveUpdate(b, withGamma(), 2);
  expect(chipNames(b)).not.toContain("gamma");
  return notes;
}

describe("a live update keeps the keyboard focus (acceptance pass, defect 1)", () => {
  test("after a keyboard drop the moved chip keeps the focus through the update that follows the save", async () => {
    const b = await open();
    const alpha = chip(b, "alpha");
    alpha.focus();
    fire(alpha, "keydown", ev({ key: " " }));
    fire(alpha, "keydown", ev({ key: "ArrowRight" }));
    fire(alpha, "keydown", ev({ key: " " }));
    await b.flush();
    // The save's write is announced and the board fetched: the chips are rebuilt.
    await liveUpdate(b, boardIn(["beta", "alpha", "notes", "work", "Outside projects"]), 2);
    const after = chip(b, "alpha");
    expect(after).not.toBe(alpha);
    expect(focused(b)).toBe(after);
  });

  test("any focused chip, item summary, token or disclosure keeps the focus across a live update", async () => {
    const pick: Array<[string, (b: Browser) => FakeElement]> = [
      ["chip", (b) => chip(b, "beta")],
      ["item summary", (b) => classed(b, "item-summary")[0]!],
      ["token", (b) => classed(b, "token")[0]!],
      ["closed line", (b) => classed(b, "closed-summary")[0]!],
    ];
    for (const [what, find] of pick) {
      // oxlint-disable-next-line no-await-in-loop -- one page per control
      const b = await open(withDisclosures());
      const before = find(b);
      before.focus();
      expect({ what, focused: focused(b) === before }).toEqual({ what, focused: true });
      // oxlint-disable-next-line no-await-in-loop -- the update settles
      await liveUpdate(b, withDisclosures(), 2);
      const after = find(b);
      expect({ what, rebuilt: after !== before, focused: focused(b) === after }).toEqual({
        what,
        rebuilt: true,
        focused: true,
      });
    }
  });

  test("a chip whose project left the board takes the focus nowhere", async () => {
    const b = await open();
    chip(b, "beta").focus();
    await liveUpdate(b, boardIn(["alpha", "notes", "work", "Outside projects"]), 2);
    expect(focused(b)).toBeNull();
  });
});

describe("a keyboard move ends when the focus leaves the chip (acceptance pass, defect 2)", () => {
  test("a pointer press on the page's background puts the chip back, saves nothing and shows the waiting board", async () => {
    const b = await open();
    const notes = await liftedWithBoardWaiting(b);
    fire(b.document, "pointerdown", { target: byId(b, "board") });
    expect(hasClass(notes, "is-lifted")).toBe(false);
    expect(chipNames(b)).toEqual(START);
    b.runTimers();
    await b.flush();
    expect(chipNames(b)).toEqual([...START, "gamma"]);
    expect(b.posts).toEqual([]);
    expect(byId(b, "live").textContent).toBe("Put back: notes at position 3 of 5");
  });

  test("the focus going to another control puts the chip back and saves nothing", async () => {
    const b = await open();
    const notes = await liftedWithBoardWaiting(b);
    const token = classed(b, "token")[0]!;
    token.focus();
    expect(hasClass(notes, "is-lifted")).toBe(false);
    expect(chipNames(b)).toEqual(START);
    b.runTimers();
    await b.flush();
    expect(chipNames(b)).toContain("gamma");
    expect(b.posts).toEqual([]);
    // The board shown after the focus went on keeps it on the control of the same item.
    expect(focused(b)).toBe(classed(b, "token")[0]!);
  });

  test("Tab leaves the chip like any other focus move: put back, not dropped", async () => {
    const b = await open();
    const notes = chip(b, "notes");
    notes.focus();
    fire(notes, "keydown", ev({ key: " " }));
    fire(notes, "keydown", ev({ key: "ArrowLeft" }));
    fire(notes, "keydown", ev({ key: "Tab" }));
    chip(b, "work").focus();
    await b.flush();
    expect(hasClass(notes, "is-lifted")).toBe(false);
    expect(chipNames(b)).toEqual(START);
    expect(b.posts).toEqual([]);
  });

  test("the page's own moves of the chip do not end the move", async () => {
    const b = await open();
    const notes = chip(b, "notes");
    notes.focus();
    fire(notes, "keydown", ev({ key: " " }));
    fire(notes, "keydown", ev({ key: "ArrowLeft" }));
    fire(notes, "keydown", ev({ key: "ArrowLeft" }));
    expect(hasClass(notes, "is-lifted")).toBe(true);
    expect(focused(b)).toBe(notes);
    fire(notes, "keydown", ev({ key: " " }));
    await b.flush();
    expect(posted(b)).toEqual([{ order: ["old:notes", "p-a", "p-b", "old:work", "outside"] }]);
  });
});

describe("a board during a pointer press waits for it (acceptance pass, defect 4)", () => {
  test("a board between the press and the first move: the chip still lifts, and the board is shown at the drop", async () => {
    const b = await open();
    const work = chip(b, "work");
    fire(work, "pointerdown", mouse(345));
    await liveUpdate(b, withGamma(), 2);
    expect(chipNames(b)).not.toContain("gamma");
    fire(work, "pointermove", mouse(330));
    fire(work, "pointermove", mouse(20));
    expect(hasClass(work, "is-lifted")).toBe(true);
    fire(work, "pointerup", mouse(20));
    await b.flush();
    expect(posted(b)).toEqual([{ order: ["old:work", "p-a", "p-b", "old:notes", "outside"] }]);
    expect(chipNames(b)).toContain("gamma");
    expect(chipNames(b).slice(0, 2)).toEqual(["work", "alpha"]);
  });

  test("a tap during which a board arrived: its click is not prevented, and the board is shown after it", async () => {
    const b = await open();
    const beta = chip(b, "beta");
    fire(beta, "pointerdown", mouse(150));
    await liveUpdate(b, withGamma(), 2);
    fire(beta, "pointerup", mouse(151));
    const click = ev();
    fire(beta, "click", click);
    expect(click.prevented).toBe(false);
    // The tapped chip is still the one on the page while its click jumps.
    expect(chip(b, "beta")).toBe(beta);
    b.runTimers();
    await b.flush();
    expect(chipNames(b)).toContain("gamma");
    expect(b.posts).toEqual([]);
  });
});

describe("the order after a save series is the service's (acceptance pass, defect 5)", () => {
  test("a held save, another tab saving the order from before it, then the answer: the page shows the service's order", async () => {
    const a = await open();
    a.holdPosts = true;
    nudgeLeft(a, "beta");
    await a.flush();
    expect(a.posts).toHaveLength(1);
    // A's write is announced first; then tab B saves exactly the order A had before.
    await liveUpdate(a, boardIn(["beta", "alpha", "notes", "work", "Outside projects"]), 2);
    await liveUpdate(a, boardIn(START), 3);
    expect(chipNames(a)).toEqual(["beta", "alpha", "notes", "work", "Outside projects"]);
    a.answerPost(204, { keepBoard: true });
    await a.flush();
    expect(chipNames(a)).toEqual(START);
    expect(a.posts).toHaveLength(1);
  });

  test("no board since the save was sent: the board is fetched once and its order shown", async () => {
    const b = await open();
    b.holdPosts = true;
    nudgeLeft(b, "beta");
    await b.flush();
    const fetched = b.requests.length;
    // Another tab wrote meanwhile and its announcement has not come.
    b.board = boardIn(["work", "alpha", "beta", "notes", "Outside projects"]);
    b.answerPost(204, { keepBoard: true });
    await b.flush();
    expect(b.requests.length).toBe(fetched + 1);
    expect(chipNames(b)).toEqual(["work", "alpha", "beta", "notes", "Outside projects"]);
  });

  test("a failed save shows the service's order too, not the one the page remembered", async () => {
    const b = await open();
    b.postStatus = 503;
    b.board = boardIn(["work", "alpha", "beta", "notes", "Outside projects"]);
    nudgeLeft(b, "beta");
    await b.flush();
    expect(chipNames(b)).toEqual(["work", "alpha", "beta", "notes", "Outside projects"]);
    expect(byId(b, "order-note").textContent).toBe(
      "The order could not be saved: the service answered 503.",
    );
  });
});
