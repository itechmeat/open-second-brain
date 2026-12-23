/**
 * The board called in process, with no scope of a configuration around it,
 * while the environment names another brain. A server runs each call in the
 * scope of its configuration, which decides also for a function that was
 * handed none; here only the configuration handed on keeps a read or a write
 * out of the other brain. The due triggers are held in `triggers.test.ts`,
 * the calls through a server in `tests/contract/board-one-configuration.test.ts`.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { recordLineageObservation } from "../../../src/core/audit/lineage/ledger.ts";
import { buildTodayDashboard } from "../../../src/core/brain/temporal/today-dashboard.ts";
import { listObligations } from "../../../src/core/commitments/obligations.ts";
import { listPledges } from "../../../src/core/commitments/pledges.ts";
import { operationConfigPath } from "../../../src/core/paths/index.ts";
import { boardStoreWith } from "../../../src/core/maintenance/board-store.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { dayFromToday, humanContext, ok } from "./fixtures/actions.ts";
import {
  changedIn,
  makeTwoBoards,
  wordOf,
  type BoardBrain,
  type TwoBoards,
} from "./fixtures/two-boards.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

let two: TwoBoards;
afterEach(() => two.env.cleanup());

/** The answer of `request` on the board of `own`, asked in process. */
const act = (own: BoardBrain, request: Parameters<typeof ok>[1]): unknown =>
  ok(own.vault, request, humanContext({ source: boardStoreWith(own.config, BOARD_FOLD) })).answer;

const configured = (own: BoardBrain) => ({ now: new Date(), configPath: own.config });

/** Each call in process on the first brain: its name, the call, and what its answer holds. */
const IN_PROCESS: ReadonlyArray<readonly [string, (own: BoardBrain) => unknown, string]> = [
  ["show", (own) => act(own, { action: "show" }), `Pledge ${wordOf("own")}`],
  ["the owed slice", (own) => act(own, { action: "show", slice: "owed" }), "owed"],
  ["export", (own) => act(own, { action: "export", format: "json" }), `Pledge ${wordOf("own")}`],
  [
    "why of a pledge",
    (own) => act(own, { action: "why", id: `pledge:pledge-${wordOf("own")}` }),
    `Pledge ${wordOf("own")}`,
  ],
  [
    "why of an occurrence",
    (own) => act(own, { action: "why", id: own.items.obligation }),
    "Water the garden",
  ],
  [
    "check",
    (own) => act(own, { action: "check", session: "s-2" }),
    `"root":"root-${wordOf("own")}"`,
  ],
  [
    "the brief of today",
    (own) =>
      buildTodayDashboard(own.vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        board: boardStoreWith(own.config, BOARD_FOLD),
        ...configured(own),
      }).pledges,
    `Pledge ${wordOf("own")}`,
  ],
  [
    "close of a pledge",
    (own) => {
      act(own, { action: "close", id: own.items.pledge, reason: "done" });
      return listPledges(own.vault, { ...configured(own), includeFulfilled: true }).filter(
        (pledge) => pledge.fulfilled !== null,
      );
    },
    "Send the draft",
  ],
  [
    "close of an occurrence",
    (own) => {
      act(own, { action: "close", id: own.items.obligation, reason: "done" });
      return listObligations(own.vault, configured(own)).filter((o) => o.lastDone !== null);
    },
    "Water the garden",
  ],
];

for (const switched of [false, true]) {
  describe(`in process, a brain ${switched ? "served from the store" : "that keeps its pages"}`, () => {
    for (const [name, call, holds] of IN_PROCESS) {
      test(`${name} keeps to the configuration it was handed`, async () => {
        two = makeTwoBoards({ switched, day: dayFromToday(1) });
        for (const [brain, word] of [
          [two.own, wordOf("own")],
          [two.other, wordOf("other")],
        ] as const) {
          two.name(brain);
          recordLineageObservation(brain.vault, {
            sessionId: "s-2",
            at: new Date().toISOString(),
            event: "SessionStart",
            lineage: { rootId: `root-${word}`, parentId: "s-1", depth: 1, source: "payload" },
          });
        }
        // The environment names the other brain, and no scope covers for a missing path.
        expect(operationConfigPath()).toBeUndefined();
        let said = "";
        const changed = await changedIn(two, two.other, () => {
          said = JSON.stringify(call(two.own));
        });
        expect(changed).toEqual([]);
        expect(said).not.toContain(wordOf("other"));
        expect(said).toContain(holds);
      });
    }
  });
}

test("a list asked with no configuration follows the one the process names", () => {
  two = makeTwoBoards({ switched: true, day: dayFromToday(1) });
  const titles = (configPath?: string): string =>
    JSON.stringify(
      listPledges(two.own.vault, {
        now: new Date(),
        ...(configPath === undefined ? {} : { configPath }),
      }),
    );
  expect(titles()).toContain(wordOf("other"));
  expect(titles(two.own.config)).toContain(wordOf("own"));
});
