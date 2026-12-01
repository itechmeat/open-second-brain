/**
 * The count badge of a project chip tells what waits (the owner's request;
 * change pulse-project-order, look delta): it counts the open items that
 * wait for the owner, as before, and takes the question colour when one of
 * them is a question, the notice colour when all of them are notices, and
 * its usual look otherwise. The words say the same for a screen reader.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { PULSE_WEB_SHELL_PATH } from "../../../src/core/pulse/web-page.ts";
import { webBoard, webGroup, webItem } from "./fixtures/web-boards.ts";
import { elementsOf, fire, runShell, type Browser, type FakeElement } from "./fixtures/web-dom.ts";

const html = (): string => readFileSync(PULSE_WEB_SHELL_PATH, "utf8");

type Kind = "question" | "notice" | "approval" | "action";

/** A project whose open items, waiting for the owner, have `kinds`. */
const project = (id: string, name: string, kinds: ReadonlyArray<Kind>, extra = {}) =>
  webGroup({
    id,
    name,
    items: kinds.map((kind, i) =>
      webItem({ id: `${id}-${i}`, token: `${id}${i + 1}`, kind, ...extra }),
    ),
  });

const BOARD = () =>
  webBoard([
    project("qa", "questions", ["question", "approval"]),
    project("nb", "notices", ["notice", "notice"]),
    project("ot", "others", ["approval", "action"]),
    project("mx", "mixed", ["notice", "question"]),
  ]);

async function open(board: unknown): Promise<Browser> {
  const b = runShell(html(), { board });
  await b.flush();
  b.sources.at(-1)?.open();
  return b;
}

const chips = (b: Browser): FakeElement[] =>
  elementsOf(b.document.byId.get("jump")!).filter((e) => e.tagName === "a");

const chip = (b: Browser, name: string): FakeElement =>
  chips(b).find((c) => c.textContent.startsWith(name))!;

const badgeOf = (c: FakeElement): FakeElement | undefined =>
  elementsOf(c).find((e) => (e.attributes.get("class") ?? "").split(" ").includes("jump-count"));

const tint = (c: FakeElement): string =>
  (badgeOf(c)?.attributes.get("class") ?? "").replace("jump-count", "").trim();

describe("the tint of the count", () => {
  test("a question among them: the question colour; only notices: the notice colour; else as before", async () => {
    const b = await open(BOARD());
    expect(
      chips(b).map((c) => [c.textContent.split(",")[0], badgeOf(c)?.textContent, tint(c)]),
    ).toEqual([
      ["questions", "2", "is-question"],
      ["notices", "2", "is-notice"],
      ["others", "2", ""],
      ["mixed", "2", "is-question"],
    ]);
  });

  test("the words say it: the count waiting for you, then the questions or that all are notices", async () => {
    const b = await open(BOARD());
    const words = (name: string) =>
      elementsOf(chip(b, name))
        .filter((e) => (e.attributes.get("class") ?? "") === "spoken")
        .map((e) => e.textContent)
        .join("");
    expect(words("questions")).toBe(", 2 waiting for you, 1 question");
    expect(words("notices")).toBe(", 2 waiting for you, all notices");
    expect(words("others")).toBe(", 2 waiting for you");
    expect(words("mixed")).toBe(", 2 waiting for you, 1 question");
    expect(badgeOf(chip(b, "questions"))?.attributes.get("aria-hidden")).toBe("true");
  });

  test("only the items that wait for the owner count: an answered question tints nothing", async () => {
    const b = await open(
      webBoard([
        webGroup({
          id: "an",
          name: "answered",
          items: [
            webItem({ id: "an-1", token: "an1", kind: "notice" }),
            webItem({
              id: "an-2",
              token: "an2",
              kind: "question",
              section: "answered",
              state: "answered",
              needs_owner: false,
            }),
          ],
        }),
        project("none", "quiet", []),
      ]),
    );
    expect(tint(chip(b, "answered"))).toBe("is-notice");
    expect(badgeOf(chip(b, "quiet"))).toBeUndefined();
  });

  test("it follows a live update, and a lifted chip keeps it", async () => {
    const b = await open(BOARD());
    b.board = webBoard([
      project("qa", "questions", ["approval"]),
      project("nb", "notices", ["notice", "question"]),
      project("ot", "others", ["approval", "action"]),
      project("mx", "mixed", ["notice", "question"]),
    ]);
    b.sources.at(-1)?.emit(2);
    await b.flush();
    expect(tint(chip(b, "questions"))).toBe("");
    expect(tint(chip(b, "notices"))).toBe("is-question");
    const lifted = chip(b, "notices");
    fire(lifted, "keydown", { key: " ", preventDefault() {} });
    expect(lifted.classList.contains("is-lifted")).toBe(true);
    expect(tint(lifted)).toBe("is-question");
    fire(lifted, "keydown", { key: "Escape", preventDefault() {} });
  });
});
