/**
 * The queue views read from the operation registry who answers each item,
 * so every surface that shows the queue loads the topic and board
 * registrations itself. Each surface is loaded in a fresh process: inside
 * the test runner some other file has usually loaded the registrations
 * already, which would hide a surface that stopped loading them.
 */

import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { BOARD_CANDIDATES_OPERATION } from "../../../../src/core/board/board-item-spec.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const ROOT = join(import.meta.dir, "../../../..");
const OPERATIONS = join(ROOT, "src/core/dream/queue/operations.ts");
/** A topic operation `decide-operations.ts` registers. */
const TOPIC_OPERATION = "topic-route";

/** Whether loading `surface` alone registers the topic and the board operation. */
function registeredBy(surface: string): { topic: boolean; board: boolean } {
  const code = [
    `await import(${JSON.stringify(join(ROOT, surface))});`,
    `const ops = await import(${JSON.stringify(OPERATIONS)});`,
    `console.log(JSON.stringify({`,
    `  topic: ops.dreamWorkOperation(${JSON.stringify(TOPIC_OPERATION)}) !== undefined,`,
    `  board: ops.dreamWorkOperation(${JSON.stringify(BOARD_CANDIDATES_OPERATION)}) !== undefined,`,
    `}));`,
  ].join("\n");
  const child = Bun.spawnSync([process.execPath, "-e", code], {
    cwd: ROOT,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  if (child.exitCode !== 0) {
    throw new Error(`loading ${surface} failed: ${child.stderr.toString()}`);
  }
  const lines = child.stdout.toString().trim().split("\n");
  return JSON.parse(lines[lines.length - 1]!) as { topic: boolean; board: boolean };
}

describe("the queue surfaces load the operation registrations", () => {
  for (const surface of [
    "src/core/brain/doctor/dream-queue-check.ts",
    "src/cli/dream/status.ts",
    "src/cli/dream/queue.ts",
    "src/cli/dream/run.ts",
    "src/cli/dream/owner.ts",
    "src/cli/topic.ts",
    "src/cli/brain/verbs/dream.ts",
    "src/core/delivery/digest.ts",
    "src/core/upkeep/maintenance/lane-tasks.ts",
    "src/mcp/dream-executor.ts",
    "src/mcp/server.ts",
  ]) {
    test(`${surface} registers the topic and board operations`, () => {
      expect(registeredBy(surface)).toEqual({ topic: true, board: true });
    });
  }
});
