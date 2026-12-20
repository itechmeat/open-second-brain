/**
 * Shared pieces of the tests of the project chips (change
 * pulse-project-order, design D7): the owner's board shape (two projects,
 * two groups 2.2.0 wrote and nobody adopted, then "Outside projects"), the
 * page opened on it against the fakes of `web-dom.ts`, the chips laid out
 * the way a browser lays one row out (90 pixels wide, 100 apart), and
 * pointer and key events.
 */
import { readFileSync } from "node:fs";

import { PULSE_WEB_SHELL_PATH } from "../../../../src/core/pages/pulse/web-page.ts";
import { webBoard, webGroup, webItem } from "./web-boards.ts";
import { elementsOf, fire, runShell, type Browser, type FakeElement } from "./web-dom.ts";

export const html = (): string => readFileSync(PULSE_WEB_SHELL_PATH, "utf8");

export const groups = () => [
  webGroup({
    id: "p-a",
    name: "alpha",
    letters: "al",
    items: [webItem({ id: "a1", token: "al1" })],
  }),
  webGroup({
    id: "p-b",
    name: "beta",
    letters: "be",
    items: [webItem({ id: "b1", token: "be1" })],
  }),
  webGroup({ id: "old:notes", name: "notes", letters: null, kind: "old" }),
  webGroup({ id: "old:work", name: "work", letters: null, kind: "old" }),
  webGroup({ id: "outside", name: "outside", letters: "q", kind: "outside" }),
];
export const BOARD = webBoard(groups());
export const START = ["alpha", "beta", "notes", "work", "Outside projects"];

/** The board with `names` (chip names) in that order. */
export function boardIn(names: ReadonlyArray<string>) {
  const all = groups();
  const nameOf = (g: (typeof all)[number]) => (g.kind === "outside" ? "Outside projects" : g.name);
  return webBoard(names.map((n) => all.find((g) => nameOf(g) === n)!));
}

export const byId = (b: Browser, id: string): FakeElement => {
  const el = b.document.fakeById.get(id);
  if (el === undefined) throw new Error(`no #${id}`);
  return el;
};

export const chips = (b: Browser): FakeElement[] =>
  elementsOf(byId(b, "jump")).filter((e) => e.tagName === "a");

/** Lay the chips out in one row, as a browser does, in their order on screen. */
export function layout(b: Browser): void {
  chips(b).forEach((chip, i) => {
    chip.fakeRect = { left: i * 100, top: 0, width: 90, height: 30 };
  });
}

export async function open(board: unknown = BOARD): Promise<Browser> {
  const b = runShell(html(), { board });
  await b.flush();
  b.sources.at(-1)?.fakeOpen();
  layout(b);
  return b;
}

/** A chip's name: the first text of its name run. */
export const nameOf = (c: FakeElement): string =>
  ((c.fakeNodes[0] as FakeElement).fakeNodes[0] as FakeElement).textContent;

export const chipNames = (b: Browser): string[] => chips(b).map((c) => nameOf(c));

export const cardNames = (b: Browser): string[] =>
  byId(b, "board")
    .fakeNodes.map((s) => s as FakeElement)
    .map((s) => elementsOf(s).find((e) => e.tagName === "h2")?.textContent ?? "")
    .map((n) => n.split("from an earlier version")[0]!.split("one-off work")[0]!);

export const chip = (b: Browser, name: string): FakeElement => {
  const found = chips(b).find((c) => nameOf(c) === name);
  if (found === undefined) throw new Error(`no chip ${name}`);
  return found;
};

export const hasClass = (el: FakeElement, name: string): boolean => el.classList.contains(name);

/** An event with a `preventDefault` that records the call. */
export function ev(
  fields: Record<string, unknown> = {},
): Record<string, unknown> & { prevented: boolean } {
  const event = {
    prevented: false,
    preventDefault() {
      event.prevented = true;
    },
    ...fields,
  };
  return event;
}

export const mouse = (x: number, y = 15) =>
  ev({ pointerId: 1, pointerType: "mouse", button: 0, clientX: x, clientY: y });
export const finger = (x: number, y = 15) =>
  ev({ pointerId: 7, pointerType: "touch", button: 0, clientX: x, clientY: y });

/** A mouse drag of the chip `name` from its middle to `x`, dropped there. */
export function drag(b: Browser, name: string, x: number): void {
  const moved = chip(b, name);
  const from = moved.fakeRect.left + 45;
  fire(moved, "pointerdown", mouse(from));
  fire(moved, "pointermove", mouse(from - 10));
  fire(moved, "pointermove", mouse(x));
  fire(moved, "pointerup", mouse(x));
}

export const posted = (b: Browser): unknown[] => b.posts.map((p) => JSON.parse(p.body) as unknown);

/** A keyboard move of `name` one place to the left. */
export function nudgeLeft(b: Browser, name: string): void {
  const c = chip(b, name);
  fire(c, "keydown", ev({ key: " " }));
  fire(c, "keydown", ev({ key: "ArrowLeft" }));
  fire(c, "keydown", ev({ key: " " }));
}

/** A live update: the service serves `board` and the stream announces `revision`. */
export async function liveUpdate(b: Browser, board: unknown, revision: number): Promise<void> {
  b.board = board;
  b.sources.at(-1)?.fakeEmit(revision);
  await b.flush();
}
