/**
 * Every surface that reads the dream work queue registers the operations
 * of the topics and of the board itself, and always in one order: that is
 * the order in which an executor is offered the operations. Each surface
 * runs in a process of its own, since inside the test runner some other
 * file has usually registered them already.
 */

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { envFor, makeFixture, type Fixture } from "../../../helpers/rules-output-fixture.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const ROOT = join(import.meta.dir, "../../../..");
const CLI = join(ROOT, "src", "cli", "main.ts");
const MCP = join(ROOT, "tests", "helpers", "mcp-route-child.ts");
const PRELOAD = join(ROOT, "tests", "helpers", "work-registry-preload.ts");

const TOPICS = [
  "topic-wording",
  "topic-route",
  "topic-new",
  "topic-same",
  "event-kind",
  "question-resolved",
  "milestone-done",
  "human-readable",
];
const BOARD = ["board-candidates", "board-same", "board-route"];
const ROLLUP = "rollup-summary";
const AGENT_CHECK = "agent-check";

let f: Fixture;
beforeAll(() => {
  f = makeFixture("o2b-surface-registrations-");
});
afterAll(() => {
  if (f !== undefined) rmSync(f.root, { recursive: true, force: true });
});

/** The operations a fresh process has registered when `script` ended, in order. */
function registered(script: string, args: ReadonlyArray<string>, input = ""): string[] {
  const out = join(f.root, "registry.json");
  rmSync(out, { force: true });
  const child = Bun.spawnSync([process.execPath, "--preload", PRELOAD, script, ...args], {
    cwd: dirname(f.vault),
    env: {
      ...envFor(f),
      PATH: process.env["PATH"] ?? "",
      TMPDIR: tmpdir(),
      O2B_REGISTRY_OUT: out,
    },
    stdin: new Blob([input]),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (!existsSync(out)) throw new Error(`the surface did not end: ${child.stderr.toString()}`);
  return JSON.parse(readFileSync(out, "utf8")) as string[];
}

/** The commands that load the board where they read the queue. */
const DOCTOR = [ROLLUP, ...TOPICS, ...BOARD];
/** The commands and the server of tools, which load the board with their file. */
const BOARD_FIRST = [...BOARD, ROLLUP, ...TOPICS];

const COMMANDS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ["brain doctor", DOCTOR],
  ["brain health", DOCTOR],
  ["brain status", DOCTOR],
  ["brain summary", DOCTOR],
  ["brain trigger scan", DOCTOR],
  ["dream status", BOARD_FIRST],
  ["dream queue", BOARD_FIRST],
  ["dream queue retry no-such-item", BOARD_FIRST],
  ["dream owner", BOARD_FIRST],
  ["dream run", BOARD_FIRST],
  ["brain dream", BOARD_FIRST],
  ["brain dream --dry-run", BOARD_FIRST],
  ["brain dream stage", BOARD_FIRST],
  ["brain maintenance run", BOARD_FIRST],
  ["mcp --tool-profile dream-executor", [...DOCTOR, AGENT_CHECK]],
];

const TOOLS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ["brain_dream", { dry_run: true }],
  ["brain_dream", {}],
  ["brain_dream_owner", {}],
  ["brain_doctor", {}],
  ["brain_health", {}],
  ["brain_brief", { view: "operator" }],
  ["brain_trigger", { operation: "scan" }],
  ["brain_maintenance", { operation: "run" }],
];

describe("the operations a surface registers, in their order", () => {
  test.each([...COMMANDS])("o2b %s", (command, expected) => {
    expect(registered(CLI, [...command.split(" "), "--vault", f.vault])).toEqual([...expected]);
  });

  test.each([...TOOLS])("%s %p", (name, args) => {
    const call = { vault: f.vault, configPath: f.configPath, name, args };
    expect(registered(MCP, [], JSON.stringify(call))).toEqual(BOARD_FIRST);
  });
});
