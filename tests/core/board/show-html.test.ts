/**
 * "Show the board": rows 11 to 14 of the decision table, the HTML page's
 * reuse window and its one decision under the lock (task-board WP18, task
 * 18.3; design D11 rows 11 to 14, D11.3, D11.5, D20.7, L5; spec board-show
 * "Auto picks the vault board only where it shows every item, else the
 * HTML page", "A recently opened HTML page is refreshed, not opened
 * again", "When nothing can be opened the answer says so"; lead brief of
 * WP18, part B points 3 and 4). Rows 1 to 10 are `show.test.ts`.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";

import { readHtmlStamp } from "../../../src/core/board/html-state.ts";
import { obsidianLink } from "../../../src/core/board/obsidian.ts";
import * as opener from "../../../src/core/board/opener.ts";
import * as projection from "../../../src/core/board/projection.ts";
import * as renderHtml from "../../../src/core/board/render-html.ts";
import * as localLock from "../../../src/core/store/local-lock.ts";
import { leavePartition } from "../../../src/core/store/partition-leave.ts";
import { PARTITION_DEPARTURE } from "../../helpers/partition-departure.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { dropPrivateIdentity, holdLockElsewhere } from "./fixtures/html-publish.ts";
import { card, milestone, pledge, topic, writeSource } from "./fixtures/projection.ts";
import {
  obsidianHere,
  open,
  restoreShowEnv,
  said,
  showMachine,
  vaultBoard,
  writeBase,
  writeVaultPage,
  type ShowMachine,
} from "./fixtures/show.ts";

let machine: ShowMachine | undefined;
const pids: number[] = [];
afterEach(() => {
  for (const pid of pids.splice(0)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  restoreShowEnv();
  machine?.e.cleanup();
  machine = undefined;
});

function setup(prefix: string, options: Parameters<typeof showMachine>[1] = {}): ShowMachine {
  machine = showMachine(prefix, options);
  writeSource(machine.e.vault);
  return machine;
}

const mtime = (path: string): number => statSync(path).mtimeMs;

describe.skipIf(IS_WINDOWS)("rows 11 and 12: auto and the vault board", () => {
  test("row 11: auto with an empty board: empty-board and the capture-health line, nothing written or opened", () => {
    const m = setup("o2b-show-empty-");
    const answer = open(m);
    expect(said(answer)).toMatchObject({ surface: "text", actionTaken: "empty-board" });
    expect(typeof said(answer)["healthLine"]).toBe("string");
    expect(answer.text).toContain(String(said(answer)["healthLine"]));
    expect(existsSync(m.paths.page)).toBe(false);
    expect(m.opener.runs()).toEqual([]);
  });

  test("the default (L5): auto on a desktop with Obsidian, board.md from an earlier on, board.vault_board unset: the HTML page opens", () => {
    const m = setup("o2b-show-default-");
    obsidianHere(m);
    writeVaultPage(m);
    pledge(m.e.vault, "Send the draft", "2026-12-01");
    const answer = open(m);
    expect(said(answer)).toMatchObject({ surface: "html", actionTaken: "opened-html" });
    expect(m.opener.runs()).toEqual([m.paths.page]);
  });

  test("row 12: board.vault_board on, no card and no placement on the level, Obsidian present: the link without a pane type, the same link when asked twice", () => {
    const m = setup("o2b-show-auto-vault-");
    obsidianHere(m);
    vaultBoard(m, "on");
    const page = writeVaultPage(m);
    pledge(m.e.vault, "Send the draft", "2026-12-01");
    for (let i = 0; i < 2; i++) {
      expect(said(open(m))).toMatchObject({
        surface: "vault",
        actionTaken: "opened-vault",
        opened: page,
      });
    }
    expect(m.opener.runs()).toEqual([obsidianLink(page), obsidianLink(page)]);
    expect(existsSync(m.paths.page)).toBe(false);
    // A level holding one card goes on to the HTML page.
    card(m.e.vault, "Pack the books");
    expect(said(open(m))).toMatchObject({ surface: "html", actionTaken: "opened-html" });
  });

  test("row 12 in a project's board opens the project page; board.base for the common board says why and names board_obsidian_page: board", () => {
    const m = setup("o2b-show-auto-pages-");
    obsidianHere(m);
    vaultBoard(m, "on");
    const projectPage = writeVaultPage(m, { project: "app" });
    milestone(topic("App work", "project:app"), "m1", "Ship the app");
    writeVaultPage(m);
    const base = writeBase(m);
    const common = open(m, { board: "common" });
    expect(said(common)).toMatchObject({ actionTaken: "opened-vault", opened: base });
    expect(common.text).toContain("board_obsidian_page: board");
    process.env["OPEN_SECOND_BRAIN_BOARD_OBSIDIAN_PAGE"] = "base";
    const shownProject = open(m, { board: "project:app" });
    expect(said(shownProject)).toMatchObject({ actionTaken: "opened-vault", opened: projectPage });
    expect(m.opener.runs()).toEqual([obsidianLink(base), obsidianLink(projectPage)]);
  });

  test("auto with a topic's board, and a board of private cards only, open the HTML page", () => {
    const m = setup("o2b-show-auto-html-");
    obsidianHere(m);
    vaultBoard(m, "on");
    writeVaultPage(m);
    const id = topic("Reading list", "personal");
    card(m.e.vault, "Read the paper", { topic: id });
    expect(said(open(m, { board: `topic:${id}` }))).toMatchObject({ actionTaken: "opened-html" });
    expect(said(open(m, { board: "common", new: true }))).toMatchObject({
      actionTaken: "opened-html",
    });
  });

  test("a plain folder never opened in Obsidian gives the text and the HTML page", () => {
    const m = setup("o2b-show-plain-");
    card(m.e.vault, "Pack the books");
    const answer = open(m);
    expect(answer.text).toContain("Pack the books");
    expect(said(answer)).toMatchObject({ surface: "html", actionTaken: "opened-html" });
  });
});

describe.skipIf(IS_WINDOWS)("row 13: the HTML page and its reuse window (D11.5)", () => {
  test("opened once; again within the window: rewritten, no opener, refreshed-html with how to open a new one; new: true opens; after the window opens; 0 opens every time", () => {
    const m = setup("o2b-show-reuse-");
    card(m.e.vault, "Pack the books");
    expect(said(open(m))).toMatchObject({ actionTaken: "opened-html", wrote: [m.paths.page] });
    const first = mtime(m.paths.page);
    Bun.sleepSync(5);
    const again = open(m);
    expect(said(again)).toMatchObject({ surface: "html", actionTaken: "refreshed-html" });
    expect(again.text).toContain("open --new opens another.");
    expect(again.text).not.toContain("new: true");
    expect(mtime(m.paths.page)).toBeGreaterThan(first);
    expect(m.opener.runs()).toHaveLength(1);
    expect(said(open(m, { new: true }))).toMatchObject({ actionTaken: "opened-html" });
    expect(m.opener.runs()).toHaveLength(2);
    process.env["OPEN_SECOND_BRAIN_BOARD_HTML_REUSE_MINUTES"] = "0";
    open(m);
    open(m);
    expect(m.opener.runs()).toHaveLength(4);
    process.env["OPEN_SECOND_BRAIN_BOARD_HTML_REUSE_MINUTES"] = "30";
    const now = Date.now();
    const later = spyOn(Date, "now").mockReturnValue(now + 31 * 60_000);
    try {
      expect(said(open(m))).toMatchObject({ actionTaken: "opened-html" });
    } finally {
      later.mockRestore();
    }
    expect(m.opener.runs()).toHaveLength(5);
  });

  test("two requests outside the window, the second's lock taken after the first published: the opener runs once and the other refreshes", () => {
    const m = setup("o2b-show-two-");
    card(m.e.vault, "Pack the books");
    const real = localLock.acquireDirLock;
    let first: ReturnType<typeof open> | null = null;
    let calls = 0;
    const spy = spyOn(localLock, "acquireDirLock").mockImplementation((target, options) => {
      if (options?.label === "board page lock" && ++calls === 1) first = open(m);
      return real(target, options);
    });
    let second: ReturnType<typeof open>;
    try {
      second = open(m);
    } finally {
      spy.mockRestore();
    }
    expect(said(first!)).toMatchObject({ actionTaken: "opened-html" });
    expect(said(second)).toMatchObject({ actionTaken: "refreshed-html" });
    expect(m.opener.runs()).toHaveLength(1);
  });

  test("one projection, inside the lock, gives the text and the page; the opener runs after the lock is released; the stamp records the board and slice", () => {
    const m = setup("o2b-show-one-");
    card(m.e.vault, "Pack the books", { project: "app" });
    process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"] = "20000";
    const builds = spyOn(projection, "buildBoard");
    const started = Date.now();
    let answer: ReturnType<typeof open>;
    let projections = 0;
    try {
      answer = open(m, { board: "project:app", slice: "next" });
      projections = builds.mock.calls.length;
    } finally {
      builds.mockRestore();
    }
    expect(projections).toBe(1);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(said(answer)).toMatchObject({ actionTaken: "opened-html" });
    expect(m.opener.runs()).toEqual([m.paths.page]);
    expect(readHtmlStamp(m.store)).toMatchObject({ board: "project:app", slice: "next" });
  });

  test("the lock held by another process past the wait: the text, html-busy, no page and no opener", () => {
    const m = setup("o2b-show-busy-");
    card(m.e.vault, "Pack the books");
    process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"] = "150";
    const free = holdLockElsewhere(m.store);
    let answer: ReturnType<typeof open>;
    try {
      answer = open(m, { surface: "html" });
    } finally {
      free();
    }
    expect(said(answer)).toMatchObject({ surface: "text", actionTaken: "html-busy" });
    expect(answer.text).toContain("Pack the books");
    expect(existsSync(m.paths.page)).toBe(false);
    expect(m.opener.runs()).toEqual([]);
  });

  test("a failing render still answers with the text and the reason", () => {
    const m = setup("o2b-show-render-fails-");
    card(m.e.vault, "Pack the books");
    const fails = spyOn(renderHtml, "renderBoardHtml").mockImplementation(() => {
      throw new Error("the page could not be rendered");
    });
    let answer: ReturnType<typeof open>;
    try {
      answer = open(m, { surface: "html" });
    } finally {
      fails.mockRestore();
    }
    expect(answer.text).toContain("Pack the books");
    expect(said(answer)).toMatchObject({ surface: "text", actionTaken: "html-busy" });
    expect(said(answer)["reason"]).toBe("the page could not be published");
    expect(m.opener.runs()).toEqual([]);
  });

  test("finding 5 of the closure review: a project page with cards, the private partition left, then open --surface html of that project: BOARD_NEEDS_PRIVATE, no page, nothing opened", async () => {
    const m = setup("o2b-show-left-");
    card(m.e.vault, "A private card", { project: "app" });
    expect(said(open(m, { board: "project:app", surface: "html" }))).toMatchObject({
      actionTaken: "opened-html",
    });
    dropPrivateIdentity(m.e.storeRoot);
    leavePartition({
      ...PARTITION_DEPARTURE,
      root: m.e.storeRoot,
      partition: "private",
      vault: m.e.vault,
    });
    const res = await runCli(
      ["brain", "board", "open", "--board", "project:app", "--surface", "html"],
      {
        cwd: m.e.parent,
        env: { OPEN_SECOND_BRAIN_CONFIG: m.e.configPath },
      },
    );
    expect(`${res.stdout}${res.stderr}`).toContain(
      "the board lives in this machine's private partition",
    );
    expect(existsSync(m.paths.page)).toBe(false);
    expect(m.opener.runs()).toHaveLength(1);
  });
});

describe.skipIf(IS_WINDOWS)("the target is one argument the product built (brief point 1)", () => {
  test("a state folder holding spaces, quotes, ;, $(...), &, a newline and --flag: the page's path reaches the opener as one unchanged argument, and nothing else runs", () => {
    const m = setup("o2b-show-hostile-path-");
    const marker = `${m.e.parent}/marker`;
    const state = `${m.e.parent}/st "a" 'b'; $(touch ${marker}) & c\n--flag`;
    process.env["XDG_STATE_HOME"] = state;
    process.env["LOCALAPPDATA"] = state;
    // A fake that records each argument it got, NUL-separated, so a newline stays inside one.
    const recorder = `${m.e.parent}/bin/record-args`;
    writeFileSync(recorder, `#!/bin/sh\nprintf '%s\\0' "$@" > '${recorder}.args'\n`);
    chmodSync(recorder, 0o755);
    process.env["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"] = JSON.stringify([recorder, "{target}"]);
    card(m.e.vault, "Pack the books");
    const answer = open(m, { surface: "html" });
    expect(said(answer)).toMatchObject({ actionTaken: "opened-html" });
    const page = (said(answer)["wrote"] as string[])[0]!;
    expect(page.startsWith(state)).toBe(true);
    expect(readFileSync(`${recorder}.args`, "utf8").split("\0").slice(0, -1)).toEqual([page]);
    expect(existsSync(marker)).toBe(false);
  });
});

describe.skipIf(IS_WINDOWS)("row 14 and the opener's answers (D11.4, brief point 3)", () => {
  test("a failing Obsidian link under auto falls back to the HTML page once, through one more publication, and names the status", () => {
    const m = setup("o2b-show-fallback-", { failOn: "obsidian://" });
    obsidianHere(m);
    vaultBoard(m, "on");
    writeVaultPage(m);
    pledge(m.e.vault, "Send the draft", "2026-12-01");
    const builds = spyOn(projection, "buildBoard");
    let answer: ReturnType<typeof open>;
    let projections = 0;
    try {
      answer = open(m);
      projections = builds.mock.calls.length;
    } finally {
      builds.mockRestore();
    }
    expect(projections).toBe(2);
    expect(said(answer)).toMatchObject({ surface: "html", actionTaken: "opened-html" });
    expect(said(answer)["attempts"]).toEqual([
      expect.objectContaining({
        surface: "vault",
        result: "opener-failed",
        reason: "exit status 4",
      }),
      expect.objectContaining({ surface: "html", result: "opened" }),
    ]);
    expect(m.opener.runs()).toHaveLength(2);
    expect(readFileSync(m.paths.page, "utf8")).toContain("Send the draft");
  });

  test("an explicit vault that fails does not fall back; both openers failing report both attempts", () => {
    const m = setup("o2b-show-fail-", { fail: true });
    obsidianHere(m);
    vaultBoard(m, "on");
    writeVaultPage(m);
    pledge(m.e.vault, "Send the draft", "2026-12-01");
    const explicit = open(m, { surface: "vault" });
    expect(said(explicit)).toMatchObject({ surface: "vault", actionTaken: "opener-failed" });
    expect(said(explicit)["attempts"]).toHaveLength(1);
    expect(existsSync(m.paths.page)).toBe(false);
    const both = open(m);
    expect(said(both)).toMatchObject({ actionTaken: "opener-failed" });
    expect(said(both)["attempts"]).toEqual([
      expect.objectContaining({ surface: "vault", reason: "exit status 5" }),
      expect.objectContaining({ surface: "html", reason: "exit status 5" }),
    ]);
    expect(both.text).toContain("Send the draft");
  });

  test("a configured command still running at the deadline is opened with still-running, and the answer comes", () => {
    const m = setup("o2b-show-still-");
    card(m.e.vault, "Pack the books");
    const stays = `${m.opener.path}-stays`;
    Bun.write(stays, `#!/bin/sh\necho $$ > '${stays}.pid'\nexec sleep 30\n`);
    Bun.spawnSync(["chmod", "755", stays]);
    process.env["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"] = JSON.stringify([stays, "{target}"]);
    const real = opener.openTarget;
    const short = spyOn(opener, "openTarget").mockImplementation((program, target, options) =>
      real(program, target, { ...options, deadlineMs: 300 }),
    );
    let answer: ReturnType<typeof open>;
    try {
      answer = open(m);
    } finally {
      short.mockRestore();
    }
    pids.push(Number(readFileSync(`${stays}.pid`, "utf8").trim()));
    expect(said(answer)).toMatchObject({ surface: "html", actionTaken: "opened-html" });
    expect(said(answer)["attempts"]).toEqual([
      expect.objectContaining({ result: "opened", note: "still-running" }),
    ]);
    expect(answer.text).toContain("could not be confirmed");
  });
});
