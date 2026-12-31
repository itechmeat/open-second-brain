/**
 * The picture tool of the pulse page (`scripts/pulse-shot.ts`): a scene
 * becomes the board the page draws, a fault of a scene is refused with its
 * place, and the packaged page is served with that board. The picture
 * itself needs a browser and is not taken here.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { SCENE_LIMITS, sceneBoard, serveScene, shotArguments } from "../../scripts/pulse-shot.ts";
import { webBody, webGroup, webItem } from "../core/pulse/fixtures/web-boards.ts";

const EXAMPLE = resolve(import.meta.dir, "../../scripts/pulse-shot.example.json");
const NOW = Date.parse("2026-12-30T12:00:00.000Z");
const NOTICE = { kind: "notice", summary: "Released", agent: "codex" };

function scene(item: Record<string, unknown>): unknown {
  return { projects: [{ name: "Demo", letters: "dm", items: [item] }] };
}

describe("a scene", () => {
  test("the example becomes a board with its counts, numbers and order", () => {
    const board = sceneBoard(JSON.parse(readFileSync(EXAMPLE, "utf8")), NOW);
    expect(board.counts).toEqual({
      waiting_for_owner: 2,
      news: 1,
      blocking_work: 1,
      closed_recently: 1,
    });
    expect(
      board.groups[0]?.items.map((item) => [item.token, item.section, item.waiting, item.state]),
    ).toEqual([
      ["pg1", "open", "blocked", "open"],
      ["pg2", "open", "continuing", "open"],
      ["pg3", "news", null, "open"],
      ["pg4", "closed", "continuing", "done"],
    ]);
    expect(board.last_change_at).toBe("2026-12-30T11:56:00.000Z");
  });

  test("an item keeps the number of its place in the file when the page moves it", () => {
    const question = { kind: "question", summary: "Which one?", agent: "codex", blocked: true };
    const board = sceneBoard(
      { projects: [{ name: "Demo", letters: "dm", items: [NOTICE, question] }] },
      NOW,
    );
    expect(board.groups[0]?.items.map((item) => item.token)).toEqual(["dm2", "dm1"]);
  });

  test("a summary of 120 characters is taken and one more is refused", () => {
    expect(() => sceneBoard(scene({ ...NOTICE, summary: "x".repeat(120) }), NOW)).not.toThrow();
    expect(() => sceneBoard(scene({ ...NOTICE, summary: "x".repeat(121) }), NOW)).toThrow(
      "scene.projects[0].items[0].summary: longer than 120 characters",
    );
  });

  test("its limits are the ones of the board", () => {
    const constants = readFileSync(
      resolve(import.meta.dir, "../../src/core/pulse/constants.ts"),
      "utf8",
    );
    for (const [name, limit] of Object.entries(SCENE_LIMITS)) {
      expect(constants).toContain(`export const PULSE_${name.toUpperCase()}_MAX = ${limit};`);
    }
  });

  test("blocked work may say what goes on, as on the board", () => {
    const item = { ...NOTICE, kind: "action", blocked: true, meanwhile: "x" };
    expect(sceneBoard(scene(item), NOW).groups[0]?.items[0]).toMatchObject({
      waiting: "blocked",
      meanwhile: "x",
    });
  });

  const work = (lines: Record<string, unknown>) => ({
    projects: [{ name: "Demo", letters: "dm", work: [{ agent: "codex", ...lines }] }],
  });
  const at = "scene.projects[0].items[0]";
  const faults: ReadonlyArray<readonly [string, unknown, string]> = [
    ["no object", [], "scene: expected an object"],
    ["no project", { projects: [] }, "scene.projects: expected at least one project"],
    ["an unknown field", scene({ ...NOTICE, sumary: "x" }), `${at}.sumary: unknown field`],
    ["an unknown kind", scene({ ...NOTICE, kind: "news" }), `${at}.kind: expected one of`],
    ["an empty summary", scene({ ...NOTICE, summary: " " }), `${at}.summary: expected a text`],
    ["no agent", scene({ kind: "notice", summary: "x" }), `${at}.agent: missing`],
    ["a time as text", scene({ ...NOTICE, minutesAgo: "4" }), `${at}.minutesAgo: expected`],
    ["a time ahead", scene({ ...NOTICE, minutesAgo: -1 }), `${at}.minutesAgo: expected`],
    ["a notice that blocks", scene({ ...NOTICE, blocked: true }), `${at}: a notice waits`],
    [
      "an open ask that says neither",
      scene({ ...NOTICE, kind: "action" }),
      `${at}: an open ask is blocked or says what goes on in meanwhile`,
    ],
    [
      "a fourth work line",
      work({ next: ["a", "b", "c", "d"] }),
      "scene.projects[0].work[0].next: more than 3 lines",
    ],
    [
      "a long work line",
      work({ now: "x".repeat(201) }),
      "scene.projects[0].work[0].now: longer than 200 characters",
    ],
    [
      "letters that end in a digit",
      { projects: [{ name: "Demo", letters: "d1" }] },
      "scene.projects[0].letters: expected",
    ],
    [
      "the same letters twice",
      {
        projects: [
          { name: "One", letters: "dm" },
          { name: "Two", letters: "dm" },
        ],
      },
      "scene.projects: two projects have the same letters",
    ],
  ];
  test.each(faults)("%s is refused with its place", (_name, value, message) => {
    expect(() => sceneBoard(value, NOW)).toThrow(message);
  });
});

test("the board has the fields and the types of the one the product serves", () => {
  // The annotation is the check of the types: a shape that drifts fails the type check.
  const board: ReturnType<typeof webBody> = sceneBoard(scene(NOTICE), NOW);
  const group = webGroup({ id: "dm", name: "Demo" });
  const fields = (value: object | undefined) => Object.keys(value ?? {}).toSorted();
  expect(fields(board)).toEqual(fields(webBody([group])));
  expect(fields(board.groups[0])).toEqual(fields(group));
  expect(fields(board.groups[0]?.items[0])).toEqual(fields(webItem({ id: "a", token: "dm1" })));
});

test("the packaged page is served with the scene's board", async () => {
  const board = sceneBoard(scene(NOTICE), NOW);
  const listener = serveScene(board);
  try {
    const page = await fetch(listener.address);
    expect(page.status).toBe(200);
    const text = await page.text();
    // What the picture run waits for and hides.
    for (const part of ['id="board"', 'id="stream"', 'id="notify"', '<footer class="foot">']) {
      expect(text).toContain(part);
    }
    const served = await (await fetch(new URL("board.json", listener.address))).json();
    expect(served).toEqual({ ...board, revision: 0 });
  } finally {
    await listener.stop();
  }
});

describe("the arguments", () => {
  test("defaults and every option", () => {
    expect(shotArguments(["a.json", "b.png"])).toEqual({
      scene: "a.json",
      out: "b.png",
      width: 1000,
      scale: 2,
      light: false,
    });
    expect(shotArguments(["--light", "a.json", "--width", "320", "b.PNG", "--scale", "4"])).toEqual(
      { scene: "a.json", out: "b.PNG", width: 320, scale: 4, light: true },
    );
  });

  test.each([
    [[]],
    [["a.json"]],
    [["a.json", "b.png", "c.png"]],
    [["a.json", "b.jpg"]],
    [["a.json", "b.png", "--width"]],
    [["a.json", "b.png", "--width", "319"]],
    [["a.json", "b.png", "--scale", "1.5"]],
    [["a.json", "b.png", "--dark"]],
  ])("%j is refused with the usage", (args) => {
    expect(() => shotArguments(args)).toThrow("usage: bun run scripts/pulse-shot.ts");
  });
});
