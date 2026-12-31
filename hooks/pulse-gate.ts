#!/usr/bin/env -S bun
/**
 * PreToolUse hook: the write gate of the pulse board and of the owner's
 * commands.
 *
 * A subagent or a child session may read the board but never write it,
 * and no agent runs a command that records the owner's own authority
 * (`OWNER_VERBS` in `src/core/store/constants.ts`) from a shell, nor posts to
 * the pulse page. The program refuses such a command itself when nothing
 * shows that the owner makes the call (`ownerCall` in `src/cli/helpers.ts`),
 * and the MCP server refuses a child session's write when it sees the role
 * variable; this hook answers before anything runs, where the command is
 * written out, and holds the cases neither can see.
 * It also tells a main session of that variable when it starts another
 * agent session from its shell (item 6).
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
 *   3. A shell call whose command line runs one of the owner's commands,
 *      written out, is denied for every agent, the main thread included
 *      (`pulseWriteCause` in hooks/lib/detect.ts, whose header states the
 *      grammar), and so is one whose text states that the owner makes the
 *      call (`ownerStatementCause` there): that statement is the owner's
 *      alone. A command with a word the shell computes, or in a script
 *      file, passes here and is judged by the program. The command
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
 *      The body of a here-document that only a plain file writer consumes
 *      (`cat > f <<'EOF'`, `tee f <<'EOF'`, `> f <<'EOF'`), in a command
 *      line that runs nothing else of note and that the matcher can place
 *      with certainty, is data and is not matched; the body of any other
 *      here-document is matched, line by line, as it always was (item 8
 *      of the matcher's header).
 *   4. A shell call, read the same way, that runs the board's shell bridge
 *      `o2b tool-call brain_pulse` whose effective `op` is `write` (its
 *      flags and values read as the bridge itself reads them, the last
 *      `op` kept: `runsPulseToolWrite` in hooks/lib/detect.ts) is denied
 *      when the payload carries a non-empty `agent_id` or the environment
 *      names a child session, as the tool's own write is in item 2 (change
 *      stale-session-after-update, design D7.3). A read through the bridge,
 *      another tool, and every call of a main session pass.
 *   5. A shell call whose command text names an address of the pulse
 *      page's write routes is denied for every agent, the main thread
 *      included (`runsPulsePagePost` in hooks/lib/detect.ts; change
 *      pulse-notices, design D8): on a loopback bind without a token a
 *      post to the page ends a notice or replaces the order of the
 *      projects with the owner's authority. The text is the one items 3
 *      and 4 read, an argument array with the words beside its shell's
 *      script as well, and the body of a here-document that item 3 holds
 *      to be data is left out. It is matched as one string, with no shell
 *      parsing: quotes, segments and programs are not read, so the address
 *      is found whatever client holds it (`curl`, `wget`, a runtime's
 *      one-line script, a Windows shell), and also where it is only data.
 *      Besides the text as it is, a copy of it from which every
 *      backslash-newline pair and every single and double quote character
 *      is removed is judged as well, and a match in either denies: the
 *      shell joins the parts a quote or a line continuation separates into
 *      one word, so an address written across them is found. A backtick,
 *      white space and everything else still split the run.
 *      The address is a colon; a port from 7857 to 7866, the page's
 *      default port and the nine it moves to, written with any number of
 *      leading zeros and not followed by a digit; any
 *      run of characters that are neither white space nor a quote (`'`,
 *      `"`, a backtick); then `/seen` or `/order`, not followed by a
 *      letter, a digit or one of `_`, `-`, `.`, `%`, `/`. The rule names no
 *      host and no method: every spelling of a loopback address, a
 *      wildcard address and a published host name written with the port
 *      match alike, and a `GET` of those paths is denied too (the page
 *      answers it `405` anyway). Every read passes: `/`, `/board.json`,
 *      `/events`, `/health`, the manifest and the icons, and any address
 *      on another port.
 *      Accepted misses of item 5, held by the rule of the instructions
 *      ("nor posts to the pulse page"): a page on a port outside 7857 to
 *      7866 (all ten taken, so that the system chose one); a published
 *      host name written without the port; an address the shell computes
 *      when it runs (a port or a path in a variable, a substitution, a
 *      string put together from parts by a program or a variable); a
 *      client that writes the request itself on a socket it opens (`nc`,
 *      bash's `/dev/tcp`); a script file written earlier and
 *      run later; a client that takes the address from a file or from
 *      standard input; a browser automation tool; a proxy or a port
 *      forward to the page; an address the client rewrites by its own
 *      options (`--connect-to`, `--resolve` with another port, a proxy
 *      option), where the command names another address; a host whose
 *      pre-tool hook does not run or
 *      does not see shell calls. Accepted false denials of item 5: a
 *      command that names the address as data (a search pattern, an
 *      `echo`, a commit message, a here-document the gate cannot hold to
 *      be data), and a call to another program of the machine that listens
 *      on one of the ten ports and has a route that ends in `/seen` or
 *      `/order`.
 *   6. A shell call that passed and starts an agent host headless
 *      (`claude -p`, `codex exec`, the table of `core/install`) while its
 *      text does not name `OPEN_SECOND_BRAIN_SESSION_ROLE` is answered with
 *      one line that names the variable, once per session
 *      (hooks/lib/headless-start.ts; change lighter-faster-context, design
 *      D8). The line carries no decision, so the call always runs. A
 *      subagent and a child session get none.
 *
 * What the shell matcher reads, and how a here-document is told from a
 * command, is stated once, in the header of the matcher in
 * hooks/lib/detect.ts (items 1 to 8 and 11). Inside a Windows shell (`cmd`,
 * `powershell`, `pwsh`, in the string and in an array) the gate is coarse:
 * it denies any call whose text holds a verb written as words, also as data
 * (`cmd /c echo "o2b brain pulse done 5"`); the reading subcommands pass.
 *
 * Guarantees:
 *   - SILENT BY DEFAULT: every pass but the line of item 6 prints nothing,
 *     so the call proceeds through the normal permission flow; an explicit
 *     allow would pre-approve calls this hook has no say over.
 *   - THE ANSWER NAMES ITS CAUSE: a refused shell call is answered with the
 *     words that were read as the verb and their line, so that a false
 *     alarm shows. Words of the verb are repeated, and the name of a
 *     variable that is a whole word; any other computed word is written
 *     `<computed word>`, since the text of a command may hold a secret.
 *   - THE DENY CHANNEL: `hookSpecificOutput.permissionDecision: "deny"` on
 *     stdout, the one deny channel that survives the fail-soft
 *     `scripts/o2b-hook` dispatcher.
 *   - CHEAP: it reads the payload and one environment variable, and no
 *     store, vault or file, but for the line of item 6: a command that names
 *     an agent host loads the table, and a headless start reads and writes
 *     the session's hook state. The hosts' declared timeout is the outer
 *     bound, so no self-watchdog is armed. The matcher's work is bounded
 *     well inside it, and a command past that bound is refused.
 *   - FAIL-OPEN: a payload that cannot be read or has another shape
 *     prints nothing. What the hook cannot see (a host that does not run
 *     it, a word the shell computes) is the program's to refuse.
 *   - BOUNDED: together they stop a mistake and overreach of an agent, not
 *     a program of the same account that means to pass for the owner: an
 *     agent that brings the owner's statement in from a file, or an older
 *     copy of the product called with computed words, still records with
 *     human authority, which no fold can tell from the owner's.
 */

import { OWNER_VERBS } from "../src/core/store/constants.ts";
import {
  ownerStatementCause,
  pulsePagePostCause,
  pulseToolWriteCause,
  pulseWriteCause,
  shellScriptOf,
} from "./lib/detect.ts";
import { childSession } from "./lib/child-session.ts";
import { asHookPayload, readHookInput } from "./lib/stdin.ts";
import { armHookLockWait } from "./lib/lock-wait.ts";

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

/** The first look for item 6: a command without a host's program and a word behind it loads nothing. */
const HOST_NAMED_RE =
  /(?<![\w.-])(?:aider|claude|codex|copilot|gemini|grok|hermes|kiro-cli|opencode|pi|zcode)(?:\.\w+)?["']?\s/i;

const SUBAGENT_WRITE_REASON =
  "A subagent or child session may read the pulse board but not write it: " +
  "put the question for the owner into your report.";

/** The owner's commands in words, from the one table: `o2b brain rules classify, o2b view accept`. */
const ownerCommands = (): string =>
  OWNER_VERBS.map(({ words, onlyWith, operand, writesWith }) => {
    const lead = words.map((place) => place.join("|")).join(" ");
    const flag = [onlyWith, writesWith]
      .map((name) => (name === undefined ? "" : ` ${name}`))
      .join("");
    return `o2b ${lead}${flag}${operand === undefined ? "" : " (of what is the owner's)"}`;
  }).join(", ");

const shellWriteReason = (): string =>
  `These commands act with the owner's own authority: ${ownerCommands()}. An agent writes the ` +
  "board with brain_pulse, classifies rules with brain_rules, and gives the owner any other " +
  "of them to type.";

const OWNER_STATEMENT_REASON =
  "The flag that tells o2b the owner makes a call is the owner's own statement, and in an agent's " +
  "command it is false. Give the owner the command to type instead.";

const PAGE_POST_REASON =
  "A post to the pulse page (the order of the projects, a notice marked seen) records the " +
  "owner's own authority: only the owner writes through the page.";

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
  // An argument array under either key (`cmd` or `command`), as the
  // header promises for `exec_command` and `shell`.
  const argv = (Array.isArray(input.cmd) ? input.cmd : input.command) as unknown;
  if (Array.isArray(argv)) {
    const words = argv.filter((x): x is string => typeof x === "string");
    // A shell around one script (optionally after `env`): the script is the
    // command line. Any other array runs its program directly, so its words
    // are matched as they are, each quoted as one shell word (a Windows
    // shell's words included: the matcher judges their whole text).
    return shellScriptOf(words) ?? words.map(shellQuoted).join(" ");
  }
  return null;
}

/**
 * What an argument array holds beside the script its shell runs (the
 * shell's own words and the script's positional parameters), joined by
 * spaces; empty for a string under either key and for an array that is
 * read as its words already. The rules of items 3 and 5 that judge text read
 * these words too.
 */
function wordsBesideScript(toolName: string, input: Record<string, unknown>): string {
  if (toolName === "Bash" || typeof input.cmd === "string" || typeof input.command === "string")
    return "";
  const argv = (Array.isArray(input.cmd) ? input.cmd : input.command) as unknown;
  if (!Array.isArray(argv)) return "";
  const words = argv.filter((x): x is string => typeof x === "string");
  const script = shellScriptOf(words);
  return script === null ? "" : words.filter((word) => word !== script).join(" ");
}

/**
 * Whether a subagent or a child session makes this call. Asked only once
 * the call is known to write the board, so an ordinary shell call does not
 * load the board's constants.
 */
async function isDelegated(agentId: unknown): Promise<boolean> {
  if (typeof agentId === "string" && agentId.length > 0) return true;
  const { PULSE_CHILD_ROLE, SESSION_ROLE_ENV } = await import("../src/core/pulse/constants.ts");
  return process.env[SESSION_ROLE_ENV] === PULSE_CHILD_ROLE;
}

/** The deny reason for this call, or null when it passes. */
async function denyReason(
  toolName: string,
  input: Record<string, unknown>,
  agentId: unknown,
): Promise<string | null> {
  if (PULSE_TOOL_RE.test(toolName)) {
    if (input.op !== "write") return null;
    return (await isDelegated(agentId)) ? SUBAGENT_WRITE_REASON : null;
  }
  const command = shellCommandOf(toolName, input);
  if (command === null) return null;
  const write = pulseWriteCause(command);
  if (write !== null) return `${shellWriteReason()} ${write}`;
  const beside = wordsBesideScript(toolName, input);
  const statement = ownerStatementCause(command, beside);
  if (statement !== null) return `${OWNER_STATEMENT_REASON} ${statement}`;
  // A post to the page carries the owner's authority as the verb does
  // (change pulse-notices, design D8): denied for every agent.
  const post = pulsePagePostCause(command) ?? pulsePagePostCause(beside);
  if (post !== null) return `${PAGE_POST_REASON} ${post}`;
  // The shell bridge writes as the tool does (change
  // stale-session-after-update, design D7.3): denied where the tool's own
  // write is.
  const bridge = pulseToolWriteCause(command);
  return bridge !== null && (await isDelegated(agentId))
    ? `${SUBAGENT_WRITE_REASON} ${bridge}`
    : null;
}

/** The line of item 6 for a shell call that passed, or null. */
async function launcherLine(
  command: string | null,
  payload: { readonly agent_id?: unknown; readonly session_id?: unknown },
): Promise<string | null> {
  if (command === null || !HOST_NAMED_RE.test(command)) return null;
  if (typeof payload.agent_id === "string" && payload.agent_id.length > 0) return null;
  if ((await childSession()) !== null) return null;
  const { headlessStartLine } = await import("./lib/headless-start.ts");
  return headlessStartLine(command, payload.session_id);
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
  armHookLockWait();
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
  const reason = await denyReason(toolName, input, payload.agent_id);
  if (reason !== null) return emitDeny(reason);
  if (!SHELL_TOOL_NAMES.has(toolName)) return;
  const additionalContext = await launcherLine(shellCommandOf(toolName, input), payload);
  if (additionalContext === null) return;
  const out = { hookSpecificOutput: { hookEventName: PRE_TOOL_USE_EVENT, additionalContext } };
  process.stdout.write(JSON.stringify(out) + "\n");
}

main().catch(() => {
  // Never crash the runtime; a hook failure lets the call proceed.
});
