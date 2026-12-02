#!/usr/bin/env -S bun
/**
 * PreToolUse hook: the write gate of the pulse board.
 *
 * A subagent or a child session may read the board but never write it,
 * and no agent runs a writing subcommand of `o2b brain pulse` from a
 * shell, because the verb records the owner's own authority. The MCP
 * server refuses a child session's write itself when it sees the role
 * variable; this hook holds the cases the server cannot see.
 *
 * Order:
 *   1. The tool name. Any name other than `brain_pulse` (alone or
 *      after a prefix ending in `__`) and the shell tools `Bash`,
 *      `exec_command` and `shell` exits silently before anything else is
 *      looked at, since some hosts run pre-tool hooks for every tool.
 *   2. A `brain_pulse` call whose `tool_input.op` is `write` is denied
 *      when the payload carries a non-empty `agent_id` (the host's
 *      subagent marker) or this process's environment sets
 *      `OPEN_SECOND_BRAIN_SESSION_ROLE` to `child`. A read, and every call
 *      of a main session, passes.
 *   3. A shell call whose command line runs `o2b brain pulse answer`,
 *      `done`, `withdraw`, `reopen`, `checkpoint`, `rename` (the owner's
 *      rename of a project's letters, design D3), `name` (a project's
 *      display name), `order` (the owner's order of the projects, change
 *      pulse-project-order) or `adopt` (the owner's placement of a 2.2.0
 *      group, change pulse-project-names), or the settings verb's `set` or
 *      `unset` of `pulse.project_names` or `pulse.project_order` under any
 *      spelling the settings command takes, is denied for every
 *      agent, the main thread included (`runsPulseWrite` in
 *      hooks/lib/detect.ts, whose header states the grammar). The command
 *      is `tool_input.command` for `Bash`, and `cmd` or `command` (a
 *      string, or an argument array) for `exec_command` and `shell`, read
 *      as hooks/lib/transcript.ts reads a Codex shell call. An array that
 *      starts a shell (`sh`, `bash`, `zsh`, `dash`, `ksh`, with or without
 *      a folder or `.exe`, optionally after `env`) with an option cluster
 *      holding `c` (`-c`, `-lc`, `-ec`, `-l -c`, `--login -c`,
 *      `-euo pipefail -c`) is read as its script. An array whose program
 *      is a Windows shell (`cmd`, `powershell`, `pwsh`, without `.exe`
 *      and without case) is read like any other array, as its words, and
 *      the matcher judges the whole text after the program coarsely: a
 *      call that holds the verb anywhere is denied, also as data. Any
 *      other array is read as its words, each quoted as one shell word.
 *   4. A shell call, read the same way, that runs the board's shell bridge
 *      `o2b tool-call brain_pulse` whose effective `op` is `write` (its
 *      flags and values read as the bridge itself reads them, the last
 *      `op` kept: `runsPulseToolWrite` in hooks/lib/detect.ts) is denied
 *      when the payload carries a non-empty `agent_id` or the environment
 *      names a child session, as the tool's own write is in item 2 (change
 *      stale-session-after-update, design D7.3). A read through the bridge,
 *      another tool, and every call of a main session pass.
 *
 * The shell matcher sees segments split on unquoted `;`, `&`, `|` and line
 * ends, subshells, groups, command substitutions, the shell keywords that
 * start a compound command (`if`, `then`, `do`, `else`, `elif`,
 * `while`, `until`, and the shell's negation word), launchers with their flags (`time`, `command`, `exec`,
 * `nohup`, `builtin`, the privilege launcher, `env` with its lone `-`, and
 * a few more), variable assignments (an empty one included), package
 * runners (`npx`, `bunx`, `pnpm exec`, `bun x`) and a runner's command
 * string (the short and the long flag that carry it), a runtime in front
 * of a path (`bun`, `node`), every word as the shell passes it after quote
 * removal (single and double quotes, a backslash, ANSI-C quoting `$'...'`
 * with its escapes and its value cut at the first NUL an escape decodes
 * to, locale quoting `$"..."`), a word the shell computes when it runs
 * (a variable, a substitution, a glob, a brace expansion) read in every
 * way it may expand where the verb's words stand (a word its literal
 * start allows, no word, several words after the binary written out, and for a
 * program word each launcher, runner, runtime or shell with its own
 * flags), a word split at an unquoted `$IFS` read as its fields too, a
 * shell or `eval` inside the
 * command string, to a depth of three, and a here-string that feeds a
 * shell its script (`bash <<< '...'`), also one inside the command string
 * (`bash -c bash <<< '...'`). Inside a Windows shell (`cmd`, `powershell`,
 * `pwsh`, in the string and in an array) the gate is coarse: it extracts
 * no script, reads every word after the program as one text, and denies
 * any call whose text holds the verb written as words, also as data
 * (`cmd /c echo "o2b brain pulse done 5"`); the reading subcommands
 * pass.
 * Accepted misses, held by the rule in
 * the server instructions: a script file that runs the verb, an alias or a
 * shell function, the binary held together with more words of the
 * command in one variable or produced with them by one expansion (`$C`
 * holding the whole verb), a computed program that is a Windows shell, a
 * runtime or launcher started through a name the matcher does not list,
 * and a shell that reads its script from a pipe or a redirected file
 * (an echo piped into it, a script file fed to its standard input). A line of a here-document that starts
 * with the verb is denied even when the document is data; that is accepted
 * too.
 *
 * Guarantees:
 *   - SILENT BY DEFAULT: every pass prints nothing, so the call proceeds
 *     through the normal permission flow; an explicit allow would
 *     pre-approve calls this hook has no say over.
 *   - THE DENY CHANNEL: `hookSpecificOutput.permissionDecision: "deny"` on
 *     stdout, the one deny channel that survives the fail-soft
 *     `scripts/o2b-hook` dispatcher.
 *   - CHEAP: it reads the payload and one environment variable, and no
 *     store, vault or file; the hosts' declared timeout is the outer
 *     bound, so no self-watchdog is armed.
 *   - FAIL-OPEN: a payload that cannot be read or has another shape
 *     prints nothing. What the hook cannot see (the accepted misses above,
 *     a host that does not run the hook) falls back to the rule in the
 *     server instructions.
 *   - BOUNDED: on those paths an agent can still run an owner's command,
 *     and its record carries human authority that no fold can tell from
 *     the owner's; so the claim that only the owner names, orders or
 *     adopts is made for the paths that are enforced (`brain_settings`,
 *     the settings fold, the quote check of a relayed name, and this hook
 *     where it runs) and no other (change pulse-project-names, D4.3).
 */

import { PULSE_CHILD_ROLE, SESSION_ROLE_ENV } from "../src/core/pulse/constants.ts";
import { runsPulseToolWrite, runsPulseWrite, shellScriptOf } from "./lib/detect.ts";
import { asHookPayload, readHookInput } from "./lib/stdin.ts";

const PRE_TOOL_USE_EVENT = "PreToolUse";

/** The board tool, bare or after a server prefix ending in `__`. */
const PULSE_TOOL_RE = /(?:^|__)brain_pulse$/;

/** The shell tools the tree knows (Claude Code `Bash`, Codex `exec_command` and `shell`). */
const SHELL_TOOL_NAMES: ReadonlySet<string> = new Set(["Bash", "exec_command", "shell"]);

/** An argument that a POSIX shell reads as one word without quotes. */
const PLAIN_WORD_RE = /^[A-Za-z0-9_\-./:=@%+,]+$/;

/** One argument written as a POSIX shell word, so the joined line keeps the array's words. */
function shellQuoted(word: string): string {
  return PLAIN_WORD_RE.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;
}

const SUBAGENT_WRITE_REASON =
  "A subagent or child session may read the pulse board but not write it: " +
  "put the question for the owner into your report.";

const SHELL_WRITE_REASON =
  "o2b brain pulse answer, done, withdraw, reopen, checkpoint, rename, name, order and " +
  "adopt, and o2b brain settings set and unset of pulse.project_names and " +
  "pulse.project_order, record the owner's own authority: an agent writes the board with " +
  "brain_pulse.";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** The command line of a shell call, or null when the input has another shape. */
function shellCommandOf(toolName: string, input: Record<string, unknown>): string | null {
  if (toolName === "Bash") return typeof input.command === "string" ? input.command : null;
  if (typeof input.cmd === "string") return input.cmd;
  if (typeof input.command === "string") return input.command;
  if (Array.isArray(input.command)) {
    const argv = input.command.filter((x): x is string => typeof x === "string");
    // A shell around one script (optionally after `env`): the script is the
    // command line. Any other array runs its program directly, so its words
    // are matched as they are, each quoted as one shell word (a Windows
    // shell's words included: the matcher judges their whole text).
    return shellScriptOf(argv) ?? argv.map(shellQuoted).join(" ");
  }
  return null;
}

/** The deny reason for this call, or null when it passes. */
function denyReason(
  toolName: string,
  input: Record<string, unknown>,
  agentId: unknown,
): string | null {
  const subagent = typeof agentId === "string" && agentId.length > 0;
  const child = process.env[SESSION_ROLE_ENV] === PULSE_CHILD_ROLE;
  if (PULSE_TOOL_RE.test(toolName)) {
    if (input.op !== "write") return null;
    return subagent || child ? SUBAGENT_WRITE_REASON : null;
  }
  const command = shellCommandOf(toolName, input);
  if (command === null) return null;
  if (runsPulseWrite(command)) return SHELL_WRITE_REASON;
  // The shell bridge writes as the tool does (change
  // stale-session-after-update, design D7.3): denied where the tool's own
  // write is.
  return (subagent || child) && runsPulseToolWrite(command) ? SUBAGENT_WRITE_REASON : null;
}

function emitDeny(reason: string): void {
  const out = {
    hookSpecificOutput: {
      hookEventName: PRE_TOOL_USE_EVENT,
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
  };
  process.stdout.write(JSON.stringify(out) + "\n");
}

async function main(): Promise<void> {
  let raw: unknown;
  try {
    raw = await readHookInput();
  } catch {
    return; // unreadable payload: nothing to gate, fail open
  }
  const payload = asHookPayload(raw);
  const toolName = typeof payload.tool_name === "string" ? payload.tool_name : "";
  if (!PULSE_TOOL_RE.test(toolName) && !SHELL_TOOL_NAMES.has(toolName)) return;
  const input = asRecord(payload.tool_input);
  if (input === null) return;
  const reason = denyReason(toolName, input, payload.agent_id);
  if (reason !== null) emitDeny(reason);
}

main().catch(() => {
  // Never crash the runtime; a hook failure lets the call proceed.
});
