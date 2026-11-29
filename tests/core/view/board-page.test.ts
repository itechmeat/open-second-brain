/**
 * The vault board pages (task-board WP15, tasks 15.3a to 15.3c; design L5,
 * D13, D19.3, D19.8, D22.3; spec board-vault-view "Only the view writer
 * writes the vault board", "board.md is a Kanban plugin board in plain
 * Markdown", "Items are grouped by project and topic without headings",
 * "A page per project", "The vault board is capped", "Done and history on
 * the vault board", "The view pass counts the board files as its own",
 * "The vault board can be switched off", "The vault board reads only the
 * view pass's store handle").
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { chmodSync, existsSync, readdirSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";

import * as projection from "../../../src/core/board/projection.ts";
import type { BoardItem } from "../../../src/core/board/projection.ts";
import { boardItemKey, projectPageName } from "../../../src/core/view/board-names.ts";
import { selectBoardItems, selectionOrder } from "../../../src/core/view/board-page.ts";
import * as pageStats from "../../../src/core/view/page-stats.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { VIEW_DEFAULT_DIR } from "../../../src/core/view/constants.ts";
import { viewStrings } from "../../../src/core/view/i18n.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv } from "../store/fixtures/store-env.ts";
import {
  BOARD_T0,
  DAY_MS,
  isFamilyFile,
  makeBoardBed,
  type BoardBed,
} from "./fixtures/board-family.ts";
import { seedLaneEntry } from "./fixtures/seed.ts";

let bed: BoardBed | undefined;
afterEach(() => {
  bed?.cleanup();
  bed = undefined;
});

const ON = "board.vault_board";
const day = (offset: number) => new Date(BOARD_T0 + offset * DAY_MS).toISOString().slice(0, 10);

function familyReports(report: ReturnType<BoardBed["pass"]>): string[] {
  return report.status === "rendered"
    ? report.pages.map((p) => p.page).filter((page) => isFamilyFile(page))
    : [];
}

describe("15.3a the default, the page and its lanes, the pass report", () => {
  test("with board.vault_board unset, a pass writes no family file or folder and reports none", () => {
    bed = makeBoardBed("osb-board-page-off-");
    bed.pledge("send-draft", { title: "Send the draft", due: day(3) });
    const report = bed.pass();
    expect(report.status).toBe("rendered");
    expect(familyReports(report)).toEqual([]);
    expect(bed.files().filter(isFamilyFile)).toEqual([]);
  });

  test("with it on, board.md in the default view folder is exactly the Kanban subset", () => {
    bed = makeBoardBed("osb-board-page-on-");
    expect(bed.view().endsWith(VIEW_DEFAULT_DIR)).toBe(true);
    bed.setting(ON, "on");
    bed.pledge("send-draft", { title: "Send the draft", due: day(3) });
    bed.pledge("old-call", { title: "Old call", due: day(-40), fulfilled: day(-30) });
    bed.pledge("new-call", { title: "New call", due: day(-2), fulfilled: day(-1) });
    bed.pass();
    const text = bed.read("board.md");
    const strings = viewStrings(null);
    expect(text.split("\n").slice(0, 8)).toEqual([
      "---",
      "kanban-plugin: board",
      `o2b_about: ${JSON.stringify(strings.boardAbout)}`,
      "o2b_view: board",
      `o2b_store: ${bed.a.storeId}`,
      "o2b_not_shown: 0",
      "---",
      "",
    ]);
    expect(strings.boardAbout).toContain("Open Second Brain");
    expect(strings.boardAbout).toContain("machine that created them");
    expect(strings.boardAbout).toContain("o2b brain board");
    const headings = text.split("\n").filter((line) => line.startsWith("#"));
    expect(headings).toEqual(["## Inbox", "## To do", "## Doing", "## Waiting", "## Done"]);
    expect(text.split("\n").filter((line) => line === "**Complete**").length).toBe(1);
    expect(text.indexOf("**Complete**")).toBeGreaterThan(text.indexOf("## Done"));
    expect(text).toContain("\n- [ ] Send the draft · due ");
    expect(text).toContain("\n- [x] New call · due ");
    expect(text).not.toContain("Old call");
    for (const banned of ["<!--", "%% kanban:settings", "***", "| ---", " ^"]) {
      expect(text).not.toContain(banned);
    }
    // The family's reports are in the pass report (the notes and the base from WP16).
    expect(familyReports(bed.pass())).toContain("board.md");
  });

  test("sixty items in one column give no heading ending in a number in parentheses", () => {
    bed = makeBoardBed("osb-board-page-sixty-");
    bed.setting(ON, "on");
    for (let i = 0; i < 60; i++) bed.pledge(`p-${i}`, { title: `Pledge ${i}`, due: day(5) });
    bed.pass();
    const headings = bed
      .read("board.md")
      .split("\n")
      .filter((line) => line.startsWith("#"));
    expect(headings.some((line) => /\(\d+\)\s*$/u.test(line))).toBe(false);
    expect(
      bed
        .read("board.md")
        .split("\n")
        .filter((l) => l.startsWith("- [ ] ")).length,
    ).toBe(60);
  });

  test("a render with nothing changed changes no file's bytes or modification time", () => {
    bed = makeBoardBed("osb-board-page-idle-");
    bed.setting(ON, "on");
    bed.pledge("send-draft", { title: "Send the draft", due: day(3) });
    bed.pass();
    const path = join(bed.view(), "board.md");
    const old = new Date(BOARD_T0 - 10 * DAY_MS);
    utimesSync(path, old, old);
    const before = [bed.read("board.md"), statSync(path).mtimeMs];
    const report = bed.pass();
    expect([bed.read("board.md"), statSync(path).mtimeMs]).toEqual(before);
    expect(
      report.status === "rendered" && report.pages.find((p) => p.page === "board.md")?.status,
    ).toBe("unchanged");
  });

  test("the family renders from one vault-audience buildBoard per pass", () => {
    bed = makeBoardBed("osb-board-page-one-read-");
    bed.setting(ON, "on");
    bed.pledge("send-draft", { title: "Send the draft", due: day(3) });
    const spy = spyOn(projection, "buildBoard");
    try {
      bed.pass();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]![1].audience).toBe("vault");
      expect(spy.mock.calls[0]![1].store).toBe(bed.a);
    } finally {
      spy.mockRestore();
    }
  });

  test("a machine that is not the view writer writes nothing", () => {
    bed = makeBoardBed("osb-board-page-not-writer-", ["dev-a", "dev-b"]);
    bed.setting(ON, "on");
    bed.pledge("send-draft", { title: "Send the draft", due: day(3) });
    bed.m.sync();
    const b = bed.m.open("dev-b");
    const report = bed.pass({}, b);
    expect(report.status).toBe("not-writer");
    expect(bed.files("dev-b")).toEqual([]);
  });

  test("switched off it writes nothing and leaves the last files; switched on again it writes the board's state", () => {
    bed = makeBoardBed("osb-board-page-switch-");
    bed.setting(ON, "on");
    bed.pledge("send-draft", { title: "Send the draft", due: day(3) });
    bed.pass();
    const last = bed.read("board.md");
    bed.setting(ON, "off");
    bed.pledge("call-bank", { title: "Call the bank", due: day(4) });
    expect(familyReports(bed.pass())).toEqual([]);
    expect(bed.read("board.md")).toBe(last);
    bed.setting(ON, "on");
    bed.pass();
    expect(bed.read("board.md")).toContain("Call the bank");
  });

  test("a pass that wrote a family file writes no view-pass heartbeat; an idle one writes it", () => {
    bed = makeBoardBed("osb-board-page-heartbeat-");
    bed.setting(ON, "on");
    bed.pledge("send-draft", { title: "Send the draft", due: day(30) });
    bed.pass();
    bed.pass();
    const beats = () => bed!.records("view-pass").length;
    const start = beats();
    bed.tick(2 * DAY_MS);
    bed.pledge("call-bank", { title: "Call the bank", due: day(31) });
    const wrote = bed.pass();
    const changed =
      wrote.status === "rendered"
        ? wrote.pages.filter((p) => p.status !== "unchanged").map((p) => p.page)
        : [];
    // board.md and the new pledge's note (WP16); every other page unchanged.
    expect(changed.length).toBe(2);
    expect(changed).toContain("board.md");
    expect(changed.every((page) => isFamilyFile(page))).toBe(true);
    expect(beats()).toBe(start);
    bed.tick(2 * DAY_MS);
    bed.pass();
    expect(beats()).toBe(start + 1);
  });

  test("a board read that throws: one refused line for board.md; the pages, their stats and the heartbeat as without the family", () => {
    bed = makeBoardBed("osb-board-page-throws-");
    bed.pledge("send-draft", { title: "Send the draft", due: day(30) });
    bed.pass();
    bed.pass();
    const beats = () => bed!.records("view-pass").length;
    const start = beats();
    bed.setting(ON, "on");
    bed.tick(2 * DAY_MS);
    const read = spyOn(projection, "buildBoard").mockImplementation(() => {
      throw new Error("the board read failed");
    });
    const stats = spyOn(pageStats, "writePageStats");
    let report: ReturnType<BoardBed["pass"]>;
    try {
      report = bed.pass();
      expect(stats).toHaveBeenCalledTimes(1);
    } finally {
      read.mockRestore();
      stats.mockRestore();
    }
    expect(report.status).toBe("rendered");
    const pages = report.status === "rendered" ? report.pages : [];
    expect(pages.filter((p) => isFamilyFile(p.page))).toEqual([
      {
        page: "board.md",
        status: "refused",
        ingested: 0,
        detail: expect.stringContaining("the board read failed"),
      },
    ]);
    const own = pages.filter((p) => !isFamilyFile(p.page));
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((p) => p.status === "unchanged")).toBe(true);
    expect(beats()).toBe(start + 1);
    expect(bed.files().filter(isFamilyFile)).toEqual([]);
  });

  test("the time budget runs out inside the family: the files after it are deferred, nothing retired", () => {
    bed = makeBoardBed("osb-board-page-budget-");
    bed.setting(ON, "on");
    const topic = bed.topic("App work", "project:app");
    bed.milestone(topic, "m1", "App step");
    bed.pledge("send-draft", { title: "Send the draft", due: day(3) });
    // The budget runs out once board.md, the family's first file, is in place.
    const report = bed.pass({ shouldStop: () => existsSync(join(bed!.view(), "board.md")) });
    const family =
      report.status === "rendered" ? report.pages.filter((p) => isFamilyFile(p.page)) : [];
    expect(family.find((p) => p.page === "board.md")?.status).toBe("written");
    const rest = family.filter((p) => p.page !== "board.md");
    expect(rest.map((p) => p.page).toSorted()).toEqual(
      [
        `board-projects/${projectPageName("app")}.md`,
        "board.base",
        `board-cards/o2b-${boardItemKey("pledge:send-draft")}.md`,
        `board-cards/o2b-${boardItemKey(`milestone:${topic}/m1`)}.md`,
      ].toSorted(),
    );
    expect(rest.every((p) => p.status === "deferred")).toBe(true);
    expect(bed.files().filter(isFamilyFile)).toEqual(["board.md"]);
  });

  test("the family lists its notes folder once a pass, not once a note", () => {
    bed = makeBoardBed("osb-board-page-listing-");
    bed.setting(ON, "on");
    for (let i = 0; i < 5; i++) {
      bed.pledge(`p-${i}`, { title: `Pledge ${i}`, due: day(3 + i) });
    }
    bed.pass();
    const cards = join(bed.view(), "board-cards");
    const list = spyOn(fs, "readdirSync");
    try {
      bed.pass();
      expect(list.mock.calls.filter(([dir]) => String(dir) === cards).length).toBe(1);
    } finally {
      list.mockRestore();
    }
  });
});

/** The item lines of `column`'s lane on a page, in order. */
function laneLines(text: string, label: string): string[] {
  const lines = text.split("\n");
  const start = lines.indexOf(`## ${label}`);
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    if (line.startsWith("- [")) out.push(line);
  }
  return out;
}

/** The title of an item line. */
const titleOf = (line: string) => line.slice(6).split(" · ")[0];

function frontValue(text: string, key: string): string | undefined {
  return text
    .split("\n")
    .find((line) => line.startsWith(`${key}: `))
    ?.slice(key.length + 2);
}

/** The project page file names of the family, relative to the view folder. */
function projectPages(b: BoardBed): string[] {
  return b.files().filter((rel) => rel.startsWith("board-projects/"));
}

describe("15.3b ordering, the cap and the project pages", () => {
  test("a column is ordered by project, then topic name, no topic last, shared items without a project after every project", () => {
    bed = makeBoardBed("osb-board-page-order-");
    bed.setting(ON, "on");
    const beta = bed.topic("Beta", "project:app");
    const alpha = bed.topic("Alpha", "project:app");
    const gamma = bed.topic("Gamma", "project:web");
    const delta = bed.topic("Delta", "personal");
    bed.pledge("loose", { title: "Loose pledge", due: day(20) });
    bed.milestone(delta, "m1", "Delta step");
    bed.milestone(gamma, "m1", "Gamma step");
    bed.milestone(beta, "m1", "Beta step");
    bed.milestone(alpha, "m1", "Alpha step");
    bed.pass();
    const text = bed.read("board.md");
    expect(laneLines(text, "To do").map(titleOf)).toEqual([
      "Alpha step",
      "Beta step",
      "Gamma step",
      "Delta step",
      "Loose pledge",
    ]);
    expect(text.split("\n").filter((line) => line.startsWith("#")).length).toBe(5);
    const app = projectPages(bed).find((rel) => rel.startsWith("board-projects/app-"))!;
    expect(laneLines(bed.read(app), "To do").map(titleOf)).toEqual(["Alpha step", "Beta step"]);
  });

  test("a project page per project, keyed by the project key, and a shared pledge on no project page", () => {
    bed = makeBoardBed("osb-board-page-projects-");
    bed.setting(ON, "on");
    const upper = bed.topic("Upper", `project:${"Café"}`);
    const lower = bed.topic("Lower", `project:${"café"}`);
    bed.milestone(upper, "m1", "Upper step");
    bed.milestone(lower, "m1", "Lower step");
    bed.pledge("loose", { title: "Loose pledge", due: day(20) });
    bed.pass();
    const pages = projectPages(bed);
    expect(pages.length).toBe(1);
    const page = bed.read(pages[0]!);
    expect(frontValue(page, "o2b_view")).toBe("board-project");
    expect(frontValue(page, "o2b_project")).toBe(JSON.stringify("café"));
    expect(laneLines(page, "To do").map(titleOf).toSorted()).toEqual(["Lower step", "Upper step"]);
    expect(page).not.toContain("Loose pledge");
    expect(laneLines(bed.read("board.md"), "To do").map(titleOf).at(-1)).toBe("Loose pledge");
  });

  // Its own budget, as the next test's: a pass over 500 records takes 3 to 6 s on a CI runner.
  test("500 milestones of one project give 300 items on board.md and the project page, 200 not shown", () => {
    bed = makeBoardBed("osb-board-page-cap-");
    bed.setting(ON, "on");
    const busy = bed.topic("Busy", "project:app");
    for (let i = 0; i < 500; i++) bed.milestone(busy, `m${i}`, `Step ${i}`);
    bed.pass();
    const board = bed.read("board.md");
    expect(laneLines(board, "To do").length).toBe(300);
    expect(frontValue(board, "o2b_not_shown")).toBe("200");
    const page = bed.read(projectPages(bed)[0]!);
    expect(laneLines(page, "To do").length).toBe(300);
    expect(frontValue(page, "o2b_not_shown")).toBe("200");
    // The oldest first: ready order of undated items is by age.
    expect(titleOf(laneLines(board, "To do")[0]!)).toBe("Step 0");
    expect(board).not.toContain("Step 300 ");
  }, 30_000);

  test("project A with 500 in To do and project B with three in Waiting: B's three are on board.md and B's page", () => {
    bed = makeBoardBed("osb-board-page-minimum-");
    bed.setting(ON, "on");
    const a = bed.topic("Busy", "project:a-app");
    const b = bed.topic("Quiet", "project:b-app");
    for (let i = 0; i < 500; i++) bed.milestone(a, `m${i}`, `A step ${i}`);
    for (let i = 0; i < 3; i++) bed.milestone(b, `m${i}`, `B step ${i}`);
    bed.topicStatus(b, "waiting");
    bed.pass();
    const board = bed.read("board.md");
    expect(laneLines(board, "Waiting").map(titleOf)).toEqual(["B step 0", "B step 1", "B step 2"]);
    expect(laneLines(board, "To do").length).toBe(297);
    const bPage = projectPages(bed).find((rel) => rel.startsWith("board-projects/b-app-"))!;
    expect(laneLines(bed.read(bPage), "Waiting").length).toBe(3);
    expect(frontValue(bed.read(bPage), "o2b_not_shown")).toBe("0");
  }, 30_000);
});

/** A synthetic item of the vault audience. */
function item(
  identity: string,
  column: BoardItem["column"],
  over: Partial<BoardItem> = {},
): BoardItem {
  return {
    identity,
    kind: "milestone",
    title: identity,
    column,
    project: null,
    projectVia: null,
    topic: null,
    due: null,
    overdue: false,
    waitingFor: null,
    waitingOn: null,
    debtor: "user",
    ready: false,
    marks: [],
    claims: [],
    conflict: null,
    ...over,
  };
}

describe("15.3b the selection order", () => {
  test("Doing, Waiting, To do in ready order, Done newest, Inbox newest, identity breaking ties", () => {
    const done = new Map([
      ["d-old", "2026-06-10"],
      ["d-new", "2026-06-18"],
    ]);
    const items = [
      item("i-1", "inbox"),
      item("t-2", "todo"),
      item("t-1", "todo"),
      item("d-old", "done"),
      item("d-new", "done"),
      item("w-1", "waiting"),
      item("g-1", "doing"),
      item("i-0", "inbox"),
    ];
    const ordered = selectionOrder(items, (id) => done.get(id) ?? null).map((i) => i.identity);
    expect(ordered).toEqual(["g-1", "w-1", "t-2", "t-1", "d-new", "d-old", "i-0", "i-1"]);
    const cut = selectBoardItems(items, 50, (id) => done.get(id) ?? null);
    expect(cut.notShown).toBe(0);
  });

  test("two items equal on everything else: the lower identity, on every run", () => {
    const pair = [item("b-same", "done"), item("a-same", "done")];
    for (let run = 0; run < 3; run++) {
      expect(selectBoardItems(pair, 1, () => "2026-06-18").items.map((i) => i.identity)).toEqual([
        "a-same",
      ]);
    }
  });

  test("the groups outnumbering the places get one each by their best item", () => {
    const items = [
      item("x", "todo", { project: "p3" }),
      item("y", "doing", { project: "p1" }),
      item("z", "waiting", { project: "p2" }),
    ];
    const cut = selectBoardItems(items, 2, () => null);
    expect(cut.items.map((i) => i.identity).toSorted()).toEqual(["y", "z"]);
    expect(cut.notShown).toBe(1);
  });
});

describe("15.3c the interrupted render and the temp handle", () => {
  test.skipIf(CHMOD_CANNOT_DENY)(
    "a pass stopped before board.md's render record: the next pass recovers the record, and keeps no edit",
    () => {
      bed = makeBoardBed("osb-board-page-intent-");
      bed.setting(ON, "on");
      bed.pledge("send-draft", { title: "Send the draft", due: day(20) });
      const logDir = join(bed.m.root("dev-a"), "shared", "log", "dev-a");
      const shards = readdirSync(logDir).map((name) => join(logDir, name));
      for (const shard of shards) chmodSync(shard, 0o444);
      chmodSync(logDir, 0o555);
      try {
        bed.pass();
      } finally {
        chmodSync(logDir, 0o755);
        for (const shard of shards) chmodSync(shard, 0o644);
      }
      expect(bed.read("board.md")).toContain("Send the draft");
      expect(bed.records("view-render").some((r) => r.body["page"] === "board.md")).toBe(false);
      const report = bed.pass();
      expect(bed.records("view-render").some((r) => r.body["page"] === "board.md")).toBe(true);
      expect(bed.records("view-replaced").filter((r) => r.body["page"] === "board.md")).toEqual([]);
      expect(
        report.status === "rendered" && report.pages.find((p) => p.page === "board.md")?.status,
      ).toBe("unchanged");
    },
  );

  test("a pass on a temp handle with no vault renders that handle's shared records only", () => {
    const env = makeStoreEnv("osb-board-page-handle-env-");
    try {
      bed = makeBoardBed("osb-board-page-handle-");
      bed.setting(ON, "on");
      bed.obligation("water", "Water the plants", day(2));
      appendRecord(bed.a, {
        partition: "private",
        stream: "events",
        kind: "lane-entry",
        agent: "seed",
        body: {
          authority: "agent",
          lane: "obligations",
          entry: "private-chore",
          fields: { title: "Private chore", cadence: "weekly", next_due: day(2) },
          text: "# Private chore\n",
        },
      });
      appendRecord(bed.a, {
        partition: "private",
        stream: "board",
        kind: "card-create",
        agent: "seed",
        body: { card: "c-01jzzzzzzzzzzzzzzzzzzzzzzz", title: "Handle card", column: "todo" },
      });
      const configured = openStore({ root: env.storeRoot, device: "dev-a" });
      seedLaneEntry(
        configured,
        bed.now(),
        "obligations",
        "configured-chore",
        {
          title: "Configured chore",
          cadence: "weekly",
          next_due: day(2),
        },
        "# Configured chore\n",
      );
      bed.pass();
      const board = bed.read("board.md");
      expect(board).toContain("Water the plants");
      for (const absent of ["Private chore", "Configured chore", "Handle card"]) {
        for (const rel of bed.files()) expect(bed.read(rel)).not.toContain(absent);
      }
    } finally {
      bed?.cleanup();
      bed = undefined;
      env.cleanup();
    }
  });
});
