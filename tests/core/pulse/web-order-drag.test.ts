/**
 * The project chips reorder the projects (change pulse-project-order,
 * design D7; spec `pulse-web` "The owner drags the project chips", "The
 * owner moves a chip with the keyboard", "A failed save of the order is
 * rolled back"), through the page's own script against the fakes of
 * `fixtures/web-dom.ts`. The board has the owner's shape: two projects,
 * two groups 2.2.0 wrote and nobody adopted, then "Outside projects".
 * Each chip gets a box the way a browser lays one row out: 90 pixels
 * wide, 100 apart.
 */
import { describe, expect, test } from "bun:test";

import { PULSE_PROJECT_ORDER_MAX } from "../../../src/core/store/fold-settings.ts";
import { webBoard, webGroup, webItem } from "./fixtures/web-boards.ts";
import {
  START,
  byId,
  cardNames,
  chip,
  chipNames,
  chips,
  drag,
  ev,
  finger,
  groups,
  hasClass,
  html,
  layout,
  mouse,
  nudgeLeft,
  open,
  posted,
} from "./fixtures/web-chips.ts";
import { fire, scriptOf, type Browser } from "./fixtures/web-dom.ts";

describe("dragging a chip: every chip moves to every place (the owner's report)", () => {
  test("the last chip goes first, and the first goes past the row's end: chips and cards at once", async () => {
    const b = await open();
    drag(b, "Outside projects", -20);
    expect(chipNames(b)).toEqual(["Outside projects", "alpha", "beta", "notes", "work"]);
    expect(cardNames(b)).toEqual(["Outside projects", "alpha", "beta", "notes", "work"]);
    await b.flush();
    layout(b);
    drag(b, "Outside projects", 900);
    expect(chipNames(b)).toEqual(START);
    await b.flush();
    expect(posted(b)).toEqual([
      { order: ["outside", "p-a", "p-b", "old:notes", "old:work"] },
      { order: ["p-a", "p-b", "old:notes", "old:work", "outside"] },
    ]);
  });

  test("a group 2.2.0 wrote moves like any other, also when it is the last chip", async () => {
    const b = await open(webBoard(groups().slice(0, 4)));
    drag(b, "work", 10);
    expect(chipNames(b)).toEqual(["work", "alpha", "beta", "notes"]);
    layout(b);
    drag(b, "alpha", 280);
    expect(chipNames(b)).toEqual(["work", "beta", "alpha", "notes"]);
    await b.flush();
    expect(posted(b)[0]).toEqual({ order: ["old:work", "p-a", "p-b", "old:notes"] });
    for (const c of chips(b)) expect(c.fakeAttributes.get("aria-describedby")).toBe("jump-help");
  });

  test("a chip dropped between the two old groups stays there", async () => {
    const b = await open();
    drag(b, "Outside projects", 340);
    expect(chipNames(b)).toEqual(["alpha", "beta", "notes", "Outside projects", "work"]);
  });

  test("the insertion mark stands before the first chip and after the last", async () => {
    const b = await open();
    const beta = chip(b, "beta");
    fire(beta, "pointerdown", mouse(145));
    fire(beta, "pointermove", mouse(120));
    fire(beta, "pointermove", mouse(-30));
    expect(hasClass(chip(b, "alpha"), "is-drop-before")).toBe(true);
    fire(beta, "pointermove", mouse(800));
    expect(hasClass(chip(b, "alpha"), "is-drop-before")).toBe(false);
    expect(hasClass(chip(b, "Outside projects"), "is-drop-after")).toBe(true);
    fire(beta, "pointerup", mouse(800));
    expect(chipNames(b).at(-1)).toBe("beta");
  });

  test("a tap without a move jumps to the project and posts nothing", async () => {
    const b = await open();
    const beta = chip(b, "beta");
    fire(beta, "pointerdown", mouse(150));
    fire(beta, "pointerup", mouse(151));
    const click = ev();
    fire(beta, "click", click);
    expect(click.prevented).toBe(false);
    await b.flush();
    expect(b.posts).toEqual([]);
    expect(chipNames(b)).toEqual(START);
  });

  test("the click that ends a drag follows no link; the next tap does", async () => {
    const b = await open();
    drag(b, "beta", 10);
    const click = ev();
    fire(chip(b, "beta"), "click", click);
    expect(click.prevented).toBe(true);
    const next = ev();
    fire(chip(b, "beta"), "pointerdown", mouse(5));
    fire(chip(b, "beta"), "pointerup", mouse(5));
    fire(chip(b, "beta"), "click", next);
    expect(next.prevented).toBe(false);
  });

  test("a finger lifts the chip after a still press; a finger that moves first scrolls instead", async () => {
    const b = await open();
    const alpha = chip(b, "alpha");
    fire(alpha, "pointerdown", finger(40));
    fire(alpha, "pointermove", finger(60));
    b.runTimers();
    expect(hasClass(alpha, "is-lifted")).toBe(false);
    fire(alpha, "pointerup", finger(60));
    fire(alpha, "pointerdown", finger(40));
    fire(alpha, "pointermove", finger(42));
    expect(b.timers()).toContain(350);
    b.runTimers();
    expect(hasClass(alpha, "is-lifted")).toBe(true);
    const move = ev({ cancelable: true });
    fire(alpha, "touchmove", move);
    expect(move.prevented).toBe(true);
    fire(alpha, "pointermove", finger(275));
    fire(alpha, "pointerup", finger(275));
    await b.flush();
    expect(chipNames(b)).toEqual(["beta", "notes", "alpha", "work", "Outside projects"]);
  });

  test("near the edge of a row that scrolls, the row scrolls while the chip is held there", async () => {
    const b = await open();
    const nav = byId(b, "jump");
    nav.fakeRect = { left: 0, top: 0, width: 300, height: 40 };
    nav.scrollWidth = 600;
    nav.clientWidth = 300;
    const alpha = chip(b, "alpha");
    fire(alpha, "pointerdown", mouse(40));
    fire(alpha, "pointermove", mouse(295));
    b.runTimers();
    b.runTimers();
    expect(nav.scrollLeft).toBeGreaterThan(0);
    fire(alpha, "pointerup", mouse(295));
  });

  test("a live update while a chip is held waits until the drop, which it does not undo", async () => {
    const b = await open();
    const work = chip(b, "work");
    fire(work, "pointerdown", mouse(345));
    fire(work, "pointermove", mouse(330));
    fire(work, "pointermove", mouse(20));
    const withNew = webBoard([
      ...groups(),
      webGroup({
        id: "p-c",
        name: "gamma",
        letters: "ga",
        items: [webItem({ id: "c1", token: "ga1" })],
      }),
    ]);
    b.board = withNew;
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    // The row is the one the owner holds: the chip is still lifted.
    expect(hasClass(work, "is-lifted")).toBe(true);
    expect(chipNames(b)).toEqual(START);
    fire(work, "pointerup", mouse(20));
    await b.flush();
    expect(posted(b)).toEqual([{ order: ["old:work", "p-a", "p-b", "old:notes", "outside"] }]);
    // The update is shown now, with the move kept while it is saved.
    expect(chipNames(b).slice(0, 2)).toEqual(["work", "alpha"]);
    expect(chipNames(b)).toContain("gamma");
  });
});

describe("the keyboard", () => {
  test("Space lifts, an arrow moves one place, Space drops and posts; each step is announced", async () => {
    const b = await open();
    const alpha = chip(b, "alpha");
    const space = ev({ key: " " });
    fire(alpha, "keydown", space);
    expect(space.prevented).toBe(true);
    expect(hasClass(alpha, "is-lifted")).toBe(true);
    expect(byId(b, "live").textContent).toContain("Moving alpha, position 1 of 5");
    fire(alpha, "keydown", ev({ key: "ArrowRight" }));
    expect(chipNames(b)).toEqual(["beta", "alpha", "notes", "work", "Outside projects"]);
    expect(byId(b, "live").textContent).toContain("alpha, position 2 of 5");
    fire(alpha, "keydown", ev({ key: " " }));
    expect(hasClass(alpha, "is-lifted")).toBe(false);
    expect(byId(b, "live").textContent).toContain("Dropped alpha at position 2 of 5");
    await b.flush();
    expect(posted(b)).toEqual([{ order: ["p-b", "p-a", "old:notes", "old:work", "outside"] }]);
  });

  test("a project's name in an announcement is marked as its writer's text; Outside projects is the page's own", async () => {
    const b = await open();
    const live = byId(b, "live");
    /** The live region's parts marked language unknown (`lang=""`), as text. */
    const own = (): string[] =>
      live.children.filter((c) => c.getAttribute("lang") === "").map((c) => c.textContent);
    const alpha = chip(b, "alpha");
    fire(alpha, "keydown", ev({ key: " " }));
    expect(live.textContent).toStartWith("Moving alpha, position 1 of 5");
    expect(own()).toEqual(["alpha"]);
    fire(alpha, "keydown", ev({ key: "ArrowLeft" }));
    expect(live.textContent).toBe("alpha is first");
    expect(own()).toEqual(["alpha"]);
    fire(alpha, "keydown", ev({ key: "ArrowRight" }));
    expect(own()).toEqual(["alpha"]);
    fire(alpha, "keydown", ev({ key: " " }));
    expect(live.textContent).toBe("Dropped alpha at position 2 of 5");
    expect(own()).toEqual(["alpha"]);
    const outside = chip(b, "Outside projects");
    fire(outside, "keydown", ev({ key: " " }));
    fire(outside, "keydown", ev({ key: "Escape" }));
    expect(live.textContent).toBe("Put back: Outside projects at position 5 of 5");
    expect(own()).toEqual([]);
  });

  test("Escape puts the chip back and posts nothing", async () => {
    const b = await open();
    const notes = chip(b, "notes");
    fire(notes, "keydown", ev({ key: " " }));
    fire(notes, "keydown", ev({ key: "ArrowLeft" }));
    expect(chipNames(b)[1]).toBe("notes");
    fire(notes, "keydown", ev({ key: "Escape" }));
    expect(chipNames(b)).toEqual(START);
    await b.flush();
    expect(b.posts).toEqual([]);
  });

  test("after the drop the moved chip has the focus again, and its place is announced from the board on screen (second review, finding 3)", async () => {
    const b = await open();
    const alpha = chip(b, "alpha");
    fire(alpha, "keydown", ev({ key: " " }));
    fire(alpha, "keydown", ev({ key: "ArrowRight" }));
    expect(b.document.activeElement).toBe(alpha);
    // A board update arrives during the move and is shown at the drop: the chip is a new element.
    b.board = webBoard([
      webGroup({ id: "p-z", name: "zeta", letters: "ze", items: [] }),
      ...groups(),
    ]);
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    expect(chipNames(b)).not.toContain("zeta");
    fire(alpha, "keydown", ev({ key: " " }));
    await b.flush();
    const after = chip(b, "alpha");
    expect(after).not.toBe(alpha);
    expect(b.document.activeElement).toBe(after);
    // The board that waited is shown with the owner's move kept; its new project follows.
    expect(chipNames(b)).toEqual(["beta", "alpha", "notes", "work", "Outside projects", "zeta"]);
    // Among the movable chips on screen, not the detached entry's place.
    expect(byId(b, "live").textContent).toContain("Dropped alpha at position 2 of 6");
    expect(posted(b)).toEqual([{ order: ["p-b", "p-a", "old:notes", "old:work", "outside"] }]);
  });

  test("a pointer press on another chip ends a keyboard move: the chip is put back, nothing is saved (second review, finding 2)", async () => {
    const b = await open();
    const notes = chip(b, "notes");
    fire(notes, "keydown", ev({ key: " " }));
    fire(notes, "keydown", ev({ key: "ArrowLeft" }));
    expect(chipNames(b)[1]).toBe("notes");
    expect(hasClass(notes, "is-lifted")).toBe(true);
    fire(chip(b, "beta"), "pointerdown", mouse(150));
    expect(hasClass(notes, "is-lifted")).toBe(false);
    expect(chipNames(b)).toEqual(START);
    await b.flush();
    expect(b.posts).toEqual([]);
  });

  test("a pointer press on another chip while a board waited: the pressed chip is the one dragged (second review, finding 2)", async () => {
    const b = await open();
    const notes = chip(b, "notes");
    fire(notes, "keydown", ev({ key: " " }));
    fire(notes, "keydown", ev({ key: "ArrowLeft" }));
    b.board = webBoard([
      webGroup({ id: "p-z", name: "zeta", letters: "ze", items: [] }),
      ...groups(),
    ]);
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    expect(chipNames(b)).not.toContain("zeta");
    // The press ends the keyboard move, which shows the board that waited; the gesture goes on with the new chip.
    const beta = chip(b, "beta");
    fire(beta, "pointerdown", mouse(150));
    expect(chipNames(b).slice(0, 2)).toEqual(["zeta", "alpha"]);
    expect(hasClass(notes, "is-lifted")).toBe(false);
    layout(b);
    const from = beta.fakeRect.left + 45;
    fire(beta, "pointermove", mouse(from - 10));
    fire(beta, "pointermove", mouse(10));
    fire(beta, "pointerup", mouse(10));
    expect(chipNames(b).slice(0, 3)).toEqual(["beta", "zeta", "alpha"]);
    await b.flush();
    expect(posted(b)).toEqual([
      { order: ["p-b", "p-z", "p-a", "old:notes", "old:work", "outside"] },
    ]);
  });
});

describe("saving (review finding 6)", () => {
  test("a refused post puts the order back and says so in one line", async () => {
    const b = await open();
    b.postStatus = 429;
    nudgeLeft(b, "notes");
    expect(chipNames(b)[1]).toBe("notes");
    await b.flush();
    expect(chipNames(b)).toEqual(START);
    expect(cardNames(b)[0]).toBe("alpha");
    const note = byId(b, "order-note");
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe(
      "The order could not be saved: too many changes in a minute; try again shortly.",
    );
  });

  test("saves go one at a time; a failure goes back to the last order the service confirmed", async () => {
    const b = await open();
    b.holdPosts = true;
    nudgeLeft(b, "beta");
    nudgeLeft(b, "notes");
    await b.flush();
    // The second move waits for the first save.
    expect(b.posts).toHaveLength(1);
    b.answerPost(204);
    await b.flush();
    expect(b.posts).toHaveLength(2);
    expect(posted(b)[1]).toEqual({ order: ["p-b", "old:notes", "p-a", "old:work", "outside"] });
    b.answerPost(503);
    await b.flush();
    // Back to the first move's order, which the service confirmed.
    expect(chipNames(b)).toEqual(["beta", "alpha", "notes", "work", "Outside projects"]);
  });

  test("two moves while a save is out, then both fail: back to the order before either", async () => {
    const b = await open();
    b.holdPosts = true;
    nudgeLeft(b, "beta");
    nudgeLeft(b, "work");
    await b.flush();
    expect(b.posts).toHaveLength(1);
    b.answerPost(503);
    await b.flush();
    expect(b.posts).toHaveLength(1);
    expect(chipNames(b)).toEqual(START);
  });

  test("a save answered after another tab's order arrived: the page takes the board's order, not its own (second review, finding 1)", async () => {
    const a = await open();
    a.holdPosts = true;
    nudgeLeft(a, "beta");
    await a.flush();
    expect(a.posts).toHaveLength(1);
    // Tab A's write committed; its 204 is still on the way. Tab B saves
    // another order, which the service now serves and announces.
    const bsOrder = ["notes", "alpha", "beta", "work", "Outside projects"];
    const ordered = groups().slice();
    const notes = ordered.splice(2, 1)[0]!;
    ordered.unshift(notes);
    a.board = webBoard(ordered);
    a.sources.at(-1)?.fakeEmit(2);
    await a.flush();
    // Not confirmed yet: A's move stays on screen while its save is out.
    expect(chipNames(a)).toEqual(["beta", "alpha", "notes", "work", "Outside projects"]);
    // A's write came before B's: the service keeps serving B's order.
    a.answerPost(204, { keepBoard: true });
    await a.flush();
    // The newest board is the authority: nothing of A's waits, nothing more is sent.
    expect(chipNames(a)).toEqual(bsOrder);
    expect(cardNames(a)).toEqual(bsOrder);
    expect(a.posts).toHaveLength(1);
    // And it is the order a failed save goes back to.
    a.holdPosts = false;
    a.postStatus = 503;
    nudgeLeft(a, "beta");
    await a.flush();
    expect(chipNames(a)).toEqual(bsOrder);
  });

  test("a board that arrived during a save and already shows the move changes nothing (second review, finding 1)", async () => {
    const b = await open();
    b.holdPosts = true;
    nudgeLeft(b, "beta");
    await b.flush();
    const moved = ["beta", "alpha", "notes", "work", "Outside projects"];
    const ordered = groups().slice();
    const beta = ordered.splice(1, 1)[0]!;
    ordered.unshift(beta);
    b.board = webBoard(ordered);
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    b.answerPost(204);
    await b.flush();
    expect(chipNames(b)).toEqual(moved);
    expect(b.posts).toHaveLength(1);
  });
});

describe("the limit (review finding 7)", () => {
  test("the page's limit is the setting's", () => {
    expect(scriptOf(html())).toContain(`const ORDER_MAX = ${PULSE_PROJECT_ORDER_MAX};`);
  });

  test("past the limit the chips beyond it keep their usual place, and the page says so", async () => {
    const many = Array.from({ length: PULSE_PROJECT_ORDER_MAX + 2 }, (_, i) =>
      webGroup({ id: `p-${i}`, name: `project-${i}-x`, letters: "pp", items: [] }),
    );
    const b = await open(webBoard(many));
    const all = chips(b);
    expect(
      all.filter((c) => c.fakeAttributes.get("aria-describedby") === "jump-help"),
    ).toHaveLength(PULSE_PROJECT_ORDER_MAX);
    const note = byId(b, "order-limit");
    expect(note.hidden).toBe(false);
    expect(note.textContent).toContain(`the first ${PULSE_PROJECT_ORDER_MAX} projects`);
    nudgeLeft(b, "project-1-x");
    await b.flush();
    const sent = posted(b)[0] as { order: string[] };
    expect(sent.order).toHaveLength(PULSE_PROJECT_ORDER_MAX);
    expect(sent.order.slice(0, 2)).toEqual(["p-1", "p-0"]);
    const small = await open();
    expect(byId(small, "order-limit").hidden).toBe(true);
  });
});

describe("the closure review of the drag (change pulse-project-order)", () => {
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

  /** A board update announced while the chip is held: it waits. */
  async function updateWhileHeld(b: Browser): Promise<void> {
    b.board = withGamma();
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    expect(chipNames(b)).not.toContain("gamma");
  }

  const hidden = (b: Browser) => {
    b.document.visibilityState = "hidden";
    fire(b.document, "visibilitychange");
  };
  const windowBlur = (b: Browser) => fire(b.window as never, "blur");

  for (const [name, leave] of [
    ["the page is hidden", hidden],
    ["the window loses focus", windowBlur],
  ] as const) {
    test(`a keyboard-lifted chip is put back when ${name}, and the held-back board is shown (finding 6)`, async () => {
      const b = await open();
      const notes = chip(b, "notes");
      fire(notes, "keydown", ev({ key: " " }));
      fire(notes, "keydown", ev({ key: "ArrowLeft" }));
      await updateWhileHeld(b);
      leave(b);
      await b.flush();
      expect(hasClass(notes, "is-lifted")).toBe(false);
      expect(chipNames(b)).toContain("gamma");
      expect(chipNames(b).slice(0, 5)).toEqual(START);
      expect(b.posts).toEqual([]);
    });

    test(`a pointer drag is cancelled when ${name}, and the held-back board is shown (finding 6)`, async () => {
      const b = await open();
      const work = chip(b, "work");
      fire(work, "pointerdown", mouse(345));
      fire(work, "pointermove", mouse(330));
      fire(work, "pointermove", mouse(20));
      await updateWhileHeld(b);
      leave(b);
      await b.flush();
      expect(hasClass(work, "is-lifted")).toBe(false);
      expect(chipNames(b)).toContain("gamma");
      expect(b.posts).toEqual([]);
    });
  }

  test("a pointer drag whose capture is lost is cancelled, and the held-back board is shown (finding 6)", async () => {
    const b = await open();
    const work = chip(b, "work");
    fire(work, "pointerdown", mouse(345));
    fire(work, "pointermove", mouse(330));
    fire(work, "pointermove", mouse(20));
    await updateWhileHeld(b);
    fire(work, "lostpointercapture", ev({ pointerId: 1 }));
    await b.flush();
    expect(hasClass(work, "is-lifted")).toBe(false);
    expect(chipNames(b)).toContain("gamma");
    expect(b.posts).toEqual([]);
  });

  test("a failed save ends a keyboard drag begun meanwhile: Escape restores no unsaved order (finding 7)", async () => {
    const b = await open();
    b.holdPosts = true;
    nudgeLeft(b, "beta");
    await b.flush();
    expect(b.posts).toHaveLength(1);
    // A second keyboard drag starts from the first, unsaved order.
    const work = chip(b, "work");
    fire(work, "keydown", ev({ key: " " }));
    fire(work, "keydown", ev({ key: "ArrowLeft" }));
    b.answerPost(503);
    await b.flush();
    expect(chipNames(b)).toEqual(START);
    fire(work, "keydown", ev({ key: "Escape" }));
    await b.flush();
    expect(chipNames(b)).toEqual(START);
    expect(hasClass(work, "is-lifted")).toBe(false);
    expect(b.posts).toHaveLength(1);
  });
});
