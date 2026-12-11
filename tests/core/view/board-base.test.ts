/**
 * `board.base` (task-board WP16, task 16.2; design D18, D19; spec
 * board-vault-view "A Bases file shows the notes as a kanban", the base
 * parts of "Every board file says that it is a view" and "An edited board
 * file is restored and kept recoverable"). Every test sets
 * `board.vault_board: on`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { VIEW_STRINGS } from "../../../src/core/view/i18n.ts";
import { listReplacedVersions } from "../../../src/core/view/recover.ts";
import { BOARD_T0, DAY_MS, makeBoardBed, type BoardBed } from "./fixtures/board-family.ts";

let bed: BoardBed | undefined;
afterEach(() => {
  bed?.cleanup();
  bed = undefined;
});

/** One kanban view of the base as design D18 writes it. */
function view(name: string, project: string | null): string[] {
  return [
    "  - type: kanban",
    `    name: ${JSON.stringify(name)}`,
    ...(project !== null
      ? ["    filters:", "      and:", `        - 'project == "${project}"'`]
      : []),
    "    groupBy:",
    "      property: note.status",
    "      direction: ASC",
    "    groupOrder:",
    '      - "Inbox"',
    '      - "To do"',
    '      - "Doing"',
    '      - "Waiting"',
    '      - "Done"',
    "    order:",
    "      - title",
    "      - due",
    "      - waiting_for",
    "      - project",
    "      - topic",
  ];
}

function withProjects(prefix: string, projects: ReadonlyArray<string>): BoardBed {
  const b = (bed = makeBoardBed(prefix));
  b.setting("board.vault_board", "on");
  b.pledge("loose", { title: "Loose pledge", due: "2026-06-25" });
  for (const key of projects) {
    const topic = b.topic(`Work on ${key}`, `project:${key}`);
    b.milestone(topic, "m1", `Step of ${key}`);
  }
  b.pass();
  return b;
}

const basePath = (b: BoardBed) => join(b.view(), "board.base");

describe("16.2 board.base", () => {
  test("exactly the YAML of design D18: the view comment, All, then a view per project, this store's id", () => {
    const b = withProjects("o2b-board-base-shape-", ["web", "app"]);
    expect(b.read("board.base")).toBe(
      [
        `# ${VIEW_STRINGS.boardAbout}`,
        "filters:",
        "  and:",
        `    - 'o2b_view == "board-card"'`,
        `    - 'o2b_store == "${b.a.storeId}"'`,
        "views:",
        ...view("All", null),
        ...view("app", "app"),
        ...view("web", "web"),
        "",
      ].join("\n"),
    );
    expect(b.read("board.base")).not.toContain("Waiting on me");
  });

  test("the view line comes first, English whatever view.language an earlier release stored", () => {
    const b = (bed = makeBoardBed("o2b-board-base-language-"));
    b.setting("view.language", "ru");
    b.setting("board.vault_board", "on");
    b.pledge("loose", { title: "Loose pledge", due: "2026-06-25" });
    b.pass();
    expect(b.read("board.base").split("\n")[0]).toBe(`# ${VIEW_STRINGS.boardAbout}`);
  });

  test("a second render with nothing changed writes nothing; a new project adds its view", () => {
    const b = withProjects("o2b-board-base-idle-", ["app"]);
    const old = new Date(BOARD_T0 - 10 * DAY_MS);
    utimesSync(basePath(b), old, old);
    const before = [b.read("board.base"), statSync(basePath(b)).mtimeMs];
    b.pass();
    expect([b.read("board.base"), statSync(basePath(b)).mtimeMs]).toEqual(before);
    const topic = b.topic("Work on web", "project:web");
    b.milestone(topic, "m1", "Step of web");
    b.pass();
    expect(b.read("board.base")).toContain(view("web", "web").join("\n"));
  });

  test("a base the user edited is written again, the user's bytes recoverable", () => {
    const b = withProjects("o2b-board-base-edited-", ["app"]);
    const original = b.read("board.base");
    const edited = `${original}${view("mine", "mine").join("\n")}\n`;
    writeFileSync(basePath(b), edited);
    b.pass();
    expect(b.read("board.base")).toBe(original);
    expect(listReplacedVersions(b.a, "board.base", b.now).map((v) => v.text)).toContain(edited);
  });

  test("a deleted base is written again with the views of the current projects; another .base file beside it keeps its bytes", () => {
    const b = withProjects("o2b-board-base-copy-", ["app"]);
    const copy = join(b.view(), "my-board.base");
    writeFileSync(copy, b.read("board.base"));
    const original = b.read("board.base");
    unlinkSync(basePath(b));
    const topic = b.topic("Work on web", "project:web");
    b.milestone(topic, "m1", "Step of web");
    b.pass();
    expect(existsSync(basePath(b))).toBe(true);
    expect(readFileSync(copy, "utf8")).toBe(original);
    expect(b.read("board.base")).toContain('name: "web"');
  });
});
