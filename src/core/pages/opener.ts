/**
 * The opener of "show the board" (change task-board, WP18; design D11.4;
 * spec board-show "Openers run without a shell", "An opened program keeps
 * running").
 *
 *  - **What it starts.** Only the program the product names: the one
 *    `board_open_command` names (a JSON array: the program and its
 *    arguments, the target replacing the placeholder `{target}` inside its
 *    argument), else the platform's own opener: macOS `/usr/bin/open`,
 *    Windows `rundll32.exe url.dll,FileProtocolHandler` from
 *    `%SystemRoot%\System32`, other systems `xdg-open` found on `PATH`.
 *    The target is a path or a link the product built itself from fixed
 *    names (the HTML page in this device's state, the vault board's own
 *    file); it is one argument, never handed to a shell, never split.
 *  - **How.** The program is resolved to an absolute native executable
 *    first: a missing one is `not-found`, and a `.bat` or `.cmd` (only
 *    `cmd.exe` runs one) is refused as `shell-launcher` on every system;
 *    on Windows only `.exe` and `.com` are taken. It is started, with no
 *    shell and its standard streams closed, by a short launcher this
 *    runtime runs (`<runtime> -e`, as `spawnSelfDetached` does): the
 *    launcher starts the program detached (a session of its own), waits up
 *    to {@link OPENER_DEADLINE_MS} for it to exit, says what it saw, and
 *    exits; it never signals the program, and the program outlives it.
 *  - **What it answers.** Exit status 0: `opened`. A non-zero status:
 *    `opener-failed` with the status. Still running at the deadline:
 *    `opened` with the note `still-running` (a configured command may be
 *    the application itself), left running. A launcher that does not answer
 *    within the deadline and a grace of {@link LAUNCHER_GRACE_MS} is ended
 *    by the runtime (it is this product's own process, never the program)
 *    and answers `opener-failed`. So an opener returns within the deadline
 *    plus the grace, whatever the program does. In the shared MCP process
 *    both together fit in what is left of its stretch
 *    (`lock-wait-allowance.ts`): the deadline comes earlier there, and a
 *    program that runs past it is `still-running` as before.
 */

import { accessSync, constants, statSync } from "node:fs";
import { delimiter, extname, isAbsolute, join, resolve, win32 } from "node:path";

import type { BoardOpenCommand, OpenerProgram, OpenResult } from "../board/index.ts";
import { BOARD_OPEN_TARGET } from "../board/index.ts";
import { spendingSynchronousCommand } from "../lock-wait-allowance.ts";
import { bunStartFlags } from "../paths/index.ts";

export type { OpenerProgram, OpenResult };

/** The checkout or package this file runs from. */
const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");

/** How long the launcher waits for the program to exit (design D11.4). */
export const OPENER_DEADLINE_MS = 10_000;

/** How long past the deadline the launcher itself may take to answer. */
export const LAUNCHER_GRACE_MS = 5_000;

/**
 * The program `command` names, else the platform's opener; `null` for
 * `none` (open nothing).
 */
export function openerProgram(
  command: BoardOpenCommand,
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): OpenerProgram | null {
  if (command.kind === "none") return null;
  if (command.kind === "command") return { argv: [...command.argv] };
  if (platform === "darwin") return { argv: ["/usr/bin/open", BOARD_OPEN_TARGET] };
  if (platform === "win32") {
    const root = env["SystemRoot"] ?? env["SYSTEMROOT"] ?? "C:\\Windows";
    return {
      argv: [
        win32.join(root, "System32", "rundll32.exe"),
        "url.dll,FileProtocolHandler",
        BOARD_OPEN_TARGET,
      ],
    };
  }
  return { argv: ["xdg-open", BOARD_OPEN_TARGET] };
}

const SHELL_LAUNCHERS: ReadonlySet<string> = new Set([".bat", ".cmd"]);
const WINDOWS_NATIVE: ReadonlySet<string> = new Set([".exe", ".com"]);

function runnable(path: string, platform: NodeJS.Platform): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    if (platform !== "win32") accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The program's absolute path, or why it cannot be started. */
function resolveProgram(
  name: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): { readonly path: string } | { readonly reason: "not-found" | "shell-launcher" } {
  if (SHELL_LAUNCHERS.has(extname(name).toLowerCase())) return { reason: "shell-launcher" };
  const candidates: string[] = [];
  if (isAbsolute(name) || name.includes("/") || name.includes("\\")) {
    candidates.push(resolve(name));
  } else {
    const dirs = (env["PATH"] ?? env["Path"] ?? "").split(delimiter).filter((dir) => dir !== "");
    const names =
      platform === "win32" && extname(name) === "" ? [`${name}.exe`, `${name}.com`] : [name];
    for (const dir of dirs) for (const each of names) candidates.push(join(dir, each));
  }
  const found = candidates.find((path) => runnable(path, platform));
  if (found === undefined) return { reason: "not-found" };
  if (platform === "win32" && !WINDOWS_NATIVE.has(extname(found).toLowerCase())) {
    return { reason: "shell-launcher" };
  }
  return { path: found };
}

/** How the launcher starts the program: detached, no shell, its streams closed. */
const PROGRAM_SPAWN_OPTIONS = Object.freeze({
  detached: true,
  shell: false,
  stdio: "ignore",
  windowsHide: true,
});

/** The variable that carries the program, its options and the deadline to the launcher. */
const OPENER_PAYLOAD_ENV = "O2B_OPENER_PAYLOAD";

/**
 * The launcher, run as `<runtime> -e <this>` (only `node:child_process`
 * and `node:fs`): it starts the program with the options it is given,
 * prints `exit:<status>`, `signal:<name>`, `error:<code>` or `running`
 * once, and ends by itself; the program, detached, outlives it.
 */
const OPENER_LAUNCHER = [
  `const { spawn } = require("node:child_process");`,
  `const { writeSync } = require("node:fs");`,
  `const env = { ...process.env };`,
  `const p = JSON.parse(env[${JSON.stringify(OPENER_PAYLOAD_ENV)}] ?? "{}");`,
  `delete env[${JSON.stringify(OPENER_PAYLOAD_ENV)}];`,
  `let said = false;`,
  `let child = null;`,
  `let timer = null;`,
  // Once it has said what it saw, nothing holds the launcher: the timer is
  // cleared and the program, detached, no longer keeps it alive, so it
  // ends by itself and the program runs on.
  `const say = (text) => { if (said) return; said = true; writeSync(1, text); if (timer !== null) clearTimeout(timer); if (child !== null) child.unref(); };`,
  `const failed = (e) => say("error:" + String((e && (e.code || e.message)) || e));`,
  `try { child = spawn(p.argv[0], p.argv.slice(1), { ...p.options, env }); } catch (e) { failed(e); }`,
  `if (child !== null && !said) {`,
  `  child.on("error", failed);`,
  `  child.on("exit", (code, signal) => say(code === null ? "signal:" + String(signal) : "exit:" + String(code)));`,
  `  timer = setTimeout(() => say("running"), p.deadlineMs);`,
  `}`,
].join("\n");

/** What the launcher printed, as an answer. */
function answerOf(out: string, program: string, timedOut: boolean): OpenResult {
  if (out === "exit:0") return { result: "opened", program };
  if (out === "running") return { result: "opened", program, note: "still-running" };
  if (out.startsWith("exit:")) {
    return { result: "opener-failed", program, reason: `exit status ${out.slice(5)}` };
  }
  if (out.startsWith("signal:")) {
    return { result: "opener-failed", program, reason: `ended by ${out.slice(7)}` };
  }
  if (out === "error:ENOENT") return { result: "opener-failed", program, reason: "not-found" };
  if (out.startsWith("error:")) return { result: "opener-failed", program, reason: out.slice(6) };
  return {
    result: "opener-failed",
    program,
    reason: timedOut ? "the launcher did not answer" : "the launcher failed",
  };
}

/**
 * Start `program` with `target` in place of its placeholder (see the
 * module docblock). Never throws; returns within the deadline and the
 * launcher's grace.
 */
export function openTarget(
  program: OpenerProgram,
  target: string,
  options: {
    /** The absolute path of the runtime that runs the short launcher. */
    readonly runtimePath: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly platform?: NodeJS.Platform;
    readonly deadlineMs?: number;
  },
): OpenResult {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const deadlineMs = options.deadlineMs ?? OPENER_DEADLINE_MS;
  const [name = "", ...args] = program.argv;
  const resolved = resolveProgram(name, env, platform);
  if ("reason" in resolved)
    return { result: "opener-failed", program: name, reason: resolved.reason };
  const argv = [
    resolved.path,
    ...args.map((arg) => arg.replaceAll(BOARD_OPEN_TARGET, () => target)),
  ];
  try {
    const run = spendingSynchronousCommand(deadlineMs + LAUNCHER_GRACE_MS, (allowedMs) =>
      Bun.spawnSync({
        cmd: [options.runtimePath, ...bunStartFlags(REPO_ROOT, platform), "-e", OPENER_LAUNCHER],
        // The launcher runs in the root folder; the target is an absolute path or a link.
        cwd: platform === "win32" ? resolve("\\") : "/",
        env: {
          ...env,
          [OPENER_PAYLOAD_ENV]: JSON.stringify({
            argv,
            options: PROGRAM_SPAWN_OPTIONS,
            // The launcher keeps its grace, or half of what is allowed where that is less.
            deadlineMs: Math.min(
              deadlineMs,
              Math.max(allowedMs - LAUNCHER_GRACE_MS, Math.floor(allowedMs / 2)),
            ),
          }),
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
        timeout: allowedMs,
      }),
    );
    return answerOf(run.stdout.toString().trim(), resolved.path, run.exitedDueToTimeout === true);
  } catch (err) {
    return {
      result: "opener-failed",
      program: resolved.path,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}
