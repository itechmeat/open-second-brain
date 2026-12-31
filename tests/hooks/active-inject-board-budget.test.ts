/**
 * The board's ready titles inside the hook's budgets (task-board WP11
 * 11.1; closing review part 3 finding 1; STOP of WP11). The heads, the
 * pinned context and the board share half of what the injection budget
 * leaves; the board comes third and takes only what the other two leave,
 * so they never change for it. The memory budget and the memory room the
 * hook computes after the three blocks are smaller by the board block, so
 * the payload stays within the host's room. The hook runs in a child
 * process over one store environment (`fixtures/board-hook.ts`).
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import {
  activeSettings,
  boardBlockOf,
  linkToVault,
  readyCards,
  runBoardHook,
  seedTopics,
  writeActive,
} from "./fixtures/board-hook.ts";
import { writePinnedContext } from "../../src/core/delivery/pinned-project.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { storeSetting } from "../helpers/pinned-note.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { gitSandbox, type GitSandbox } from "../core/brain/git/fixtures/layouts.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { SOURCE_ACTIVE_BODY } from "../../hooks/lib/active-context.ts";
import { HOST_CONTEXT_CEILING_CHARS } from "../../hooks/lib/host-context-ceiling.ts";
import { untrustedBindingFramingHeader } from "../../src/core/brain/policy/untrusted-source.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | undefined;
let sandbox: GitSandbox | undefined;
afterEach(() => {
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

/** The fenced block of `origin` in `context`, heading excluded; "" when absent. */
function fenced(context: string, origin: string): string {
  const open = `<untrusted_source origin="${origin}">`;
  const start = context.indexOf(open);
  if (start < 0) return "";
  const end = context.indexOf("</untrusted_source>", start);
  return context.slice(start, end + "</untrusted_source>".length);
}

/** An active body of `n` characters. */
const body = (n: number): string => "a".repeat(n);

/** The payload's characters other than the board block's. */
const memory = (context: string): number => context.length - boardBlockOf(context).length;

/** Three titles long enough that the block is a few hundred characters. */
const LONG_TITLES = [
  "Migrate the importer to the streaming reader and keep the old one behind the switch",
  "Write the release notes for the importer and the settings that moved with it",
  "Check the export of the board against the store written by the previous release",
];

describe("the board block inside the agent context's share (11.1)", () => {
  test("topic heads and pinned context filling their share leave no room: no block, and the payload is byte-identical to the run without cards", async () => {
    const { e, sb, spawns } = setup("o2b-hook-board-full-");
    const app = sb.repo("app");
    linkToVault(e, app);
    // A pinned note lives on the store, where the setting is a record too.
    switchDevice(e.storeRoot);
    storeSetting(e.storeRoot, "brain.active.inject_budget_chars", 2000);
    seedTopics(e, 30, "project:app");
    writePinnedContext({ vault: e.vault, workspaceDir: app }, "word ".repeat(400));
    const without = await runBoardHook(e, app, { spawns });
    // The heads and the pinned context are there and fill their share of 1000.
    const heads = fenced(without.context, "topic-heads");
    const pinned = fenced(without.context, "pinned-context");
    expect(heads).not.toBe("");
    expect(pinned).not.toBe("");
    // Long cards: the room the board lane has left is only the room its
    // lane gives after the pulse block's turn reminder on the empty pulse
    // board (change pulse-notices, D11), so a block of long titles does not
    // fit and the payload stays byte-identical.
    for (const title of LONG_TITLES) readyCards(e, "app", 1, title);
    const withCards = await runBoardHook(e, app, { spawns });
    expect(boardBlockOf(withCards.context)).toBe("");
    expect(withCards.context).toBe(without.context);
  });

  test("with room for the block, the memory budget is smaller by the block's length", async () => {
    const { e, sb, spawns } = setup("o2b-hook-board-memory-budget-");
    const app = sb.repo("app");
    // A project with no ready cards: the same hook, no board block.
    const other = sb.repo("other");
    activeSettings(e, ["inject_budget_chars: 2000"]);
    for (const title of LONG_TITLES) readyCards(e, "app", 1, title);
    writeActive(e, "Short body.");
    const first = await runBoardHook(e, app, { spawns });
    const block = boardBlockOf(first.context);
    expect(block).not.toBe("");
    // The pulse block's turn reminder on an empty pulse board (change
    // pulse-notices, D11) is charged in the same budget.
    const pulse = fenced(first.context, "pulse-board");
    // The active body fits its budget whole when its framed length is at most the budget.
    const overhead = untrustedBindingFramingHeader(SOURCE_ACTIVE_BODY).length + 1;
    const fits = 2000 - overhead - block.length - pulse.length;
    writeActive(e, body(fits + 1));
    const noBlock = await runBoardHook(e, other, { spawns });
    expect(boardBlockOf(noBlock.context)).toBe("");
    expect(noBlock.context).toContain(body(fits + 1));
    const cut = await runBoardHook(e, app, { spawns });
    expect(boardBlockOf(cut.context)).toBe(block);
    expect(cut.context).not.toContain(body(fits + 1));
    expect(cut.context).toContain("Injection truncated to budget");
    writeActive(e, body(fits));
    const whole = await runBoardHook(e, app, { spawns });
    expect(boardBlockOf(whole.context)).toBe(block);
    expect(whole.context).toContain(body(fits));
    expect(whole.context).not.toContain("Injection truncated to budget");
  });

  test("with room for the block, the memory room is smaller by it: the payload stays within the host's ceiling", async () => {
    const { e, sb, spawns } = setup("o2b-hook-board-memory-room-");
    const app = sb.repo("app");
    const other = sb.repo("other");
    // A budget past the host's ceiling: the room binds, not the budget.
    activeSettings(e, ["inject_budget_chars: 20000"]);
    for (const title of LONG_TITLES) readyCards(e, "app", 1, title);
    const sections = Array.from({ length: 600 }, (_, i) => `## Rule ${i}\n\n- keep ${i}\n`);
    writeActive(e, sections.join("\n"));
    const noBlock = await runBoardHook(e, other, { spawns });
    const withBlock = await runBoardHook(e, app, { spawns });
    const block = boardBlockOf(withBlock.context);
    expect(block.length).toBeGreaterThan(200);
    expect(boardBlockOf(noBlock.context)).toBe("");
    // Without the block the memory fills the room to within one section of
    // the ceiling and what the closing line keeps for its widest form.
    expect(noBlock.context.length).toBeGreaterThan(HOST_CONTEXT_CEILING_CHARS - 370);
    expect(noBlock.context.length).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
    expect(withBlock.context.length).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
    // The memory gave up at least the block's length, less one section.
    expect(memory(withBlock.context)).toBeLessThanOrEqual(
      memory(noBlock.context) - block.length + 30,
    );
  });
});
