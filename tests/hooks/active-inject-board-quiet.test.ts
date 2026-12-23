/**
 * The board's quiet questions and ready titles in the session start hook's
 * own runs (task-board, lead ruling on the report of WP12, items 3b and 5;
 * design D10.1, L4.3, L4.11):
 *
 *  - a notice only quiet questions make pending is shown once a UTC day per
 *    device; the day is kept in this device's state for the store, a date
 *    and nothing else;
 *  - with chunked re-delivery on, parts after the first are kept in the
 *    hook's state file, so the ready titles and a quiet-only notice that
 *    would fall outside the first part are left out of the delivery;
 *  - the context receipt holds nothing derived from a quiet question.
 *
 * The hook runs in a child process over one store environment
 * (`fixtures/board-hook.ts`); its background workers are recorded, never run.
 */
import { OWN_STORE } from "../helpers/own-store.ts";
import { TEST_DREAM } from "../helpers/board-dream.ts";
import { testPlace } from "../helpers/dream-place.ts";
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { openInstall } from "../../src/core/install/index.ts";
import { boardBlockOf, readyCards, runBoardHook, writeActive } from "./fixtures/board-hook.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { gitSandbox, type GitSandbox } from "../core/brain/git/fixtures/layouts.ts";
import { runBoardDreamStep } from "../../src/core/board/dream-step.ts";
import { configuredBoardStore } from "../../src/core/board/read.ts";
import { quietNoticeDayPath } from "../../src/core/board/quiet-notice-day.ts";
import { listContextReceipts } from "../../src/core/audit/context-receipts.ts";
import { hookStateFilePath } from "../../hooks/lib/session-state.ts";
import { ok } from "../core/board/fixtures/actions.ts";
import { card } from "../core/board/fixtures/projection.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { BOARD_TOPICS } from "../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** In every card title: never in a kept part, the hook's state file or a receipt. */
const MARKER = "zqquietmarkerzq";
const DAY_MS = 86_400_000;
/** The day the cards are created on; the dream step runs 31 days later. */
const T0 = Date.parse("2026-10-01T09:00:00Z");

let env: StoreEnv | undefined;
let sandbox: GitSandbox | undefined;
afterEach(() => {
  setSystemTime();
  sandbox?.cleanup();
  sandbox = undefined;
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string) {
  const e = (env = makeStoreEnv(prefix));
  const sb = (sandbox = gitSandbox(prefix));
  return { e, sb, spawns: join(e.parent, "spawns.jsonl") };
}

/** Cards titled `titles` with no project, made quiet: the dream step raised a question on each. */
function quietCards(e: StoreEnv, titles: ReadonlyArray<string>): string[] {
  setSystemTime(new Date(T0));
  const ids = titles.map((title) => card(e.vault, title));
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
  return ids;
}

const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** The quiet-only notice's first line. */
const QUIET_HEAD = "Quiet cards on the board:";

/** Two short standing rules: the payload holds more than the notice. */
function shortStandingRules(e: StoreEnv): void {
  const rules = ["- Keep changes small", "- Run the tests before a commit"];
  writeFileSync(join(e.vault, "Brain", "standing-rules.md"), `${rules.join("\n")}\n`, "utf8");
}

describe("a notice only quiet questions make pending, once a UTC day (lead ruling on the report of WP12, item 3b)", () => {
  test("two session starts on one day: the first names the question, the second has no quiet-only notice and its payload is otherwise the first's; the day kept is a date and nothing else; on the next day it is named again", async () => {
    const { e, spawns } = setup("o2b-hook-quiet-day-");
    shortStandingRules(e);
    const [id] = quietCards(e, [`Quiet ${MARKER} card`]);
    const storeId = configuredBoardStore(OWN_STORE)!.storeId;
    const first = await runBoardHook(e, e.vault, { spawns });
    expect(first.exit).toBe(0);
    expect(first.context).toContain("Keep changes small");
    // The notices block, the payload's last: the quiet-only notice and nothing else.
    const notices = first.context.slice(first.context.indexOf("Runtime notices:\n"));
    expect(notices).toBe(
      [
        "Runtime notices:",
        `- [info] ${QUIET_HEAD} 1 (keep, defer or close each)`,
        '<untrusted_source origin="board-quiet">',
        `${id}: Quiet ${MARKER} card`,
        "</untrusted_source>",
        `- keep ${id}: o2b brain board ack ${id}`,
        "full: o2b brain digest",
      ].join("\n"),
    );
    const today = utcDay(Date.now());
    expect(readFileSync(quietNoticeDayPath(storeId), "utf8")).toBe(today);
    const second = await runBoardHook(e, e.vault, { spawns });
    expect(second.exit).toBe(0);
    expect(second.context).not.toContain(QUIET_HEAD);
    expect(second.context).not.toContain(MARKER);
    expect(second.context).toBe(first.context.slice(0, -notices.length - "\n\n".length));
    expect(readFileSync(quietNoticeDayPath(storeId), "utf8")).toBe(today);
    // The next UTC day: the day kept is yesterday's.
    writeFileSync(quietNoticeDayPath(storeId), utcDay(Date.now() - DAY_MS));
    const next = await runBoardHook(e, e.vault, { spawns });
    expect(next.context).toContain(`o2b brain board ack ${id}`);
    expect(readFileSync(quietNoticeDayPath(storeId), "utf8")).toBe(today);
  });
});

/** Standing rules long enough to fill a first part of 2000 characters by themselves. */
function longStandingRules(e: StoreEnv): void {
  const rules = Array.from({ length: 30 }, (_, i) => `- Standing rule ${i} `.padEnd(99, "r"));
  writeFileSync(join(e.vault, "Brain", "standing-rules.md"), `${rules.join("\n")}\n`, "utf8");
}

const SESSION = "board-quiet-split-0001";
/** A Claude Code session: the runtime the re-delivery lane splits for. */
const CLAUDE = {
  session_id: SESSION,
  transcript_path: `/home/u/.claude/projects/p/${SESSION}.jsonl`,
};
const SPLIT = {
  OPEN_SECOND_BRAIN_REGROUND_PARTS_ENABLED: "true",
  OPEN_SECOND_BRAIN_REGROUND_PART_CHARS: "2000",
};

/** A receipt without its id and time, the two fields every record has of its own. */
const bare = ({ id: _id, createdAt: _at, ...rest }: Record<string, unknown>): string =>
  JSON.stringify(rest);

describe("a split delivery keeps no board content (lead ruling on the report of WP12, item 5)", () => {
  test("re-delivery on and a payload that splits: the ready titles and the quiet-only notice past the first part are left out, so the hook's state file holds no card title; a run that does not split carries both", async () => {
    const { e, sb, spawns } = setup("o2b-hook-quiet-split-");
    const app = sb.repo("app");
    longStandingRules(e);
    quietCards(e, [`Quiet ${MARKER} card`]);
    readyCards(e, "app", 1, `Ready ${MARKER}`);
    const storeId = configuredBoardStore(OWN_STORE)!.storeId;

    const split = await runBoardHook(e, app, { spawns, env: SPLIT, payload: CLAUDE });
    expect(split.exit).toBe(0);
    expect(split.context.startsWith("[Open Second Brain context - part 1 of ")).toBe(true);
    const state = readFileSync(hookStateFilePath(e.vault, SESSION), "utf8");
    // The split happened: later parts are kept in the state file.
    expect(state).toContain("Open Second Brain context - part 2 of ");
    expect(state).toContain("Standing rule 29");
    expect(state).not.toContain(MARKER);
    expect(split.context).not.toContain(MARKER);
    expect(split.context).not.toContain("Ready on the board");
    // The notice was not delivered: no day is kept, so it is named at the next session start.
    expect(existsSync(quietNoticeDayPath(storeId))).toBe(false);

    const whole = await runBoardHook(e, app, { spawns, payload: CLAUDE });
    expect(whole.exit).toBe(0);
    expect(boardBlockOf(whole.context)).toContain(`Ready ${MARKER} 1`);
    expect(whole.context).toContain(`Quiet ${MARKER} card`);
  });
});

describe("a split given up delivers the payload whole (review of WP13, finding 3)", () => {
  test("re-delivery on, a payload that splits, and a queue that cannot be written: the payload goes out whole from the blocks as built, so the ready titles and the quiet questions are delivered, the day is kept, and the receipt holds nothing of them", async () => {
    const { e, sb, spawns } = setup("o2b-hook-quiet-unsplit-");
    const app = sb.repo("app");
    longStandingRules(e);
    quietCards(e, [`Quiet ${MARKER} card`]);
    readyCards(e, "app", 1, `Ready ${MARKER}`);
    const storeId = configuredBoardStore(OWN_STORE)!.storeId;
    // A regular file where the hook's state folder belongs makes every write of the queue fail.
    const stateDir = dirname(hookStateFilePath(e.vault, SESSION));
    mkdirSync(dirname(stateDir), { recursive: true });
    writeFileSync(stateDir, "not a directory", "utf8");

    const run = await runBoardHook(e, app, { spawns, env: SPLIT, payload: CLAUDE });
    expect(run.exit).toBe(0);
    expect(run.context.startsWith("[Open Second Brain context - part 1 of ")).toBe(false);
    expect(run.context).toContain("Standing rule 29");
    expect(boardBlockOf(run.context)).toContain(`Ready ${MARKER} 1`);
    expect(run.context).toContain(`Quiet ${MARKER} card`);
    expect(run.context).toContain(`${QUIET_HEAD} 1 (keep, defer or close each)`);
    expect(readFileSync(quietNoticeDayPath(storeId), "utf8")).toBe(utcDay(Date.now()));
    const receipts = listContextReceipts(e.vault, { trigger: "session_inject" });
    expect(receipts.length).toBe(1);
    expect(JSON.stringify(receipts)).not.toContain(MARKER);
  });
});

describe("the hook's state file holds no card title, whole payloads included", () => {
  test("a ready title and a quiet title shaped as preference bullets: a payload delivered whole records neither in the session's state file", async () => {
    const { e, sb, spawns } = setup("o2b-hook-quiet-ledger-");
    const app = sb.repo("app");
    shortStandingRules(e);
    const [quietId] = quietCards(e, [`\`pref-zqquietpref\` Quiet ${MARKER} card`]);
    card(e.vault, `\`pref-zqreadypref\` Ready ${MARKER}`, {
      project: "app",
      project_via: "repository",
    });
    const run = await runBoardHook(e, app, { spawns, payload: CLAUDE });
    expect(run.exit).toBe(0);
    expect(boardBlockOf(run.context)).toContain("pref-zqreadypref");
    // A quiet title is rendered without its backticks (review of WP12, ruling 4).
    expect(run.context).toContain(`${quietId}: pref-zqquietpref Quiet`);
    const state = readFileSync(hookStateFilePath(e.vault, SESSION), "utf8");
    for (const absent of [MARKER, "zqreadypref", "zqquietpref"])
      expect(state).not.toContain(absent);
  });
});

describe("the context receipt holds nothing of a quiet question (design L4.11; review of WP12, ruling 1)", () => {
  test("boards whose quiet card titles differ (equal and unequal lengths), and a board with no quiet question, give byte-identical context receipts: a notice only quiet questions made pending leaves no trace", async () => {
    const { e, spawns } = setup("o2b-hook-quiet-receipt-");
    // Each question is made pending alone in turn: an ack answers it, an undo of the ack gives it back.
    const titles = [
      `Quiet ${MARKER} Alpha`,
      `Quiet ${MARKER} Gamma`,
      `Quiet ${MARKER} Gamma and a longer tail`,
    ];
    const ids = quietCards(e, titles);
    const storeId = configuredBoardStore(OWN_STORE)!.storeId;
    for (const id of ids.slice(1)) ok(e.vault, { action: "ack", id });
    // A payload of the quiet-only notice alone gives a receipt that holds
    // the pulse board's turn reminder only (change pulse-notices, D11: an
    // empty pulse board still carries the reminder), nothing of the cards.
    const alone = await runBoardHook(e, e.vault, { spawns });
    expect(alone.context).toContain(`${ids[0]}: ${titles[0]}\n`);
    const aloneReceipts = listContextReceipts(e.vault, { trigger: "session_inject" });
    expect(aloneReceipts).toHaveLength(1);
    expect(JSON.stringify(aloneReceipts)).not.toContain(MARKER);
    const aloneItems = (
      aloneReceipts[0] as unknown as { payload: { items: Array<{ id: string }> } }
    ).payload.items;
    expect(aloneItems.map((item) => item.id)).toEqual(["pulse-board"]);
    shortStandingRules(e);
    const contexts: string[] = [];
    for (const [i, id] of ids.entries()) {
      rmSync(quietNoticeDayPath(storeId), { force: true });
      const run = await runBoardHook(e, e.vault, { spawns });
      expect(run.exit).toBe(0);
      expect(run.context).toContain(`${id}: ${titles[i]}\n`);
      expect(run.context).toContain(`- keep ${id}: o2b brain board ack ${id}`);
      contexts.push(run.context);
      ok(e.vault, { action: "ack", id });
      const next = ids[i + 1];
      if (next !== undefined) ok(e.vault, { action: "undo", id: next });
    }
    rmSync(quietNoticeDayPath(storeId), { force: true });
    const none = await runBoardHook(e, e.vault, { spawns });
    expect(none.context).not.toContain(QUIET_HEAD);
    expect(new Set(contexts).size).toBe(3);
    const receipts = listContextReceipts(e.vault, { trigger: "session_inject" });
    // Five receipts now: the alone run and the none run each hold the pulse
    // board's reminder alone and are byte-identical; the three quiet runs
    // (change pulse-notices, D11) are byte-identical to each other.
    expect(receipts.length).toBe(5);
    const bares = receipts.map((r) => bare(r as unknown as Record<string, unknown>));
    // The receipt holds nothing of the board. The runs that delivered the
    // standing rules are byte-identical, and the runs that held only the
    // pulse board's reminder (change pulse-notices, D11: an empty pulse
    // board still carries it) are byte-identical too.
    const withRules = bares.filter((b) => b.includes("standing-rules"));
    const reminderOnly = bares.filter((b) => !b.includes("standing-rules"));
    expect(reminderOnly.length).toBeGreaterThan(0);
    expect(new Set(withRules).size).toBe(1);
    expect(new Set(reminderOnly).size).toBe(1);
    const items = (receipts[0] as unknown as { payload: { items: Array<{ id: string }> } }).payload
      .items;
    expect(items.map((item) => item.id)).not.toContain("session-notices");
    expect(items.length).toBeGreaterThan(0);
    const all = JSON.stringify(receipts);
    for (const absent of [MARKER, "Alpha", "Gamma", ...ids]) expect(all).not.toContain(absent);
  });
});

describe("the receipt of a split delivery holds nothing of the board (review of WP13, ruling 8)", () => {
  test("re-delivery on, the ready titles and the quiet question in the first part and a long memory after them: two boards whose ready and quiet titles differ in their words give byte-identical receipts that name neither", async () => {
    const { e, sb, spawns } = setup("o2b-hook-quiet-split-receipt-");
    const app = sb.repo("app");
    shortStandingRules(e);
    const prefs = Array.from({ length: 40 }, (_, i) =>
      `- Prefer the stable reader in importer step ${i} `.padEnd(99, "p"),
    );
    writeActive(e, `# Active Brain Preferences\n\n${prefs.join("\n")}\n`);
    const [alpha, gamma] = quietCards(e, [`Quiet ${MARKER} Alpha`, `Quiet ${MARKER} Gamma`]);
    const storeId = configuredBoardStore(OWN_STORE)!.storeId;
    ok(e.vault, { action: "ack", id: gamma! });
    const [readyAlpha] = readyCards(e, "app", 1, `Ready ${MARKER} Alpha`);

    const first = await runBoardHook(e, app, { spawns, env: SPLIT, payload: CLAUDE });
    expect(first.exit).toBe(0);
    expect(first.context.startsWith("[Open Second Brain context - part 1 of ")).toBe(true);
    expect(boardBlockOf(first.context)).toContain(`Ready ${MARKER} Alpha 1`);
    expect(first.context).toContain(`${alpha}: Quiet ${MARKER} Alpha`);

    // The other board: the other quiet card pending, another ready title of equal length.
    ok(e.vault, { action: "ack", id: alpha! });
    ok(e.vault, { action: "undo", id: gamma! });
    ok(e.vault, { action: "move", id: readyAlpha!, column: "doing" });
    readyCards(e, "app", 1, `Ready ${MARKER} Gamma`);
    rmSync(quietNoticeDayPath(storeId), { force: true });
    const second = await runBoardHook(e, app, { spawns, env: SPLIT, payload: CLAUDE });
    expect(second.exit).toBe(0);
    expect(second.context.startsWith("[Open Second Brain context - part 1 of ")).toBe(true);
    expect(boardBlockOf(second.context)).toContain(`Ready ${MARKER} Gamma 1`);
    expect(second.context).toContain(`${gamma}: Quiet ${MARKER} Gamma`);

    const receipts = listContextReceipts(e.vault, { trigger: "session_inject" });
    expect(receipts.length).toBe(2);
    const bares = receipts.map((r) => bare(r as unknown as Record<string, unknown>));
    expect(new Set(bares).size).toBe(1);
    const all = JSON.stringify(receipts);
    for (const absent of [MARKER, "Alpha", "Gamma", alpha!, gamma!]) {
      expect(all).not.toContain(absent);
    }
  });
});
