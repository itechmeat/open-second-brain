/**
 * The session start hook reads this device's board only where something
 * can be shown, and its git probe has its own bound (task-board, lead
 * ruling on the hook cost report of WP20, items 1 and 2; design D10.1):
 *
 *  - the board is read and folded when a project resolved and
 *    `board.session_cards` is above 0, or when the notice can still carry
 *    the quiet questions today (its once-a-UTC-day state does not say
 *    today, or a dream digest is pending); otherwise not at all, and the
 *    payload is the one without a board to show;
 *  - the day state says today after a notice with quiet questions was
 *    delivered and after a read for the notice found none to ask; a quiet
 *    proposal or an undo removes it, so a question opened later that day
 *    is shown at the next session start (lead ruling on the hook fix
 *    report of WP20);
 *  - the probe is bounded by `BOARD_SESSION_PROBE_MS` (500 ms), or by what
 *    is left of the hook's decision wait when that is less; a probe that
 *    ends on the bound skips the block.
 *
 * The hook runs in a child process over one store environment
 * (`fixtures/board-hook.ts`); its reads of the board shards are counted in
 * the child (`fixtures/record-board-reads-preload.ts`, a spy on
 * `readBoardRecords`), its background workers are recorded, never run.
 */
import { OWN_STORE } from "../helpers/own-store.ts";
import { TEST_DREAM } from "../helpers/board-dream.ts";
import { testPlace } from "../helpers/dream-place.ts";
import {
  afterEach,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { openInstall } from "../../src/core/install/index.ts";
import { boardBlockOf, readyCards, runBoardHook, type HookRun } from "./fixtures/board-hook.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { gitSandbox, type GitSandbox } from "../core/brain/git/fixtures/layouts.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { ok } from "../core/board/fixtures/actions.ts";
import { card } from "../core/board/fixtures/projection.ts";
import { runBoardDreamStep } from "../../src/core/board/dream-step.ts";
import { configuredBoardStore } from "../../src/core/board/read.ts";
import * as resolver from "../../src/core/board/project-resolver.ts";
import { quietNoticeDayPath } from "../../src/core/board/quiet-notice-day.ts";
import { setBrainSetting } from "../../src/core/brain/policy/settings-write.ts";
import { recordQuietNoticeDay } from "../../src/core/board/quiet-notice-day.ts";
import {
  BOARD_SESSION_PROBE_MS,
  buildAgentContextBlocks,
} from "../../hooks/lib/agent-context-blocks.ts";
import {
  agentContextLimits,
  createInjectionMeter,
  resolveInjectionLimits,
} from "../../hooks/lib/active-context.ts";
import { BOARD_TOPICS } from "../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HERE = dirname(fileURLToPath(import.meta.url));
const READS_PRELOAD = join(HERE, "fixtures", "record-board-reads-preload.ts");
const DAY_MS = 86_400_000;
/** The day the quiet cards are created on; the dream step runs 31 days later. */
const T0 = Date.parse("2026-10-01T09:00:00Z");
/** The quiet-only notice's first words. */
const QUIET_HEAD = "Quiet cards on the board:";

let env: StoreEnv | undefined;
let sandbox: GitSandbox | undefined;
const restores: Array<() => void> = [];
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  setSystemTime();
  sandbox?.cleanup();
  sandbox = undefined;
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string) {
  const e = (env = makeStoreEnv(prefix));
  const sb = (sandbox = gitSandbox(prefix));
  // Two standing rules: every payload holds more than the board's parts.
  writeFileSync(
    join(e.vault, "Brain", "standing-rules.md"),
    "- Keep changes small\n- Run the tests before a commit\n",
    "utf8",
  );
  return { e, sb, spawns: join(e.parent, "spawns.jsonl") };
}

let runs = 0;

/** One hook run in `cwd` and the number of board shard reads it made. */
async function counted(
  e: StoreEnv,
  cwd: string,
  spawns: string,
): Promise<{ run: HookRun; reads: number }> {
  runs += 1;
  const record = join(e.parent, `board-reads-${runs}.txt`);
  const run = await runBoardHook(e, cwd, {
    spawns,
    preloads: [READS_PRELOAD],
    env: { RECORD_BOARD_READS_TO: record },
  });
  expect({ exit: run.exit, stderr: run.stderr }).toEqual({ exit: 0, stderr: "" });
  return { run, reads: Number(readFileSync(record, "utf8")) };
}

/** A card with no project made quiet: the dream step raised a question on it. */
function quietCard(e: StoreEnv, title: string): string {
  setSystemTime(new Date(T0));
  const id = card(e.vault, title);
  runBoardDreamStep({
    topics: BOARD_TOPICS,
    dream: TEST_DREAM,
    boardHost: BOARD_HOST,
    place: testPlace(),
    vault: e.vault,
    store: configuredBoardStore(OWN_STORE)!,
    nowMs: T0 + 31 * DAY_MS,
    owned: true,
  });
  setSystemTime();
  return id;
}

/** The quiet notice delivered today on this device, as the hook records it. */
function deliveredToday(): string {
  const storeId = configuredBoardStore(OWN_STORE)!.storeId;
  expect(recordQuietNoticeDay(storeId)).toBe(true);
  return storeId;
}

describe("the hook reads the board only where something can be shown (lead ruling on the hook cost report of WP20, item 1)", () => {
  test("outside any project, the quiet notice delivered today: no board read, and the payload is the one without a board to show", async () => {
    const { e, sb, spawns } = setup("o2b-hook-reads-outside-");
    const loose = sb.path("loose", true);
    deliveredToday();
    const empty = await counted(e, loose, spawns);
    quietCard(e, "Water the plants");
    // A quiet proposal removes the day state: the notice holding it was delivered today too.
    deliveredToday();
    readyCards(e, "loose", 2);
    readyCards(e, "app", 2);
    const outside = await counted(e, loose, spawns);
    expect(outside.reads).toBe(0);
    expect(outside.run.context).not.toContain(QUIET_HEAD);
    expect(boardBlockOf(outside.run.context)).toBe("");
    expect(outside.run.context).toBe(empty.run.context);
  });

  test("in the repository app with ready cards and board.session_cards 0, the quiet notice delivered today: no board read, no block", async () => {
    const { e, sb, spawns } = setup("o2b-hook-reads-zero-");
    const app = sb.repo("app");
    setBrainSetting(
      {
        forgetDreamOwnerCheck: () => {},
        vault: e.vault,
        configPath: e.configPath,
        authority: "human",
        agent: "cli",
      },
      "board.session_cards",
      0,
    );
    deliveredToday();
    const empty = await counted(e, app, spawns);
    readyCards(e, "app", 2);
    const zero = await counted(e, app, spawns);
    expect(zero.reads).toBe(0);
    expect(boardBlockOf(zero.run.context)).toBe("");
    expect(zero.run.context).toBe(empty.run.context);
  });

  test("in the repository app with ready cards: one read, and the block; with the notice also due, the block and the notice share that one read", async () => {
    const { e, sb, spawns } = setup("o2b-hook-reads-project-");
    const app = sb.repo("app");
    readyCards(e, "app", 2);
    const storeId = deliveredToday();
    const shown = await counted(e, app, spawns);
    expect(shown.reads).toBe(1);
    expect(boardBlockOf(shown.run.context)).toContain("- Ready card 1");
    // The next UTC day: the notice is due again, and nothing is quiet.
    writeFileSync(
      quietNoticeDayPath(storeId),
      new Date(Date.now() - DAY_MS).toISOString().slice(0, 10),
    );
    const due = await counted(e, app, spawns);
    expect(due.reads).toBe(1);
    expect(due.run.context).toBe(shown.run.context);
  });

  test("outside any project on a day the notice was not delivered, a quiet question pending: one read, and the notice is shown and its day kept", async () => {
    const { e, sb, spawns } = setup("o2b-hook-reads-quiet-");
    const loose = sb.path("loose", true);
    const id = quietCard(e, "Water the plants");
    const storeId = configuredBoardStore(OWN_STORE)!.storeId;
    const first = await counted(e, loose, spawns);
    expect(first.reads).toBe(1);
    expect(first.run.context).toContain(QUIET_HEAD);
    expect(first.run.context).toContain(`${id}: Water the plants`);
    expect(readFileSync(quietNoticeDayPath(storeId), "utf8")).toBe(
      new Date().toISOString().slice(0, 10),
    );
  });
});

/** Today's UTC date, as the day state holds it. */
const utcToday = (): string => new Date().toISOString().slice(0, 10);

/** A card with no project, made on T0, so a dream step 31 days later finds it quiet. */
function oldCard(e: StoreEnv, title: string): string {
  setSystemTime(new Date(T0));
  const id = card(e.vault, title);
  setSystemTime();
  return id;
}

/** The dream step 31 days after T0: it raises a question on every card quiet since T0. */
function dreamStep(e: StoreEnv): void {
  runBoardDreamStep({
    topics: BOARD_TOPICS,
    dream: TEST_DREAM,
    boardHost: BOARD_HOST,
    place: testPlace(),
    vault: e.vault,
    store: configuredBoardStore(OWN_STORE)!,
    nowMs: T0 + 31 * DAY_MS,
    owned: true,
  });
}

/**
 * Two session starts in `cwd` on a board with no pending quiet question and
 * no day state: the first reads once and keeps today, the second reads
 * nothing; both payloads hold no board text, so they are equal.
 */
async function checkedToday(e: StoreEnv, cwd: string, spawns: string): Promise<HookRun> {
  const storeId = configuredBoardStore(OWN_STORE)!.storeId;
  expect(existsSync(quietNoticeDayPath(storeId))).toBe(false);
  const first = await counted(e, cwd, spawns);
  expect(first.reads).toBe(1);
  expect(readFileSync(quietNoticeDayPath(storeId), "utf8")).toBe(utcToday());
  const second = await counted(e, cwd, spawns);
  expect(second.reads).toBe(0);
  for (const run of [first.run, second.run]) {
    expect(run.context).toContain("Keep changes small");
    expect(boardBlockOf(run.context)).toBe("");
    expect(run.context).not.toContain(QUIET_HEAD);
    expect(run.context).not.toContain("Ready card");
  }
  expect(second.run.context).toBe(first.run.context);
  return second.run;
}

describe("the day state also records a day with nothing to ask (lead ruling on the hook fix report of WP20)", () => {
  test("outside any project, no quiet question, no day state: the first start reads once and keeps the day; the second start that day reads nothing and its payload holds no board text", async () => {
    const { e, sb, spawns } = setup("o2b-hook-reads-none-outside-");
    readyCards(e, "app", 2);
    await checkedToday(e, sb.path("loose", true), spawns);
  });

  test("in the repository app with ready cards and board.session_cards 0, no quiet question: the first start reads once and keeps the day; the second reads nothing; no block", async () => {
    const { e, sb, spawns } = setup("o2b-hook-reads-none-zero-");
    const app = sb.repo("app");
    setBrainSetting(
      {
        forgetDreamOwnerCheck: () => {},
        vault: e.vault,
        configPath: e.configPath,
        authority: "human",
        agent: "cli",
      },
      "board.session_cards",
      0,
    );
    readyCards(e, "app", 2);
    await checkedToday(e, app, spawns);
  });

  test("after a day with nothing to ask, the dream step opens a quiet question: it removes the day state, and the next start reads once and shows the notice", async () => {
    const { e, sb, spawns } = setup("o2b-hook-reads-none-dream-");
    const loose = sb.path("loose", true);
    const id = oldCard(e, "Water the plants");
    readyCards(e, "app", 2);
    await checkedToday(e, loose, spawns);
    dreamStep(e);
    const storeId = configuredBoardStore(OWN_STORE)!.storeId;
    expect(existsSync(quietNoticeDayPath(storeId))).toBe(false);
    const next = await counted(e, loose, spawns);
    expect(next.reads).toBe(1);
    expect(next.run.context).toContain(`${QUIET_HEAD} 1 (keep, defer or close each)`);
    expect(next.run.context).toContain(`${id}: Water the plants`);
    expect(readFileSync(quietNoticeDayPath(storeId), "utf8")).toBe(utcToday());
  });

  test("after a day with nothing to ask, an undo of the ack that answered a quiet question gives it back: it removes the day state, and the next start reads once and shows the notice", async () => {
    const { e, sb, spawns } = setup("o2b-hook-reads-none-undo-");
    const loose = sb.path("loose", true);
    const id = oldCard(e, "Water the plants");
    dreamStep(e);
    ok(e.vault, { action: "ack", id });
    readyCards(e, "app", 2);
    await checkedToday(e, loose, spawns);
    ok(e.vault, { action: "undo", id });
    const storeId = configuredBoardStore(OWN_STORE)!.storeId;
    expect(existsSync(quietNoticeDayPath(storeId))).toBe(false);
    const next = await counted(e, loose, spawns);
    expect(next.reads).toBe(1);
    expect(next.run.context).toContain(`${QUIET_HEAD} 1 (keep, defer or close each)`);
    expect(next.run.context).toContain(`${id}: Water the plants`);
    expect(readFileSync(quietNoticeDayPath(storeId), "utf8")).toBe(utcToday());
  });
});

/** The glue's blocks for a session in `dir` with `remainingMs` of the decision wait left. */
async function glue(vault: string, dir: string, remainingMs: number) {
  const limits = resolveInjectionLimits(vault);
  return buildAgentContextBlocks({
    vault,
    workspaceDir: dir,
    limits: agentContextLimits(limits, 0, null),
    meter: createInjectionMeter(limits.injectBudgetChars),
    remainingMs,
  });
}

describe("the probe's own bound at session start (lead ruling on the hook cost report of WP20, item 2)", () => {
  test("the probe is given BOARD_SESSION_PROBE_MS, 500 ms, with time to spare, and what is left of the decision wait when that is less", async () => {
    const { e, sb } = setup("o2b-hook-reads-bound-");
    const app = sb.repo("app");
    readyCards(e, "app", 1);
    const probe = spyOn(resolver, "resolveBoardProject");
    restores.push(() => probe.mockRestore());
    const roomy = await glue(e.vault, app, 4000);
    const tight = await glue(e.vault, app, 300);
    const budgets = probe.mock.calls.map((call) => call[2].timeoutMs ?? -1);
    expect(BOARD_SESSION_PROBE_MS).toBe(500);
    expect(roomy.boardBlock).toContain("- Ready card 1");
    expect(budgets.length).toBe(2);
    expect(budgets[0]).toBe(500);
    expect(budgets[1]!).toBeGreaterThan(0);
    expect(budgets[1]!).toBeLessThanOrEqual(300);
    expect(tight.boardBlock).toContain("- Ready card 1");
  });

  // POSIX only: the fake `git` is a shell script, as in the neighbouring tests.
  test.skipIf(IS_WINDOWS)(
    "a git that answers after 1 s: no block, the hook adds well under 1.5 s, and the rest of the payload is whole (POSIX only)",
    async () => {
      const { e, sb, spawns } = setup("o2b-hook-reads-slow-git-");
      const app = sb.repo("app");
      const real = Bun.which("git");
      if (real === null) throw new Error("git is needed");
      const bin = sb.path("slow-bin", true);
      const git = join(bin, "git");
      writeFileSync(git, `#!/bin/sh\nsleep 1\nexec "${real}" "$@"\n`);
      chmodSync(git, 0o755);
      const slow = { PATH: `${bin}:${process.env["PATH"] ?? ""}` };
      const without = await runBoardHook(e, app, { spawns });
      readyCards(e, "app", 2);
      const fastStart = performance.now();
      const fast = await runBoardHook(e, app, { spawns });
      const fastMs = performance.now() - fastStart;
      const slowStart = performance.now();
      const late = await runBoardHook(e, app, { spawns, env: slow });
      const slowMs = performance.now() - slowStart;
      expect([without.exit, fast.exit, late.exit]).toEqual([0, 0, 0]);
      expect(boardBlockOf(fast.context)).toContain("- Ready card 1");
      expect(boardBlockOf(late.context)).toBe("");
      expect(late.context).toBe(without.context);
      expect(slowMs - fastMs).toBeLessThan(1500);
    },
  );
});
