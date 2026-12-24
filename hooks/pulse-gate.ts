#!/usr/bin/env -S bun
/**
 * PreToolUse hook: the write gate of the pulse board.
 *
 * A subagent or a child session may read the board but never write it,
 * and no agent runs a writing subcommand of `o2b brain pulse` from a
 * shell, nor posts to the pulse page, because the verb and the page's
 * writes record the owner's own authority. The MCP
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
 *      pulse-project-order), `adopt` (the owner's placement of a 2.2.0
 *      group, change pulse-project-names) or `move` (the owner's move of
 *      one item to another project, change pulse-notices D10.1), or the settings verb's `set` or
 *      `unset` of `pulse.project_names` or `pulse.project_order` under any
 *      spelling the settings command takes, is denied for every
 *      agent, the main thread included (`runsPulseWrite` in
 *      hooks/lib/detect.ts, whose header states the grammar). So are the
 *      owner's other commands the refusal names, among them
 *      `o2b brain bank-import` with `--trusted-restore`, which may replace
 *      what the owner recorded. The command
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
 *      here-document is matched, line by line, as it always was (the
 *      conditions follow the list).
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
 * flags; a word whose written part no spelling allows, such as
 * `$DIR/run.sh` for the binary, is none, and a row of words that are all
 * computed counts only when the command names the verb, gives one of the
 * words its place, or cannot be read with certainty: item 3 of the header
 * of hooks/lib/detect.ts), a word
 * split at an unquoted `$IFS` read as its fields too, a
 * shell or `eval` inside the
 * command string, to a depth of three, and a here-string that feeds a
 * shell its script (`bash <<< '...'`), also one inside the command string
 * (`bash -c bash <<< '...'`), and the body of a here-document, which
 * stays visible as lines of its own unless it is certain to be data (below).
 * Inside a Windows shell (`cmd`, `powershell`,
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
 * a verb whose every word is computed while the command gives none of them
 * (`"$O" "$V" "$S"` with values from the environment, a file, an earlier
 * command or another program), a computed program that ends in the name of
 * another file (`$D/run.sh`), and a shell that reads its script from a pipe or a redirected file
 * (an echo piped into it, a script file fed to its standard input).
 *
 * Here-documents: the body of one that a plain file writer consumes is data
 * and is not matched: `cat > notes.txt <<'EOF'` with the verb in its body
 * passes. That holds when all of these do:
 *   - the consumer is `cat` with its output redirected to a file (`>`,
 *     `>>`), `tee` with a file operand or a bare redirection (`> file
 *     <<'EOF'`), not piped on, and none of its targets lies under `/dev/`
 *     or `/proc/` (`/dev/null` for `tee`'s own output excepted);
 *   - the whole command line runs nothing but such writers and the short
 *     list of harmless commands (`HARMLESS_COMMANDS` in hooks/lib/detect.ts:
 *     `mkdir`, `cd`, `ls`, `echo` and their like);
 *   - the matcher can place the body with certainty: the delimiter is a
 *     plain name (`<<EOF`, `<<-EOF`, `<<'EOF'`, `<<"EOF"`, `<<\EOF`); the
 *     body starts right after the operator's line (between the operator and
 *     that line end no `(` or `)` is read as a separator, which one inside
 *     quotes, a comment or a substitution, or after a backslash, is not,
 *     and nothing is read across a line end); its terminator line is
 *     found; no line of an unquoted body ends
 *     in a backslash; the text holds no carriage return, NUL, `((` or `[[`;
 *     the command line holds no expansion in braces or brackets past a
 *     plain `${NAME}`, no `>|` and no `}` glued to more characters (a
 *     command could hide behind each);
 *   - the command substitutions of the command line and of an unquoted body
 *     run only harmless commands and hold no `case`, comment sign,
 *     backtick, `<<`, `${` or `$[` (the matcher may misplace their end).
 * Every other body is matched as before, a line of it that starts with the
 * verb denied: a shell, `eval`, `source`, `xargs`, `ssh`, an interpreter
 * reading its script from standard input, `cat` or `tee` piped on, any
 * consumer not on the list, a loop around the writer, and a body whose file
 * the same line runs afterwards (`cat > s.sh <<'EOF'` ... `bash s.sh`). The
 * command substitutions of an unquoted body with a plain delimiter are
 * matched as commands whether the body is data or not. A here-document
 * inside a command string or a substitution is matched as before. The same
 * holds for item 4's bridge write. Item 8 of the header of the matcher in
 * hooks/lib/detect.ts states the rule in full.
 *
 * Guarantees:
 *   - SILENT BY DEFAULT: every pass prints nothing, so the call proceeds
 *     through the normal permission flow; an explicit allow would
 *     pre-approve calls this hook has no say over.
 *   - THE ANSWER NAMES ITS CAUSE: a refused shell call is answered with the
 *     words that were read as the verb and their line, so that a false
 *     alarm shows. Words of the verb are repeated, and the name of a
 *     variable that is a whole word; any other computed word is written
 *     `<computed word>`, since the text of a command may hold a secret.
 *   - THE DENY CHANNEL: `hookSpecificOutput.permissionDecision: "deny"` on
 *     stdout, the one deny channel that survives the fail-soft
 *     `scripts/o2b-hook` dispatcher.
 *   - CHEAP: it reads the payload and one environment variable, and no
 *     store, vault or file; the hosts' declared timeout is the outer
 *     bound, so no self-watchdog is armed. The matcher's work is bounded
 *     well inside it, and a command past that bound is refused.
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

import {
  pulsePagePostCause,
  pulseToolWriteCause,
  pulseWriteCause,
  shellScriptOf,
} from "./lib/detect.ts";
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

const SUBAGENT_WRITE_REASON =
  "A subagent or child session may read the pulse board but not write it: " +
  "put the question for the owner into your report.";

const SHELL_WRITE_REASON =
  "o2b brain pulse answer, done, withdraw, reopen, checkpoint, rename, name, order, " +
  "adopt and move, o2b brain settings set and unset of pulse.project_names, " +
  "pulse.project_order, repairs.off and rules.strike_limit, o2b view accept, " +
  "o2b brain rules classify, o2b brain repair undo and withdraw and " +
  "o2b brain bank-import --trusted-restore " +
  "record the owner's own authority: an agent writes the board with brain_pulse, " +
  "classifies rules with brain_rules and hands the other commands to the owner.";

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
 * read as its words already. Item 5 reads these words as text too, and
 * item 3 looks in them for a word that names the verb.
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
  const beside = wordsBesideScript(toolName, input);
  const write = pulseWriteCause(command, beside);
  if (write !== null) return `${SHELL_WRITE_REASON} ${write}`;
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
  if (reason !== null) emitDeny(reason);
}

main().catch(() => {
  // Never crash the runtime; a hook failure lets the call proceed.
});
