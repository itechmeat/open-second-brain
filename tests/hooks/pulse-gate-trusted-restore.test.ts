/**
 * The import that replaces what the owner recorded is kept from an agent's
 * shell as the owner's other commands are (`hooks/lib/detect.ts`): with
 * `--trusted-restore`, `o2b brain bank-import` may put other words over the
 * owner's, take a pin or bring back what the owner rejected. The hook refuses
 * the command written out; a word the shell computes passes it, and the
 * program refuses the call that comes of it. An import without the flag, a
 * help call and a text that names the command pass.
 *
 * Every command is a string for the matcher or the hook. Where a shell reads
 * one, to show what words come of it, `o2b` is a function of the test and no
 * product is within reach.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { runsPulseWrite } from "../../hooks/lib/detect.ts";
import { ownerVerbIn } from "../../src/core/store/constants.ts";

const O2B = "o2b";
const IMPORT = `${O2B} brain bank-import`;
const TRUST = "--trusted-restore";
const HOOK = join(import.meta.dir, "..", "..", "hooks", "pulse-gate.ts");

const lines = (...text: string[]): string => text.join("\n");

const REFUSED: ReadonlyArray<string> = [
  `${IMPORT} bank.json ${TRUST}`,
  `${IMPORT} ${TRUST} bank.json`,
  `${IMPORT} bank.json --mode merge ${TRUST} --json`,
  `${IMPORT} --vault /srv/vault ${TRUST} bank.json`,
  `${IMPORT} --vault="$V" ${TRUST} "$FILE"`,
  `cd /srv && ${IMPORT} bank.json ${TRUST}`,
  `bash -lc '${IMPORT} bank.json ${TRUST}'`,
  `bun src/cli/main.ts brain bank-import bank.json ${TRUST}`,
  `npx open-second-brain brain bank-import bank.json ${TRUST}`,
  `cat bank.json | xargs -I{} ${IMPORT} {} ${TRUST}`,
  lines(`${IMPORT} \\`, `  bank.json \\`, `  ${TRUST}`),
  `cmd /c ${IMPORT} bank.json ${TRUST}`,
  `powershell -Command "${IMPORT} bank.json ${TRUST}"`,
  `pwsh -c '& C:\\tools\\o2b.exe brain bank-import bank.json ${TRUST}'`,
];

/** The flag as a value or an operand: no trust, and refused all the same. */
const REFUSED_WITH_THE_FLAG_ELSEWHERE: ReadonlyArray<string> = [
  `${IMPORT} bank.json --agent ${TRUST}`,
  `${IMPORT} -- ${TRUST}`,
  // With `X` unset the `--` is the value, and the flag behind it is one.
  `${IMPORT} bank.json --agent $X -- ${TRUST}`,
  `${IMPORT} bank.json --agent "$X" -- ${TRUST}`,
  // Likewise a `--help`: it is the value where `X` is empty.
  `${IMPORT} bank.json --agent $X --help ${TRUST}`,
];

/**
 * The flag comes of the shell, from a variable of the command or of its
 * environment ({@link SHELL_VALUES}): the hook does not read it, the program
 * gets it written out and refuses.
 */
const COMPUTED: ReadonlyArray<string> = [
  `${IMPORT} "$FILE" --trusted-$REST`,
  `F=${TRUST}; ${IMPORT} bank.json $F`,
  `ARGS="bank.json ${TRUST}"; ${IMPORT} $ARGS`,
  `ARGS=$'bank.json ${TRUST}'; ${IMPORT} $ARGS`,
  `ARGS=$'bank.json --trusted\\x2drestore'; ${IMPORT} $ARGS`,
  `ARGS=$'bank.json --trusted\\U0000002drestore'; ${IMPORT} $ARGS`,
  `ARGS='bank.json '$'--trusted-restore'; ${IMPORT} $ARGS`,
  `ARGS="bank.json "--trusted-restore; ${IMPORT} $ARGS`,
  `ARGS=bank.json' --trusted-restore'; ${IMPORT} $ARGS`,
  `A='\\'; ARGS='bank.json ${TRUST}'; ${IMPORT} $ARGS`,
  `ARGS="bank.json --trusted'-'restore"; eval "${IMPORT} $ARGS"`,
  `bash -c 'export V=x'; ARGS="bank.json ${TRUST}"; ${IMPORT} $ARGS; echo 'ok'`,
  `ARGS=(bank.json ${TRUST}); ${IMPORT} "\${ARGS[@]}"`,
  `${IMPORT} bank.json "$EXTRA"`,
];

/** What the environment gives the commands of {@link COMPUTED} that take a word from it. */
const SHELL_VALUES = { FILE: "bank.json", REST: "restore", EXTRA: TRUST };

const PASSES: ReadonlyArray<string> = [
  // An import without the flag, whatever its file is called.
  `${IMPORT} bank.json`,
  `${IMPORT} "$FILE" --mode merge --json`,
  `${IMPORT} trusted-restore.json`,
  `for f in *.json; do ${IMPORT} "$f"; done`,
  `cmd /c ${IMPORT} bank.json`,
  `powershell -Command "${IMPORT} trusted-restore.json"`,
  // A call for help.
  `${IMPORT} --help`,
  `${IMPORT} ${TRUST} --help`,
  // The flag on another command.
  `${O2B} brain bank-export ${TRUST}`,
  `other brain bank-import ${TRUST}`,
  // A text, a search, a file and a commit message that name the command.
  `echo "${IMPORT} bank.json ${TRUST}"`,
  `grep -rn "bank-import.*trusted-restore" docs`,
  `rg -- '${TRUST}' src/cli`,
  `git commit -m "docs: say who runs ${IMPORT} ${TRUST}"`,
  `git log --grep "${IMPORT} ${TRUST}"`,
  lines("cat > notes.md <<'EOF'", `${IMPORT} bank.json ${TRUST}`, "EOF"),
  lines(`# ${IMPORT} bank.json ${TRUST}`, "ls"),
];

/** What the hook answers to one call, run as a host runs it. */
async function decision(
  toolName: string,
  input: Record<string, unknown>,
): Promise<{ readonly denied: boolean; readonly reason: string }> {
  const proc = Bun.spawn([process.execPath, HOOK], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  });
  proc.stdin.write(
    JSON.stringify({ hook_event_name: "PreToolUse", tool_name: toolName, tool_input: input }),
  );
  await proc.stdin.end();
  const text = (await new Response(proc.stdout).text()).trim();
  await proc.exited;
  if (text === "") return { denied: false, reason: "" };
  const out = (JSON.parse(text) as { hookSpecificOutput: Record<string, string> })
    .hookSpecificOutput;
  return {
    denied: out["permissionDecision"] === "deny",
    reason: out["permissionDecisionReason"] ?? "",
  };
}

describe("the import with the owner's flag", () => {
  test.each(REFUSED.map((command) => [command]))("refused: %s", (command) => {
    expect(runsPulseWrite(command)).toBe(true);
  });

  test.each(PASSES.map((command) => [command]))("passes: %s", (command) => {
    expect(runsPulseWrite(command)).toBe(false);
  });

  test.each(REFUSED_WITH_THE_FLAG_ELSEWHERE.map((command) => [command]))(
    "refused too: %s",
    (command) => {
      expect(runsPulseWrite(command)).toBe(true);
    },
  );

  test.each(COMPUTED.map((command) => [command]))("left to the program: %s", (command) => {
    expect(runsPulseWrite(command)).toBe(false);
  });

  // Not on macOS, whose bash is too old for `$'\\U...'`, nor on Windows.
  test.skipIf(process.platform !== "linux").each(COMPUTED.map((command) => [command]))(
    "refused by the program with the words a shell makes of: %s",
    async (command) => {
      const stub = 'o2b() { for word in "$@"; do printf "word:%s\\n" "$word"; done; }';
      const proc = Bun.spawn(["bash", "--noprofile", "--norc", "-c", lines(stub, command)], {
        env: { PATH: "/usr/bin:/bin", ...SHELL_VALUES },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
      });
      const words = (await new Response(proc.stdout).text())
        .split("\n")
        .filter((line) => line.startsWith("word:"))
        .map((line) => line.slice("word:".length));
      expect(words).toEqual(["brain", "bank-import", "bank.json", TRUST]);
      expect(ownerVerbIn(words)).toMatchObject({
        name: `brain bank-import ${TRUST}`,
        writes: true,
      });
    },
  );

  // What the shell makes of the commands above, as the program gets it.
  test.each([
    [["bank.json", TRUST]],
    [[TRUST, "bank.json"]],
    [["bank.json", "--mode", "merge", TRUST, "--json"]],
    [["bank.json", "--agent", "--", TRUST]],
    [["bank.json", "--agent", "--help", TRUST]],
    [["bank.json", "--mode", "--", TRUST]],
    [["bank.json", "--vault", "--", TRUST]],
  ])("the program finds the owner's command in %j", (args) => {
    expect(ownerVerbIn(["brain", "bank-import", ...args])).toMatchObject({
      name: `brain bank-import ${TRUST}`,
      writes: true,
    });
  });

  test("the program lets an import without the flag, and the help, through", () => {
    expect(ownerVerbIn(["brain", "bank-import", "bank.json"])).toBeNull();
    expect(ownerVerbIn(["brain", "bank-import", TRUST, "--help"])?.writes).toBe(false);
  });

  test("both hosts' shell calls are answered, and the answer says whom the command is for", async () => {
    const trusted = ["o2b", "brain", "bank-import", "bank.json", TRUST];
    const calls: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      ["Bash", { command: `${IMPORT} bank.json ${TRUST}` }],
      ["exec_command", { cmd: `${IMPORT} bank.json ${TRUST}` }],
      ["shell", { command: trusted }],
      ["shell", { command: ["bash", "-lc", trusted.join(" ")] }],
    ];
    const answers = await Promise.all(calls.map(([tool, input]) => decision(tool, input)));
    for (const { denied, reason } of answers) {
      expect(denied).toBe(true);
      expect(reason).toContain(`${IMPORT} ${TRUST}`);
      expect(reason).toContain("gives the owner");
    }
    expect((await decision("Bash", { command: `${IMPORT} bank.json` })).denied).toBe(false);
    expect((await decision("shell", { command: trusted.slice(0, -1) })).denied).toBe(false);
  });
});
