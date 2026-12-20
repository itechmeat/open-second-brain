/**
 * The badges of a project chip (change pulse-notices, D6; spec `pulse-web`
 * "The count of a chip tells what waits"): the count badge counts the open
 * asks of the project, on the question colour when one of them is a
 * question and else on the neutral disc; the class `is-notice` of that
 * badge is gone. A second badge holds the number of the project's open
 * notices on the notice colour and is shown only while there are some; a
 * chip with news and no ask keeps its calm tone. The chip says both
 * counts, and the questions, in words; the badges are hidden from
 * assistive technology.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { PULSE_WEB_SHELL_PATH } from "../../../src/core/pages/pulse/web-page.ts";
import { webBoard, webGroup, webItem } from "./fixtures/web-boards.ts";
import { elementsOf, fire, runShell, type Browser, type FakeElement } from "./fixtures/web-dom.ts";

const html = (): string => readFileSync(PULSE_WEB_SHELL_PATH, "utf8");

type Kind = "question" | "notice" | "approval" | "action";

/** An open ask (it waits for the owner) or an open notice (section news). */
const item = (group: string, i: number, kind: Kind, blocked = false) =>
  kind === "notice"
    ? webItem({
        id: `${group}-n${i}`,
        token: `${group}${i + 1}`,
        kind,
        section: "news",
        needs_owner: false,
        summary: `Notice ${i}`,
      })
    : webItem({
        id: `${group}-${i}`,
        token: `${group}${i + 1}`,
        kind,
        blocked,
        waiting: blocked ? "blocked" : "continuing",
        summary: `Ask ${i}`,
      });

/** A project whose open asks and notices have `kinds` (notices first, as the document lists them). */
const project = (id: string, name: string, kinds: ReadonlyArray<Kind>, blocked = false) =>
  webGroup({
    id,
    name,
    items: [
      ...kinds
        .map((kind, i) => ({ kind, i }))
        .filter((k) => k.kind === "notice")
        .map((k) => item(id, k.i, k.kind)),
      ...kinds
        .map((kind, i) => ({ kind, i }))
        .filter((k) => k.kind !== "notice")
        .map((k) => item(id, k.i, k.kind, blocked)),
    ],
  });

const BOARD = () =>
  webBoard([
    project("qa", "questions", ["question", "approval"]),
    project("nb", "notices", ["notice", "notice"]),
    project("ot", "others", ["approval", "action"]),
    project("mx", "mixed", ["notice", "question"]),
    project("bl", "blocked", ["action"], true),
  ]);

async function open(board: unknown): Promise<Browser> {
  const b = runShell(html(), { board });
  await b.flush();
  b.sources.at(-1)?.fakeOpen();
  return b;
}

const chips = (b: Browser): FakeElement[] =>
  elementsOf(b.document.fakeById.get("jump")!).filter((e) => e.tagName === "a");

const chip = (b: Browser, name: string): FakeElement =>
  chips(b).find((c) => c.textContent.startsWith(name))!;

const badgeOf = (c: FakeElement, name: string): FakeElement | undefined =>
  elementsOf(c).find((e) => (e.fakeAttributes.get("class") ?? "").split(" ").includes(name));

const wordsOf = (c: FakeElement): string =>
  elementsOf(c)
    .filter((e) => (e.fakeAttributes.get("class") ?? "") === "spoken")
    .map((e) => e.textContent)
    .join("");

describe("the count badge", () => {
  test("counts the open asks alone, on the question colour when one is a question, else the neutral disc", async () => {
    const b = await open(BOARD());
    expect(
      chips(b).map((c) => [
        c.textContent.split(",")[0],
        badgeOf(c, "jump-count")?.textContent ?? null,
        (badgeOf(c, "jump-count")?.fakeAttributes.get("class") ?? "")
          .replace("jump-count", "")
          .trim(),
      ]),
    ).toEqual([
      ["questions", "2", "is-question"],
      ["notices", null, ""],
      ["others", "2", ""],
      ["mixed", "1", "is-question"],
      ["blocked", "1", ""],
    ]);
  });

  test("the class is-notice of the badge is gone: asks are never all notices now", async () => {
    const b = await open(BOARD());
    for (const c of chips(b)) {
      expect(
        (badgeOf(c, "jump-count")?.fakeAttributes.get("class") ?? "").includes("is-notice"),
      ).toBe(false);
    }
  });

  test("the badge is hidden from assistive technology; the words name the count, the questions and the news", async () => {
    const b = await open(BOARD());
    expect(badgeOf(chip(b, "questions"), "jump-count")?.fakeAttributes.get("aria-hidden")).toBe(
      "true",
    );
    expect(wordsOf(chip(b, "questions"))).toBe(", 2 waiting for you, 1 question");
    expect(wordsOf(chip(b, "mixed"))).toBe(", 1 waiting for you, 1 question, 1 news");
    expect(wordsOf(chip(b, "notices"))).toBe(", 2 news");
  });
});

describe("the news badge", () => {
  test("holds the number of the open notices on the notice colour, only while there are some", async () => {
    const b = await open(BOARD());
    expect(
      chips(b).map((c) => [
        c.textContent.split(",")[0],
        badgeOf(c, "jump-news")?.textContent ?? null,
        badgeOf(c, "jump-news")?.fakeAttributes.get("aria-hidden") ?? null,
      ]),
    ).toEqual([
      ["questions", null, null],
      ["notices", "2", "true"],
      ["others", null, null],
      ["mixed", "1", "true"],
      ["blocked", null, null],
    ]);
  });

  test("a chip with news and no ask shows the news badge alone and keeps its calm tone", async () => {
    const b = await open(BOARD());
    const alone = chip(b, "notices");
    expect(alone.classList.contains("is-calm")).toBe(true);
    expect(badgeOf(alone, "jump-count")).toBeUndefined();
    expect(badgeOf(alone, "jump-news")?.textContent).toBe("2");
  });

  test("it follows a live update: news counted apart from what waits", async () => {
    const b = await open(BOARD());
    b.board = webBoard([
      project("nb", "notices", ["notice"]),
      project("mx", "mixed", ["question", "notice"]),
    ]);
    b.sources.at(-1)?.fakeEmit(2);
    await b.flush();
    expect(badgeOf(chip(b, "notices"), "jump-news")?.textContent).toBe("1");
    expect(wordsOf(chip(b, "mixed"))).toBe(", 1 waiting for you, 1 question, 1 news");
    const lifted = chip(b, "mixed");
    fire(lifted, "keydown", { key: " ", preventDefault() {} });
    expect(lifted.classList.contains("is-lifted")).toBe(true);
    fire(lifted, "keydown", { key: "Escape", preventDefault() {} });
  });
});
