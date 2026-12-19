import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * A displaced item on every surface (design D2, D5, D7.4, D7.6; spec
 * `pulse-board` "Items raised under 2.2.0 keep their numbers",
 * "Items raised at the same time in one project converge by record
 * order", "The tool's read uses the page's order").
 *
 * Two collisions: two machines that claimed slot 1 of 2.2.0 and each
 * numbered an item 1, the owner answering the holder; and two machines
 * that raised the same token at once. The displaced item is shown by the
 * number it claimed with the mark "number is changing", never with a
 * device id: on the page, in the session block, in the tool's compact
 * board, in the command's listing and `show`, and in the prompt hook's
 * list of candidates; a renumbered one by its new token with the mark
 * "was <token>". A read by spellings lists its items in the page's order.
 */
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { PULSE_BLOCK_CHARS } from "../../../src/core/pulse/constants.ts";
import { PULSE_LANGUAGE_RULE } from "../../../src/core/pulse/language-rule.ts";
import { pulseRead, type PulseCaller } from "../../../src/core/pulse/handler.ts";
import { renderReplyLines } from "../../../src/core/pulse/reply.ts";
import { pulseSessionBlock } from "../../../src/core/pulse/session-block.ts";
import { readPulseIndex, readPulseSnapshot } from "../../../src/core/pulse/snapshot.ts";
import { renderPulsePage } from "../../../src/core/view/pulse-page.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { boardStore, type BoardStore } from "./fixtures/board-store.ts";
import {
  deliver,
  machines,
  o2bOn,
  raiseOn,
  writeOn as writeOnRaw,
  type Machine,
} from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { answerRec, at, itemRec, ref, slotRec } from "./fixtures/records.ts";
import { on } from "./fixtures/store-on.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import type { PulseWriteAnswer, PulseWriteInput } from "../../../src/core/pulse/handler.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

/** A write on `m` whose changes of an item carry the fixture's change text (design D15). */
const writeOn = (m: Machine, caller: PulseCaller, input: PulseWriteInput): PulseWriteAnswer =>
  writeOnRaw(m, caller, withChangeText(input));

const mkTemp = tempDirs();

const ALPHA = repoProject("alpha");
const agentIn = (project: PulseCaller["project"]): PulseCaller => ({
  project,
  agent: "agent-1",
  // A session of its own: its work lines are kept per session (design D11).
  session: "displaced-session",
  authority: "agent",
});

/** The line of `text` that holds `summary`. */
function lineOf(text: string, summary: string): string {
  const line = text.split("\n").find((l) => l.includes(summary));
  if (line === undefined) throw new Error(`no line for ${summary} in\n${text}`);
  return line;
}

/** The session block of the repository folder `name` on the store at `root`, unfenced. */
function blockOn(root: string, device: string, name: string): string {
  const workspaceDir = join(dirname(root), name);
  mkdirSync(join(workspaceDir, ".git"), { recursive: true });
  const fenced = on(root, device, () =>
    pulseSessionBlock({
      view: PULSE_VIEW_OPERATIONS,
      webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
      vault: null,
      workspaceDir,
    }),
  );
  return fenced.split("\n").slice(1, -1).join("\n");
}

describe("a 2.2.0 collision: the holder answered, the displaced item open", () => {
  let board: BoardStore;
  beforeEach(() => {
    board = boardStore("o2b-pulse-displaced-");
    const claimA = ref(at(0));
    const claimB = ref(at(1));
    const held = ref(at(2));
    // dev-a and dev-b each claimed slot 1 and numbered an item 1; dev-a's claim is first.
    board.put([
      slotRec({ ref: claimA, at: at(0), device: "dev-a" }),
      slotRec({ ref: claimB, at: at(1), device: "dev-b" }),
      itemRec({ ref: held, claim: claimA, n: 1, at: at(2), device: "dev-a", summary: "Held one" }),
      itemRec({
        ref: ref(at(3)),
        claim: claimB,
        n: 1,
        at: at(3),
        device: "dev-b",
        summary: "Lost one",
      }),
      answerRec({ item: held, text: "yes", at: at(4), device: "dev-a" }),
    ]);
    setSystemTime(new Date(at(10)));
  });
  afterEach(() => {
    setSystemTime();
    board.cleanup();
  });

  test("the page shows the claimed number with the mark, and no device id", () => {
    board.refresh(at(10));
    const page = renderPulsePage(readPulseSnapshot(board.handle)!);
    expect(lineOf(page, "Lost one")).toStartWith("=1 number is changing · open · question");
    expect(lineOf(page, "Held one")).toStartWith("=1 answered (waits for the agent)");
    expect(page).not.toMatch(/@|dev-[ab]/);
  });

  test("the session block shows the mark in the page's order, inside its budget, in English on every board", () => {
    const block = blockOn(board.root, "dev-a", "alpha");
    const lines = block.split("\n");
    // The line under the header is the one instruction on the language of
    // the board's texts (change pulse-writing-language).
    expect(lines[1]).toBe(PULSE_LANGUAGE_RULE);
    expect(lines.slice(2, 4)).toEqual([
      "=1 (number is changing) question blocked: Lost one",
      "=1 question blocked: Held one",
    ]);
    expect(block).not.toMatch(/@|dev-[ab]/);
    expect(block.length).toBeLessThanOrEqual(PULSE_BLOCK_CHARS);
    board.setting("pulse.language", "fr");
    // A language an earlier release stored changes nothing: the marks stay English.
    expect(blockOn(board.root, "dev-a", "alpha").split("\n")[2]).toBe(
      "=1 (number is changing) question blocked: Lost one",
    );
  });

  test("the tool's compact board marks the displaced item, and a read by spelling lists the items in the page's order", () => {
    const read = on(board.root, "dev-a", () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: agentIn(ALPHA), configPath: defaultConfigPath() },
        {},
      ),
    );
    expect(read).toMatchObject({
      status: "ok",
      groups: [
        {
          project: "alpha",
          items: [
            { token: "1", state: "open", displaced: true, was: null, summary: "Lost one" },
            { token: "1", state: "answered", displaced: false, was: null, summary: "Held one" },
          ],
        },
      ],
    });
    // The plain number names its holder alone until the other gets a number
    // (design D2, D5); the displaced form names the other.
    const byNumber = on(board.root, "dev-a", () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: agentIn(ALPHA), configPath: defaultConfigPath() },
        { tokens: ["1", "1@dev-b"] },
      ),
    );
    // Open items before answered ones, as the page and the session block list them.
    expect(byNumber).toMatchObject({
      status: "ok",
      items: [
        { token: "1", state: "open", displaced: true, summary: "Lost one" },
        { token: "1", state: "answered", displaced: false, summary: "Held one" },
      ],
    });
    expect(JSON.stringify(byNumber)).not.toContain("1@");
  });

  test("the command's listing and show carry the mark and the page's order", async () => {
    const parent = mkTemp("o2b-pulse-displaced-cli-");
    const m: Machine = { root: board.root, device: "dev-a" };
    const list = await o2bOn(m, ["list"], parent);
    expect(list.returncode).toBe(0);
    expect(lineOf(list.stdout, "Lost one")).toBe(
      "  =1 (number is changing) question open blocked: Lost one [agent-1]",
    );
    expect(list.stdout).not.toMatch(/@|dev-[ab]/);
    const show = await o2bOn(m, ["show", "1"], parent);
    expect(show.returncode).toBe(0);
    expect(show.stdout.indexOf("Lost one")).toBeLessThan(show.stdout.indexOf("Held one"));
    expect(show.stdout).not.toContain("1@");
  });

  test("the prompt hook names the holder by the plain number until the other gets a number, and the other by its displaced form", () => {
    board.refresh(at(10));
    const snapshot = readPulseSnapshot(board.handle)!;
    const lines = renderReplyLines(snapshot, readPulseIndex(board.handle), "alpha", [
      { spelling: "1", form: "reply" },
      { spelling: "1@dev-b", form: "reply" },
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('summary "Held one"');
    expect(lines[1]).toContain('summary "Lost one"');
    expect(lines.join("\n")).not.toMatch(/@|dev-[ab]/);
  });
});

describe("a token collision before and after its renumber", () => {
  const stores: TestStore[] = [];
  let clock = at(0);
  const tick = (): void => {
    clock += 60_000;
    setSystemTime(new Date(clock));
  };
  beforeEach(() => {
    clock = at(0);
    setSystemTime(new Date(clock));
  });
  afterEach(() => {
    setSystemTime();
    for (const s of stores.splice(0).toReversed()) s.cleanup();
  });

  test("the session block, the compact board, the listing and show carry number is changing, then was", async () => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    const caller = agentIn(ALPHA);
    expect(raiseOn(a, caller, "on a")).toBe("al1");
    tick();
    expect(raiseOn(b, caller, "on b")).toBe("al1");
    tick();
    deliver(a, b);
    deliver(b, a);
    const parent = mkTemp("o2b-pulse-token-cli-");

    expect(lineOf(blockOn(a.root, a.device, "alpha"), "on b")).toBe(
      "=al1 (number is changing) notice: on b",
    );
    const before = on(a.root, a.device, () =>
      pulseRead({ view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() }, {}),
    );
    expect(before).toMatchObject({
      groups: [
        {
          // Open notices are listed from the newest to the oldest (change pulse-notices).
          items: [
            { token: "al1", displaced: true, was: null, summary: "on b" },
            { token: "al1", displaced: false, was: null, summary: "on a" },
          ],
        },
      ],
    });
    expect(lineOf((await o2bOn(a, ["list"], parent)).stdout, "on b")).toBe(
      "  =al1 (number is changing) notice open: on b [agent-1]",
    );

    // A board write on b appends the renumber; delivered to a.
    expect(writeOn(b, caller, { lines: { now: "board work" } }).status).toBe("ok");
    tick();
    deliver(b, a);
    expect(lineOf(blockOn(a.root, a.device, "alpha"), "on b")).toBe("=al2 (was al1) notice: on b");
    const after = on(a.root, a.device, () =>
      pulseRead({ view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() }, {}),
    );
    expect(after).toMatchObject({
      groups: [
        {
          items: [
            { token: "al2", displaced: false, was: "al1" },
            { token: "al1", displaced: false, was: null },
          ],
        },
      ],
    });
    expect(lineOf((await o2bOn(a, ["list"], parent)).stdout, "on b")).toBe(
      "  =al2 (was al1) notice open: on b [agent-1]",
    );
    const shown = await o2bOn(a, ["show", "al2"], parent);
    expect(shown.stdout).toContain("  was al1");
    const full = on(a.root, a.device, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
        { tokens: ["al2"] },
      ),
    );
    expect(full).toMatchObject({ items: [{ token: "al2", was: "al1" }] });
  });
});
