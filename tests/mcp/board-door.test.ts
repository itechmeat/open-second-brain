/**
 * Task board MCP route characterization (task-board-door, task 1.1 and
 * 4.1): every `brain_board` action against a fixture vault through
 * `mcpHarness`, and the tool below local reach, with its output asserted
 * inline.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { BOARD_ACTIONS } from "../../src/core/board/constants.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness, type McpHarness } from "../helpers/in-process-mcp.ts";
import { makeTestStore, type TestStore } from "../helpers/test-store.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { runCli } from "../helpers/run-cli.ts";
import { card } from "../core/board/fixtures/projection.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
const mkTemp = tempDirs();

const day = (days: number): string =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

interface Fixture {
  readonly store: TestStore;
  readonly harness: McpHarness;
  readonly savedConfig: string | undefined;
  cleanup(): void;
}

function setup(prefix: string, reach?: "local" | "remote"): Fixture {
  const store = makeTestStore(`o2b-board-mcp-door-${prefix}-`);
  const savedConfig = process.env["OPEN_SECOND_BRAIN_CONFIG"];
  const harness = mcpHarness(mkTemp, {
    brain: false,
    config: "agent_name: agent-a\n",
    ...(reach !== undefined ? { runtime: { reach } } : {}),
  });
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = harness.configPath;
  return {
    store,
    harness,
    savedConfig,
    cleanup: () => {
      if (savedConfig === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
      else process.env["OPEN_SECOND_BRAIN_CONFIG"] = savedConfig;
      store.cleanup();
    },
  };
}

async function cli(fixture: Fixture, args: string[]): Promise<void> {
  const result = await runCli(["brain", "board", ...args], {
    cwd: fixture.harness.root,
    env: { OPEN_SECOND_BRAIN_CONFIG: fixture.harness.configPath },
  });
  expect(result.returncode).toBe(0);
}

describe("every brain_board action", () => {
  const ACTIONS = [
    "show",
    "open",
    "why",
    "export",
    "check",
    "capture",
    "accept",
    "dismiss",
    "move",
    "close",
    "reopen",
    "defer",
    "edit",
    "merge",
    "claim",
    "release",
    "note",
    "ack",
    "undo",
  ] as const;

  test("the table names exactly the nineteen actions of the tool", () => {
    expect(ACTIONS).toHaveLength(19);
    expect([...ACTIONS].toSorted()).toEqual([...BOARD_ACTIONS].toSorted());
  });

  for (const action of ACTIONS) {
    test(`${action} answers at local reach`, async () => {
      const f = setup(action);
      try {
        let id = "";
        let keep = "";
        let args: Record<string, unknown> = { action };
        let expected = "";
        if (action === "show" || action === "open") {
          id = card(f.harness.vault, "Pay the rent");
          args = { action, board: "common", ...(action === "open" ? { surface: "text" } : {}) };
          expected = action === "open" ? "text-only" : id;
        } else if (
          action === "why" ||
          action === "export" ||
          action === "check" ||
          action === "capture"
        ) {
          id = card(f.harness.vault, "Pay the rent");
          args =
            action === "why"
              ? { action, id }
              : action === "export"
                ? { action, board: "common", format: "csv" }
                : action === "check"
                  ? { action, session: "s-1" }
                  : {
                      action,
                      session: "s-1",
                      items: [{ kind: "next-step", title: "Buy stamps", quote: "buy the stamps" }],
                    };
          expected = action === "capture" ? "created" : id;
        } else if (action === "accept") {
          id = card(f.harness.vault, "Renew the policy", { column: "inbox", origin: "candidate" });
          args = { action, id, relay: "accept the policy card" };
          expected = id;
        } else if (action === "dismiss") {
          id = card(f.harness.vault, "Pay the rent");
          args = { action, id, relay: "dismiss the rent card" };
          expected = id;
        } else if (action === "reopen") {
          id = card(f.harness.vault, "Pay the rent");
          await cli(f, ["close", id, "--reason", "done", "--json"]);
          args = { action, id, relay: "reopen the rent card" };
          expected = id;
        } else if (action === "merge") {
          id = card(f.harness.vault, "Pay the rent");
          keep = card(f.harness.vault, "Pay the rent once");
          args = { action, id, into: keep, relay: "merge the duplicate card" };
          expected = keep;
        } else if (action === "undo") {
          id = card(f.harness.vault, "Pay the rent");
          const moved = await f.harness.call("brain_board", {
            action: "move",
            id,
            column: "doing",
          });
          expect(moved.isError).toBe(false);
          args = { action, id };
          expected = id;
        } else if (action === "defer") {
          id = card(f.harness.vault, "Pay the rent");
          args = { action, id, until: day(3), relay: "defer the rent card" };
          expected = id;
        } else if (action === "edit") {
          id = card(f.harness.vault, "Pay the rent");
          args = { action, id, title: "Pay the bills", relay: "rename the rent card" };
          expected = id;
        } else if (action === "move") {
          id = card(f.harness.vault, "Pay the rent");
          args = { action, id, column: "doing" };
          expected = id;
        } else if (action === "close") {
          id = card(f.harness.vault, "Pay the rent");
          args = { action, id, reason: "cancelled", relay: "cancel the rent card" };
          expected = id;
        } else if (action === "note") {
          id = card(f.harness.vault, "Pay the rent");
          args = { action, id, progress: "called the bank" };
          expected = id;
        } else {
          id = card(f.harness.vault, "Pay the rent");
          args = { action, id };
          expected = id;
        }
        const outcome = await f.harness.call("brain_board", args);
        expect({ action, isError: outcome.isError }).toEqual({ action, isError: false });
        expect(JSON.stringify(outcome.structured ?? outcome.text).toLowerCase()).toContain(
          expected.toLowerCase(),
        );
      } finally {
        f.cleanup();
      }
    });
  }

  test("below local reach the tool answers the fixed line", async () => {
    const f = setup("remote", "remote");
    try {
      card(f.harness.vault, "Hidden task");
      for (const action of ["show", "capture", "close"] as const) {
        // oxlint-disable-next-line no-await-in-loop -- in-process runs hold the process streams, so they run in turn
        const outcome = await f.harness.call("brain_board", {
          action,
          ...(action === "capture"
            ? { items: [{ kind: "next-step", title: "Task", quote: "task" }] }
            : action === "close"
              ? { id: "c-00000000", reason: "done" }
              : {}),
        });
        expect({ action, isError: outcome.isError, text: outcome.text }).toEqual({
          action,
          isError: true,
          text: "brain_board: the board is served at local reach only",
        });
      }
    } finally {
      f.cleanup();
    }
  });
});
