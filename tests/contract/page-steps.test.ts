/**
 * The page steps the preparatory cuts move to explicit inputs (OpenSpec
 * change `preparatory-cuts`, tasks 4.1 and 5.5): the answers of the board
 * command and tool for `open` and `show`, the bytes of the board page, the
 * page refresh after a `dream` pass and never at a session start, and the
 * session block and vault page of the pulse board with and without a served
 * address. These characterisation tests pass on the base and hold their
 * outputs through the cuts.
 */
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { main } from "../../src/cli/main.ts";
import { publishBoardHtml } from "../../src/core/pages/html-state.ts";
import { renderBoardHtml } from "../../src/core/pages/render-html.ts";
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";
import type { PulseCaller } from "../../src/core/pulse/handler.ts";
import { pulseSessionBlock } from "../../src/core/pulse/session-block.ts";
import { readPulseSnapshot } from "../../src/core/pulse/snapshot.ts";
import {
  markPulseWatchRunningHere,
  PULSE_WATCH_STATE_SCHEMA,
  pulseWatchFiles,
  unmarkPulseWatchRunningHere,
} from "../../src/core/pages/pulse/watch-state.ts";
import { processStartIdentity } from "../../src/core/runtime/process-identity.ts";
import { runAutoViewPass } from "../../src/core/view/auto-render.ts";
import { refreshPulsePage } from "../../src/core/view/pulse-page.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { runInProcess } from "../helpers/in-process-cli.ts";
import { mcpHarness } from "../helpers/in-process-mcp.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { cardCreate, writeBoard, writeSource } from "../core/board/fixtures/projection.ts";
import { handle, pagePaths, stampAt, writeAlways } from "../core/board/fixtures/html-publish.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { raiseOn } from "../core/pulse/fixtures/machines.ts";
import { enterMachine, watchedMachine, type Watched } from "../core/pulse/fixtures/watch.ts";
import type { TestStore } from "../helpers/test-store.ts";
import { MIGRATION_HOST } from "../helpers/store-migration-operations.ts";

const mkTemp = tempDirs();
const FIXED_CARD = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const FIXED_TIME = new Date("2026-06-19T12:00:00.000Z");
const OPENER = JSON.stringify([process.execPath, "-e", "process.exit(0)", "{target}"]);

let env: StoreEnv | undefined;
const savedOpener = process.env["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"];
afterEach(() => {
  setSystemTime();
  env?.cleanup();
  env = undefined;
  if (savedOpener === undefined) delete process.env["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"];
  else process.env["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"] = savedOpener;
});

/** The child environment of a CLI run: the store fixture's variables plus `configPath`. */
function childEnv(configPath: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) out[key] = value;
  }
  out["OPEN_SECOND_BRAIN_CONFIG"] = configPath;
  out["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"] = OPENER;
  return out;
}

/** One fixed card in the store of the current store fixture, by its title. */
function frozenCard(vault: string, title: string): void {
  const write = cardCreate(title);
  (write.body as unknown as Record<string, unknown>)["card"] = FIXED_CARD;
  writeBoard(vault, [write]);
}

/** A store fixture and a tool harness over one vault, config, store and state. */
function harness(prefix: string): {
  readonly e: StoreEnv;
  readonly h: ReturnType<typeof mcpHarness>;
} {
  setSystemTime(FIXED_TIME);
  env = makeStoreEnv(prefix);
  process.env["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"] = OPENER;
  const h = mcpHarness(mkTemp, { brain: false });
  writeSource(h.vault);
  frozenCard(h.vault, "Page step card");
  return { e: env, h };
}

const itemsOf = (answer: Record<string, unknown>): Array<Record<string, unknown>> =>
  (answer["items"] ?? []) as Array<Record<string, unknown>>;

describe("the board command and tool page steps", () => {
  test("the board command answers open and show through the in-process runner and writes the page bytes", async () => {
    const { e, h } = harness("o2b-page-steps-cli-");
    const openResult = await runInProcess(
      main,
      ["brain", "board", "open", "--board", "common", "--surface", "html", "--new", "--json"],
      { env: childEnv(h.configPath), cwd: h.root },
    );
    expect({ code: openResult.returncode, stderr: openResult.stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    const openAnswer = JSON.parse(openResult.stdout) as Record<string, unknown>;
    expect(openAnswer).toMatchObject({ surface: "html", actionTaken: "opened-html" });
    expect(itemsOf(openAnswer).map((item) => item["title"])).toContain("Page step card");
    const paths = pagePaths(handle(e.storeRoot));
    expect(readFileSync(paths.page, "utf8")).toBe(renderBoardHtml(openAnswer));

    const showResult = await runInProcess(
      main,
      ["brain", "board", "show", "--board", "common", "--json"],
      { env: childEnv(h.configPath), cwd: h.root },
    );
    expect({ code: showResult.returncode, stderr: showResult.stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    const showAnswer = JSON.parse(showResult.stdout) as Record<string, unknown>;
    expect(itemsOf(showAnswer).map((item) => item["title"])).toContain("Page step card");
    expect(readFileSync(paths.page, "utf8")).toBe(renderBoardHtml(showAnswer));
  });

  test("the board tool answers open and show through the MCP harness and writes the same page bytes", async () => {
    const { e, h } = harness("o2b-page-steps-mcp-");
    const opened = await h.call("brain_board", {
      action: "open",
      board: "common",
      surface: "html",
    });
    expect(opened.isError).toBe(false);
    const openedBody = opened.structured as Record<string, unknown>;
    expect(openedBody["refusal"]).toBeNull();
    const openAnswer = openedBody["answer"] as Record<string, unknown>;
    expect(openAnswer).toMatchObject({ surface: "html", action_taken: "opened-html" });
    expect(itemsOf(openAnswer).map((item) => item["title"])).toContain("Page step card");
    const paths = pagePaths(handle(e.storeRoot));
    const page = readFileSync(paths.page, "utf8");
    expect(page).toContain("<title>Open Second Brain board</title>");
    expect(page).toContain("Page step card");
    const cliResult = await runInProcess(
      main,
      ["brain", "board", "show", "--board", "common", "--json"],
      { env: childEnv(h.configPath), cwd: h.root },
    );
    expect(cliResult.returncode).toBe(0);
    expect(page).toBe(renderBoardHtml(JSON.parse(cliResult.stdout) as Record<string, unknown>));

    const shown = await h.call("brain_board", { action: "show", board: "common" });
    expect(shown.isError).toBe(false);
    const shownBody = shown.structured as Record<string, unknown>;
    expect(shownBody["refusal"]).toBeNull();
    const showAnswer = shownBody["answer"] as Record<string, unknown>;
    expect(itemsOf(showAnswer).map((item) => item["title"])).toContain("Page step card");
    expect(readFileSync(paths.page, "utf8")).toBe(page);
  });
});

describe("the board page refresh after a dream pass and never at a session start", () => {
  test("a dream pass rewrites an existing page with a new card; a session start leaves it unchanged", async () => {
    setSystemTime(FIXED_TIME);
    env = makeStoreEnv("o2b-page-steps-refresh-");
    writeSource(env.vault);
    const firstTitle = "Card on the page";
    frozenCard(env.vault, firstTitle);
    const store = handle(env.storeRoot);
    const published = publishBoardHtml(
      store,
      env.vault,
      writeAlways(stampAt("2026-06-19T10:00:00.000Z")),
    );
    if (!("answer" in published)) throw new Error(JSON.stringify(published));
    const paths = pagePaths(store);
    expect(readFileSync(paths.page, "utf8")).toContain(firstTitle);
    writeBoard(env.vault, [cardCreate("Added after the page")]);
    const before = `${statSync(paths.page).mtimeMs}:${readFileSync(paths.page, "utf8")}`;
    const session = runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "session-start",
      configPath: env.configPath,
    });
    // A pass that found no store would return null and decide nothing.
    expect(session).not.toBeNull();
    expect(session?.status).not.toBe("error");
    expect(`${statSync(paths.page).mtimeMs}:${readFileSync(paths.page, "utf8")}`).toBe(before);
    const dream = runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "dream",
      // The step an entry loads before the pass, with the page present.
      boardPage: await PULSE_VIEW_OPERATIONS.boardPage.load(env.configPath),
      configPath: env.configPath,
    });
    expect(dream).not.toBeNull();
    expect(dream?.status).not.toBe("error");
    expect(readFileSync(paths.page, "utf8")).toContain("Added after the page");
  });

  test("a session start and a dream pass create no page when none exists", async () => {
    setSystemTime(FIXED_TIME);
    env = makeStoreEnv("o2b-page-steps-nopage-");
    writeSource(env.vault);
    writeBoard(env.vault, [cardCreate("No page yet")]);
    // An entry finds no page here, so it hands in no step.
    expect(await PULSE_VIEW_OPERATIONS.boardPage.load(env.configPath)).toBeNull();
    const common = { pulse: PULSE_VIEW_OPERATIONS, configPath: env.configPath } as const;
    const results = [
      runAutoViewPass({
        preferenceText: MIGRATION_HOST.preferenceText,
        ...common,
        trigger: "session-start",
      }),
      runAutoViewPass({
        preferenceText: MIGRATION_HOST.preferenceText,
        ...common,
        trigger: "dream",
        boardPage: null,
      }),
    ];
    for (const result of results) {
      // A pass that found no store would return null and never reach the page decision.
      expect(result).not.toBeNull();
      expect(result?.status).not.toBe("error");
    }
    const paths = pagePaths(handle(env.storeRoot));
    expect(existsSync(paths.page)).toBe(false);
    expect(existsSync(paths.stamp)).toBe(false);
  });
});

/** The inner text of a fenced pulse block: the fence lines taken off. */
const innerBlock = (fenced: string): string => fenced.split("\n").slice(1, -1).join("\n");

describe("the pulse board's session block and vault page with and without a served address", () => {
  const stores: TestStore[] = [];
  const services: Array<() => void> = [];
  afterEach(() => {
    for (const stop of services.splice(0).toReversed()) stop();
    for (const store of stores.splice(0).toReversed()) store.cleanup();
  });

  test("with a served address the session block names it and the vault page adds its line; without one neither does", () => {
    const w: Watched = watchedMachine(stores, mkTemp, "dev-a", { writer: true });
    const leave = enterMachine(w);
    services.push(leave);
    const project = "open-second-brain";
    const dir = join(mkTemp("o2b-page-steps-pulse-"), project);
    mkdirSync(join(dir, ".git"), { recursive: true });
    const caller: PulseCaller = {
      project: repoProject(project),
      agent: "agent-one",
      session: "page-steps-session",
      authority: "agent",
    };
    raiseOn(w.machine, caller, "Item on the board");
    raiseOn(w.machine, caller, "A second item");
    const address = "http://127.0.0.1:7999/";

    const blockInput = {
      view: PULSE_VIEW_OPERATIONS,
      webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
      vault: null,
      workspaceDir: dir,
      configPath: w.config,
    };
    const blockBefore = innerBlock(pulseSessionBlock(blockInput));
    expect(blockBefore).toContain("Item on the board");
    expect(blockBefore).not.toContain("Web page:");
    const pageBefore = w.page();
    expect(pageBefore).not.toBeNull();
    expect(pageBefore).not.toContain("Web page:");

    const files = pulseWatchFiles(w.store);
    mkdirSync(files.dir, { recursive: true });
    const instance = `page-steps-${process.pid}`;
    markPulseWatchRunningHere(instance);
    services.push(() => unmarkPulseWatchRunningHere(instance));
    writeFileSync(
      files.state,
      JSON.stringify({
        schema: PULSE_WATCH_STATE_SCHEMA,
        pid: process.pid,
        started: processStartIdentity(process.pid),
        instance,
        since: new Date().toISOString(),
        interval_s: 5,
        writer: true,
        last_check_at: null,
        snapshot: "complete",
        web: "running",
        web_address: address,
        web_message: null,
      }),
    );

    const blockAfter = innerBlock(pulseSessionBlock(blockInput));
    expect(blockAfter).toBe(`${blockBefore}\nWeb page: ${address}`);
    const refreshed = refreshPulsePage(
      w.store,
      {
        viewWriter: true,
        configPath: w.config,
        current: () => readPulseSnapshot(w.store),
      },
      PULSE_VIEW_OPERATIONS,
    );
    expect(refreshed).toBe("page");
    const pageAfter = w.page();
    expect(pageAfter).toContain(`Web page: ${address}`);
    expect(pageAfter!.replace(`\n\nWeb page: ${address}`, "")).toBe(pageBefore!);
  });
});
