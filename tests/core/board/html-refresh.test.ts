/**
 * The HTML page keeps itself current (task-board WP17, task 17.3; design
 * D20.7, D29 I5, Context 20, Limits 9; spec board-html-page "An open HTML
 * page keeps itself current", "Remote callers never get the HTML page",
 * "One projection per publication"; lead brief points 4, 6 and 7).
 *
 * A rewrite happens only while the page exists: after a `show` or a board
 * write through this machine's CLI or local tool and at the end of a dream
 * pass, each through `publishBoardHtml`; never at a session start (lead
 * ruling 2.4 on the WP17 report, `html-session-start.test.ts`).
 */
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";
import { loadedBoardPageStep } from "../../helpers/board-page-step.ts";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { runBoardAction } from "../../../src/core/board/actions.ts";
import * as htmlState from "../../../src/core/pages/html-state.ts";
import { publishBoardHtml, readHtmlStamp } from "../../../src/core/pages/html-state.ts";
import * as projection from "../../../src/core/board/projection.ts";
import * as boardRead from "../../../src/core/board/read.ts";
import { withViewPass } from "../../../src/core/view/dream-view-step.ts";
import type { DreamOptions, DreamRunSummary } from "../../helpers/dream.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { runAutoViewPass } from "../../../src/core/view/auto-render.ts";
import { BOARD_LOCAL_REACH_ONLY, BOARD_TOOLS } from "../../../src/mcp/brain/board-tools.ts";
import { MCPError } from "../../../src/mcp/protocol.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { humanContext, ok } from "./fixtures/actions.ts";
import {
  handle,
  holdLockElsewhere,
  pagePaths,
  stampAt,
  writeAlways,
} from "./fixtures/html-publish.ts";
import { card, pledge, writeSource } from "./fixtures/projection.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { MIGRATION_HOST } from "../../helpers/store-migration-operations.ts";

const REPO = join(import.meta.dir, "..", "..", "..");

let env: StoreEnv | undefined;
const savedWait = process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"];
afterEach(() => {
  if (savedWait === undefined) delete process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"];
  else process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"] = savedWait;
  env?.cleanup();
  env = undefined;
});

const S1 = stampAt("2026-06-19T10:00:00.000Z");

/** A store with one card and its page written with the common board's stamp. */
function withPage(prefix: string, options: Parameters<typeof makeStoreEnv>[1] = {}) {
  env = makeStoreEnv(prefix, options);
  writeSource(env.vault);
  card(env.vault, "Card on the page");
  const store = handle(env.storeRoot);
  const published = publishBoardHtml(store, env.vault, writeAlways(S1), {});
  if (!("answer" in published)) throw new Error(JSON.stringify(published));
  return { e: env, store, paths: pagePaths(store) };
}

const page = (paths: ReturnType<typeof pagePaths>): string => readFileSync(paths.page, "utf8");

/** The page's bytes and modification time: what "unchanged" compares. */
const pageState = (paths: ReturnType<typeof pagePaths>): string =>
  `${statSync(paths.page).mtimeMs}:${page(paths)}`;

function cli(e: StoreEnv, args: string[]) {
  return runCli(["brain", "board", ...args], {
    cwd: e.parent,
    env: { OPEN_SECOND_BRAIN_CONFIG: e.configPath },
  });
}

/** Another machine writes into the same synced store: its own device id and state folder. */
function asOtherMachine(e: StoreEnv, write: () => void): void {
  const other = join(e.parent, "state-of-dev-b");
  for (const key of ["XDG_STATE_HOME", "LOCALAPPDATA"]) process.env[key] = other;
  process.env["O2B_DEVICE_ID"] = "dev-b";
  try {
    write();
  } finally {
    for (const key of ["XDG_STATE_HOME", "LOCALAPPDATA"])
      process.env[key] = join(e.parent, "state");
    process.env["O2B_DEVICE_ID"] = "dev-a";
  }
}

describe("a board command rewrites the page while it exists", () => {
  test("a show and a move through this machine's CLI each rewrite it with the stamp's board and slice, through publishBoardHtml", async () => {
    const { e, paths } = withPage("o2b-html-refresh-cli-");
    const id = card(e.vault, "Added by sync");
    expect(page(paths)).not.toContain("Added by sync");
    const publishes = spyOn(htmlState, "publishBoardHtml");
    try {
      expect((await cli(e, ["show"])).returncode).toBe(0);
      expect(page(paths)).toContain("Added by sync");
      expect(publishes).toHaveBeenCalledTimes(1);
      expect(publishes.mock.calls[0]![2]).toMatchObject({
        level: { kind: "common" },
        slice: "board",
      });
      expect((await cli(e, ["move", id, "--column", "doing"])).returncode).toBe(0);
      expect(publishes).toHaveBeenCalledTimes(2);
    } finally {
      publishes.mockRestore();
    }
    const doing = page(paths)
      .split("<h2>")
      .find((s) => s.startsWith("Doing"))!;
    expect(doing).toContain("Added by sync");
    expect(readHtmlStamp(handle(e.storeRoot))).toEqual(S1);
  });

  test("a show of the stamp's level and slice renders its text from the rewrite's answer: one projection and one read of the board; a show of another level renders its own text while the page keeps the stamp's level", () => {
    const { e, paths } = withPage("o2b-html-refresh-one-");
    card(e.vault, "An app card", { project: "app" });
    const builds = spyOn(projection, "buildBoard");
    const reads = spyOn(boardRead, "readBoardRecords");
    try {
      const shown = ok(e.vault, { action: "show" });
      expect(shown.text).toContain("An app card");
      expect(builds).toHaveBeenCalledTimes(1);
      expect(reads).toHaveBeenCalledTimes(1);
      expect(page(paths)).toContain("An app card");
      builds.mockClear();
      const app = ok(e.vault, { action: "show", board: "project:app" });
      expect(app.text).toContain("An app card");
      expect(app.text).not.toContain("Card on the page");
      expect(builds).toHaveBeenCalledTimes(2);
    } finally {
      builds.mockRestore();
      reads.mockRestore();
    }
    // The page keeps the common board of its stamp.
    expect(page(paths)).toContain("Card on the page");
    expect(readHtmlStamp(handle(e.storeRoot))).toEqual(S1);
  });

  test("a rewrite after a show whose lock stays busy past the wait budget is skipped, and the show and a move still answer", () => {
    const { e, store, paths } = withPage("o2b-html-refresh-busy-");
    card(e.vault, "Added while busy");
    const before = pageState(paths);
    process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"] = "150";
    const free = holdLockElsewhere(store);
    try {
      expect(ok(e.vault, { action: "show" }).text).toContain("Added while busy");
      const id = /(c-[0-9a-z]{8}) Added while busy/u.exec(
        ok(e.vault, { action: "show" }).text,
      )![1]!;
      expect(ok(e.vault, { action: "move", id, column: "doing" }).refusal).toBeNull();
    } finally {
      free();
    }
    expect(pageState(paths)).toBe(before);
  });

  test("where the page does not exist, no show, write, session start or dream pass creates it", () => {
    env = makeStoreEnv("o2b-html-refresh-none-");
    writeSource(env.vault);
    const id = /(c-[0-9a-z]{8})/u.exec(card(env.vault, "No page yet"))![1]!;
    ok(env.vault, { action: "show" });
    ok(env.vault, { action: "move", id, column: "doing" });
    runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "session-start",
      configPath: env.configPath,
    });
    runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "dream",
      configPath: env.configPath,
      boardPage: loadedBoardPageStep(),
    });
    const paths = pagePaths(handle(env.storeRoot));
    expect(existsSync(paths.page)).toBe(false);
    expect(existsSync(paths.stamp)).toBe(false);
  });
});

describe("remote callers", () => {
  test("a caller below local reach shows and moves: both refused with the one line, no path named, the page's bytes and modification time unchanged", () => {
    const { e, paths } = withPage("o2b-html-refresh-remote-");
    const before = pageState(paths);
    const id = /(c-[0-9a-z]{8})/u.exec(page(paths))![1]!;
    const ctx = {
      protectToOwner: restrictToOwner,
      vault: e.vault,
      configPath: e.configPath,
      repoRoot: null,
      reach: TRANSPORT_REACH.remote,
      agentName: "agent-a",
    };
    for (const args of [{ action: "show" }, { action: "move", id, column: "doing" }]) {
      let message = "";
      try {
        BOARD_TOOLS[0]!.handler(ctx, args);
      } catch (err) {
        expect(err).toBeInstanceOf(MCPError);
        message = (err as Error).message;
      }
      expect(message).toBe(BOARD_LOCAL_REACH_ONLY);
      expect(message).not.toContain(paths.dir);
    }
    withPrivateWithheld(true, () => {
      expect(runBoardAction(e.vault, { action: "show" }, humanContext()).refusal?.code).toBe(
        "local-only",
      );
    });
    expect(pageState(paths)).toBe(before);
  });
});

describe("the session start and the dream pass", () => {
  test("a session start (not throttled) leaves it as it is, and the dream tail rewrites it after the view pass: items synced from another machine are on the page, its cards never are", () => {
    const { e, paths } = withPage("o2b-html-refresh-auto-");
    asOtherMachine(e, () => {
      pledge(e.vault, "Pledge synced from the other machine", "2026-06-30");
      card(e.vault, "Card of the other machine");
    });
    const before = pageState(paths);
    runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "session-start",
      configPath: e.configPath,
    });
    expect(pageState(paths)).toBe(before);
    card(e.vault, "Added before the dream pass");
    const summary = withViewPass(
      {} as DreamRunSummary,
      { configPath: e.configPath } as DreamOptions,
      undefined,
      PULSE_VIEW_OPERATIONS,
      loadedBoardPageStep(),
      MIGRATION_HOST.preferenceText,
    );
    expect(page(paths)).toContain("Added before the dream pass");
    expect(page(paths)).toContain("Pledge synced from the other machine");
    // The dream's summary is persisted: it names neither the page nor its folder.
    expect(JSON.stringify(summary)).not.toContain(paths.dir);
    expect(JSON.stringify(summary)).not.toContain("board.html");
    expect(page(paths)).not.toContain("Card of the other machine");
  });

  test("a throttled session start, a spent time budget, and a sync with no session start, dream pass, show or open leave it unchanged", () => {
    const { e, paths } = withPage("o2b-html-refresh-unchanged-");
    runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "session-start",
      configPath: e.configPath,
    });
    const before = pageState(paths);
    card(e.vault, "Synced, nothing ran");
    expect(pageState(paths)).toBe(before);
    expect(
      runAutoViewPass({
        preferenceText: MIGRATION_HOST.preferenceText,
        pulse: PULSE_VIEW_OPERATIONS,
        trigger: "session-start",
        configPath: e.configPath,
      }),
    ).toEqual({
      status: "throttled",
    });
    runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "dream",
      boardPage: loadedBoardPageStep(),
      configPath: e.configPath,
      budgetMs: -1,
    });
    expect(pageState(paths)).toBe(before);
    expect(page(paths)).toContain("rewritten by a board command");
  });

  test("a failure to rewrite never fails the view pass, and a store without the private partition, or a pass below local reach, publishes nothing", () => {
    const { e } = withPage("o2b-html-refresh-fail-");
    const publishes = spyOn(htmlState, "publishBoardHtml").mockImplementation(() => {
      throw new Error("the page could not be written");
    });
    try {
      const result = runAutoViewPass({
        preferenceText: MIGRATION_HOST.preferenceText,
        pulse: PULSE_VIEW_OPERATIONS,
        trigger: "dream",
        boardPage: loadedBoardPageStep(),
        configPath: e.configPath,
      });
      expect(result?.status).not.toBe("error");
      expect(publishes).toHaveBeenCalledTimes(1);
      publishes.mockClear();
      withPrivateWithheld(true, () => {
        runAutoViewPass({
          preferenceText: MIGRATION_HOST.preferenceText,
          pulse: PULSE_VIEW_OPERATIONS,
          trigger: "dream",
          boardPage: loadedBoardPageStep(),
          configPath: e.configPath,
        });
      });
      expect(publishes).not.toHaveBeenCalled();
    } finally {
      publishes.mockRestore();
    }
    env?.cleanup();
    env = makeStoreEnv("o2b-html-refresh-shared-", { partitions: ["shared"] });
    const spies = [spyOn(htmlState, "publishBoardHtml"), spyOn(projection, "buildBoard")];
    try {
      runAutoViewPass({
        preferenceText: MIGRATION_HOST.preferenceText,
        pulse: PULSE_VIEW_OPERATIONS,
        trigger: "dream",
        boardPage: loadedBoardPageStep(),
        configPath: env.configPath,
      });
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  test("the pass's budget: with the lock held by another process for longer than the budget of a dream pass's view pass, its rewrite gives up within what is left of the budget, not after the default lock wait, and the pass returns within it (the hook's half-ceiling budget is checked in the hook's source text; a free lock with a slow projection is html-publish-review.test.ts)", () => {
    const { e, store, paths } = withPage("o2b-html-refresh-budget-");
    const before = pageState(paths);
    process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"] = "20000";
    const free = holdLockElsewhere(store);
    const budgetMs = 1_500;
    const started = Date.now();
    try {
      const result = runAutoViewPass({
        preferenceText: MIGRATION_HOST.preferenceText,
        pulse: PULSE_VIEW_OPERATIONS,
        trigger: "dream",
        boardPage: loadedBoardPageStep(),
        configPath: e.configPath,
        budgetMs,
      });
      expect(result?.status).not.toBe("error");
    } finally {
      free();
    }
    expect(Date.now() - started).toBeLessThan(budgetMs + 1_000);
    expect(pageState(paths)).toBe(before);
    // The session-start hook, whose pass rewrites no page, passes half its ceiling as the budget.
    const hook = readFileSync(join(REPO, "hooks", "view-render.ts"), "utf8");
    expect(hook).toContain("budgetMs: Math.floor(ceilingMs / 2)");
  });
});

describe("one writer (design D29 I5)", () => {
  test("no module of src/ but html-state.ts writes board.html or html-opened.json, the leave and the purge only remove them, and renderBoardHtml is called only inside publishBoardHtml", () => {
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith(".ts")) files.push(path);
      }
    };
    walk(join(REPO, "src"));
    const naming = files.filter((path) =>
      /board\.html|html-opened\.json|BOARD_HTML_REL|BOARD_HTML_STAMP_REL/u.test(
        readFileSync(path, "utf8"),
      ),
    );
    const rel = (path: string): string => relative(REPO, path).split("\\").join("/");
    expect(naming.map(rel).toSorted()).toEqual([
      "src/core/install/ownership.ts",
      "src/core/pages/html-paths.ts",
      "src/core/pages/html-state.ts",
      "src/core/store/partition-leave.ts",
      "src/core/store/store-paths.ts",
    ]);
    // The leave and the purge remove the files, the ownership table names them, and the
    // view pass looks the page up through html-paths.ts before it loads the publisher: none writes.
    for (const named of [
      "src/core/store/partition-leave.ts",
      "src/core/install/ownership.ts",
      "src/core/pages/html-paths.ts",
    ]) {
      expect(readFileSync(join(REPO, named), "utf8")).not.toMatch(
        /writeFileSync|writeSync|openSync|renameSync|renameWithRetry|atomicWrite|appendFileSync|copyFileSync/u,
      );
    }
    // renderBoardHtml: called in html-state.ts only, inside publishBoardHtml.
    const callers = files.filter(
      (path) =>
        !path.endsWith("render-html.ts") && /renderBoardHtml\(/u.test(readFileSync(path, "utf8")),
    );
    expect(callers.map(rel)).toEqual(["src/core/pages/html-state.ts"]);
    const state = readFileSync(join(REPO, "src/core/pages/html-state.ts"), "utf8");
    const body = state.slice(state.indexOf("export function publishBoardHtml("));
    const end = body.indexOf("\n}\n");
    expect(state.split("renderBoardHtml(").length - 1).toBe(1);
    expect(body.slice(0, end)).toContain("renderBoardHtml(");
  });
});
