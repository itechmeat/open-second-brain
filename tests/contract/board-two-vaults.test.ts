/**
 * Two brains served by one process, as the shared server serves them: what
 * is asked of one shows nothing of the other and changes no byte of it, with
 * the calls of the two in turn and with both waiting at once.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";

import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { dayFromToday } from "../core/board/fixtures/actions.ts";
import {
  changedIn,
  makeTwoBoards,
  wordOf,
  type BoardBrain,
  type TwoBoards,
} from "../core/board/fixtures/two-boards.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let two: TwoBoards;
afterEach(() => two.env.cleanup());

/** A server of `brain` that answers board calls as text. */
function boardOf(brain: BoardBrain): (args: Record<string, unknown>) => Promise<string> {
  const server = new MCPServer(
    { vault: brain.vault, configPath: brain.config },
    { reach: TRANSPORT_REACH.local },
  );
  return async (args) =>
    JSON.stringify(await server.callTool("brain_board", { workspace: two.env.parent, ...args }));
}

for (const switched of [false, true]) {
  describe(`two brains ${switched ? "served from the store" : "that keep their pages"}`, () => {
    test("writes in turn land in the brain asked, and reads made at once show their own", async () => {
      two = makeTwoBoards({ switched, day: dayFromToday(1) });
      const brains = [two.own, two.other] as const;
      const boards = brains.map(boardOf);
      for (const args of [
        (brain: BoardBrain) => ({ action: "move", id: brain.items.card, column: "doing" }),
        (brain: BoardBrain) => ({
          action: "close",
          id: brain.items.pledge,
          reason: "done",
          evidence: "it was sent",
        }),
        (brain: BoardBrain) => ({
          action: "close",
          id: brain.items.milestone,
          reason: "done",
          evidence: "it is done",
        }),
      ]) {
        for (const [i, brain] of brains.entries()) {
          let said = "";
          // oxlint-disable-next-line no-await-in-loop -- one write at a time, each compared
          const elsewhere = await changedIn(two, brains[1 - i]!, async () => {
            said = await boards[i]!(args(brain));
          });
          expect(elsewhere).toEqual([]);
          expect(said).toContain('\\"result\\": \\"changed\\"');
        }
      }
      const shown = await Promise.all(
        [0, 1, 0, 1].map((i) => boards[i]!({ action: "show" }).then((text) => [i, text] as const)),
      );
      for (const [i, text] of shown) {
        expect([i, text.includes(wordOf("own")), text.includes(wordOf("other"))]).toEqual([
          i,
          i === 0,
          i === 1,
        ]);
      }
    });
  });
}
