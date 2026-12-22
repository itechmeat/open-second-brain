/**
 * The publisher of the board's HTML page after the code review of WP17
 * (lead rulings 2 to 6 on the review; design D20.7):
 *
 *  2. A publisher whose lock was taken over renames nothing and does not
 *     release the lock, which is its new holder's.
 *  5. Under the lock, before its first read, a publisher removes every
 *     other staging directory: leftovers of publishers that died.
 *  3. The view pass hands its deadline to the publisher, which checks it
 *     after the projection and before the staged write.
 *  4. A refresh follows the stamp it finds inside the lock, and a show
 *     writes only under a stamp of its own board: the page and the stamp
 *     always name one board.
 *  6. Every refresh of a board action checks the caller's machine config.
 */
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";
import { loadedBoardPageStep } from "../../helpers/board-page-step.ts";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { runBoardAction } from "../../../src/core/board/actions.ts";
import {
  publishBoardHtml,
  readHtmlStamp,
  refreshBoardHtml,
  REFUSAL_HTML_REFUSED,
  showWithPage,
} from "../../../src/core/pages/html-state.ts";
import * as projection from "../../../src/core/board/projection.ts";
import * as renderHtml from "../../../src/core/pages/render-html.ts";
import * as localLock from "../../../src/core/store/local-lock.ts";
import { BOARD_HTML_LOCK_MARK } from "../../../src/core/store/partition-leave.ts";
import { runAutoViewPass } from "../../../src/core/view/auto-render.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { humanContext } from "./fixtures/actions.ts";
import {
  handle,
  machineContext,
  pagePaths,
  spyPublisherReads,
  stampAt,
  withLockTimersCleared,
  writeAlways,
} from "./fixtures/html-publish.ts";
import { card, writeSource } from "./fixtures/projection.ts";
import { VIEW_TARGET_HOST } from "../../../src/core/config.ts";
import { MIGRATION_HOST } from "../../helpers/store-migration-operations.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const S1 = stampAt("2026-06-19T10:00:00.000Z");
const S2 = stampAt("2026-06-19T11:00:00.000Z");

/** A store with one card and its page written with the common board's stamp. */
function withPage(prefix: string) {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  card(env.vault, "Card on the page");
  card(env.vault, "Card of the app", { project: "app" });
  const store = handle(env.storeRoot);
  const published = publishBoardHtml(store, env.vault, writeAlways(S1), {});
  if (!("answer" in published)) throw new Error(JSON.stringify(published));
  return { e: env, store, paths: pagePaths(store) };
}

const page = (paths: ReturnType<typeof pagePaths>): string => readFileSync(paths.page, "utf8");
const pageState = (paths: ReturnType<typeof pagePaths>): string =>
  `${statSync(paths.page).mtimeMs}:${page(paths)}`;
const heading = (html: string): string => /<h1>([^<]*)<\/h1>/u.exec(html)?.[1] ?? "";

/** Spy on the page lock's acquisitions: `before` runs ahead of each real one. */
function beforePageLock(before: (n: number) => void): () => void {
  const real = localLock.acquireDirLock;
  let n = 0;
  const spy = spyOn(localLock, "acquireDirLock").mockImplementation((target, options) => {
    if (options?.label === "board page lock") before(++n);
    return real(target, options);
  });
  return () => spy.mockRestore();
}

describe("a publisher whose lock was taken over (ruling 2)", () => {
  test("taken over between its projection and its rename: it renames nothing, the page and the stamp are the new holder's, and the new holder's lock is still there", () => {
    const { e, store, paths } = withPage("o2b-html-takeover-");
    card(e.vault, "Added before the stalled publisher");
    const theirs = {
      page: "<p>the new holder's page</p>\n",
      stamp: stampAt("2026-06-19T12:00:00.000Z"),
    };
    const answer = withLockTimersCleared(() =>
      publishBoardHtml(store, e.vault, {
        ...writeAlways(S2),
        decide: () => {
          // The publisher stalls past the stale time here; another process
          // takes the stale lock over (a new lock directory) and publishes.
          rmSync(paths.lock, { recursive: true, force: true });
          mkdirSync(paths.lock);
          const later = new Date(Date.now() + 90_000);
          utimesSync(paths.lock, later, later);
          writeFileSync(paths.page, theirs.page);
          writeFileSync(paths.stamp, `${JSON.stringify(theirs.stamp)}\n`);
          return S2;
        },
      }),
    );
    expect(answer).toEqual({ busy: true });
    expect(page(paths)).toBe(theirs.page);
    expect(readHtmlStamp(store)).toEqual(theirs.stamp);
    expect(existsSync(paths.lock)).toBe(true);
    expect(page(paths)).not.toContain("Added before the stalled publisher");
    rmSync(paths.lock, { recursive: true, force: true });
    // The next publisher takes the free lock and publishes as usual.
    expect(publishBoardHtml(store, e.vault, writeAlways(S2), {})).toMatchObject({ wrote: true });
    expect(page(paths)).toContain("Added before the stalled publisher");
  });
});

describe("a publisher knows its lock by the mark it wrote (review of WP18, finding 6)", () => {
  test("a lock directory replaced under the same name holding another mark: it renames nothing and leaves the new holder's lock", () => {
    const { e, store, paths } = withPage("o2b-html-other-mark-");
    const answer = withLockTimersCleared(() =>
      publishBoardHtml(store, e.vault, {
        ...writeAlways(S2),
        decide: () => {
          rmSync(paths.lock, { recursive: true, force: true });
          mkdirSync(paths.lock);
          writeFileSync(join(paths.lock, BOARD_HTML_LOCK_MARK), "another holder's mark\n");
          return S2;
        },
      }),
    );
    expect(answer).toEqual({ busy: true });
    expect(readHtmlStamp(store)).toEqual(S1);
    expect(readFileSync(join(paths.lock, BOARD_HTML_LOCK_MARK), "utf8")).toBe(
      "another holder's mark\n",
    );
    rmSync(paths.lock, { recursive: true, force: true });
  });

  test("a stale lock directory a dead publisher left with its mark in it is taken over: the next publish writes", () => {
    const { e, store, paths } = withPage("o2b-html-dead-mark-");
    mkdirSync(paths.lock);
    writeFileSync(join(paths.lock, BOARD_HTML_LOCK_MARK), "a dead publisher's mark\n");
    const old = new Date(Date.now() - 24 * 60 * 60 * 1000);
    utimesSync(paths.lock, old, old);
    expect(publishBoardHtml(store, e.vault, writeAlways(S2), { waitMs: 0 })).toMatchObject({
      wrote: true,
    });
    expect(existsSync(paths.lock)).toBe(false);
  });

  test("a released lock leaves no lock directory and no mark", () => {
    const { paths } = withPage("o2b-html-mark-released-");
    expect(existsSync(paths.lock)).toBe(false);
  });
});

describe("leftover staging directories (rulings 2 and 5)", () => {
  test("a staging directory left by a crash between the staged write and the rename is gone after the next publish, removed under the lock before the first read", () => {
    const { e, store, paths } = withPage("o2b-html-stage-left-");
    const dead = join(paths.stage, "p-crashed");
    mkdirSync(dead, { recursive: true });
    writeFileSync(join(dead, "board.html"), "<p>a private page left by a crash</p>\n");
    const atFirstRead: boolean[] = [];
    const restore = spyPublisherReads((n, read) => {
      if (n === 1) atFirstRead.push(existsSync(dead), existsSync(paths.lock));
      return read();
    });
    try {
      expect(publishBoardHtml(store, e.vault, writeAlways(S2), {})).toMatchObject({ wrote: true });
    } finally {
      restore();
    }
    expect(atFirstRead).toEqual([false, true]);
    expect(existsSync(dead)).toBe(false);
    expect(readdirSync(paths.stage)).toEqual([]);
  });
});

describe("the view pass's deadline reaches the publisher (ruling 3)", () => {
  test.each(["projection", "render"] as const)(
    "a free lock and a %s that runs past the pass's budget: nothing is written and nothing after it runs",
    (slow) => {
      const { e, paths } = withPage(`o2b-html-deadline-${slow}-`);
      card(e.vault, "Added before the dream pass");
      const before = pageState(paths);
      let clock = 1_000_000;
      let renders = 0;
      const realBuild = projection.buildBoard;
      const realRender = renderHtml.renderBoardHtml;
      const spies = [
        spyOn(projection, "buildBoard").mockImplementation((...args) => {
          if (slow === "projection") clock += 5_000;
          return realBuild(...args);
        }),
        spyOn(renderHtml, "renderBoardHtml").mockImplementation((answer) => {
          renders += 1;
          if (slow === "render") clock += 5_000;
          return realRender(answer);
        }),
      ];
      let after = 0;
      try {
        runAutoViewPass({
          preferenceText: MIGRATION_HOST.preferenceText,
          pulse: PULSE_VIEW_OPERATIONS,
          trigger: "dream",
          boardPage: loadedBoardPageStep(),
          configPath: e.configPath,
          budgetMs: 2_000,
          now: () => clock,
        });
        after = clock;
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      expect(pageState(paths)).toBe(before);
      expect(readHtmlStamp(handle(e.storeRoot))).toEqual(S1);
      // Past the deadline the publisher stops: no render after a slow projection.
      expect(renders).toBe(slow === "projection" ? 0 : 1);
      expect(after).toBe(1_000_000 + 5_000);
    },
  );

  test("inside the budget the rewrite goes on as before", () => {
    const { e, paths } = withPage("o2b-html-deadline-inside-");
    card(e.vault, "Added before the dream pass");
    runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "dream",
      boardPage: loadedBoardPageStep(),
      configPath: e.configPath,
      budgetMs: 60_000,
    });
    expect(page(paths)).toContain("Added before the dream pass");
  });
});

describe("the page and the stamp always name one board (ruling 4)", () => {
  test("a refresh asked under the common board's stamp, whose stamp an open of a project board replaced before the lock, rewrites the project's page under the project's stamp", () => {
    const { e, store, paths } = withPage("o2b-html-refresh-follows-");
    const projectStamp = {
      opened_at: "2026-06-19T12:00:00.000Z",
      board: "project:app",
      slice: "board",
    };
    const restore = beforePageLock((n) => {
      if (n !== 1) return;
      writeFileSync(paths.page, "<h1>the open's page</h1>\n");
      writeFileSync(paths.stamp, `${JSON.stringify(projectStamp)}\n`);
    });
    try {
      expect(
        refreshBoardHtml(store, e.vault, Date.now(), { view: VIEW_TARGET_HOST }),
      ).toMatchObject({ wrote: true });
    } finally {
      restore();
    }
    expect(readHtmlStamp(store)).toEqual(projectStamp);
    const shown = publishBoardHtml(store, e.vault, {
      level: { kind: "project", key: "app" },
      slice: "board",
      context: machineContext(),
      view: VIEW_TARGET_HOST,
      decide: () => null,
    });
    if (!("answer" in shown)) throw new Error(JSON.stringify(shown));
    expect(heading(page(paths))).toBe(heading(renderHtml.renderBoardHtml(shown.answer)));
    expect(page(paths)).toContain("Card of the app");
    expect(page(paths)).not.toContain("Card on the page");
  });

  test("a show of the stamp's board, whose stamp an open of another board replaced before the lock, answers its own board and writes nothing under the other's stamp", () => {
    const { e, store, paths } = withPage("o2b-html-show-follows-");
    const projectStamp = {
      opened_at: "2026-06-19T12:00:00.000Z",
      board: "project:app",
      slice: "board",
    };
    const theirs = "<h1>the open's page</h1>\n";
    const restore = beforePageLock((n) => {
      if (n !== 1) return;
      writeFileSync(paths.page, theirs);
      writeFileSync(paths.stamp, `${JSON.stringify(projectStamp)}\n`);
    });
    let answer: Readonly<Record<string, unknown>>;
    try {
      answer = showWithPage(
        e.vault,
        store,
        { level: { kind: "common" }, slice: "board" },
        machineContext(),
        undefined,
        VIEW_TARGET_HOST,
      );
    } finally {
      restore();
    }
    expect(JSON.stringify(answer)).toContain("Card on the page");
    expect(page(paths)).toBe(theirs);
    expect(readHtmlStamp(store)).toEqual(projectStamp);
  });
});

describe("every refresh of a board action checks the caller's config (ruling 6)", () => {
  test.each(["show", "move"] as const)(
    "a %s (a viewed show computes its own answer) with a config whose view folder holds the device state refuses the rewrite as the publisher refuses it",
    (action) => {
      const { e, store, paths } = withPage(`o2b-html-config-${action}-`);
      const other = join(e.parent, "view-over-state.yaml");
      writeFileSync(other, `vault: ${e.vault}\nview_target: ${join(e.parent, "state")}\n`);
      expect(publishBoardHtml(store, e.vault, { ...writeAlways(S2), configPath: other })).toEqual({
        refused: REFUSAL_HTML_REFUSED,
      });
      const before = pageState(paths);
      const id = card(e.vault, "Moved by a person");
      const context = humanContext({ configPath: other });
      const answer =
        action === "show"
          ? runBoardAction(
              e.vault,
              { action: "show", board: "project:app", view: "project" },
              context,
            )
          : runBoardAction(e.vault, { action: "move", id, column: "doing" }, context);
      expect(answer.refusal).toBeNull();
      expect(pageState(paths)).toBe(before);
      expect(page(paths)).not.toContain("Moved by a person");
    },
  );
});
