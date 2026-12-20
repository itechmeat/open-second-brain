/**
 * `o2b tool-call brain_pulse` writes the board for the shell's project
 * (change stale-session-after-update, design D7.3; spec `pulse-owner-asks`
 * "The shell bridge writes the board for the shell's project"): the bridge
 * calls the tool with the shell's working folder as the caller's folder and
 * the session the environment names, so a session whose own server refuses
 * writes can still raise what it needs from the owner. Every other tool of
 * the bridge keeps its behaviour: no working folder.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { PULSE_STREAM } from "../../src/core/pulse/constants.ts";
import { SESSION_ENV } from "../../src/core/delivery/agent-context/session-identity.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { runsPulseToolWrite } from "../../hooks/lib/detect.ts";
import { shellWord } from "../../src/core/shell-quote.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { runCli } from "../helpers/run-cli.ts";
import { LINES_SPOKEN_TEXT, SPOKEN_TEXT } from "../core/pulse/fixtures/change-text.ts";

let env: StoreEnv;
let alpha: string;
beforeEach(() => {
  env = makeStoreEnv("o2b-tool-call-pulse-", { legacyTree: false });
  alpha = join(env.parent, "work", "alpha");
  mkdirSync(join(alpha, ".git"), { recursive: true });
});
afterEach(() => env.cleanup());

const CHANGE = "A question for the owner was raised.";

const raiseArgs = (summary: string): string[] => [
  "tool-call",
  "brain_pulse",
  "--tool-arg",
  "op=write",
  "--tool-arg",
  `changes=${JSON.stringify([
    {
      action: "raise",
      kind: "question",
      summary,
      waiting: "blocked",
      change_text: CHANGE,
      spoken_text: SPOKEN_TEXT,
    },
  ])}`,
];

/** The command line a subagent types for `args`, each word quoted as a POSIX shell reads it. */
const commandLine = (args: ReadonlyArray<string>): string =>
  ["o2b", ...args].map(shellWord).join(" ");

type Answer = Record<string, unknown>;

/** The tool's answer the bridge prints. */
function answerOf(stdout: string): Answer {
  const printed = JSON.parse(stdout) as Answer;
  return (printed["structuredContent"] ?? printed) as Answer;
}

const records = () => readStreamRecords(env.storeRoot, "shared", { stream: PULSE_STREAM }).records;

/** The bridge run from `cwd`, with the session the environment names (none for `null`). */
function bridge(args: ReadonlyArray<string>, cwd: string, session: string | null = null) {
  return runCli(args, {
    cwd,
    env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath, [SESSION_ENV]: session ?? "" },
  });
}

describe("o2b tool-call brain_pulse", () => {
  test("a raise from a project folder is recorded in that project under the agent's authority", async () => {
    const run = await bridge(raiseArgs("Which schema should I keep?"), alpha);
    expect(run.stderr).toBe("");
    expect(run.returncode).toBe(0);
    const answer = answerOf(run.stdout);
    expect(answer).toMatchObject({
      status: "ok",
      group: "alpha",
      results: [{ index: 0, action: "raise", token: "al1", outcome: "recorded" }],
    });
    expect(run.stdout).toContain("al1");
    expect(records().map((r) => [r.kind, r.body["authority"]])).toEqual([
      ["pulse-project", "agent"],
      ["pulse-raise", "agent"],
    ]);
  });

  test("work lines without a session are refused naming session, and the item is accepted", async () => {
    const withLines = [
      ...raiseArgs("Merge the branch now?"),
      "--tool-arg",
      `lines=${JSON.stringify({ now: "Writing the tests" })}`,
    ];
    const refused = await bridge(withLines, alpha);
    expect(refused.returncode).toBe(0);
    expect(answerOf(refused.stdout)).toMatchObject({
      status: "refused",
      refusals: [{ field: "session" }],
    });
    expect(records()).toEqual([]);
    // The same item without the lines is accepted.
    const accepted = await bridge(raiseArgs("Merge the branch now?"), alpha);
    expect(answerOf(accepted.stdout)).toMatchObject({
      status: "ok",
      results: [{ action: "raise", token: "al1", outcome: "recorded" }],
    });
  });

  test("with the session the environment names, the work lines are kept too, with their sentence", async () => {
    // A write that changes the lines carries their sentence (change pulse-spoken-text).
    const refused = await bridge(
      [...raiseArgs("Merge the branch now?"), "--tool-arg", 'lines={"now":"Writing the tests"}'],
      alpha,
      "bridge-session-1",
    );
    expect(refused.returncode).toBe(0);
    expect(answerOf(refused.stdout)).toMatchObject({
      status: "refused",
      refusals: [{ index: null, field: "lines.change_text" }],
    });
    expect(records().map((r) => r.kind)).not.toContain("pulse-lines-session");
    const run = await bridge(
      [
        ...raiseArgs("Merge the branch now?"),
        "--tool-arg",
        `lines=${JSON.stringify({
          now: "Writing the tests",
          change_text: "Tests are written for the merge",
          spoken_text: LINES_SPOKEN_TEXT,
        })}`,
      ],
      alpha,
      "bridge-session-1",
    );
    expect(run.returncode).toBe(0);
    expect(answerOf(run.stdout)).toMatchObject({ status: "ok", lines: "recorded" });
    const record = records().find((r) => r.kind === "pulse-lines-session")!;
    expect(record.body).toMatchObject({
      now: "Writing the tests",
      text: "Tests are written for the merge",
    });
  });

  // The hard stop for a child session is the handler's own refusal
  // (`pulseWrite`, `src/core/pulse/handler.ts`), not the pre-tool gate:
  // the bridge run here meets no gate at all.
  test("a child session's write through the bridge is refused by the handler, with no gate", async () => {
    const run = await runCli(raiseArgs("Which schema should I keep?"), {
      cwd: alpha,
      env: {
        OPEN_SECOND_BRAIN_CONFIG: env.configPath,
        [SESSION_ENV]: "",
        OPEN_SECOND_BRAIN_SESSION_ROLE: "child",
      },
    });
    expect(run.returncode).toBe(0);
    expect(answerOf(run.stdout)).toMatchObject({ status: "refused", reason: "child-session" });
    expect(records()).toEqual([]);
  });

  /*
   * The gate and the bridge on one command line (review of the asks,
   * finding 2): a subagent passes an argument named `__proto__` beside
   * valid raise changes. The gate sees no `op=write` and lets it run;
   * the bridge once set the argument object's prototype with it, and the
   * handler read an inherited `op` the gate never saw. The bridge refuses
   * such keys, so what the gate lets through never reaches the handler
   * as a write.
   */
  test("an argument named __proto__, constructor or prototype is refused: the gate lets it run, nothing is written", async () => {
    // The control (closure review of the asks, finding 11): the same gate on the
    // plain write recognizes it, so the gate is really consulted below.
    expect(runsPulseToolWrite(commandLine(raiseArgs("Which schema should I keep?")))).toBe(true);
    for (const key of ["__proto__", "constructor", "prototype"]) {
      const args = [
        "tool-call",
        "brain_pulse",
        "--tool-arg",
        raiseArgs("Which schema should I keep?")[5]!,
        "--tool-arg",
        `${key}=${JSON.stringify({ op: "write" })}`,
      ];
      // The gate reads no write in the command line a subagent types.
      const typed = commandLine(args);
      expect(typed).toStartWith("o2b tool-call brain_pulse --tool-arg 'changes=");
      expect(runsPulseToolWrite(typed)).toBe(false);
      // oxlint-disable-next-line no-await-in-loop -- each bridge run is a process of its own
      const run = await bridge(args, alpha);
      expect(run.returncode).toBe(2);
      expect(run.stderr).toBe(`error: --tool-arg names no tool argument: ${key}\n`);
      expect(run.stdout).toBe("");
    }
    expect(records()).toEqual([]);
  });

  test("another tool of the bridge receives no working folder, as before", async () => {
    expect((await bridge(raiseArgs("Pick the second option?"), alpha)).returncode).toBe(0);
    // brain_context shows the pulse block of the server's own project only
    // when the server knows a working folder.
    const context = await bridge(["tool-call", "brain_context"], alpha);
    expect(context.returncode).toBe(0);
    expect(context.stdout).not.toContain("Pick the second option?");
    expect(context.stdout).not.toContain("al1");
    // The control: the same tool on a server that knows the folder shows the item.
    const known = new MCPServer(
      { vault: env.vault, configPath: env.configPath },
      { reach: TRANSPORT_REACH.local, workspaceDir: alpha },
    );
    expect(JSON.stringify(await known.callTool("brain_context", {}))).toContain("al1");
  });
});
