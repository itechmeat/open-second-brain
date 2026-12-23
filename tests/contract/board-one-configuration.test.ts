/**
 * One configuration decides every read and write of the board. A server is
 * started for one brain while the environment names another: whichever
 * surface asks for the board, the other brain lends nothing to an answer and
 * stays as it is to the byte. The board tool's `show` and `close` are held
 * in `tests/mcp/board-two-configurations.test.ts`. A server runs each call in
 * the scope of its configuration; the calls with no scope around them are held
 * in `tests/core/board/in-process-configuration.test.ts`.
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

/** Each call: the tool, its arguments, and whether its answer names an item of the board. */
const CALLS: ReadonlyArray<
  readonly [string, string, (own: BoardBrain) => Record<string, unknown>, boolean]
> = [
  ["show", "brain_board", () => ({ action: "show" }), true],
  ["why", "brain_board", (own) => ({ action: "why", id: own.items.card }), true],
  ["check", "brain_board", () => ({ action: "check", session: "s-1" }), false],
  ["export", "brain_board", () => ({ action: "export", format: "json" }), true],
  [
    "move",
    "brain_board",
    (own) => ({ action: "move", id: own.items.card, column: "doing" }),
    false,
  ],
  ["claim", "brain_board", (own) => ({ action: "claim", id: own.items.pledge }), false],
  [
    "note",
    "brain_board",
    (own) => ({ action: "note", id: own.items.card, progress: "half" }),
    false,
  ],
  [
    "close of an occurrence",
    "brain_board",
    (own) => ({
      action: "close",
      id: own.items.obligation,
      reason: "done",
      evidence: "it is done",
    }),
    false,
  ],
  [
    "capture",
    "brain_board",
    () => ({
      action: "capture",
      session: "s-1",
      items: [{ kind: "discovered", title: "Found thing", quote: "we found a thing" }],
    }),
    false,
  ],
  [
    "the checkpoint of a session",
    "brain_session_checkpoint",
    () => ({ session_id: "s-1", next_steps: ["Ship the beta"] }),
    false,
  ],
  ["the brief of today", "brain_brief", () => ({ view: "today" }), true],
  ["the morning brief", "brain_brief", () => ({ view: "morning" }), true],
  ["the weekly brief", "brain_brief", () => ({ view: "weekly" }), false],
  ["the digest", "brain_brief", () => ({ view: "digest" }), true],
  ["the doctor", "brain_doctor", () => ({}), false],
  ["the daily pass", "brain_dream", () => ({}), false],
];

for (const switched of [false, true]) {
  describe(`a brain ${switched ? "served from the store" : "that keeps its pages"}`, () => {
    test("every surface of the board keeps to the brain its server was started for", async () => {
      two = makeTwoBoards({ switched, day: dayFromToday(1) });
      const server = new MCPServer(
        { vault: two.own.vault, configPath: two.own.config },
        { reach: TRANSPORT_REACH.local },
      );
      for (const [name, tool, args, shows] of CALLS) {
        let said = "";
        // oxlint-disable-next-line no-await-in-loop -- one call at a time, each compared
        const changed = await changedIn(two, two.other, async () => {
          const board = tool === "brain_board" ? { workspace: two.env.parent } : {};
          said = JSON.stringify(await server.callTool(tool, { ...board, ...args(two.own) }));
        });
        expect([name, changed, said.includes(wordOf("other"))]).toEqual([name, [], false]);
        if (shows) expect([name, said.includes(wordOf("own"))]).toEqual([name, true]);
      }
    });
  });
}
