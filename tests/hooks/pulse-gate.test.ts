/**
 * Spawn tests for hooks/pulse-gate.ts, the pre-tool gate of the
 * pulse board's writes.
 *
 * The hook acts only on `brain_pulse` (bare or after a prefix ending
 * in `__`) and the shell tools `Bash`, `exec_command` and `shell`. It
 * denies a board write by a subagent (`agent_id` in the payload) or a
 * child session (`OPEN_SECOND_BRAIN_SESSION_ROLE=child` in its
 * environment), and a shell run of the verb's writing subcommands by any
 * agent, the main thread included. A main session's first headless start of
 * an agent host without that variable gets one line and no decision.
 * Everything else prints nothing.
 *
 * Spawn-based like the other pre-tool hook suites: the contract under
 * test is the process boundary (payload in, at most one stdout line out).
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  "These commands act with the owner's own authority: " +
  "o2b brain pulse answer|done|withdraw|reopen|checkpoint|rename|name|order|adopt|move, " +
  "o2b brain settings set|unset (of what is the owner's), o2b view accept --apply, " +
  "o2b brain rules classify, o2b brain rules restore --apply, o2b brain forget-source --folder --confirm, o2b brain repair withdraw, o2b brain repair undo, " +
  "o2b brain standing-rules set|clear, o2b brain redaction add|remove, o2b dream queue approve|reject, o2b brain secret confirm, " +
  "o2b brain schema apply --adopt-unattested, o2b brain bank-import --trusted-restore, " +
  "o2b mcp token mint|limit|rotate, o2b bootstrap --token, o2b bootstrap --rotate, " +
  "o2b install --allow-writes --apply, o2b setup --allow-writes --apply. " +
  "An agent writes the board with brain_pulse, classifies rules with brain_rules, and gives the owner any other of them to type.";
const STATEMENT_REASON =
  "The flag that tells o2b the owner makes a call is the owner's own statement, and in an agent's " +
  "command it is false. Give the owner the command to type instead.";
const PAGE_REASON =
  "A post to the pulse page (the order of the projects, a notice marked seen) records the " +
  "owner's own authority: only the owner writes through the page.";

/** What a refused shell call's reason ends with: the part of the command that was read as the verb. */
const CAUSE_RE = / The part that was read as [^\n]+$/;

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

/**
 * The deny reason of a run that printed one deny line, without the cause a
 * refused shell call's reason must end with.
 */
function shellDenyReason(run: RunResult): string {
  const reason = denyReason(run);
  expect(reason).toMatch(CAUSE_RE);
  return reason.replace(CAUSE_RE, "");
}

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
    expect(shellDenyReason(await runHook(toolPayload("Bash", { command })))).toBe(SHELL_REASON);
    expect(
      shellDenyReason(await runHook(toolPayload("Bash", { command }, { agentId: AGENT }))),
    ).toBe(SHELL_REASON);
  });

  test("Bash with a rename of a project's letters is denied on the main thread", async () => {
    const command = "cd repo && o2b brain pulse rename gf fx";
    expect(shellDenyReason(await runHook(toolPayload("Bash", { command })))).toBe(SHELL_REASON);
  });

  test("Bash with the owner's order of the projects is denied on the main thread and in a Windows shell", async () => {
    const command = "cd repo && o2b brain pulse order gm q al";
    expect(shellDenyReason(await runHook(toolPayload("Bash", { command })))).toBe(SHELL_REASON);
    expect(
      shellDenyReason(
        await runHook(
          toolPayload("exec_command", {
            command: ["bash", "-lc", "o2b brain pulse order --clear"],
          }),
        ),
      ),
    ).toBe(SHELL_REASON);
    expect(
      shellDenyReason(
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
      expect(shellDenyReason(await runHook(payload))).toBe(SHELL_REASON);
    }
    expectSilent(
      await runHook(
        toolPayload("Bash", { command: "cat <<< 'o2b brain pulse name my-app My App'" }),
      ),
    );
    // A subcommand held in a variable is the program's to refuse.
    expectSilent(
      await runHook(toolPayload("Bash", { command: "C=name; o2b brain pulse $C my-app Shop" })),
    );
    expect(
      shellDenyReason(
        await runHook(toolPayload("Bash", { command: "o2b brain pulse $'adopt\\0ignored' zz q" })),
      ),
    ).toBe(SHELL_REASON);
  });

  test("the owner's move is denied in main, subagent and child sessions across Bash, exec_command, shell and Windows shells", async () => {
    const payloads = [
      toolPayload("Bash", { command: "o2b brain pulse move 2.11 fx" }),
      toolPayload("exec_command", { cmd: "o2b brain pulse move 2.11 fx" }),
      toolPayload("exec_command", { cmd: ["o2b", "brain", "pulse", "move", "2.11", "fx"] }),
      toolPayload("shell", { command: "o2b brain pulse move o2b4 q" }),
      toolPayload("shell", { command: ["bash", "-lc", "o2b brain pulse move 2.11 fx"] }),
      toolPayload("shell", { command: ["cmd", "/c", "o2b brain pulse move 2.11 fx"] }),
      toolPayload("shell", { command: ["powershell", "-Command", "o2b brain pulse move 2.11 fx"] }),
      toolPayload("Bash", { command: "o2b brain pulse $'move\\0ignored' 2.11 fx" }),
    ];
    for (const payload of payloads) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      expect(shellDenyReason(await runHook(payload))).toBe(SHELL_REASON);
    }
    // Subagent and child session deny it as well.
    expect(
      shellDenyReason(
        await runHook(
          toolPayload("Bash", { command: "o2b brain pulse move 2.11 fx" }, { agentId: "sub-1" }),
        ),
      ),
    ).toBe(SHELL_REASON);
    expect(
      shellDenyReason(
        await runHook(
          toolPayload("exec_command", { cmd: ["o2b", "brain", "pulse", "move", "2.11", "fx"] }),
          { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" },
        ),
      ),
    ).toBe(SHELL_REASON);
  });

  test("a here-document that only writes a file passes; one a shell runs, or a file run later, is denied", async () => {
    const VERB = "o2b brain pulse rename ap apb";
    for (const command of [
      `cat > /tmp/x/notes.txt <<'EOF'\n${VERB}\nEOF`,
      `cat >> f <<-EOF\n\t${VERB}\n\tEOF`,
      `mkdir -p d && cat > d/f <<'EOF'\n${VERB}\nEOF`,
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      expectSilent(await runHook(toolPayload("Bash", { command })));
    }
    expectSilent(
      await runHook(
        toolPayload("exec_command", { cmd: `tee f <<'EOF' > /dev/null\n${VERB}\nEOF` }),
      ),
    );
    for (const command of [
      `bash <<'EOF'\n${VERB}\nEOF`,
      `cat <<'EOF' | bash\n${VERB}\nEOF`,
      `cat > s.sh <<'EOF'\n${VERB}\nEOF\nbash s.sh`,
      `cat > f <<EOF\n$(o2b brain pulse done o2b1)\nEOF`,
      `cat > f <<'EOF'\nhello\nEOF\n${VERB}`,
      `cat > f <<'EOF'\n${VERB}`,
      `python3 - <<'EOF'\n${VERB}\nEOF`,
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      expect(shellDenyReason(await runHook(toolPayload("Bash", { command }))), command).toBe(
        SHELL_REASON,
      );
    }
    // The bridge's write named in a body that is only written: passes for a subagent too.
    const bridge = "o2b tool-call brain_pulse --tool-arg op=write";
    expectSilent(
      await runHook(
        toolPayload("Bash", { command: `cat > f <<'EOF'\n${bridge}\nEOF` }, { agentId: AGENT }),
      ),
    );
    expect(
      shellDenyReason(
        await runHook(
          toolPayload("Bash", { command: `bash <<'EOF'\n${bridge}\nEOF` }, { agentId: AGENT }),
        ),
      ),
    ).toBe(SUBAGENT_REASON);
  });

  test("a here-document in a shell array's script is read as in a string: the open-parenthesis and case layouts are denied", async () => {
    const VERB = "o2b brain pulse rename ap apb";
    const scripts = [
      `cat > f <<'EOF' <(\n${VERB}\n)\nEOF`,
      `cat > f <<EOF >(\n${VERB}\n)\nB1\nEOF`,
      `cat > f <<EOF\n$(case x in x) ${VERB};; esac)\nEOF`,
      `bash <<'EOF'\n${VERB}\nEOF`,
    ];
    for (const script of scripts) {
      for (const command of [
        ["bash", "-c", script],
        ["bash", "-lc", script],
        ["env", "sh", "-c", script],
      ]) {
        // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
        const out = await runHook(toolPayload("exec_command", { command }));
        expect(shellDenyReason(out), JSON.stringify(command)).toBe(SHELL_REASON);
      }
    }
    // The same call that only writes a file passes.
    expectSilent(
      await runHook(
        toolPayload("shell", { command: ["bash", "-lc", `cat > f <<'EOF'\n${VERB}\nEOF`] }),
      ),
    );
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
      expect(shellDenyReason(await runHook(toolPayload("Bash", { command }))), command).toBe(
        SHELL_REASON,
      );
    }
    for (const command of [
      ["bash", "-lc", "o2b brain settings set pulse.project_names x"],
      ["cmd", "/c", "o2b brain settings unset brain.pulse.project_names"],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      expect(shellDenyReason(await runHook(toolPayload("shell", { command })))).toBe(SHELL_REASON);
    }
    for (const command of [
      "o2b brain settings set pulse.turn_reminder false",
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
      expect(shellDenyReason(await runHook(toolPayload("Bash", { command })))).toBe(SHELL_REASON);
    }
    expectSilent(
      await runHook(
        toolPayload("Bash", { command: "o2b brain settings set pulse.turn_reminder true" }),
      ),
    );
  });

  test("the owner's repair verbs and repair settings are denied with the reason that names them", async () => {
    for (const command of [
      "o2b brain repair undo --rule leaked-test-samples",
      "o2b brain repair withdraw leaked-test-samples",
      "o2b brain settings set repairs.off all",
      "o2b brain settings unset rules.strike_limit",
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      expect(shellDenyReason(await runHook(toolPayload("Bash", { command })))).toBe(SHELL_REASON);
    }
  });

  test("Bash with a subcommand in ANSI-C quoting is denied on the main thread", async () => {
    const command = "o2b brain pulse $'rename' gf fx";
    expect(shellDenyReason(await runHook(toolPayload("Bash", { command })))).toBe(SHELL_REASON);
  });

  test("Bash with a reading subcommand prints nothing", async () => {
    expectSilent(
      await runHook(toolPayload("Bash", { command: "o2b brain pulse show 5" }, { agentId: AGENT })),
    );
  });

  test("the reason names the words that were read as the verb, their line and nothing else", async () => {
    const command = "cd repo\nTOKEN=s3cr3tvalue $RUN view accept --apply s3cr3tvalue";
    const reason = denyReason(await runHook(toolPayload("Bash", { command })));
    expect(reason).toStartWith(
      `${SHELL_REASON} The part that was read as a command of the owner: \`$RUN view accept\` on line 2. `,
    );
    expect(reason).not.toContain("s3cr3tvalue");
  });

  test("words the shell computes are left to the program, in a string and in an array", async () => {
    const array = (...words: string[]) =>
      toolPayload("shell", { command: ["bash", "-c", '"$0" "$1" "$2" page', ...words] });
    expectSilent(await runHook(toolPayload("Bash", { command: "$HV $R/a.sh $R/a.log $A" })));
    expectSilent(await runHook(array("a", "b", "c")));
    expectSilent(await runHook(array("o2b", "view", "accept")));
    expectSilent(await runHook(toolPayload("Bash", { command: 'bun src/cli/main.ts "$@"' })));
  });

  test("the owner's statement is denied to every agent, in a string and in an array", async () => {
    const command = "for c in $LIST; do o2b $c --as-owner; done";
    for (const payload of [
      toolPayload("Bash", { command }),
      toolPayload("Bash", { command }, { agentId: AGENT }),
      toolPayload("shell", { command: ["bash", "-lc", 'o2b $C "$0"', "--as-owner"] }),
      toolPayload("exec_command", { cmd: ["o2b", "store", "status", "--as-owner"] }),
      // An import confirms its entries with it, though an agent may import.
      toolPayload("Bash", { command: "o2b brain secret import b.json --as-owner" }),
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      expect(shellDenyReason(await runHook(payload))).toBe(STATEMENT_REASON);
    }
    expectSilent(await runHook(toolPayload("Bash", { command: "grep -rn -- --as-owner docs" })));
    expectSilent(await runHook(toolPayload("Bash", { command: "o2b brain secret import b.json" })));
    const search = ["bash", "-lc", "grep -rn -- --as-owner src/o2b"];
    expectSilent(await runHook(toolPayload("shell", { command: search })));
  });

  test("exec_command and shell are read as the transcript reads them", async () => {
    const argv = ["o2b", "brain", "pulse", "done", "5"];
    expect(
      shellDenyReason(
        await runHook(toolPayload("exec_command", { cmd: "o2b brain pulse done 5" })),
      ),
    ).toBe(SHELL_REASON);
    expect(shellDenyReason(await runHook(toolPayload("exec_command", { command: argv })))).toBe(
      SHELL_REASON,
    );
    expect(shellDenyReason(await runHook(toolPayload("shell", { command: argv })))).toBe(
      SHELL_REASON,
    );
    expect(
      shellDenyReason(await runHook(toolPayload("shell", { command: "o2b brain pulse done 5" }))),
    ).toBe(SHELL_REASON);
    // An argument array under `cmd` is read as the header promises.
    expect(shellDenyReason(await runHook(toolPayload("exec_command", { cmd: argv })))).toBe(
      SHELL_REASON,
    );
    expect(
      shellDenyReason(
        await runHook(toolPayload("shell", { cmd: ["bash", "-lc", "o2b brain pulse done 5"] })),
      ),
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
      expect(shellDenyReason(await runHook(toolPayload("shell", { command: argv })))).toBe(
        SHELL_REASON,
      );
      expect(shellDenyReason(await runHook(toolPayload("exec_command", { command: argv })))).toBe(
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
    expect(shellDenyReason(await runHook(toolPayload("shell", { command: argv })))).toBe(
      SHELL_REASON,
    );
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
    "/opt/o2b/2.3.2/scripts/o2b tool-call brain_pulse --tool-arg op=write",
  ];
  const spellings = (command: string): string[] => [
    command,
    `env OPEN_SECOND_BRAIN_SESSION_ID=s1 ${command}`,
    `bash -c ${JSON.stringify(command)}`,
  ];

  test.each(WRITES.flatMap(spellings))("a subagent's %s is denied", async (command) => {
    const run = await runHook(toolPayload("Bash", { command }, { agentId: AGENT }));
    expect(shellDenyReason(run)).toBe(SUBAGENT_REASON);
  });

  test.each(WRITES.flatMap(spellings))("a child session's %s is denied", async (command) => {
    const run = await runHook(toolPayload("Bash", { command }), { [ROLE_ENV]: "child" });
    expect(shellDenyReason(run)).toBe(SUBAGENT_REASON);
  });

  test("a subagent's argument array is read with the same grammar", async () => {
    const argv = ["o2b", "tool-call", "brain_pulse", "--tool-arg", 'op="write"'];
    const run = await runHook(toolPayload("shell", { command: argv }, { agentId: AGENT }));
    expect(shellDenyReason(run)).toBe(SUBAGENT_REASON);
  });

  test.each([
    "o2b tool-call brain_pulse --tool-arg op=read",
    "o2b tool-call brain_pulse --tool-arg op=write --tool-arg op=read",
    "o2b tool-call brain_pulse --tool-arg 'op=\"read\"' --tool-arg tokens='[\"o2b4\"]'",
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
    "bun run /opt/o2b/2.3.2/src/cli/main.ts tool-call brain_pulse --tool-arg op=write",
  ])("a subagent's %s is denied, a main session's passes", async (command) => {
    const sub = await runHook(toolPayload("Bash", { command }, { agentId: AGENT }));
    expect(shellDenyReason(sub)).toBe(SUBAGENT_REASON);
    expectSilent(await runHook(toolPayload("Bash", { command })));
  });

  test("the owner's verbs keep their denial for every agent, the bridge's write beside them", async () => {
    const command = "o2b brain pulse done 5; o2b tool-call brain_pulse --tool-arg op=write";
    expect(shellDenyReason(await runHook(toolPayload("Bash", { command })))).toBe(SHELL_REASON);
    const sub = await runHook(toolPayload("Bash", { command }, { agentId: AGENT }));
    expect(shellDenyReason(sub)).toBe(SHELL_REASON);
  });
});

/*
 * Item 5 of the gate (change pulse-notices, design D8): a shell call whose
 * text names a write route of the pulse page is denied for every agent.
 */
describe("pulse-gate: the write routes of the pulse page", () => {
  const SEEN_POST =
    "curl -X POST http://127.0.0.1:7857/seen -H 'Origin: http://127.0.0.1:7857' " +
    `-H 'Content-Type: application/json' -d '{"item":"x","seen":null}'`;

  test("a post that marks a notice seen is denied for a main session, a subagent and a child session", async () => {
    const main = await runHook(toolPayload("Bash", { command: SEEN_POST }));
    expect(shellDenyReason(main)).toBe(PAGE_REASON);
    expect(PAGE_REASON).toContain("pulse page");
    expect(PAGE_REASON).toContain("owner's own authority");
    const sub = await runHook(toolPayload("Bash", { command: SEEN_POST }, { agentId: AGENT }));
    expect(shellDenyReason(sub)).toBe(PAGE_REASON);
    const child = await runHook(toolPayload("Bash", { command: SEEN_POST }), {
      [ROLE_ENV]: "child",
    });
    expect(shellDenyReason(child)).toBe(PAGE_REASON);
  });

  test.each([
    `curl -X POST http://localhost:7860/tok3n/order -d '{"order":[]}'`,
    "curl -X POST 'http://127.0.0.1:7866/seen?x=1'",
    "wget --post-data=x http://[::1]:7857/seen",
    `node -e "fetch('http://127.1:7858/seen',{method:'POST'})"`,
    `python3 -c "import urllib.request as u; u.urlopen(u.Request('http://0.0.0.0:7857/order', b'{}'))"`,
    "curl -X POST http://pulse.example.org:7857/seen",
    "cd repo && curl -X POST http://127.0.0.1:7857/seen -d '{}'",
    `echo "http://127.0.0.1:7857/seen"`,
  ])("a Bash call of %s is denied", async (command) => {
    expect(shellDenyReason(await runHook(toolPayload("Bash", { command })))).toBe(PAGE_REASON);
  });

  test("exec_command and shell are read as a string and as an array, a Windows shell included", async () => {
    const post = "curl -X POST http://127.0.0.1:7857/seen -d '{}'";
    for (const payload of [
      toolPayload("exec_command", { cmd: post }),
      toolPayload("exec_command", { command: post }),
      toolPayload("exec_command", { command: ["bash", "-lc", post] }),
      toolPayload("exec_command", {
        command: ["curl", "-X", "POST", "http://127.0.0.1:7857/seen"],
      }),
      // An argument array under `cmd` is read as well.
      toolPayload("exec_command", { cmd: ["bash", "-lc", post] }),
      toolPayload("exec_command", {
        cmd: ["env", "curl", "-X", "POST", "http://127.0.0.1:7857/seen"],
      }),
      // The words beside the script of a shell under `cmd` too.
      toolPayload("shell", {
        cmd: ["bash", "-c", 'curl -X POST "$0"', "http://127.0.0.1:7857/seen"],
      }),
      toolPayload("shell", { command: post }),
      toolPayload("shell", { command: ["env", "sh", "-c", post] }),
      toolPayload("shell", {
        command: ["pwsh", "-Command", "Invoke-RestMethod -Method Post http://localhost:7857/seen"],
      }),
      toolPayload("shell", {
        command: ["cmd", "/c", "curl -X POST http://localhost:7857/order"],
      }),
      toolPayload("Bash", {
        command: 'powershell -Command "Invoke-WebRequest -Method Post http://127.0.0.1:7857/seen"',
      }),
      // The address handed to the script as a positional parameter is a word of the array too.
      toolPayload("shell", {
        command: ["bash", "-c", 'curl -X POST "$0"', "http://127.0.0.1:7857/seen"],
      }),
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      const out = await runHook(payload);
      expect(shellDenyReason(out), JSON.stringify(payload["tool_input"])).toBe(PAGE_REASON);
    }
    const sub = await runHook(
      toolPayload("shell", { command: ["bash", "-lc", post] }, { agentId: AGENT }),
    );
    expect(shellDenyReason(sub)).toBe(PAGE_REASON);
  });

  test.each([
    "curl http://127.0.0.1:7857/",
    "curl http://127.0.0.1:7857/board.json",
    "curl -N http://127.0.0.1:7857/events",
    "curl http://127.0.0.1:7857/health",
    "curl -X POST http://127.0.0.1:3000/order -d '{}'",
    "curl http://127.0.0.1:7857/seenlist",
    "curl http://127.0.0.1:7857/order/7",
    "curl http://127.0.0.1:78570/seen",
    // What the rule does not see: the accepted misses of the design.
    'P=7857; curl -X POST "http://127.0.0.1:$P/seen"',
    "curl -X POST https://pulse.example.org/seen",
    "curl -X POST http://127.0.0.1:41234/seen",
    "bun run mark-seen.ts",
  ])("a Bash call of %s passes with no output", async (command) => {
    expectSilent(await runHook(toolPayload("Bash", { command })));
  });

  test("a here-document that only writes a file passes with the address in its body; one a shell reads is denied", async () => {
    const address = "http://127.0.0.1:7857/seen";
    const data = `cat > notes.md <<'EOF'\n${address}\nEOF`;
    expectSilent(await runHook(toolPayload("Bash", { command: data })));
    expectSilent(await runHook(toolPayload("Bash", { command: data }, { agentId: AGENT })));
    expectSilent(await runHook(toolPayload("shell", { command: ["bash", "-lc", data] })));
    const run = `bash <<'EOF'\ncurl -X POST ${address}\nEOF`;
    expect(shellDenyReason(await runHook(toolPayload("Bash", { command: run })))).toBe(PAGE_REASON);
  });

  test("the owner's verb beside a post keeps the verb's reason; other tools pass", async () => {
    const both = "o2b brain pulse done 5; curl -X POST http://127.0.0.1:7857/seen";
    expect(shellDenyReason(await runHook(toolPayload("Bash", { command: both })))).toBe(
      SHELL_REASON,
    );
    expectSilent(await runHook(toolPayload("Read", { file_path: "http://127.0.0.1:7857/seen" })));
    expectSilent(await runHook(toolPayload("WebFetch", { url: "http://127.0.0.1:7857/seen" })));
  });
});

describe("pulse-gate: the first headless start of an agent host", () => {
  let configured: Record<string, string>;

  beforeEach(() => {
    const vault = join(home, "vault");
    mkdirSync(vault);
    const config = join(home, "config.yaml");
    writeFileSync(config, `vault: ${JSON.stringify(vault)}\n`, "utf8");
    configured = { OPEN_SECOND_BRAIN_CONFIG: config, VAULT_DIR: vault };
  });

  const bash = (command: string, opts: { agentId?: string; sessionId?: string } = {}) => ({
    ...toolPayload("Bash", { command }, opts),
    ...(opts.sessionId === undefined ? {} : { session_id: opts.sessionId }),
  });

  /** The line of a run that printed one context line and no decision. */
  function toldLine(run: RunResult): string {
    expect(run.exit).toBe(0);
    expect(run.stdout.trimEnd().includes("\n")).toBe(false);
    const { hookSpecificOutput, ...rest } = JSON.parse(run.stdout) as {
      hookSpecificOutput: Record<string, unknown>;
    };
    expect(rest).toEqual({});
    // No decision: the call goes through the host's normal permission flow.
    expect(Object.keys(hookSpecificOutput).toSorted()).toEqual([
      "additionalContext",
      "hookEventName",
    ]);
    expect(hookSpecificOutput["hookEventName"]).toBe("PreToolUse");
    return String(hookSpecificOutput["additionalContext"]);
  }

  test("it gets one line that names the variable, and the second start of the session none", async () => {
    const line = toldLine(await runHook(bash('claude -p "check the build"'), configured));
    expect(line).toContain("OPEN_SECOND_BRAIN_SESSION_ROLE=child");
    expect(line).not.toContain("\n");
    expectSilent(await runHook(bash('claude -p "again"'), configured));
    expectSilent(await runHook(bash("opencode run again"), configured));
    toldLine(await runHook(bash("opencode run again", { sessionId: "s2" }), configured));
  });

  test("a start behind a launcher, in a shell string and in an argument array is one", async () => {
    const start = "cd repo && timeout 600 nohup claude --model opus --print < task.md > out.txt &";
    toldLine(await runHook(bash(start), configured));
    for (const [at, input] of [
      { command: ["bash", "-lc", "codex exec --json 'fix it'"] },
      { cmd: "X=1 grok -p 'fix it'" },
    ].entries()) {
      const payload = { ...toolPayload("shell", input), session_id: `array-${at}` };
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      toldLine(await runHook(payload, configured));
    }
  });

  test("with the variable in the command there is no line, and the next start without it gets one", async () => {
    for (const command of [
      `${ROLE_ENV}=child claude -p "x"`,
      `export ${ROLE_ENV}=child; claude -p "x"`,
      `env -u ${ROLE_ENV} claude -p "x"`,
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      expectSilent(await runHook(bash(command), configured));
    }
    toldLine(await runHook(bash('claude -p "x"'), configured));
  });

  test("the variable reaches the start through a shell, an export and a launcher", async () => {
    for (const command of [
      `${ROLE_ENV}=child bash -c 'claude -p "x"'`,
      `${ROLE_ENV}=child timeout 600 claude -p "x"`,
      `env -i ${ROLE_ENV}=child claude -p "x"`,
      `${ROLE_ENV}=child; export ${ROLE_ENV}; claude -p "x"`,
      `export ${ROLE_ENV}=child && bash -lc 'claude -p "x"'`,
      `for t in a b; do ${ROLE_ENV}=child claude -p "$t"; done`,
      `declare -x ${ROLE_ENV}=child; claude -p "x"`,
      `$env:${ROLE_ENV} = 'child'; claude -p "x"`,
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      const run = await runHook(bash(command), configured);
      expect(run.stdout, command).toBe("");
    }
  });

  test("the variable named elsewhere than for the start is not set for it", async () => {
    for (const [at, command] of [
      `claude -p "say what ${ROLE_ENV}=child changes"`,
      `claude -p "x" ${ROLE_ENV}=child`,
      `echo ${ROLE_ENV}=child; claude -p "x"`,
      `${ROLE_ENV}=child npm test; claude -p "x"`,
      `${ROLE_ENV}=child bash -c 'npm test'; claude -p "x"`,
      `# ${ROLE_ENV}=child\nclaude -p "x"`,
      `claude -p "x"; export ${ROLE_ENV}=child`,
      `${ROLE_ENV}=child; claude -p "x"`,
    ].entries()) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      const run = await runHook(bash(command, { sessionId: `named-${at}` }), configured);
      expect(run.stdout, command).toContain("additionalContext");
    }
  });

  test("a command that only names a host gets none", async () => {
    for (const command of [
      `echo "claude -p x"`,
      "git commit -m 'run claude -p in the job'",
      "rg 'codex exec' docs",
      "cat > run.md <<'EOF'\nclaude -p x\nEOF",
      "claude --version",
      "codex mcp list",
      "opencode",
      "claude",
      "ls ~/.claude -p",
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one hook run at a time
      const run = await runHook(bash(command), configured);
      expect(run.stdout, command).toBe("");
    }
  });

  test("a subagent, a child session and a session without an id get none, nor does a machine without a brain", async () => {
    const command = 'claude -p "x"';
    expectSilent(await runHook(bash(command, { agentId: AGENT }), configured));
    expectSilent(await runHook(bash(command), { ...configured, [ROLE_ENV]: "child" }));
    expectSilent(await runHook({ ...bash(command), session_id: "" }, configured));
    expectSilent(await runHook(bash(command)));
    // Another value of the variable is a main session.
    toldLine(await runHook(bash(command), { ...configured, [ROLE_ENV]: "main" }));
  });

  test("a refused call keeps its refusal alone, and the line waits for the next start", async () => {
    const both = "o2b brain pulse done 5; claude -p x";
    expect(shellDenyReason(await runHook(bash(both), configured))).toBe(SHELL_REASON);
    toldLine(await runHook(bash("claude -p x"), configured));
  });
});
