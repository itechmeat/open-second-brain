/**
 * The intake's grouping of one answer and what it reports after the write
 * (task-board; the lead's rulings 2, 3 and 12 on the code review of WP10;
 * design D7.1).
 *
 *  - Ruling 2: a later candidate follows a lead only when it overlaps that
 *    lead itself, so the grouping is not transitive; a candidate placed on
 *    a card whose title is not its own says so in its `placed` entry
 *    (`titleDiffers: true`), so no title is dropped without that mark.
 *  - Ruling 3: a record the batch wrote that the fold after the write does
 *    not hold is reported not applied, never `created` with an identity no
 *    card has.
 *
 * Each test has one store environment; transcripts are written into its
 * temp folder and read back through the session adapters.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { OWN_STORE } from "../../helpers/own-store.ts";
import * as actionWrites from "../../../src/core/board/action-writes.ts";
import { intakeCandidates, type IntakeContext } from "../../../src/core/board/intake.ts";
import { configuredBoardStore, readBoardFold } from "../../../src/core/board/read.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import {
  item,
  quote,
  sessionSource,
  transcriptPath,
  writeClaudeTranscript,
} from "./fixtures/intake.ts";
import { writeSource } from "./fixtures/projection.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const restores: Array<() => void> = [];
let env: StoreEnv | undefined;
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  env?.cleanup();
  env = undefined;
});

const queue: IntakeContext = {
  source: OWN_STORE,
  channel: "queue",
  agent: "dream-agent",
  readable: () => true,
  boardHost: BOARD_HOST,
};

function setup(prefix: string): StoreEnv {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  return env;
}

const TURN = "fix the login bug, then rename the button, and deploy Friday";

async function oneTurn(e: StoreEnv) {
  const path = writeClaudeTranscript(transcriptPath(e.parent, "s-1"), "s-1", [
    { role: "user", text: TURN },
  ]);
  return sessionSource(path, "s-1", "root-1");
}

/** Every card: its title and its quotes. */
function cards(e: StoreEnv) {
  const read = readBoardFold(e.vault, { source: OWN_STORE });
  if ("refused" in read) throw new Error("refused");
  return [...read.fold.cards.values()].map((c) => [
    c.title,
    c.evidence.map((ev) => ev.entry.quote),
  ]);
}

describe("ruling 2: the grouping of one answer is not transitive", () => {
  test("the review's three candidates: A and B one card, C (which overlaps B, not A) a card of its own; the titles that differ are marked", async () => {
    const e = setup("o2b-intake-grouping-chain-");
    const src = await oneTurn(e);
    const answer = intakeCandidates(
      e.vault,
      src,
      [
        item("Fix the login bug", [quote("fix the login bug, then rename", 0, "user", "request")]),
        item("Rename the button", [quote("rename the button, and deploy", 0, "user", "request")]),
        item("Deploy Friday", [quote("deploy Friday", 0, "user", "request")]),
      ],
      queue,
    );
    expect(answer.refused).toBeNull();
    expect(answer.placed.map((p) => [p.item.title, p.how, p.titleDiffers ?? false])).toEqual([
      ["Fix the login bug", "created", false],
      ["Rename the button", "joined", true],
      ["Deploy Friday", "created", false],
    ]);
    expect(answer.placed[1]!.identity).toBe(answer.placed[0]!.identity);
    expect(answer.placed[2]!.identity).not.toBe(answer.placed[0]!.identity);
    expect(cards(e).toSorted()).toEqual(
      [
        ["Fix the login bug", ["fix the login bug, then rename", "rename the button, and deploy"]],
        ["Deploy Friday", ["deploy Friday"]],
      ].toSorted(),
    );
  });

  test("a candidate joined to an earlier card of another title is marked; one of its own title is not", async () => {
    const e = setup("o2b-intake-grouping-mark-");
    const src = await oneTurn(e);
    intakeCandidates(
      e.vault,
      src,
      [item("Fix the login bug", [quote("fix the login bug", 0, "user", "request")])],
      queue,
    );
    const answer = intakeCandidates(
      e.vault,
      src,
      [
        item("Repair the login", [quote("the login bug, then", 0, "user", "request")]),
        item("fix the login bug", [quote("fix the login bug, then", 0, "user", "request")], {
          retry: "r-2",
        }),
      ],
      queue,
    );
    expect(answer.placed.map((p) => [p.how, p.titleDiffers ?? false])).toEqual([
      ["joined", true],
      ["joined", false],
    ]);
  });
});

describe("ruling 3: a written record the fold after the write does not hold", () => {
  test("is reported not applied, never created with an identity no card has", async () => {
    const e = setup("o2b-intake-grouping-missing-");
    const src = await oneTurn(e);
    const store = configuredBoardStore(OWN_STORE)!;
    const original = actionWrites.readLocal;
    // Every read after the first sees the board as it was before the write.
    const before = original(store, BOARD_TOPICS.foldTopics);
    let calls = 0;
    const spy = spyOn(actionWrites, "readLocal").mockImplementation((...args) => {
      calls += 1;
      return calls === 1 ? original(...args) : before;
    });
    restores.push(() => spy.mockRestore());
    const answer = intakeCandidates(
      e.vault,
      src,
      [item("Fix the login bug", [quote("fix the login bug", 0, "user", "request")])],
      queue,
    );
    expect(answer.written).toEqual([]);
    expect(answer.placed).toEqual([]);
    // Refuted on the committed tree: it was already reported not applied, as the capture does.
    expect(answer.skipped.map((s) => [s.item.title, s.reason])).toEqual([
      ["Fix the login bug", "not-applied"],
    ]);
  });

  test("a create the fold took as an alias of an earlier card answers that card, never the alias's own identity", async () => {
    const e = setup("o2b-intake-grouping-alias-");
    const src = await oneTurn(e);
    const store = configuredBoardStore(OWN_STORE)!;
    const original = actionWrites.readLocal;
    const empty = original(store, BOARD_TOPICS.foldTopics);
    const items = [
      item("Fix the login bug", [quote("fix the login bug", 0, "user", "request")], {
        retry: "r-1",
      }),
    ];
    const first = intakeCandidates(e.vault, src, items, queue);
    // The second run reads the board as it was before the first wrote.
    let calls = 0;
    const spy = spyOn(actionWrites, "readLocal").mockImplementation((...args) => {
      calls += 1;
      return calls === 1 ? empty : original(...args);
    });
    restores.push(() => spy.mockRestore());
    const second = intakeCandidates(e.vault, src, items, queue);
    expect(cards(e).length).toBe(1);
    expect(second.placed.map((p) => [p.identity, p.state])).toEqual([
      [first.placed[0]!.identity, "inbox"],
    ]);
    expect(second.written).toEqual(first.written);
  });
});
