/**
 * Spawn tests for hooks/pulse-gate.ts, the pre-tool gate of the
 * pulse board's writes.
 *
 * The hook acts only on `brain_pulse` (bare or after a prefix ending
 * in `__`) and the shell tools `Bash`, `exec_command` and `shell`. It
 * denies a board write by a subagent (`agent_id` in the payload) or a
 * child session (`OPEN_SECOND_BRAIN_SESSION_ROLE=child` in its
 * environment), and a shell run of the verb's writing subcommands by any
 * agent, the main thread included. Everything else prints nothing.
 *
 * Spawn-based like the other pre-tool hook suites: the contract under
 * test is the process boundary (payload in, at most one stdout line out).
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { homeEnv } from "../helpers/platform.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "hooks", "pulse-gate.ts");

const SUBAGENT_REASON =
  "A subagent or child session may read the pulse board but not write it: " +
  "put the question for the owner into your report.";
const SHELL_REASON =
  "o2b brain pulse answer, done, withdraw, reopen, checkpoint, rename, name, order and " +
  "adopt, and o2b brain settings set and unset of pulse.project_names and " +
  "pulse.project_order, record the owner's own authority: an agent writes the board with " +
  "brain_pulse.";

const ROLE_ENV = "OPEN_SECOND_BRAIN_SESSION_ROLE";
const AGENT = "agent-aaaa";

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "o2b-pulse-gate-home-"));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

interface RunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exit: number;
}

async function runRaw(stdin: string, env: Record<string, string> = {}): Promise<RunResult> {
  const proc = Bun.spawn(["bun", "run", HOOK], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env["PATH"] ?? "", ...homeEnv(home), ...env },
  });
  proc.stdin.write(stdin);
  await proc.stdin.end();
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const exit = await proc.exited;
  return { stdout, stderr, exit };
}

function runHook(payload: unknown, env: Record<string, string> = {}): Promise<RunResult> {
  return runRaw(JSON.stringify(payload), env);
}

function toolPayload(
  toolName: string,
  toolInput: unknown,
  opts: { agentId?: string } = {},
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    hook_event_name: "PreToolUse",
    session_id: "s1",
    cwd: home,
    tool_use_id: "tu1",
    tool_name: toolName,
    tool_input: toolInput,
  };
  if (opts.agentId !== undefined) payload["agent_id"] = opts.agentId;
  return payload;
}

const WRITE_INPUT = { op: "write", changes: [{ op: "raise", kind: "question", summary: "x" }] };

/** The deny reason of a run that printed one deny line. */
function denyReason(run: RunResult): string {
  expect(run.exit).toBe(0);
  expect(run.stdout.endsWith("\n")).toBe(true);
  expect(run.stdout.trimEnd().includes("\n")).toBe(false);
  const parsed = JSON.parse(run.stdout) as {
    hookSpecificOutput: {
      hookEventName: string;
      permissionDecision: string;
      permissionDecisionReason: string;
    };
  };
  expect(parsed.hookSpecificOutput.hookEventName).toBe("PreToolUse");
  expect(parsed.hookSpecificOutput.permissionDecision).toBe("deny");
  return parsed.hookSpecificOutput.permissionDecisionReason;
}

function expectSilent(run: RunResult): void {
  expect(run.exit).toBe(0);
  expect(run.stdout).toBe("");
}

describe("pulse-gate: brain_pulse writes", () => {
  test.each([["brain_pulse"], ["mcp__open-second-brain__brain_pulse"]])(
    "%s with op write from a subagent is denied",
    async (toolName) => {
      const run = await runHook(toolPayload(toolName, WRITE_INPUT, { agentId: AGENT }));
      expect(denyReason(run)).toBe(SUBAGENT_REASON);
      expect(run.stderr).toBe("");
    },
  );

  test("a relayed rename from a subagent or in a child session is denied (A13)", async () => {
    const rename = {
      op: "write",
      changes: [{ action: "rename", letters: "fx", quote: "call the project fx" }],
    };
    expect(denyReason(await runHook(toolPayload("brain_pulse", rename, { agentId: AGENT })))).toBe(
      SUBAGENT_REASON,
    );
    expect(
      denyReason(await runHook(toolPayload("brain_pulse", rename), { [ROLE_ENV]: "child" })),
    ).toBe(SUBAGENT_REASON);
  });

  test("op write in a child session is denied", async () => {
    const run = await runHook(toolPayload("brain_pulse", WRITE_INPUT), { [ROLE_ENV]: "child" });
    expect(denyReason(run)).toBe(SUBAGENT_REASON);
  });

  test("a grok payload in a child session is denied", async () => {
    const run = await runHook(
      { hookEventName: "pre_tool_use", toolName: "brain_pulse", toolInput: WRITE_INPUT },
      { [ROLE_ENV]: "child" },
    );
    expect(denyReason(run)).toBe(SUBAGENT_REASON);
  });

  test("op read from a subagent prints nothing", async () => {
    expectSilent(
      await runHook(toolPayload("brain_pulse", { op: "read" }, { agentId: AGENT }), {
        [ROLE_ENV]: "child",
      }),
    );
  });

  test("a main-session write prints nothing", async () => {
    expectSilent(await runHook(toolPayload("brain_pulse", WRITE_INPUT)));
    expectSilent(await runHook(toolPayload("brain_pulse", WRITE_INPUT, { agentId: "" })));
    expectSilent(await runHook(toolPayload("brain_pulse", WRITE_INPUT), { [ROLE_ENV]: "parent" }));
  });
});

describe("pulse-gate: the tool name comes first", () => {
  const carrying = { ...WRITE_INPUT, command: "o2b brain pulse done 5" };

  test.each([["brain_note"], ["my_brain_pulse_x"], ["brain_pulse_x"], ["Read"]])(
    "%s carrying op write and a verb command prints nothing, from a subagent and in a child session",
    async (toolName) => {
      expectSilent(
        await runHook(toolPayload(toolName, carrying, { agentId: AGENT }), { [ROLE_ENV]: "child" }),
      );
    },
  );

  test("malformed input prints nothing", async () => {
    expectSilent(await runRaw("not json", { [ROLE_ENV]: "child" }));
    expectSilent(await runRaw("", { [ROLE_ENV]: "child" }));
    expectSilent(await runRaw("[1, 2]", { [ROLE_ENV]: "child" }));
    expectSilent(
      await runHook(toolPayload("brain_pulse", "write", { agentId: AGENT }), {
        [ROLE_ENV]: "child",
      }),
    );
    expectSilent(
      await runHook(toolPayload("brain_pulse", null, { agentId: AGENT }), {
        [ROLE_ENV]: "child",
      }),
    );
    expectSilent(await runHook(toolPayload("Bash", { command: 5 })));
    expectSilent(await runHook(toolPayload("Bash", null)));
    expectSilent(await runHook({ tool_name: 7, tool_input: WRITE_INPUT, agent_id: AGENT }));
  });
});

describe("pulse-gate: shell runs of the verb's writes", () => {
  // The whole command table lives in tests/hooks/detect.test.ts
  // (`runsPulseWrite`); this suite holds the process boundary: one
  // denied command, one passing command and the argument-array forms,
  // which only the hook reads.
  test("Bash with the verb's write is denied on the main thread and in a subagent", async () => {
    const command = "cd repo && o2b brain pulse done 5 --note x";
    expect(denyReason(await runHook(toolPayload("Bash", { command })))).toBe(SHELL_REASON);
    expect(denyReason(await runHook(toolPayload("Bash", { command }, { agentId: AGENT })))).toBe(
      SHELL_REASON,
    );
  });

  test("Bash with a rename of a project's letters is denied on the main thread", async () => {
    const command = "cd repo && o2b brain pulse rename gf fx";
    expect(denyReason(await runHook(toolPayload("Bash", { command })))).toBe(SHELL_REASON);
  });

  test("Bash with the owner's order of the projects is denied on the main thread and in a Windows shell", async () => {
    const command = "cd repo && o2b brain pulse order gm q al";
    expect(denyReason(await runHook(toolPayload("Bash", { command })))).toBe(SHELL_REASON);
    expect(
      denyReason(
        await runHook(
          toolPayload("exec_command", {
            command: ["bash", "-lc", "o2b brain pulse order --clear"],
          }),
        ),
      ),
    ).toBe(SHELL_REASON);
    expect(
      denyReason(
        await runHook(toolPayload("shell", { command: ["cmd", "/c", "o2b brain pulse order gm"] })),
      ),
    ).toBe(SHELL_REASON);
  });

  test("the owner's naming and adoption are denied on the main thread, in an array and in a Windows shell", async () => {
    for (const payload of [
      toolPayload("Bash", { command: 'cd repo && o2b brain pulse name my-app "My App"' }),
      toolPayload("Bash", { command: "o2b brain pulse adopt zz q" }),
      toolPayload("Bash", { command: "bash -lc 'o2b brain pulse name my-app Shop'" }),
      toolPayload("Bash", { command: "env -i o2b brain pulse adopt zz q" }),
      toolPayload("Bash", { command: "cd repo\no2b brain pulse name my-app Shop" }),
      toolPayload("shell", { command: ["bash", "-lc", "o2b brain pulse adopt zz q"] }),
      toolPayload("shell", { command: ["cmd", "/c", "o2b brain pulse name my-app Shop"] }),
      toolPayload("shell", { command: ["powershell", "-Command", "o2b brain pulse adopt zz q"] }),
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      expect(denyReason(await runHook(payload))).toBe(SHELL_REASON);
    }
    expectSilent(
      await runHook(
        toolPayload("Bash", { command: "cat <<< 'o2b brain pulse name my-app My App'" }),
      ),
    );
    // A subcommand held in a variable may be the owner's: denied (second review, finding 1).
    expect(
      denyReason(
        await runHook(toolPayload("Bash", { command: "C=name; o2b brain pulse $C my-app Shop" })),
      ),
    ).toBe(SHELL_REASON);
    expect(
      denyReason(
        await runHook(toolPayload("Bash", { command: "o2b brain pulse $'adopt\\0ignored' zz q" })),
      ),
    ).toBe(SHELL_REASON);
  });

  test("the settings command on either pulse setting is denied under every spelling; other keys pass", async () => {
    for (const command of [
      "o2b brain settings set pulse.project_names '[\"my-app My App\"]'",
      "o2b brain settings set brain.pulse.project_names '[\"my-app My App\"]'",
      'o2b brain settings set " pulse.project_names " x',
      "o2b brain settings unset pulse.project_names",
      "o2b brain settings set pulse.project_order 01J",
      "o2b brain settings unset brain.pulse.project_order",
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      expect(denyReason(await runHook(toolPayload("Bash", { command }))), command).toBe(
        SHELL_REASON,
      );
    }
    for (const command of [
      ["bash", "-lc", "o2b brain settings set pulse.project_names x"],
      ["cmd", "/c", "o2b brain settings unset brain.pulse.project_names"],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      expect(denyReason(await runHook(toolPayload("shell", { command })))).toBe(SHELL_REASON);
    }
    for (const command of [
      "o2b brain settings set pulse.language en",
      "o2b brain settings get pulse.project_names",
      "o2b brain settings list",
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      expectSilent(await runHook(toolPayload("Bash", { command })));
    }
  });

  test("the settings command on the owner's order is denied to every agent; other keys pass", async () => {
    for (const command of [
      "o2b brain settings set pulse.project_order '[\"outside\"]'",
      "o2b brain settings unset pulse.project_order",
    ]) {
      expect(denyReason(await runHook(toolPayload("Bash", { command })))).toBe(SHELL_REASON);
    }
    expectSilent(
      await runHook(toolPayload("Bash", { command: "o2b brain settings set pulse.language ru" })),
    );
  });

  test("Bash with a subcommand in ANSI-C quoting is denied on the main thread", async () => {
    const command = "o2b brain pulse $'rename' gf fx";
    expect(denyReason(await runHook(toolPayload("Bash", { command })))).toBe(SHELL_REASON);
  });

  test("Bash with a reading subcommand prints nothing", async () => {
    expectSilent(
      await runHook(toolPayload("Bash", { command: "o2b brain pulse show 5" }, { agentId: AGENT })),
    );
  });

  test("exec_command and shell are read as the transcript reads them", async () => {
    const argv = ["o2b", "brain", "pulse", "done", "5"];
    expect(
      denyReason(await runHook(toolPayload("exec_command", { cmd: "o2b brain pulse done 5" }))),
    ).toBe(SHELL_REASON);
    expect(denyReason(await runHook(toolPayload("exec_command", { command: argv })))).toBe(
      SHELL_REASON,
    );
    expect(denyReason(await runHook(toolPayload("shell", { command: argv })))).toBe(SHELL_REASON);
    expect(
      denyReason(await runHook(toolPayload("shell", { command: "o2b brain pulse done 5" }))),
    ).toBe(SHELL_REASON);
  });

  test.each([
    [["bash", "-lc", "o2b brain pulse done 5"]],
    [["/bin/sh", "-c", "cd x && o2b brain pulse reopen 5 --reason y"]],
    [["zsh", "-c", "o2b brain pulse answer 5 yes"]],
    [["/usr/bin/dash", "-lc", "o2b brain pulse withdraw 5"]],
    [["bash.exe", "-c", "o2b brain pulse checkpoint r --project p"]],
    [["C:\\Program Files\\Git\\bin\\bash.exe", "-lc", "o2b brain pulse done 5"]],
    [["cmd.exe", "/d", "/c", "o2b brain pulse done 5"]],
    [["powershell", "-NoProfile", "-Command", "o2b brain pulse done 5"]],
  ])(
    "a shell wrapper array %j is matched on its script, for shell and exec_command",
    async (argv) => {
      expect(denyReason(await runHook(toolPayload("shell", { command: argv })))).toBe(SHELL_REASON);
      expect(denyReason(await runHook(toolPayload("exec_command", { command: argv })))).toBe(
        SHELL_REASON,
      );
    },
  );

  test.each([
    [["bash", "-l", "-c", "o2b brain pulse done 5"]],
    [["bash", "--login", "-c", "o2b brain pulse done 5"]],
    [["bash", "-ec", "o2b brain pulse done 5"]],
    [["bash", "-euo", "pipefail", "-c", "o2b brain pulse done 5"]],
    [["bash", "-c", "-e", "o2b brain pulse done 5"]],
    [["/usr/bin/env", "bash", "-c", "o2b brain pulse done 5"]],
    [["env", "-i", "PATH=/bin", "sh", "-c", "o2b brain pulse done 5"]],
    [["ksh", "-c", "o2b brain pulse done 5"]],
    [["env", "-", "bash", "-c", "o2b brain pulse done 5"]],
    [["bash", "-O", "extglob", "-c", "o2b brain pulse done 5"]],
    [["npx", "-c", "o2b brain pulse done 5"]],
    [["bash", "-lc", "cd repo\no2b brain pulse done 5"]],
    [["bash", "-lc", "bash -c 'o2b brain pulse done 5'"]],
    [["o2b", "brain", "pulse", "answer", "5", "a b"]],
    [["cmd.exe", "/c", "o2b brain pulse done 5 && echo hi"]],
    [["pwsh", "-OutputFormat", "Text", "-Command", "o2b brain pulse done 5"]],
    [["pwsh", "-Command", "echo", "hi;", "o2b", "brain", "pulse", "done", "5"]],
    [["cmd.exe", "/c", "echo", "hi", "&&", "o2b", "brain", "pulse", "done", "5"]],
    // The gate is coarse inside Windows shells: the verb named as data is
    // denied too (see the gate's header).
    [["cmd.exe", "/c", "echo", "hi && o2b brain pulse done 5"]],
    [["cmd.exe", "/c", "git", "commit", "-m", "fix; o2b brain pulse done 5"]],
    [["cmd.exe", "/c", "/c/foo", "o2b brain pulse done 5"]],
    [["env", "-i", "cmd.exe", "/c", "echo", "o2b brain pulse done 5"]],
  ])("the array %j is denied", async (argv) => {
    expect(denyReason(await runHook(toolPayload("shell", { command: argv })))).toBe(SHELL_REASON);
  });

  test.each([
    [["bash", "-lc", "o2b brain pulse show 5"]],
    [["sh", "-c", "o2b brain pulse list --json"]],
    [["bash", "-lc", 'echo "o2b brain pulse done 5"']],
    [["python", "-c", "o2b brain pulse done 5"]],
    [["bash", "-x", "o2b brain pulse done 5"]],
    [["echo", "a; o2b brain pulse done 5"]],
    [["git", "commit", "-m", "o2b brain pulse done 5"]],
    // A Windows shell that runs a read or a script file, and a command that
    // only names a Windows shell as data.
    [["cmd.exe", "/c", "o2b", "brain", "pulse", "list"]],
    [["powershell", "-Command", "o2b brain pulse show 5"]],
    [["powershell", "-File", "close-item.ps1", "5"]],
    [["cmd.exe", "/c", "close-item.cmd", "5"]],
    [["echo", "cmd", "/c", "o2b brain pulse done 5"]],
  ])("the array %j prints nothing", async (argv) => {
    expectSilent(await runHook(toolPayload("shell", { command: argv })));
    expectSilent(await runHook(toolPayload("exec_command", { command: argv })));
  });
});

/*
 * The shell bridge of the board (change stale-session-after-update, design
 * D7.3; spec `pulse-owner-asks` "The shell bridge writes the board for the
 * shell's project"): `o2b tool-call brain_pulse` writes as the tool does, so
 * a subagent's or a child session's call whose effective `op`, read with the
 * command's own flag grammar and value decoding, is `write` is denied, as
 * the tool's own write is. A read passes, and so does a main session.
 */
describe("pulse-gate: the shell bridge of brain_pulse", () => {
  const WRITES = [
    "o2b tool-call brain_pulse --tool-arg op=write --tool-arg 'changes=[]'",
    "o2b tool-call brain_pulse --tool-arg=op=write",
    "o2b tool-call brain_pulse --tool-arg 'op=\"write\"'",
    "o2b tool-call brain_pulse --tool-arg op=read --tool-arg op=write",
    "o2b tool-call --vault /tmp/v brain_pulse --json --tool-arg op=write",
    "/opt/osb/2.3.2/scripts/o2b tool-call brain_pulse --tool-arg op=write",
  ];
  const spellings = (command: string): string[] => [
    command,
    `env OPEN_SECOND_BRAIN_SESSION_ID=s1 ${command}`,
    `bash -c ${JSON.stringify(command)}`,
  ];

  test.each(WRITES.flatMap(spellings))("a subagent's %s is denied", async (command) => {
    const run = await runHook(toolPayload("Bash", { command }, { agentId: AGENT }));
    expect(denyReason(run)).toBe(SUBAGENT_REASON);
  });

  test.each(WRITES.flatMap(spellings))("a child session's %s is denied", async (command) => {
    const run = await runHook(toolPayload("Bash", { command }), { [ROLE_ENV]: "child" });
    expect(denyReason(run)).toBe(SUBAGENT_REASON);
  });

  test("a subagent's argument array is read with the same grammar", async () => {
    const argv = ["o2b", "tool-call", "brain_pulse", "--tool-arg", 'op="write"'];
    const run = await runHook(toolPayload("shell", { command: argv }, { agentId: AGENT }));
    expect(denyReason(run)).toBe(SUBAGENT_REASON);
  });

  test.each([
    "o2b tool-call brain_pulse --tool-arg op=read",
    "o2b tool-call brain_pulse --tool-arg op=write --tool-arg op=read",
    "o2b tool-call brain_pulse --tool-arg 'op=\"read\"' --tool-arg tokens='[\"osb4\"]'",
    "o2b tool-call brain_note --tool-arg op=write --tool-arg text=x",
    "o2b tool-call brain_pulse -- --tool-arg op=write",
    "echo o2b tool-call brain_pulse --tool-arg op=write",
  ])("a subagent's %s passes", async (command) => {
    expectSilent(await runHook(toolPayload("Bash", { command }, { agentId: AGENT })));
    expectSilent(await runHook(toolPayload("Bash", { command }), { [ROLE_ENV]: "child" }));
  });

  test.each(WRITES.flatMap(spellings))("a main session's %s passes", async (command) => {
    expectSilent(await runHook(toolPayload("Bash", { command })));
  });

  // Review of group 5, findings 6 and 7: the flags before the tool's name in
  // a Windows shell, and the product's entry file run through bun.
  test.each([
    "pwsh -Command 'o2b tool-call --tool-arg op=write brain_pulse --tool-arg changes=[]'",
    "bun run /opt/osb/2.3.2/src/cli/main.ts tool-call brain_pulse --tool-arg op=write",
  ])("a subagent's %s is denied, a main session's passes", async (command) => {
    const sub = await runHook(toolPayload("Bash", { command }, { agentId: AGENT }));
    expect(denyReason(sub)).toBe(SUBAGENT_REASON);
    expectSilent(await runHook(toolPayload("Bash", { command })));
  });

  test("the owner's verbs keep their denial for every agent, the bridge's write beside them", async () => {
    const command = "o2b brain pulse done 5; o2b tool-call brain_pulse --tool-arg op=write";
    expect(denyReason(await runHook(toolPayload("Bash", { command })))).toBe(SHELL_REASON);
    const sub = await runHook(toolPayload("Bash", { command }, { agentId: AGENT }));
    expect(denyReason(sub)).toBe(SHELL_REASON);
  });
});
