/**
 * What a freeze and a migration gate do to the board, for a brain that keeps
 * its pages and for one served from the store: every action that writes is
 * refused, or none, with nothing changed on disk by a refused one. The board
 * is still shown. The writers behind the actions are held one by one in
 * `tests/core/store/store-native-stop.test.ts`.
 */
import { testBoard } from "../../helpers/board-dream.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { afterEach, describe, expect, test } from "bun:test";

import { BOARD_ACTIONS, type BoardAction } from "../../../src/core/board/constants.ts";
import type { BoardActionRequest } from "../../../src/core/board/actions.ts";
import { withBoardPass } from "../../../src/core/board/dream-step.ts";
import { configuredBoardStore } from "../../../src/core/board/read.ts";
import { resetFreezeMarkerCache } from "../../../src/core/brain/freeze-marker.ts";
import { holdMigrationGate } from "../../../src/core/migration-gate.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { changedPaths, treeEntries } from "../../helpers/vault-digest.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { agentContext, DAY, dayFromToday, humanContext, ok, run } from "./fixtures/actions.ts";
import { shortCardId } from "../../../src/core/board/records.ts";
import { card, cardCreate, pledge, writeBoard, writeSource } from "./fixtures/projection.ts";

let env: StoreEnv;
afterEach(() => {
  env.cleanup();
  resetFreezeMarkerCache();
});

/** The actions that read and never write. */
const READS: ReadonlySet<BoardAction> = new Set(["show", "open", "why", "export", "check"]);

/** One request for every action that writes, each on an item of its own. */
function requests(): BoardActionRequest[] {
  const at = (title: string) => card(env.vault, title);
  const inbox = (title: string) =>
    card(env.vault, title, { column: "inbox", origin: "candidate", debtor: "user" });
  const claimed = at("Claimed card");
  ok(env.vault, { action: "claim", id: claimed }, agentContext());
  const closed = at("Closed card");
  ok(env.vault, { action: "close", id: closed });
  const undone = at("Moved card");
  ok(env.vault, { action: "move", id: undone, column: "doing" });
  const quiet = cardCreate("Asked card");
  writeBoard(env.vault, [quiet]);
  const asked = shortCardId(String(quiet.body["card"]));
  const proposal = { card: String(quiet.body["card"]), proposal: "quiet", seen: {} };
  writeBoard(env.vault, [{ kind: "card-proposal", body: proposal }], "queue");
  return [
    {
      action: "capture",
      session: "s-1",
      items: [{ kind: "discovered", title: "Found thing", quote: "we found a thing" }],
    },
    { action: "accept", id: inbox("Accepted candidate") },
    { action: "dismiss", id: inbox("Dismissed candidate") },
    { action: "move", id: at("Next card"), column: "doing" },
    { action: "close", id: at("Done card") },
    { action: "close", id: `pledge:${pledge(env.vault, "Send the draft", dayFromToday(5))}` },
    { action: "reopen", id: closed },
    { action: "defer", id: at("Later card"), until: dayFromToday(9) },
    { action: "edit", id: at("Edited card"), title: "Another title" },
    { action: "merge", id: at("Merged card"), into: at("Kept card") },
    { action: "claim", id: at("Free card") },
    { action: "release", id: claimed },
    { action: "note", id: at("Noted card"), progress: "half done" },
    { action: "ack", id: asked },
    { action: "undo", id: undone },
  ];
}

/** The files a call changed; a clock, a lock and what a read notes of the shards it saw are no content. */
function changedBy(call: () => unknown): string[] {
  const before = treeEntries(env.parent);
  call();
  return changedPaths(before, treeEntries(env.parent)).filter(
    (path) => !/clock|\.lock|seen-shards/u.test(path),
  );
}

/** The name of the error `call` ends with, or what it answered. */
function outcome(call: () => unknown): string {
  try {
    return JSON.stringify(call());
  } catch (err) {
    return (err as Error).name;
  }
}

/** `request` by the owner; the release by the agent whose claim it is. */
const act = (request: BoardActionRequest) =>
  run(env.vault, request, request.action === "release" ? agentContext() : humanContext());

/** A pass far enough ahead that the cards of the test have gone quiet and candidates expire. */
const later = new Date(Date.now() + 90 * DAY);
const pass = () =>
  withBoardPass(
    {} as never,
    { now: later, place: testPlace(env.configPath) } as never,
    env.vault,
    configuredBoardStore(OWN_STORE),
    true,
    testBoard(env.configPath),
  );

function brain(switched: boolean): void {
  env = makeStoreEnv("o2b-board-stops-", { legacyTree: !switched });
  if (switched) switchDevice(env.storeRoot);
  writeSource(env.vault);
}

/** The freeze of the command: its marker lies where the form of the brain keeps it. */
async function freeze(): Promise<void> {
  const said = await runCli(["brain", "freeze", "--reason", "a check"], {
    env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath },
  });
  expect(said.returncode).toBe(0);
  resetFreezeMarkerCache();
}

const STOPS = {
  freeze,
  gate: async () => holdMigrationGate(env.vault, "migrate-1"),
};

describe("what stops a board write", () => {
  test("the requests name every action that writes", () => {
    brain(false);
    expect(new Set(requests().map((request) => request.action))).toEqual(
      new Set(BOARD_ACTIONS.filter((action) => !READS.has(action))),
    );
  });

  for (const [form, switched, stop, refusal] of [
    ["a brain that keeps its pages", false, "freeze", "VaultFrozenError"],
    ["a brain that keeps its pages", false, "gate", "MigrationInProgressError"],
    ["a brain served from the store", true, "freeze", "VaultFrozenError"],
  ] as const) {
    test(`${form}: a ${stop} refuses every action that writes and the board's part of a pass`, async () => {
      brain(switched);
      const wanted = requests();
      await STOPS[stop]();
      for (const request of wanted) {
        let answer = "";
        const changed = changedBy(() => {
          answer = outcome(() => act(request));
        });
        if (switched && request.action === "capture") {
          // The door of the store refuses there, and a capture answers for each item.
          expect(answer).toContain('"result":"refused"');
          expect(answer).toContain("this vault was frozen");
          answer = refusal;
        }
        expect([request.action, answer, changed]).toEqual([request.action, refusal, []]);
      }
      let answer = "";
      expect(changedBy(() => (answer = outcome(pass)))).toEqual([]);
      // The door of the store refuses each write there, and the step goes on to the next.
      if (switched) expect(answer).toContain("board-step-failed");
      else expect(answer).toBe(refusal);
      expect(ok(env.vault, { action: "show" }).text).toContain("Next card");
    });
  }

  test("a brain served from the store: a gate its migration left refuses no action and no pass", async () => {
    brain(true);
    const wanted = requests();
    await STOPS.gate();
    for (const request of wanted) {
      const answer = act(request);
      expect([request.action, answer.refusal]).toEqual([request.action, null]);
    }
    expect(pass()).toHaveProperty("board");
  });
});
