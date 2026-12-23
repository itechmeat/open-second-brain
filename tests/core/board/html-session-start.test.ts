/**
 * The session start does not rewrite the board's HTML page (task-board
 * WP17, lead ruling 2.4 on the WP17 report; design D20.7, Limits 9 and
 * 38): on a store with a year of records a changed board costs the
 * session-start hook far more than the ruling's 100 ms, so the page is
 * rewritten by the board commands and at the end of a dream pass only. The
 * view pass loads the page's publisher only when it rewrites (ruling 2.3).
 */
import { boardStoreWith } from "../../../src/core/maintenance/board-store.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { VIEW_PASS_HOST } from "../../../src/core/maintenance/pulse-operations.ts";
import { loadedBoardPageStep } from "../../helpers/board-page-step.ts";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import * as htmlState from "../../../src/core/pages/html-state.ts";
import { publishBoardHtml } from "../../../src/core/pages/html-state.ts";
import * as projection from "../../../src/core/board/projection.ts";
import * as localLock from "../../../src/core/store/local-lock.ts";
import { runAutoViewPass } from "../../../src/core/view/auto-render.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { StoreRootInsideVaultError } from "../../../src/core/store/store-paths.ts";
import { dreamPassHostAtStart } from "../../../src/core/upkeep/maintenance/dream-pass-steps.ts";
import { LANE_TASK } from "../../../src/core/upkeep/maintenance/lane.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import { collectBetweenSteps } from "../../../src/core/runtime/collect-garbage.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { resolveSearchConfig } from "../../../src/core/search/search-config.ts";
import { buildLaneTasks } from "../../helpers/dream-assembly.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { handle, pagePaths, stampAt, writeAlways } from "./fixtures/html-publish.ts";
import { card, writeSource } from "./fixtures/projection.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { TRANSITION_IMPORT } from "../../helpers/store-migration-operations.ts";
import { VIEW_PORTS } from "../../helpers/view-ports.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";
import { PULSE_VIEW_OPERATIONS, VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

const REPO = join(import.meta.dir, "..", "..", "..");

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** A store with one card; its page written when `withPage`. */
function store(prefix: string, withPage: boolean) {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  card(env.vault, "Card on the page");
  if (withPage) {
    const published = publishBoardHtml(
      handle(env.storeRoot),
      env.vault,
      writeAlways(stampAt("2026-06-19T10:00:00.000Z")),
    );
    if (!("answer" in published)) throw new Error(JSON.stringify(published));
  }
  return { e: env, paths: pagePaths(handle(env.storeRoot)) };
}

describe("the session start", () => {
  test("a session start (not throttled) after a new card neither computes, locks nor rewrites the page; the dream pass after it does", () => {
    const { e, paths } = store("o2b-html-start-none-", true);
    card(e.vault, "Added after the page");
    const before = `${statSync(paths.page).mtimeMs}:${readFileSync(paths.page, "utf8")}`;
    const spies = [
      spyOn(htmlState, "refreshBoardHtml"),
      spyOn(htmlState, "publishBoardHtml"),
      spyOn(projection, "buildBoard"),
      spyOn(localLock, "acquireDirLock"),
    ];
    try {
      const result = runAutoViewPass({
        ...VIEW_PORTS,
        trigger: "session-start",
        configPath: e.configPath,
      });
      expect(result?.status).not.toBe("error");
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(`${statSync(paths.page).mtimeMs}:${readFileSync(paths.page, "utf8")}`).toBe(before);
    runAutoViewPass({
      ...VIEW_PORTS,
      trigger: "dream",
      configPath: e.configPath,
      boardPage: loadedBoardPageStep(),
    });
    expect(readFileSync(paths.page, "utf8")).toContain("Added after the page");
  });

  test("the page says what rewrites it, and names no session start", () => {
    const { paths } = store("o2b-html-start-text-", true);
    const text = readFileSync(paths.page, "utf8");
    expect(text).toContain("rewritten by a board command on this machine");
    expect(text).toContain("at the end of a dream pass");
    expect(text).not.toContain("session start");
  });
});

describe("the board page step loader", () => {
  test("answers null while the store has no page, then a step that sees the page of the opened store and refreshes it", async () => {
    const { e, paths } = store("o2b-html-step-loader-", false);
    expect(await PULSE_VIEW_OPERATIONS.boardPage.load(e.configPath)).toBeNull();
    publishBoardHtml(
      handle(e.storeRoot),
      e.vault,
      writeAlways(stampAt("2026-06-19T10:00:00.000Z")),
    );
    const step = await PULSE_VIEW_OPERATIONS.boardPage.load(e.configPath);
    expect(step).not.toBeNull();
    // The loader finds the page without opening the store: it must agree with the opened handle.
    expect(step!.pageExists(handle(e.storeRoot))).toBe(true);
    card(e.vault, "Added after the page");
    step!.refresh({
      store: handle(e.storeRoot),
      vault: e.vault,
      now: Date.now,
      configPath: e.configPath,
    });
    expect(readFileSync(paths.page, "utf8")).toContain("Added after the page");
    // A machine that names no device opens no store, so it has no page to refresh.
    process.env["O2B_DEVICE_ID"] = "";
    try {
      expect(await PULSE_VIEW_OPERATIONS.boardPage.load(e.configPath)).toBeNull();
    } finally {
      delete process.env["O2B_DEVICE_ID"];
    }
  });
  test("never rejects: a store that cannot be looked up gives a step whose refresh throws that error inside the pass's guard", async () => {
    const { e } = store("o2b-html-step-loader-fails-", false);
    // A store root inside the vault is refused by the store's look.
    process.env[STORE_ROOT_ENV] = join(e.vault, "store-inside");
    const step = await PULSE_VIEW_OPERATIONS.boardPage.load(e.configPath);
    expect(step).not.toBeNull();
    expect(() =>
      step!.refresh({ store: handle(e.storeRoot), vault: e.vault, now: Date.now }),
    ).toThrow(StoreRootInsideVaultError);
  });
});

describe("the maintenance lane's board page step", () => {
  test("looks for the page when the dream pass starts: a page opened after the lane was built is refreshed by the pass", async () => {
    const { e, paths } = store("o2b-html-lane-step-", false);
    const lane = buildLaneTasks({
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: process.env,
      vault: e.vault,
      configPath: e.configPath,
      searchConfig: resolveSearchConfig({
        searchOperations,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        vault: e.vault,
        configPath: e.configPath,
      }),
      now: new Date(),
      forceCost: false,
      safeguardFor: () => ({ operation: "dream", timeoutMs: 60_000, checkpoint: () => {} }),
      dreamHost: dreamPassHostAtStart(
        BOARD_HOST,
        boardStoreWith(e.configPath, BOARD_FOLD),
        VIEW_PULSE,
        VIEW_BOARD,
        VIEW_PASS_HOST,
        e.configPath,
        collectBetweenSteps,
        async () => TRANSITION_IMPORT,
      ),
    });
    publishBoardHtml(
      handle(e.storeRoot),
      e.vault,
      writeAlways(stampAt("2026-06-19T10:00:00.000Z")),
    );
    card(e.vault, "Added while the lane ran");
    expect(readFileSync(paths.page, "utf8")).not.toContain("Added while the lane ran");
    await lane.tasks.find((t) => t.name === LANE_TASK.dream)!.run();
    expect(readFileSync(paths.page, "utf8")).toContain("Added while the lane ran");
  });
});

describe("the view pass loads the publisher only when it rewrites", () => {
  test("auto-render.ts names html-state.ts in no form; in a fresh process the step loader, which a session start never calls, loads the publisher only when the page exists, and the pass loads nothing itself", async () => {
    const source = readFileSync(join(REPO, "src", "core", "view", "auto-render.ts"), "utf8");
    expect(source).not.toContain("html-state");
    const { e } = store("o2b-html-start-lazy-", false);
    const loaded = async (trigger: "session-start" | "dream"): Promise<string> => {
      const script = [
        `const { runAutoViewPass } = await import(${JSON.stringify(
          join(REPO, "src", "core", "view", "auto-render.ts"),
        )});`,
        `const { PULSE_VIEW_OPERATIONS, VIEW_BOARD, VIEW_PULSE } = await import(${JSON.stringify(
          join(REPO, "tests", "helpers", "pulse-operations.ts"),
        )});`,
        `const { VIEW_PORTS } = await import(${JSON.stringify(
          join(REPO, "tests", "helpers", "view-ports.ts"),
        )});`,
        `const { openRules } = await import(${JSON.stringify(
          join(REPO, "src", "core", "rules", "index.ts"),
        )});`,
        `const { openStoreMigration } = await import(${JSON.stringify(
          join(REPO, "src", "core", "store-migration", "index.ts"),
        )});`,
        `const preferenceText = await openRules().preferenceText();`,
        `const { runAutoTransition } = await openStoreMigration().transition();`,
        // An entry loads the board page step before a dream or worker pass; a session start never does.
        `const boardPage = ${JSON.stringify(trigger)} === "session-start" ? undefined : await PULSE_VIEW_OPERATIONS.boardPage.load(${JSON.stringify(e.configPath)});`,
        `runAutoViewPass({ ...VIEW_PORTS, pulse: VIEW_PULSE, board: VIEW_BOARD, trigger: ${JSON.stringify(trigger)}, configPath: ${JSON.stringify(e.configPath)}, ...(boardPage === undefined ? {} : { boardPage }) });`,
        `console.log(Object.keys(require.cache).some((k) => k.endsWith("html-state.ts")));`,
      ].join("\n");
      const proc = Bun.spawn(["bun", "-e", script], {
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env },
      });
      const [out] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      return out.trim();
    };
    expect(await loaded("dream")).toBe("false");
    publishBoardHtml(
      handle(e.storeRoot),
      e.vault,
      writeAlways(stampAt("2026-06-19T10:00:00.000Z")),
    );
    expect(await loaded("session-start")).toBe("false");
    expect(await loaded("dream")).toBe("true");
  });
});
