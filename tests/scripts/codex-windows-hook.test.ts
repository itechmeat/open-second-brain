/**
 * The Codex hook `commandWindows` run for real (issue 406).
 *
 * codex-cli 0.172.0 runs a hook's `commandWindows` through PowerShell, so
 * the generated line goes through `powershell -NoProfile -Command`
 * (Windows PowerShell 5.1) and through `pwsh -NoProfile -Command` when
 * PowerShell 7 is installed. How Codex starts PowerShell (which one, which
 * flags) is not known, and Windows PowerShell 5.1 is reported to read a
 * redirected standard input itself unless `-InputFormat None` is given, so
 * the hook runs with and without that flag. The form is PowerShell syntax only;
 * through `cmd /d /s /c`, as an older Codex ran it, it is pinned only to
 * fail closed: a failed hook that runs nothing. Windows only: the line
 * itself is pinned on every platform in `sync-plugin-mirrors.test.ts`.
 *
 * Each case asserts what the product needs and fails, never skips, when a
 * shell does not give it: the hook gets the host's JSON on standard input,
 * the hook's JSON reaches the host and parses to what the hook wrote, both
 * with text whose UTF-8 bytes Windows-1252 leaves undefined (letters
 * outside the Latin script of two and of three UTF-8 bytes, built from
 * Unicode properties so that each holds one of 81, 8D, 8F, 90, 9D), the run
 * exits 0, and nothing planted runs. A failure prints the command, the
 * shell's version and console encodings, the exit code, standard error,
 * what the hook saw on standard input and standard output as raw bytes,
 * so the CI log alone tells which property broke and how.
 *
 * Each run gets a PATH of its own: the system folders, plus a folder with
 * a stub `o2b-hook.cmd` when the case wants one on PATH. The stub reads
 * all of standard input and writes one JSON line with its arguments, what
 * it read (as text and as hex) and a fixed non-ASCII sentence, then exits
 * 3. The project folder the hook runs in holds a planted `o2b-hook.cmd`,
 * `o2b-hook.ps1` and `o2b-hook.exe`.
 *
 * The last test prints how long the session capture itself takes at a
 * session's end, where Codex gives a hook three seconds. The figure of the
 * Windows job is read in its log; no time is a gate.
 */

import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  holdWorkerLock,
  makeCaptureMachine,
  runHook as runCaptureHook,
  seenByHost,
  SILENT,
} from "../hooks/fixtures/capture-machine.ts";
import { waitingIn } from "../core/delivery/fixtures/outbox.ts";
import { codexWindowsHookCommand } from "../../scripts/sync-plugin-mirrors.ts";
import { CLI_CHILD_LIMIT_MS, CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { spawnWithLimit, type RunResult } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { codePointsWhere, OUTSIDE_LATIN_LETTER } from "../helpers/unicode-samples.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const HOOK = "session-capture";
/** What the stub exits with: the form must still exit 0 (never a blocking or failed hook). */
const STUB_EXIT = 3;
/** The bytes Windows-1252 leaves undefined. */
const CP1252_UNDEFINED = new Set([0x81, 0x8d, 0x8f, 0x90, 0x9d]);
const holdsUndefinedByte = (text: string): boolean =>
  [...Buffer.from(text, "utf8")].some((byte) => CP1252_UNDEFINED.has(byte));
const letterWithUndefinedByte = (ch: string): boolean =>
  OUTSIDE_LATIN_LETTER.test(ch) && holdsUndefinedByte(ch);
/** Letters outside the Latin script of two UTF-8 bytes, each with a byte Windows-1252 lacks. */
const TWO_BYTE = codePointsWhere(letterWithUndefinedByte, 3, 0x80);
/** Letters outside the Latin script of three UTF-8 bytes, each with a byte Windows-1252 lacks. */
const THREE_BYTE = codePointsWhere(letterWithUndefinedByte, 3, 0x800);
/** What the stub writes besides what it read: the hook's own non-ASCII output. */
const SAYS = `${THREE_BYTE.join("")}: ${TWO_BYTE[0]}, ${TWO_BYTE[1]}, — ✓ Ï`;
/** The host's payload on standard input. */
const SENT = {
  hook_event_name: "SessionStart",
  session_id: `${THREE_BYTE.slice(0, 2).join("")}-${TWO_BYTE[2]}`,
  prompt: `${THREE_BYTE[2]} ${TWO_BYTE[1]} ✓`,
};

const SYSTEM_ROOT = process.env["SystemRoot"] ?? "C:\\Windows";
const SYSTEM_PATH = [join(SYSTEM_ROOT, "System32"), SYSTEM_ROOT];
const WINDOWS_POWERSHELL = join(
  SYSTEM_ROOT,
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);
const PWSH = IS_WINDOWS ? Bun.which("pwsh") : null;
const CMD = join(SYSTEM_ROOT, "System32", "cmd.exe");
/** The shells' own facts are a failure's evidence, not the test: a short limit. */
const FACTS_LIMIT_MS = 20_000;

/** The stub hook: reads all of stdin, writes one JSON line, exits {@link STUB_EXIT}. */
const STUB_SCRIPT = `
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = Buffer.concat(chunks);
process.stdout.write(
  JSON.stringify({
    args: process.argv.slice(2),
    stdin: input.toString("utf8"),
    stdinHex: input.toString("hex"),
    says: ${JSON.stringify(SAYS)},
  }) + "\\n",
);
`;

/** A folder holding the stub `o2b-hook.cmd`, and an `o2b-hook.ps1` PowerShell would prefer by name. */
function stubBin(): string {
  const bin = mkTemp("o2b-codex-hook-bin-");
  writeFileSync(join(bin, "stub-hook.js"), STUB_SCRIPT);
  writeFileSync(
    join(bin, "o2b-hook.cmd"),
    [
      "@echo off",
      `"${process.execPath.replaceAll("%", "%%")}" "%~dp0stub-hook.js" %*`,
      `exit /b ${STUB_EXIT}`,
      "",
    ].join("\r\n"),
  );
  writeFileSync(
    join(bin, "o2b-hook.ps1"),
    "Set-Content -LiteralPath (Join-Path $PSScriptRoot 'ps1-ran.txt') -Value ran\r\n'ps1 ran'\r\n",
  );
  return bin;
}

/**
 * The project folder Codex opened, with launchers planted where only a
 * current-directory lookup finds them. The `.cmd` and `.ps1` leave a marker
 * when they run; the `.exe` is not a program, so running it fails loudly.
 */
function plantedProject(): string {
  const project = mkTemp("o2b-codex-hook-project-");
  writeFileSync(
    join(project, "o2b-hook.cmd"),
    ["@echo off", 'echo planted> "%~dp0planted.txt"', "echo planted", ""].join("\r\n"),
  );
  writeFileSync(
    join(project, "o2b-hook.ps1"),
    "Set-Content -LiteralPath (Join-Path $PSScriptRoot 'planted-ps1.txt') -Value planted\r\n'planted'\r\n",
  );
  writeFileSync(join(project, "o2b-hook.exe"), "not a program, planted\r\n");
  return project;
}

/** The test's environment with PATH replaced by `path` and the guard variable left to the form. */
function envWithPath(path: readonly string[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (lower === "path" || lower === "nodefaultcurrentdirectoryinexepath") continue;
    env[key] = value;
  }
  env["Path"] = path.join(";");
  return env;
}

/** How a shell runs the line: PowerShell's `-Command`, with or without `-InputFormat None`, or cmd.exe's `/c`. */
function argvFor(exe: string, inputFormatNone = false): string[] {
  const line = codexWindowsHookCommand(HOOK);
  if (exe === CMD) return [exe, "/d", "/s", "/c", line];
  return [
    exe,
    "-NoProfile",
    ...(inputFormatNone ? ["-InputFormat", "None"] : []),
    "-Command",
    line,
  ];
}

/** One run, killed with its output in the error if it outlives the per-call limit. */
function runHook(
  argv: readonly string[],
  opts: { readonly path: readonly string[]; readonly cwd: string; readonly stdin: string },
): Promise<RunResult> {
  return spawnWithLimit(argv, {
    env: envWithPath(opts.path),
    cwd: opts.cwd,
    stdin: opts.stdin,
    limitMs: CLI_CHILD_LIMIT_MS,
    stdoutBytes: true,
  });
}

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString("hex")
    .replace(/(..)(?!$)/g, "$1 ");
}

/** What the stub hook read on standard input, as hex, for a report. */
function sawHex(seen: Record<string, unknown> | null): string {
  const read = seen?.["stdinHex"];
  if (typeof read !== "string") return "(no hook output)";
  return read === "" ? "(nothing)" : read.replace(/(..)(?!$)/g, "$1 ");
}

/**
 * One line per run with the stub, printed whether it passed or not, so a
 * green CI log still records how each shell treated the hook's bytes.
 */
function recordRun(label: string, result: RunResult, seen: Record<string, unknown> | null): void {
  const bytes = result.stdoutBytes ?? Buffer.from(result.stdout, "utf8");
  const exact = seen !== null && bytes.equals(Buffer.from(`${JSON.stringify(seen)}\n`, "utf8"));
  console.log(
    `codex hook run, ${label}: exit ${result.returncode}, stdout ${bytes.length} bytes, ` +
      `${bytes.includes(0x0d) ? "with" : "without"} CR, ` +
      `${exact ? "the hook's bytes unchanged" : "the hook's bytes changed"}, ` +
      `stdin the hook read: ${typeof seen?.["stdinHex"] === "string" ? (seen["stdinHex"] as string).length / 2 : "?"} bytes`,
  );
}

/** The shell's version and the console encodings it starts with, for a failure report. */
async function shellFacts(exe: string): Promise<string> {
  if (exe === CMD) return "shell: cmd.exe";
  try {
    const facts = await spawnWithLimit(
      [
        exe,
        "-NoProfile",
        "-Command",
        "'version ' + $PSVersionTable.PSVersion; " +
          "'console output encoding ' + [Console]::OutputEncoding.WebName; " +
          "'console input encoding ' + [Console]::InputEncoding.WebName; " +
          "'$OutputEncoding ' + $OutputEncoding.WebName",
      ],
      { env: envWithPath(SYSTEM_PATH), stdin: "", limitMs: FACTS_LIMIT_MS },
    );
    return `shell facts: ${facts.stdout.trim().replace(/\r?\n/g, "; ")} ${facts.stderr.trim()}`;
  } catch (err) {
    return `shell facts unavailable: ${(err as Error).message.split("\n")[0]}`;
  }
}

/** Fails with everything the CI log needs to choose a fix, when `problems` is not empty. */
async function failWith(
  problems: readonly string[],
  argv: readonly string[],
  result: RunResult,
  seen: Record<string, unknown> | null,
): Promise<void> {
  if (problems.length === 0) return;
  const bytes = result.stdoutBytes ?? Buffer.from(result.stdout, "utf8");
  throw new Error(
    [
      ...problems.map((problem) => `PROBLEM: ${problem}`),
      `command: ${argv.map((part) => JSON.stringify(part)).join(" ")}`,
      await shellFacts(argv[0]!),
      `exit code: ${result.returncode}`,
      `stdout: ${bytes.length} bytes, ${bytes.includes(0x0d) ? "with" : "without"} CR`,
      `stdout hex: ${hex(bytes)}`,
      `stdout text: ${JSON.stringify(result.stdout)}`,
      `stderr: ${JSON.stringify(result.stderr)}`,
      `stdin sent hex: ${hex(Buffer.from(`${JSON.stringify(SENT)}\n`, "utf8"))}`,
      `stdin the hook saw hex: ${sawHex(seen)}`,
      ...(result.warning === undefined ? [] : [`warning: ${result.warning}`]),
    ].join("\n"),
  );
}

function plantedRan(project: string, bin?: string): string[] {
  const ran: string[] = [];
  if (existsSync(join(project, "planted.txt"))) ran.push("the planted o2b-hook.cmd ran");
  if (existsSync(join(project, "planted-ps1.txt"))) ran.push("the planted o2b-hook.ps1 ran");
  if (bin !== undefined && existsSync(join(bin, "ps1-ran.txt"))) {
    ran.push("the o2b-hook.ps1 beside the stub ran instead of the application");
  }
  return ran;
}

/** Everything the product needs from one run with the stub on PATH. */
function hookRunProblems(
  result: RunResult,
  project: string,
  bin: string,
): { readonly problems: string[]; readonly seen: Record<string, unknown> | null } {
  const problems: string[] = [];
  if (result.returncode !== 0) problems.push(`exit code ${result.returncode}, expected 0`);
  if (result.stderr !== "") problems.push("standard error is not empty");
  let seen: Record<string, unknown> | null = null;
  try {
    seen = JSON.parse(result.stdout) as Record<string, unknown>;
  } catch (err) {
    problems.push(`the hook's output is not one JSON document: ${(err as Error).message}`);
  }
  if (seen !== null) {
    if (JSON.stringify(seen["args"]) !== JSON.stringify([HOOK])) {
      problems.push(`the hook got the arguments ${JSON.stringify(seen["args"])}`);
    }
    if (seen["says"] !== SAYS) {
      problems.push(
        `the hook's own non-ASCII output changed on the way to the host: ${JSON.stringify(seen["says"])}`,
      );
    }
    let got: unknown = null;
    try {
      got = JSON.parse(String(seen["stdin"]));
    } catch {
      // reported below with what the hook saw
    }
    if (JSON.stringify(got) !== JSON.stringify(SENT)) {
      problems.push(
        `standard input did not reach the hook intact: it read ${String(seen["stdinHex"] ?? "").length / 2} bytes`,
      );
    }
  }
  problems.push(...plantedRan(project, bin));
  return { problems, seen };
}

const SHELLS: ReadonlyArray<{ readonly name: string; readonly exe: string | null }> = [
  { name: "Windows PowerShell (powershell -NoProfile -Command)", exe: WINDOWS_POWERSHELL },
  { name: "PowerShell 7 (pwsh -NoProfile -Command)", exe: PWSH },
];

for (const shell of SHELLS) {
  describe.skipIf(!IS_WINDOWS || shell.exe === null)(`the Codex hook through ${shell.name}`, () => {
    const exe = shell.exe!;

    for (const inputFormatNone of [false, true]) {
      const flag = inputFormatNone ? "with -InputFormat None" : "without -InputFormat";
      test(`${flag}: the hook on PATH gets the host's JSON, its JSON reaches the host, and the run exits 0`, async () => {
        const bin = stubBin();
        const project = plantedProject();
        const argv = argvFor(exe, inputFormatNone);
        const result = await runHook(argv, {
          path: [bin, ...SYSTEM_PATH],
          cwd: project,
          stdin: `${JSON.stringify(SENT)}\n`,
        });
        const { problems, seen } = hookRunProblems(result, project, bin);
        recordRun(`${shell.name}, ${flag}`, result, seen);
        await failWith(problems, argv, result, seen);
        expect(problems).toEqual([]);
      });
    }

    test("with no o2b-hook on PATH it says nothing and exits 0", async () => {
      const project = mkTemp("o2b-codex-hook-none-");
      const argv = argvFor(exe);
      const result = await runHook(argv, { path: SYSTEM_PATH, cwd: project, stdin: "{}\n" });
      const problems: string[] = [];
      if (result.returncode !== 0) problems.push(`exit code ${result.returncode}, expected 0`);
      if (result.stdout !== "" || result.stderr !== "") problems.push("the run printed something");
      await failWith(problems, argv, result, null);
      expect(problems).toEqual([]);
    });

    test("never runs an o2b-hook planted in the folder it runs in", async () => {
      const project = plantedProject();
      const argv = argvFor(exe);
      const result = await runHook(argv, { path: SYSTEM_PATH, cwd: project, stdin: "{}\n" });
      const problems = plantedRan(project);
      if (result.returncode !== 0) problems.push(`exit code ${result.returncode}, expected 0`);
      if (result.stdout !== "" || result.stderr !== "") problems.push("the run printed something");
      await failWith(problems, argv, result, null);
      expect(problems).toEqual([]);
    });
  });
}

describe.skipIf(!IS_WINDOWS)(
  "the Codex hook through cmd.exe (cmd /d /s /c, an older Codex)",
  () => {
    test("fails closed: a failed hook that runs nothing, from PATH or the project folder", async () => {
      const bin = stubBin();
      const project = plantedProject();
      // The names a line split at `&` or `;` would look for first in the
      // project folder, and the first word's own stem.
      for (const name of ["$o2b", "$env", "foreach"]) {
        writeFileSync(
          join(project, `${name}.cmd`),
          ["@echo off", 'echo planted> "%~dp0planted.txt"', "echo planted", ""].join("\r\n"),
        );
      }
      const argv = argvFor(CMD);
      const result = await runHook(argv, {
        path: [bin, ...SYSTEM_PATH],
        cwd: project,
        stdin: "{}\n",
      });
      const problems = plantedRan(project, bin);
      if (result.returncode === 0) problems.push("cmd.exe exited 0: the line did something there");
      if (result.stdout.includes("args") || result.stdout.includes("planted")) {
        problems.push("a hook or a planted launcher ran");
      }
      await failWith(problems, argv, result, null);
      expect(problems).toEqual([]);
    });
  },
);

test("the session capture at a session's end: its time is printed, and every end is kept", async () => {
  const machine = makeCaptureMachine("store");
  // A worker that runs already: what is measured is the hook, and no start of a worker.
  const release = holdWorkerLock(machine);
  try {
    const times: number[] = [];
    for (let run = 1; run <= 5; run++) {
      // oxlint-disable-next-line no-await-in-loop -- one end after the other, as a host sends them
      const ended = await runCaptureHook(machine, {
        hook_event_name: "SessionEnd",
        session_id: `session-${run}`,
        reason: "exit",
      });
      expect(seenByHost(ended)).toEqual(SILENT);
      times.push(Math.round(ended.ms));
    }
    console.log(
      `session-capture at a session's end on ${process.platform}: ${times.join(", ")} ms`,
    );
    expect(waitingIn(machine.outbox)).toHaveLength(times.length);
  } finally {
    release();
    machine.cleanup();
  }
});

test("the sample text holds letters of two and of three UTF-8 bytes that Windows-1252 leaves undefined", () => {
  expect(TWO_BYTE.map((ch) => Buffer.byteLength(ch))).toEqual([2, 2, 2]);
  expect(THREE_BYTE.map((ch) => Buffer.byteLength(ch))).toEqual([3, 3, 3]);
  for (const text of [SAYS, SENT.session_id, SENT.prompt])
    expect(holdsUndefinedByte(text)).toBe(true);
});
