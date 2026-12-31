/**
 * Tool-name classifiers shared by the PostToolUse reminder and the Stop
 * guardrail. Names match what Claude Code and Codex actually put on the
 * wire (verified against live transcripts under `~/.claude/projects/**`
 * and `~/.codex/sessions/**`).
 *
 * Why a single shared module: the guardrail's correctness rests on
 * counting the same set of names that the PostToolUse reminder fires
 * for, and the same set of names that count as logging. Drifting these
 * lists into separate hook scripts would let the guardrail block on a
 * tool the reminder never warned about, or skip a log call the user
 * actually made.
 */

import type { ToolCall } from "./transcript.ts";

import { homedir } from "node:os";
import { resolve } from "node:path";

import { boardWriteRecorded, decisionRecorded } from "./tool-answer.ts";
import { OWNER_STATEMENT_FLAG, OWNER_VERBS, ownerVerbIn } from "../../src/core/store/constants.ts";

// Canonical tool names that mutate files across runtimes.
//   Claude Code: `Write`, `Edit`, `MultiEdit` (native tools — no
//   `mcp__…__` prefix in transcripts).
//   Codex:       `apply_patch` (custom_tool_call wrapping diffs).
//   Grok Build:  `search_replace` (grok's own file-edit tool, the name
//                it aliases Claude's Edit/Write/MultiEdit to and the name
//                that appears in its hook payload and session transcript).
//
// Codex also supports Edit/Write *aliases* in matchers, but the actual
// `name` field in the transcript is always `apply_patch` for file
// edits done through it; we still accept Edit/Write to defend against
// a future runtime that mirrors the matcher alias into the call name.
const NATIVE_ARTIFACT_NAMES = new Set<string>([
  "Write",
  "Edit",
  "MultiEdit",
  "apply_patch",
  "search_replace",
]);

// Tool-name suffixes that count as "the agent logged this turn",
// regardless of any runtime-injected MCP prefix.
//
// §32 (v0.10.8) retires `event_log_append` and adds `brain_note` as
// the third Brain-native writer (narrative milestones that fit
// neither feedback nor apply-evidence). The set is now
// `brain_feedback` / `brain_apply_evidence` / `brain_note`; any of
// them landing in a turn that produced a durable artifact clears the
// stop guardrail.
//
// Names appear bare in Codex transcripts and decorated as
// `mcp__plugin_<plugin>_<server>__<name>` or `mcp__<server>__<name>`
// in Claude Code transcripts. The regex anchors on either string
// start or a `__` separator so a future prefix change keeps working
// without an emergency patch.
const BRAIN_EVENT_NAME_SUFFIX = /(?:^|__)(brain_feedback|brain_apply_evidence|brain_note)$/;

// Bash command shape that counts as a brain-event call from the CLI.
// Keep this anchored to command boundaries rather than raw substrings:
// generated text like `echo "o2b brain note ..."` must not suppress the
// guardrail. Spawning the MCP server (`o2b mcp …`) does NOT log on its
// own, so it stays out of the matcher — only the explicit event-emitting
// commands are in.
//
// §32 (v0.10.8) drops `o2b append-event` and `vault-log` — those
// still work for human / cron use, but they target the deprecated
// `Daily/` surface and no longer count as a Brain-side event.
const SHELL_ASSIGNMENT = String.raw`[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S+)`;
const BRAIN_EVENT_BASH_COMMAND_RE = new RegExp(
  String.raw`^(?:env\s+(?:${SHELL_ASSIGNMENT}\s+)*)?(?:${SHELL_ASSIGNMENT}\s+)*o2b\s+brain\s+(?:apply-evidence|feedback|note)(?:\s|$)`,
);

function splitShellCommandSegments(command: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (quote) {
      current += ch;
      if (ch === "\\") {
        const next = command[i + 1];
        if (next !== undefined) {
          current += next;
          i += 1;
        }
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }

    if (ch === "\\") {
      // Outside-quotes backslash escapes the next character. Preserve
      // both so an escaped separator (`echo \; o2b brain note ...`)
      // does not split the segment.
      current += ch;
      const next = command[i + 1];
      if (next !== undefined) {
        current += next;
        i += 1;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ";" || ch === "&" || ch === "|") {
      segments.push(current);
      current = "";
      if (command[i + 1] === ch) i += 1;
      continue;
    }
    current += ch;
  }
  segments.push(current);
  return segments;
}

export function isArtifactToolName(name: string): boolean {
  return NATIVE_ARTIFACT_NAMES.has(name);
}

/**
 * True when `name` is one of the three brain-event tools (or a
 * runtime-decorated form thereof). §32 (v0.10.8) replaces the
 * v0.10.6 set: `event_log_append` is retired; `brain_note` is added.
 */
export function isBrainEventToolName(name: string): boolean {
  return BRAIN_EVENT_NAME_SUFFIX.test(name);
}

/** Whether `name` is the tool of the pulse board, in any runtime's form. */
export const isBoardToolName = (name: string): boolean => /(?:^|__)brain_pulse$/u.test(name);

/** Whether `name` is the decision tool, in any runtime's form. */
const isDecisionToolName = (name: string): boolean => /(?:^|__)brain_decision$/u.test(name);

/**
 * Whether a call recorded an item of the board or a decision, as a tool or
 * through the shell bridge, by what it answered (change lighter-faster-context,
 * design D15). The command names the tool and the answer says what it did, so
 * a read, a refused call and a write that changed nothing are no record, and
 * neither is an answer some other command printed.
 */
function recordedByAnswer(call: ToolCall): boolean {
  if (boardWriteRecorded(call.result)) {
    return (
      isBoardToolName(call.name) || (call.command !== undefined && runsPulseToolWrite(call.command))
    );
  }
  return (
    decisionRecorded(call.result) &&
    (isDecisionToolName(call.name) ||
      (call.command !== undefined && causeIn(call.command, DECISION_MATCHER) !== null))
  );
}

export interface TurnSummary {
  readonly hadArtifact: boolean;
  /**
   * True when any of `brain_feedback`, `brain_apply_evidence`, or
   * `brain_note` (MCP call or CLI invocation) landed in this turn.
   * §32 (v0.10.8): `event_log_append` no longer counts. A board write and a
   * decision that recorded something count as well. A subagent's call counts
   * for none of them.
   */
  readonly hadBrainEvent: boolean;
}

export function summarizeTurn(
  toolCalls: readonly ToolCall[],
  bashCommandsThisTurn: readonly string[] = [],
): TurnSummary {
  let hadArtifact = false;
  let hadBrainEvent = false;
  for (const tc of toolCalls) {
    if (isArtifactToolName(tc.name)) hadArtifact = true;
    if (tc.subagent === true) continue;
    if (isBrainEventToolName(tc.name) || recordedByAnswer(tc)) hadBrainEvent = true;
  }
  if (!hadBrainEvent) {
    for (const cmd of bashCommandsThisTurn) {
      if (
        splitShellCommandSegments(cmd).some((segment) =>
          BRAIN_EVENT_BASH_COMMAND_RE.test(segment.trim()),
        )
      ) {
        hadBrainEvent = true;
        break;
      }
    }
  }
  return { hadArtifact, hadBrainEvent };
}

// ---- The shell matcher of the owner's verbs ---------------------------
//
// The commands of `OWNER_VERBS` (`src/core/store/constants.ts`) record the
// owner's own authority. The program refuses them itself when nothing shows
// that the owner makes the call (`ownerCall` in `src/cli/helpers.ts`): it has
// the exact arguments, whatever wrapper, variable or script file they came
// through. So the pre-tool gate (hooks/pulse-gate.ts) refuses to an agent
// only what is certain, a verb that is written out, before anything runs and
// also where the program that runs is an older one. A word the shell
// computes is no word of a verb, and text that is not certain passes. The
// everyday ways of writing a command are read:
//
//   1. Segments: a command splits on unquoted `;`, `&`, `|`, newline and
//      carriage return (a backslash-newline joins the lines, as Bash joins
//      them: outside single quotes, ANSI-C strings and comments, so a
//      comment ends at its line end whatever stands before it); an
//      unquoted `(`, `{` (as a word, followed by white space), `$(` or a
//      backtick starts a segment, so a subshell, a group and a command
//      substitution are seen. A substitution inside double quotes runs
//      too, so it is seen as well, and so is one inside a parameter or
//      arithmetic expansion (`${x:-$(...)}`, the backtick form,
//      `$[ $(...) ]`), quoted there or not, and the command list of
//      `${ ...; }` and `${| ...; }`. The text is also read with every CRLF
//      as a newline, and, when it holds a NUL, with every NUL dropped (as
//      Bash reads a file) and cut at the first one (as Bash reads a string).
//   2. In each segment, before the verb: keywords (`!`, `if`, `then`, `do`,
//      `else`, `elif`, `while`, `until`), launchers with their own flags
//      (`time`, `command`, `exec`, `nohup`, `builtin`, `sudo`, `doas`,
//      `env` with its lone `-`, `xargs`, `timeout`, `nice`, `setsid`,
//      `stdbuf`), variable assignments (an empty value included) and
//      redirections are dropped, then package runners (`npx`, `bunx`,
//      `pnpm exec`, `bun x` and their kin) and a runtime (`bun`, `node`)
//      in front of the binary. A runner's command string (`-c`, `--call`,
//      `--call=`) is matched as a command.
//   3. Every word is compared as the shell would pass it for a simple
//      command, after its quote removal: single and double quotes around
//      or inside the word, a backslash, ANSI-C quoting (`$'...'`, ended at
//      the first quote no backslash escapes, its escapes such as `\n`,
//      `\x72`, `\x{72}`, `\162`, `\u0072`, `\cR` decoded, and its value
//      cut at the first NUL an escape decodes to, since the shell passes a
//      C string: `$'adopt\0x'` is `adopt`) and locale quoting (`$"..."`).
//      The command word matches by base name (`o2b`, `o2b.js`, `o2b.exe`,
//      `o2b.cmd`), case-insensitive, with or without a folder; after a
//      package runner the package name `open-second-brain` counts too. The
//      words of the verb, and the operand some verbs are decided by, are
//      compared exactly, by the reader the program itself uses
//      (`ownerVerbIn`), which also knows the forms that write nothing: a
//      preview, a `--dry-run` the command heeds, a `--help`. A word whose
//      value the shell computes when it runs or reads by the locale (a
//      parameter or arithmetic expansion, a command substitution, a glob, an extended glob, a brace expansion,
//      locale quoting, an ANSI-C escape past ASCII) is none of them. Only
//      the program may be computed: `$O2B brain pulse done 5` has its verb
//      written out, so a computed word in front of the verb is taken for the
//      binary, unless it ends in the name of another file (`$D/run.sh`),
//      and a computed program is also read as a launcher or a runtime of
//      the words after it (`$BUN $W/src/cli/main.ts brain pulse done 5`) and
//      as a shell with a command string. A word split at an unquoted `$IFS`
//      or `${IFS}` is read whole and as its fields. A substitution's body is
//      matched as a command of its own, and the arguments of `eval` are
//      matched again as a command string (item 4).
//   4. A shell (`sh`, `bash`, `zsh`, `dash`, `ksh`) with an option cluster
//      holding `c` (a cluster ending in `o` or `O` takes the option's name
//      as its argument), `env -S` and `eval` inside a command string: the
//      same matcher runs on the script, to a depth of three. A shell that
//      reads its script from standard input runs a here-string of its
//      segment (`bash <<< '...'`), which is matched as its script; a
//      segment with none inherits the here-strings of the segment whose
//      command string holds it (`bash -c bash <<< '...'`, `env -S bash
//      <<< '...').
//   5. A Windows shell (`cmd`, `powershell`, `pwsh`, without `.exe` and
//      without case) is coarse: no script is looked for. Every word after
//      the program, quotes removed, is one text with each PowerShell code
//      point escape (`` `u{64} ``) read as its character and then the
//      characters `"`, `'`, the backtick and `^` dropped, and the call is
//      denied when the text holds the verb written as words anywhere (an
//      optional path, `o2b`, `brain`, `pulse`, a writing subcommand at a
//      word end, or another verb of the table), the `o2b` word at the text start or after white space or
//      one of `;&|(){}:=`). So inside these shells the verb named as data is
//      denied too (`cmd /c echo "o2b brain pulse done 5"`); the
//      reading subcommands pass. The same text judges an argument array
//      whose program is one of the three.
//   6. The same matcher finds a second verb, the shell bridge's write of the
//      board (`runsPulseToolWrite`, change stale-session-after-update,
//      design D7.3), which the gate denies to a subagent and a child
//      session only: `o2b tool-call` whose first positional word is
//      `brain_pulse`, its words read as the command's own flag parser reads
//      them (`--tool-arg V` and `--tool-arg=V`, `--vault` with its value,
//      `--json`, `--` ending the flags), each `--tool-arg` value split at
//      its first `=`, the value decoded as the bridge decodes it (JSON
//      first, with its escapes, else the text), and the last `op` kept:
//      the call writes when that `op` is `write`; the flags may stand
//      before or after the tool's name, as the parser takes them.
//      `tool-call` and `brain_pulse` are written out, as the words of a
//      verb are (item 3); a computed `--tool-arg` value named `op`, or
//      whose name is computed, beside them may be `write`. Inside a
//      Windows shell the rule is coarse, as item 5: after the binary's
//      word and `tool-call`, the text holds `brain_pulse` and an `op=`
//      value that can reach the bridge as `write` (white space after the
//      `=` skipped, as written or decoded as the body of a JSON string,
//      without case, with each `\"` also read as the quote it escapes), in
//      either order.
//   7. After a runtime (`bun`, `bun run`, `node`), an entry file of the
//      product by its last three path segments, `src/cli/main.ts` (the file
//      the `o2b` script of the `scripts` folder runs) or
//      `src/cli/deps-bootstrap.ts`, counts as the binary
//      for both verbs, and so does that path inside a Windows shell's text.
//      The path is read with its `.`, `..` and empty segments resolved, and
//      with or without its extension (`$HERE/../cli/main.ts`, `src/cli/main`).
//      `deps-bootstrap.ts` counts in any folder, since the name is the
//      product's own. Words the shell computes in front of the entry file are
//      the runtime's flags (`bun run "${FLAGS[@]}" src/cli/main.ts`).
//   8. Here-documents. The default is deny: a body stays visible, its lines
//      read as segments of their own, exactly as before. The bodies of a
//      command line are left out, as data, only when all of these hold at
//      the command line itself (a here-document inside a command string or
//      a substitution is judged as before), for every here-document of it:
//        - its delimiter is spelled `<<WORD`, `<<-WORD`, `<<'WORD'`,
//          `<<"WORD"` or `<<\WORD`, `WORD` a plain name (letters, digits and
//          `_`, no digit first) followed by white space, a separator or the
//          text's end; every other spelling (an expansion, quotes around a
//          part, a line continuation, a digit first) is not placed;
//        - its body starts right after the operator's line: between the
//          operator and that line end no `(` or `)` is read as a separator
//          (inside `<(`, `>(` or an array the shell reads the line end as a
//          separator and starts the body later; one closed on the line
//          counts too, one inside quotes, a comment or a substitution, or
//          after a backslash, does not) and nothing is read across a line
//          end (a quote, a substitution, a line continuation);
//        - its terminator line is found (a line equal to the delimiter,
//          behind tabs for `<<-`), and no line of an unquoted body ends in a
//          backslash (the shell joins such a line with the next one before
//          it looks for the terminator);
//        - the text holds no carriage return, NUL, `((` or `[[` (other
//          readings of the text would see the operator elsewhere), and the
//          command line nothing the tokenizer reads otherwise than the
//          shell, so that a command could hide behind it: an expansion in
//          braces or brackets past a plain `${NAME}` (its end is found by
//          counting, which the shell does not do), a `>|` (the word after
//          it is its target, not a command) and a `}` glued to more
//          characters (a word to the shell, so `}#` holds no comment);
//        - its consumer is on the allow list of plain writers, in a segment
//          that no pipe follows: `cat` with its output redirected to a file
//          (`>`, `>>`), `tee` with a file operand, and a bare redirection
//          (`> file <<EOF`); a shell, `eval`, `source`, `xargs`, `ssh`, a
//          launcher, an interpreter (`python3 -`, `node -`) and any consumer
//          not listed are not on it, nor is `cat` with its output left to
//          the terminal or a pipe, nor a writer whose target or operand
//          lies under `/dev/` or `/proc/` (`/dev/stdin`, `/dev/fd/3`,
//          `/dev/tcp/...`, `/proc/self/fd/1`), `/dev/null` as the target
//          of `tee`'s own output excepted;
//        - the whole command line runs nothing but such writers and the
//          commands of `HARMLESS_COMMANDS` below (`mkdir`, `cd`, `ls`,
//          `echo`, `printf`, `pwd`, `true`, `false`, `:`, `touch`, `cat`,
//          `date`, `head`, `tail`, `wc`, the closing `fi`), after the
//          keywords of item 2: a file the body writes, then run in the same
//          line (`bash s.sh`, `./s.sh`, `. s.sh`, `chmod +x s.sh &&
//          ./s.sh`), a shell reading a second here-document, a loop (`for`,
//          `done`), a function, an alias or a variable assignment in the
//          line, or any other command, keeps the body in view;
//        - the command substitutions and backticks of the line, and of
//          every unquoted body, run only harmless commands and hold nothing
//          the matcher may misplace their end at (`case`, `#`, a backtick,
//          `<<`, `${`, `$[`).
//      A quoted delimiter makes a body wholly literal. An unquoted one lets
//      the shell expand it, so, under a delimiter spelled as above, its
//      `$(...)`, backticks and `${ ...; }` command lists (an escaped `$` or
//      backtick excepted; one that is not closed read up to the body's
//      end) are matched as commands whether the body is data or not, and
//      only the literal lines of a data body stop being segments. The
//      command lines this reading finds around the bodies are matched in
//      every case as well, so a quote left open in a body does not hide
//      the lines after its terminator. The same reading applies to the
//      bridge's write (item 6).
//   9. The write routes of the pulse page (`runsPulsePagePost`, change
//      pulse-notices, design D8) are a rule of their own, which the gate
//      applies to every agent: a post to the page ends a notice or replaces
//      the order of the projects with the owner's authority. No grammar is
//      read. The command text is matched as one string, with no shell
//      parsing: quotes, segments and programs are not read, so the address
//      is found whatever client holds it (`curl`, `wget`, a runtime's
//      one-line script, a Windows shell), and also where it is only data.
//      Besides the text as it is, a copy of it from which every
//      backslash-newline pair and every single and double quote character
//      is removed is judged as well, and a match in either denies: the
//      shell joins the parts a quote or a line continuation separates into
//      one word, so an address written across them is found. A backtick,
//      white space and everything else still split the run.
//      The address is: a colon; a port from 7857 to 7866, the page's
//      default port and the nine it moves to, written with any number of
//      leading zeros and not followed by a digit; any
//      run of characters that are neither white space nor a quote (`'`,
//      `"`, a backtick); then `/seen` or `/order`, not followed by a
//      letter, a digit or one of `_`, `-`, `.`, `%`, `/`. The rule names no
//      host and no method: every spelling of a loopback address, a
//      wildcard address, and a published host name written with the port
//      match alike, and a `GET` of those paths is matched too (the page
//      answers it `405` anyway). Every read passes (`/`, `/board.json`,
//      `/events`, `/health`, the manifest and the icons), and any address
//      on another port. The body of a here-document that item 8 holds to
//      be data is left out of the text, and nothing else is.
//      Accepted misses of this item, held by the rule of the instructions
//      ("nor posts to the pulse page"): a page on a port outside 7857 to
//      7866 (all ten taken, so that the system chose one); a published
//      host name written without the port (the page behind a reverse proxy
//      on the default port of its scheme); an address the shell computes
//      when it runs (a port or a path in a variable, a substitution, a
//      string put together from parts by a program or a variable); a
//      client that writes the request itself on a socket it opens (`nc`,
//      bash's `/dev/tcp`); an address the client rewrites by its own
//      options (`--connect-to`, `--resolve` with another port, a proxy
//      option), where the command names another address; a script file
//      written earlier and
//      run later; a client that takes the address from a file or from
//      standard input; a browser automation tool; a proxy or a port
//      forward to the page; a host whose pre-tool hook does not run or
//      does not see shell calls. Accepted false denials of this item: a
//      command that names the address as data (a search pattern, an
//      `echo`, a commit message, a here-document the gate cannot hold to
//      be data), and a call to another program of the machine that listens
//      on one of the ten ports and has a route that ends in `/seen` or
//      `/order`.
//
//  10. The work on one command is bounded (`WORK_LIMIT`), since a hook that
//      is stopped for its time lets the call pass. A command past the bound,
//      or nested deeper than the stack holds, is refused with that reason by
//      the rules of items 1 to 8; items 9 and 11 then judge its whole text,
//      with no body left out.
//  11. The owner's statement (`ownerStatementCause`), the flag that tells the
//      program the owner makes a call, is judged as text, as item 9 judges
//      an address: a command that holds it and names the product (`o2b`, its
//      package, its entry file, or `brain` or `view` as a word), quotes,
//      backslashes and line continuations removed, is refused. So neither a
//      wrapper nor a script made and run in one command carries it past the
//      gate. The bodies of here-documents that item 8 holds to be data are
//      left out, and a command that runs only the harmless commands of
//      item 8 (a variable of the language, the time zone or the colours
//      may stand in front of one), `grep`, `rg`, `jq`, a printing `sed -n` or `awk`, a use of
//      `git` or `gh` that reads, records or sends a text, or the shell
//      bridge passes, since it runs no verb; an option of theirs that starts
//      a program (`git grep -O`, `rg --pre`) is none of this. Beside any other command the
//      flag is refused, wherever it stands: what reads it is not known.
//
// What passes here and is the program's to refuse: a verb with a word the
// shell computes (`bun src/cli/main.ts "$@"`, a verb held in a variable), a
// script file that runs it, an alias or a shell function, a wrapper script of
// any name, a runtime or a launcher started through a name not listed here,
// `IFS` set to other characters before a word split at them, and a shell that
// reads its script from a pipe or a redirected file (`echo ... | bash`,
// `bash < file`). A line of a here-document that starts with the verb is
// denied when the document is not data by item 8: its consumer is not a plain
// writer, the line also runs something else, or the matcher cannot place the
// body (the conditions listed there, and a here-document inside a command
// string or a substitution).
//
// What neither stops: the owner's statement brought in from a file, an older
// copy of the product called with computed words, and a program that writes
// the store itself. This is a guard against a mistake and overreach of an
// agent, not against a program of the same account that means to pass for
// the owner.
//
// The bridge's write carries an agent's authority, never the owner's. The
// hard stop of a child session is the handler's own refusal (`pulseWrite` in
// `src/core/pulse/handler.ts`, answer `child-session`), which holds with no
// gate at all, through the bridge too; a subagent shares its session's
// environment, so the program cannot tell it, and only this gate stands in
// its way, for a bridge call that is written out.

/** The words an owner's verb starts with, right after the program. */
const OWNER_VERB_STARTS: ReadonlySet<string> = new Set(
  OWNER_VERBS.flatMap((verb) => verb.words[0]!),
);

/** Base names of the verb's binary, lower case. */
const O2B_BINARY_NAMES: ReadonlySet<string> = new Set(["o2b", "o2b.js", "o2b.exe", "o2b.cmd"]);

/** The package a runner fetches the binary from. */
const O2B_PACKAGE = "open-second-brain";
/** That package, with an optional version. */
const O2B_PACKAGE_RE = /^open-second-brain(?:@[^\s/]+)?$/;

/** How many command strings inside a command the matcher follows. */
const PULSE_MATCH_DEPTH = 3;

/**
 * The bound on the matcher's work for one command, in steps (a character
 * read, a reading of a word tried). It keeps the hook well inside the time
 * its host gives it, since a hook that is stopped lets the call pass: a
 * command past the bound is refused. An ordinary command of 40,000
 * characters takes about a sixth of it.
 */
const WORK_LIMIT = 3_000_000;
/** What one reading of a word as a program, or as a place of a verb, costs beside reading a character. */
const READING_STEPS = 15;

/** Thrown past that bound, and caught where the work began ({@link judged}). */
class WorkExceeded extends Error {}

/** The steps left to the command being judged; the matcher runs one command at a time, to its end. */
let workLeft = Number.POSITIVE_INFINITY;

/** Takes `steps` from the work left. */
function spend(steps: number): void {
  workLeft -= steps;
  if (workLeft < 0) throw new WorkExceeded();
}

/**
 * What `judge` finds, or `exceeded` when that takes more work than the
 * bound, or nests deeper than the stack holds.
 */
function judged<T>(judge: () => T, exceeded: T): T {
  workLeft = WORK_LIMIT;
  try {
    return judge();
  } catch (error) {
    // A `RangeError` is the engine's answer to a stack that ran out.
    if (error instanceof WorkExceeded || error instanceof RangeError) return exceeded;
    throw error;
  } finally {
    workLeft = Number.POSITIVE_INFINITY;
  }
}

/** Words dropped in front of a command: `!` and the compound-command keywords. */
const LEADING_KEYWORDS: ReadonlySet<string> = new Set([
  "!",
  "if",
  "then",
  "do",
  "else",
  "elif",
  "while",
  "until",
]);

/**
 * Launchers that run the next word as a command: the flags of each that
 * take a separate argument, and how many plain arguments come before the
 * command (`timeout 5 o2b ...`).
 */
interface Launcher {
  readonly argFlags: ReadonlySet<string>;
  readonly operands: number;
}

const LAUNCHERS: ReadonlyMap<string, Launcher> = new Map<string, Launcher>([
  ["time", { argFlags: new Set(["-f", "-o", "--format", "--output"]), operands: 0 }],
  ["command", { argFlags: new Set(), operands: 0 }],
  ["exec", { argFlags: new Set(["-a"]), operands: 0 }],
  ["nohup", { argFlags: new Set(), operands: 0 }],
  ["builtin", { argFlags: new Set(), operands: 0 }],
  [
    "sudo",
    {
      argFlags: new Set([
        ..."-u -g -h -p -C -D -r -t -T -U".split(" "),
        ..."--user --group --host --prompt --chdir --role --type --close-from --other-user".split(
          " ",
        ),
        "--command-timeout",
      ]),
      operands: 0,
    },
  ],
  ["doas", { argFlags: new Set(["-u", "-C"]), operands: 0 }],
  ["env", { argFlags: new Set(["-u", "-C", "--unset", "--chdir"]), operands: 0 }],
  [
    "xargs",
    {
      argFlags: new Set([
        ..."-a -d -E -I -L -n -P -s".split(" "),
        ..."--arg-file --delimiter --eof --replace --max-lines --max-args --max-procs".split(" "),
        "--max-chars",
        "--process-slot-var",
      ]),
      operands: 0,
    },
  ],
  ["timeout", { argFlags: new Set(["-s", "-k", "--signal", "--kill-after"]), operands: 1 }],
  ["nice", { argFlags: new Set(["-n", "--adjustment"]), operands: 0 }],
  ["setsid", { argFlags: new Set(), operands: 0 }],
  ["stdbuf", { argFlags: new Set(["-i", "-o", "-e"]), operands: 0 }],
]);

/** `env`'s flags whose argument is itself a command string. */
const ENV_SPLIT_FLAGS: ReadonlySet<string> = new Set(["-S", "--split-string"]);

/** Package runners that run their first plain argument (`npx o2b ...`). */
const RUNNERS: ReadonlySet<string> = new Set(["npx", "bunx", "pnpx"]);
/** Package managers whose `exec`, `dlx` or `x` subcommand is a runner. */
const RUNNER_SUBCOMMANDS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["pnpm", new Set(["exec", "dlx"])],
  ["npm", new Set(["exec"])],
  ["yarn", new Set(["exec", "dlx"])],
  ["bun", new Set(["x"])],
]);
/** A runner's flags that take a separate argument. */
const RUNNER_ARG_FLAGS: ReadonlySet<string> = new Set(["-p", "--package"]);
/** A runner's flags whose argument is a command string (`npx -c '<command>'`). */
const RUNNER_COMMAND_FLAGS: ReadonlySet<string> = new Set(["-c", "--call"]);
const RUNNER_CALL_PREFIX = "--call=";

/** Runtimes that run a script path given to them (`bun <path>/o2b.js`). */
const RUNTIMES: ReadonlySet<string> = new Set(["bun", "node", "nodejs"]);
/** A runtime's flags that take a separate argument. */
const RUNTIME_ARG_FLAGS: ReadonlySet<string> = new Set([
  "-r",
  "--require",
  "--import",
  "--loader",
  "--preload",
  "--cwd",
  "--env-file",
  "--config",
]);

/** Shells that run a command string given after an option cluster holding `c`. */
const WRAPPING_SHELLS: ReadonlySet<string> = new Set(["sh", "bash", "zsh", "dash", "ksh"]);
/** The Windows shells, whose call is judged on its whole text, named without `.exe` and in lower case. */
const WINDOWS_SHELLS: ReadonlySet<string> = new Set(["cmd", "powershell", "pwsh"]);
/**
 * The binary's word in the text of a Windows shell call: `o2b` (with an
 * optional path and suffix) or the product's entry file, at the text start
 * or after white space or a separator.
 */
const WINDOWS_BINARY_PATTERN =
  "(?:^|[\\s;&|(){}:=])[^\\s;&|(){}:=]*(?:o2b(?:\\.(?:js|exe|cmd))?|src[\\\\/]cli[\\\\/](?:main|deps-bootstrap)(?:\\.ts)?)";
/** That word, wherever it stands in such a text. */
const WINDOWS_BINARY_RE = new RegExp(`${WINDOWS_BINARY_PATTERN}(?=\\s)`, "gi");
/** What separates two words of such a text. */
const WINDOWS_SEPARATORS_RE = /[\s;&|(){}]+/;
/** What ends one command of such a text. */
const WINDOWS_COMMAND_END_RE = /[;&|)}\r\n]/;
/** What a word of a verb leaves of a word of the text: `done,` is `done`. */
const WINDOWS_WORD_RE = /^[\w.-]*\w/;
/** The characters a Windows shell quotes or escapes with, dropped from the text before the verb is looked for. */
const WINDOWS_QUOTE_CHARS_RE = /["'`^]/g;
/** PowerShell's escape of a code point inside a double-quoted string (`` `u{77} ``), read as that character first. */
const POWERSHELL_CODE_POINT_RE = /`u\{([0-9a-f]{1,6})\}/gi;
/**
 * The bridge's call in the text of a Windows shell call, compared without
 * case (item 6 of the header): the binary's word, then `tool-call`.
 */
const WINDOWS_TOOL_CALL_RE = new RegExp(`${WINDOWS_BINARY_PATTERN}\\s+tool-call\\b`, "i");
/** The tool's name anywhere after it. */
const WINDOWS_PULSE_TOOL_RE = /\bbrain_pulse\b/i;
/**
 * Every `op=` value after it, up to white space or a separator; white space
 * right after the `=` is skipped, as JSON skips it before a value.
 */
const WINDOWS_OP_VALUE_RE = /\bop=\s*([^\s;&|(){}]*)/gi;
/** A shell's long options that take a separate argument. */
const SHELL_ARG_OPTIONS: ReadonlySet<string> = new Set(["--rcfile", "--init-file"]);

/** An unquoted redirection operator at a word's start (`>`, `2>&1`, `&>>`, `<<-`). */
const REDIRECTION_RE = /^(?:\d+)?(?:&>>?|[<>]&|<<<|<<-?|>>|<>|>\||<|>)/;
/** An unquoted here-string operator at a word's start (`<<<`, `0<<<`). */
const HERE_STRING_RE = /^(?:\d+)?<<</;
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;

/** One shell word: as written, and with its quotes and escapes removed. */
interface ShellWord {
  /** Where the word starts in the text it was read from. */
  readonly at: number;
  readonly raw: string;
  readonly value: string;
  /**
   * True when the shell computes the word, or a part of it, as it runs,
   * or reads it by the locale: a parameter or arithmetic expansion, a
   * command substitution, a glob, a brace expansion, locale quoting
   * (`$"..."`), an ANSI-C escape of a character past ASCII. Its `value`
   * keeps such a part as written.
   */
  readonly computed: boolean;
  /**
   * The fields the shell's field splitting makes of the word at each
   * unquoted `$IFS` or `${IFS}` (`o2b${IFS}brain`), empty fields dropped;
   * absent when the word holds none.
   */
  readonly fields?: ReadonlyArray<ShellWord>;
}

/** The word, or the field of a word, being read. */
class WordBuilder {
  at = 0;
  raw = "";
  /** The last character of `raw`, kept beside it: reading it there costs the length of a long word. */
  last = "";
  value = "";
  computed = false;

  add(rawPart: string, valuePart: string, computed: boolean): void {
    this.raw += rawPart;
    this.last = rawPart.at(-1) ?? this.last;
    this.value += valuePart;
    this.computed ||= computed;
  }

  build(fields?: ReadonlyArray<ShellWord>): ShellWord {
    const { at, raw, value, computed } = this;
    return { at, raw, value, computed, ...(fields !== undefined ? { fields } : {}) };
  }
}

/** Lower-case base name of a command word, `.exe` dropped for the program tables. */
function baseName(word: string): string {
  const parts = word.split(/[\\/]/);
  return (parts[parts.length - 1] ?? "").toLowerCase();
}

function programName(word: string): string {
  return baseName(word).replace(/\.exe$/, "");
}

/** The one-character escapes of ANSI-C quoting (`$'...'`) and what each stands for. */
const ANSI_C_ESCAPES: ReadonlyMap<string, string> = new Map([
  ["a", "\x07"],
  ["b", "\b"],
  ["e", "\x1b"],
  ["E", "\x1b"],
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["v", "\v"],
  ["\\", "\\"],
  ["'", "'"],
  ['"', '"'],
  ["?", "?"],
]);

/** The Unicode escapes of ANSI-C quoting: how many hexadecimal digits each reads at most. */
const ANSI_C_UNICODE: ReadonlyMap<string, RegExp> = new Map([
  ["u", /^[0-9A-Fa-f]{1,4}/],
  ["U", /^[0-9A-Fa-f]{1,8}/],
]);

/** An ANSI-C string: where its closing quote is, its value, and whether the locale reads it. */
interface AnsiCString {
  /** The index of the closing quote, the text's end when none. */
  readonly end: number;
  readonly value: string;
  /** An escape of a character past ASCII, which the shell converts by the locale. */
  readonly computed: boolean;
}

/**
 * The ANSI-C quoted string whose body starts at `from` (just after `$'`),
 * read as Bash reads it. The string ends at the first quote no backslash
 * escapes, found before any escape is decoded (`\c\'` keeps it open).
 * Then the escapes are decoded (`\n`, `\'`, `\162`, `\x72`, `\x{72}` with
 * every digit read and the low byte kept, `r`, `\cR`, `\c\\`), an
 * escape the shell does not know keeping its backslash, and the value is
 * cut at the first NUL an escape decodes to (`\0`, `\400`, `\x00`,
 * `\x{}`, `\u0000`, `\c@`): the shell passes a word as a C string, so
 * `$'adopt\0x'` is `adopt`, and the rest of the word goes on after the
 * closing quote.
 */
function ansiCQuoted(text: string, from: number): AnsiCString {
  let end = from;
  while (end < text.length && text[end] !== "'") end += text[end] === "\\" ? 2 : 1;
  end = Math.min(end, text.length);
  spend(end - from);
  const body = text.slice(from, end);
  let value = "";
  let computed = false;
  let i = 0;
  while (i < body.length) {
    const ch = body[i]!;
    if (ch !== "\\" || i + 1 >= body.length) {
      value += ch;
      i += 1;
      continue;
    }
    const code = body[i + 1]!;
    const simple = ANSI_C_ESCAPES.get(code);
    const octal = /^[0-7]{1,3}/.exec(body.slice(i + 1, i + 4));
    const unicode = ANSI_C_UNICODE.get(code)?.exec(body.slice(i + 2)) ?? null;
    if (simple !== undefined) {
      value += simple;
      i += 2;
    } else if (octal !== null) {
      value += String.fromCharCode(parseInt(octal[0], 8) & 0xff);
      i += 1 + octal[0].length;
    } else if (code === "x" && body[i + 2] === "{") {
      const digits = /^[0-9A-Fa-f]*/.exec(body.slice(i + 3))![0];
      let byte = 0;
      for (const digit of digits) byte = (byte * 16 + parseInt(digit, 16)) & 0xff;
      value += String.fromCharCode(byte);
      i += 3 + digits.length + (body[i + 3 + digits.length] === "}" ? 1 : 0);
    } else if (code === "x" && /^[0-9A-Fa-f]/.test(body[i + 2] ?? "")) {
      const digits = /^[0-9A-Fa-f]{1,2}/.exec(body.slice(i + 2))![0];
      value += String.fromCharCode(parseInt(digits, 16));
      i += 2 + digits.length;
    } else if (unicode !== null) {
      const point = parseInt(unicode[0], 16);
      // Past ASCII the shell converts the character by the locale.
      if (point > 0x7f) computed = true;
      value += point <= 0x10ffff ? String.fromCodePoint(point) : `\\${code}${unicode[0]}`;
      i += 2 + unicode[0].length;
    } else if (code === "c" && i + 2 < body.length) {
      const target = String.fromCodePoint(body.codePointAt(i + 2)!);
      if (target.length > 1 || target.charCodeAt(0) > 0x7f) computed = true;
      value +=
        target === "?" ? "\x7f" : String.fromCharCode(target.toUpperCase().charCodeAt(0) & 0x1f);
      // `\c\\` reads both backslashes.
      i += 2 + target.length + (target === "\\" && body[i + 3] === "\\" ? 1 : 0);
    } else {
      value += ch + code;
      i += 2;
    }
  }
  const nul = value.indexOf("\0");
  return { end, value: nul === -1 ? value : value.slice(0, nul), computed };
}

/**
 * The index of the first character from `at` on that no backslash-newline
 * stands in front of: the shell removes a line continuation before it
 * reads the characters around it (`$\<newline>'...'` is ANSI-C quoting).
 */
function skipJoins(text: string, at: number): number {
  let i = at;
  while (text[i] === "\\" && text[i + 1] === "\n") i += 2;
  return i;
}

/**
 * Where the `$(...)` at `at` ends, for a reader that looks for another
 * closing character: the index of its `)`, or `at` itself when it is never
 * closed (the reader then goes on character by character, as it did before
 * it knew substitutions).
 */
function pastSubstitution(text: string, at: number): number {
  const end = closingParen(text, at + 2);
  return end < text.length ? end : at;
}

/**
 * Index of the `"` that closes the double quotes opened at `open`, or the
 * text's end. A `$(...)` inside them has quotes of its own.
 */
function closingQuote(text: string, open: number): number {
  for (let i = open + 1; i < text.length; i += 1) {
    spend(1);
    if (text[i] === "\\") i += 1;
    else if (text[i] === "$" && text[i + 1] === "(") i = pastSubstitution(text, i);
    else if (text[i] === '"') return i;
  }
  return text.length;
}

/** Index of the `)` that closes a `$(` whose body starts at `from`, or the text's end. */
function closingParen(text: string, from: number): number {
  let depth = 1;
  for (let i = from; i < text.length; i += 1) {
    spend(1);
    const ch = text[i]!;
    if (ch === "\\") {
      i += 1;
    } else if (ch === "$" && text[i + 1] === "$") {
      // `$$` is a parameter: a quote after it is a plain one, not ANSI-C quoting.
      i += 1;
    } else if (ch === "$" && text[i + 1] === "'") {
      i = ansiCQuoted(text, i + 2).end;
    } else if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      i = end === -1 ? text.length : end;
    } else if (ch === '"') {
      i = closingQuote(text, i);
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

/** Index of the backtick that closes one opened before `from`, or the text's end. */
function closingBacktick(text: string, from: number): number {
  for (let i = from; i < text.length; i += 1) {
    spend(1);
    if (text[i] === "\\") i += 1;
    else if (text[i] === "`") return i;
  }
  return text.length;
}

/** The characters an unquoted glob or brace expansion starts with. */
const GLOB_CHARS = "*?[{";

/** A special parameter or a positional one after `$`: one character (`$@`, `$1`, `$?`). */
const SPECIAL_PARAMETER_RE = /^[0-9@*#?!$-]/;

/** A parameter's name after `$`. */
const PARAMETER_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*/;

/** The characters an extended glob puts in front of its `(` (`@(adopt)`). */
const EXTGLOB_PREFIXES = "@!+*?";

/** A `{` that opens a group (or a `}` that closes one): followed by white space, a separator or the end. */
const GROUP_BRACE_FOLLOWER_RE = /^(?:[\s;&|()]|$)/;

/**
 * Index of the `}` (or `]` for `$[`) that closes an expansion whose body
 * starts at `from`, or the text's end. A `{` without a `$` opens nothing in
 * it (`${V#{}`), except in the command list of `${ ...; }`.
 */
function closingBrace(text: string, from: number, close: "}" | "]"): number {
  const open = close === "}" ? "{" : "[";
  const everyOpen = close === "]" || /[\s|]/.test(text[from] ?? "");
  let depth = 1;
  for (let i = from; i < text.length; i += 1) {
    spend(1);
    const ch = text[i]!;
    if (ch === "\\") {
      i += 1;
    } else if (ch === "$" && text[i + 1] === "(") {
      i = pastSubstitution(text, i);
    } else if (ch === "$" && text[i + 1] === "$") {
      i += 1;
    } else if (ch === "$" && text[i + 1] === "'") {
      i = ansiCQuoted(text, i + 2).end;
    } else if (ch === "$" && text[i + 1] === open) {
      depth += 1;
      i += 1;
    } else if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      i = end === -1 ? text.length : end;
    } else if (ch === '"') {
      i = closingQuote(text, i);
    } else if (ch === "`") {
      const end = closingBacktick(text, i + 1);
      if (end < text.length) i = end;
    } else if (ch === open && everyOpen) {
      depth += 1;
    } else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

/**
 * One here-document the tokenizer found when it was asked to look for them
 * (see {@link readHereDocs}).
 */
interface HereDoc {
  /** The index of the segment whose line holds the operator. */
  readonly segment: number;
  /** The terminator line. */
  readonly delimiter: string;
  /** Whether the delimiter was quoted: the body is then literal. */
  readonly quoted: boolean;
  /** `<<-`: the terminator may stand behind tabs. */
  readonly strip: boolean;
  /** Whether the terminator line was found. */
  terminated: boolean;
  /** The lines between the operator's line and the terminator, joined with newlines. */
  body: string;
  /** Where the body starts in the text, and where the text goes on after its terminator line. */
  from: number;
  to: number;
}

/** What the tokenizer records of the here-documents of a text. */
interface HereDocScan {
  readonly docs: HereDoc[];
  /** For each segment, the separators that follow it (`|`, `&&`, a newline, `}`). */
  readonly separators: string[];
  /**
   * Set when the matcher cannot place a body, or the commands around it,
   * with certainty (item 8 of the header lists the cases): a delimiter
   * that is not a plain spelling, a parenthesis read as a separator or a
   * line end read inside something between an operator and its body, a
   * line of an unquoted body that ends in a backslash, and, on the command
   * line, an expansion in braces past a plain `${NAME}`, a `>|` and a `}`
   * glued to more characters.
   */
  doubt: boolean;
}

/**
 * What a command substitution holds when the matcher may misplace its end:
 * a `case` (its patterns' `)`), a comment, a here-document, a backtick, a
 * `${...}`, a `$[...]` or a line continuation (which may split any of
 * them). The text stops where the matcher thinks the substitution ends, so
 * the first of these sits in it whatever the shell makes of the rest.
 */
const MISPLACEABLE_SUBSTITUTION_RE = /\bcase\b|[#`]|<<|\$[{[]|\\\n/;

/** `{NAME}` after a `$`: the one braced expansion whose end is certain. */
const BRACED_NAME_RE = /^\{[A-Za-z_][A-Za-z0-9_]*\}$/;

/**
 * The delimiter spellings of a here-document the matcher places: `WORD`,
 * `'WORD'`, `"WORD"` and `\WORD`, `WORD` a plain name, followed by white
 * space, a separator or the text's end. Every other spelling is not placed.
 */
const DELIMITER_RE =
  /^(?:([A-Za-z_][A-Za-z0-9_]*)|'([A-Za-z_][A-Za-z0-9_]*)'|"([A-Za-z_][A-Za-z0-9_]*)"|\\([A-Za-z_][A-Za-z0-9_]*))(?=[ \t\n;&|()<>]|$)/;

/**
 * The segments of a command line as lists of words, read as Bash reads
 * them. The body of every command substitution (`$(...)` or backticks,
 * unquoted or inside double quotes) goes to `substitutions`, to be
 * matched as a command of its own. A backslash-newline is removed outside
 * single quotes, ANSI-C strings and comments, which keep it as text (a
 * comment ends at its line end whatever stands before it). A word records
 * whether the shell computes it and the fields an unquoted `$IFS` splits it
 * into.
 */
function shellSegments(
  text: string,
  substitutions: string[],
  scan: HereDocScan | null = null,
): ShellWord[][] {
  spend(text.length);
  const segments: ShellWord[][] = [];
  // The here-documents whose operator was read and whose body is not yet.
  const pending: HereDoc[] = [];
  let words: ShellWord[] = [];
  // Where the previous step of the loop below started, and so the word it
  // starts: text the step read across a line end, while a here-document
  // waits for its body, is a doubt.
  let mark = 0;
  let word = new WordBuilder();
  let inWord = false;
  // The field of the word that an unquoted `$IFS` started last, and the ones before it.
  let field = new WordBuilder();
  let fields: ShellWord[] | null = null;
  const add = (rawPart: string, valuePart: string, computed = false): void => {
    if (!inWord) word.at = mark;
    word.add(rawPart, valuePart, computed);
    field.add(rawPart, valuePart, computed);
    inWord = true;
  };
  const endField = (): void => {
    if (field.value !== "") (fields ??= []).push(field.build());
    field = new WordBuilder();
  };
  /** An unquoted `$IFS` or `${IFS}`, written `written`: the word goes on, a new field starts. */
  const splitField = (written: string): void => {
    word.add(written, written, true);
    inWord = true;
    endField();
    fields ??= [];
  };
  const endWord = (): void => {
    if (inWord) {
      if (fields !== null) endField();
      words.push(word.build(fields ?? undefined));
    }
    word = new WordBuilder();
    field = new WordBuilder();
    fields = null;
    inWord = false;
  };
  const endSegment = (): void => {
    endWord();
    if (words.length > 0) {
      segments.push(words);
      scan?.separators.push("");
    }
    words = [];
  };
  /** Records a separator character after the last segment pushed. */
  const separator = (ch: string): void => {
    if (scan !== null && scan.separators.length > 0)
      scan.separators[scan.separators.length - 1] += ch;
  };
  /** A substitution from `start` whose body starts at `bodyStart`: its text joins the word. */
  const substitution = (start: number, bodyStart: number, backtick: boolean): number => {
    const end = backtick ? closingBacktick(text, bodyStart) : closingParen(text, bodyStart);
    substitutions.push(text.slice(bodyStart, end));
    const whole = text.slice(start, end + 1);
    add(whole, whole, true);
    return end + 1;
  };
  /**
   * Double quotes opening at `quote`, after `prefix` (`$` for locale
   * quoting, which a message catalogue may translate): a substitution in
   * them runs, an expansion is computed, a backslash-newline is removed.
   */
  const doubleQuoted = (quote: number, prefix: string): number => {
    add(`${prefix}"`, "", prefix !== "");
    let i = quote + 1;
    while (i < text.length && text[i] !== '"') {
      const c = text[i]!;
      if (c === "\\" && text[i + 1] === "\n") {
        i += 2;
      } else if (c === "\\" && i + 1 < text.length) {
        const next = text[i + 1]!;
        add(c + next, '$`"\\'.includes(next) ? next : c + next);
        i += 2;
      } else if (c === "$") {
        i = dollar(i, true);
      } else if (c === "`") {
        i = substitution(i, i + 1, true);
      } else {
        add(c, c);
        i += 1;
      }
    }
    if (i < text.length) add('"', "");
    return i + 1;
  };
  /** A `$` at `at`, unquoted or inside double quotes: what it starts, and where reading goes on. */
  const dollar = (at: number, quoted: boolean): number => {
    const j = skipJoins(text, at + 1);
    const next = text[j] ?? "";
    if (!quoted && next === "'") {
      // ANSI-C quoting: the value is the string with its escapes decoded.
      const ansi = ansiCQuoted(text, j + 1);
      add(text.slice(at, ansi.end + 1), ansi.value, ansi.computed);
      return ansi.end + 1;
    }
    if (!quoted && next === '"') return doubleQuoted(j, "$");
    if (next === "(") return substitution(at, j + 1, false);
    let end = -1;
    if (next === "{" || next === "[") {
      end = closingBrace(text, j + 1, next === "{" ? "}" : "]") + 1;
      // A substitution inside `${x:-$(...)}` runs when the expansion reaches
      // it, and so does the command list of `${ ...; }`.
      substitutions.push(...bodySubstitutions(`$${text.slice(j, end)}`));
      const braces = text.slice(j, end);
      if (scan !== null && !BRACED_NAME_RE.test(braces)) scan.doubt = true;
    } else if (PARAMETER_NAME_RE.test(next)) {
      end = j + PARAMETER_NAME_RE.exec(text.slice(j))![0].length;
    } else if (SPECIAL_PARAMETER_RE.test(next)) {
      end = j + 1;
    }
    if (end === -1) {
      add("$", "$");
      return at + 1;
    }
    // A parameter or arithmetic expansion: kept as written, computed.
    const written = text.slice(at, end);
    const name = text.slice(j, end);
    if (!quoted && (name === "IFS" || name === "{IFS}")) splitField(written);
    else add(written, written, true);
    return end;
  };

  /**
   * A `<<` at `at`, when the text is scanned for here-documents: a here-string
   * (`<<<`) is three plain characters; any other `<<` or `<<-` is an operator,
   * split from the word in front of it (unless that is a file descriptor),
   * with its delimiter read as the word after it. Returns where reading
   * goes on.
   */
  const hereDocOperator = (at: number): number => {
    if (text.startsWith("<<<", at)) {
      for (const c of "<<<") add(c, c);
      return at + 3;
    }
    const strip = text[at + 2] === "-";
    const operator = strip ? "<<-" : "<<";
    if (!(inWord && /^\d+$/.test(word.raw))) endWord();
    add(operator, operator);
    endWord();
    let from = at + operator.length;
    while (text[from] === " " || text[from] === "\t") from += 1;
    const match = DELIMITER_RE.exec(text.slice(from));
    if (match === null) {
      scan!.doubt = true;
      return from;
    }
    add(match[0], match[0]);
    endWord();
    const pendingDoc: HereDoc = {
      segment: segments.length,
      delimiter: match[1] ?? match[2] ?? match[3] ?? match[4]!,
      quoted: match[1] === undefined,
      strip,
      terminated: false,
      body: "",
      from: 0,
      to: 0,
    };
    scan!.docs.push(pendingDoc);
    pending.push(pendingDoc);
    return from + match[0].length;
  };
  /**
   * The bodies of the pending here-documents, which start at `from` (the
   * start of the line after the operators' line): each runs up to a line
   * equal to its delimiter (behind any tabs for `<<-`), or to the text's end
   * when no such line exists. Returns where the text goes on.
   */
  const hereDocBodies = (from: number): number => {
    let pos = from;
    for (const doc of pending) {
      const lines: string[] = [];
      doc.from = pos;
      while (pos < text.length) {
        const nl = text.indexOf("\n", pos);
        const end = nl === -1 ? text.length : nl;
        const line = text.slice(pos, end);
        pos = nl === -1 ? text.length : nl + 1;
        if ((doc.strip ? line.replace(/^\t+/, "") : line) === doc.delimiter) {
          doc.terminated = true;
          break;
        }
        if (!doc.quoted && line.endsWith("\\")) scan!.doubt = true;
        lines.push(line);
      }
      doc.body = lines.join("\n");
      doc.to = pos;
    }
    pending.length = 0;
    return pos;
  };

  let i = 0;
  while (i < text.length) {
    if (pending.length > 0 && text.slice(mark, i).includes("\n")) scan!.doubt = true;
    mark = i;
    const ch = text[i]!;
    if (ch === "\\" && text[i + 1] === "\n") {
      // A line continuation: the shell removes both, and the word goes on.
      i += 2;
    } else if (ch === "<" && scan !== null && text[i + 1] === "<") {
      i = hereDocOperator(i);
    } else if (ch === "\n" && pending.length > 0) {
      // The line that holds the operators ends: their bodies follow, one
      // after the other, each up to its terminator line.
      endSegment();
      separator(ch);
      i = hereDocBodies(i + 1);
    } else if (ch === "$") {
      i = dollar(i, false);
    } else if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      const stop = end === -1 ? text.length : end;
      add(text.slice(i, stop + 1), text.slice(i + 1, stop));
      i = stop + 1;
    } else if (ch === '"') {
      i = doubleQuoted(i, "");
    } else if (ch === "\\") {
      if (i + 1 < text.length) add(ch + text[i + 1]!, text[i + 1]!);
      i += 2;
    } else if (ch === "`") {
      i = substitution(i, i + 1, true);
    } else if (ch === "&" && inWord && "<>".includes(word.last)) {
      // `2>&1`, `<&3`: part of a redirection, not a separator.
      add(ch, ch);
      i += 1;
    } else if (
      ch === "{" &&
      !inWord &&
      !GROUP_BRACE_FOLLOWER_RE.test(text[skipJoins(text, i + 1)] ?? "")
    ) {
      // A `{` glued to a word opens a brace expansion, not a group.
      add(ch, ch, true);
      i += 1;
    } else if (";&|\n\r()".includes(ch) || ((ch === "{" || ch === "}") && !inWord)) {
      // A `(` right after `@`, `!`, `+`, `*` or `?` may open an extended glob.
      if (ch === "(" && inWord && EXTGLOB_PREFIXES.includes(word.last)) add("", "", true);
      // Where the shell does not read the separator taken here: a
      // parenthesis while a body is awaited (inside `<(` or `>(` a line end
      // is a separator and the body starts later), the `|` of `>|` (the
      // next word is its target, not a command) and a `}` glued to more
      // characters (a word, so `}#` holds no comment).
      if (
        scan !== null &&
        (("()".includes(ch) && pending.length > 0) ||
          (ch === "|" && inWord && word.raw.endsWith(">")) ||
          (ch === "}" && !GROUP_BRACE_FOLLOWER_RE.test(text[skipJoins(text, i + 1)] ?? "")))
      )
        scan.doubt = true;
      endSegment();
      separator(ch);
      i += 1;
    } else if (ch === "#" && !inWord) {
      // A comment runs to the end of its line, a backslash before it included.
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i += 1;
    } else if (ch === " " || ch === "\t") {
      endWord();
      i += 1;
    } else {
      add(ch, ch, GLOB_CHARS.includes(ch));
      i += 1;
    }
  }
  endSegment();
  return segments;
}

/** The words of a segment without its redirections and their targets. */
function withoutRedirections(words: ReadonlyArray<ShellWord>): ShellWord[] {
  const kept: ShellWord[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const match = REDIRECTION_RE.exec(words[i]!.raw);
    if (match === null) kept.push(words[i]!);
    else if (match[0].length === words[i]!.raw.length) i += 1; // a bare operator: skip its target
  }
  return kept;
}

/**
 * The operands of the segment's here-strings (`<<< 'text'` or `<<<'text'`),
 * their quotes removed: what a shell that reads its script from standard
 * input runs.
 */
function hereStrings(words: ReadonlyArray<ShellWord>): string[] {
  const operands: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const match = HERE_STRING_RE.exec(words[i]!.raw);
    if (match === null) continue;
    if (match[0].length < words[i]!.raw.length) {
      operands.push(words[i]!.value.slice(match[0].length));
    } else if (words[i + 1] !== undefined) {
      operands.push(words[i + 1]!.value);
      i += 1;
    }
  }
  return operands;
}

/**
 * What a command run by the segment reads on standard input when it is a
 * script: the segment's own here-strings, or, when it has none, the ones
 * it inherits from the command string's outer segment
 * (`bash -c bash <<< '...'`).
 */
function stdinScripts(
  segment: ReadonlyArray<ShellWord>,
  inherited: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const own = hereStrings(segment);
  return own.length > 0 ? own : inherited;
}

/** Index of the first word after a flag run that starts at `from`. */
function skipFlags(
  words: ReadonlyArray<string>,
  from: number,
  argFlags: ReadonlySet<string>,
): number {
  let i = from;
  while (i < words.length) {
    const word = words[i]!;
    if (word === "--") return i + 1;
    if (word.length < 2 || !word.startsWith("-")) return i;
    i += argFlags.has(word) ? 2 : 1;
  }
  return i;
}

/**
 * Index of the first word after `env`'s flags (its lone `-`, POSIX for
 * `-i`, included) and assignments, from `from` on.
 */
function afterEnvPrefix(words: ReadonlyArray<string>, from: number): number {
  const argFlags = LAUNCHERS.get("env")!.argFlags;
  let i = from;
  while (i < words.length) {
    const word = words[i]!;
    if (word === "--") {
      i += 1;
      break;
    }
    if (!word.startsWith("-")) break;
    i += argFlags.has(word) ? 2 : 1;
  }
  while (words[i] !== undefined && ASSIGNMENT_RE.test(words[i]!)) i += 1;
  return i;
}

/** Where a shell takes its script from: a command string, or standard input. */
type ShellInput = { readonly script: string } | "stdin";

/**
 * Where a shell reads its script, given its words from the shell's own word
 * on (after an optional `env` with its flags and assignments): the first
 * plain argument after an option cluster holding `c`, as `sh` reads it;
 * standard input when no `c` is given and no script file is named (or `s`
 * is given). A POSIX shell's flags are case-sensitive, so `-C` is no
 * command. Null when the words do not start such a shell, or the shell
 * runs a script file.
 */
function shellInputOf(words: ReadonlyArray<string>): ShellInput | null {
  let i = 0;
  if (words[0] !== undefined && programName(words[0]) === "env") i = afterEnvPrefix(words, 1);
  const shell = programName(words[i] ?? "");
  return WRAPPING_SHELLS.has(shell) ? inputAfterShell(words, i + 1) : null;
}

/** {@link shellInputOf} for the words after the shell's own, which start at `from`. */
function inputAfterShell(words: ReadonlyArray<string>, from: number): ShellInput | null {
  let command = false;
  let stdin = false;
  for (let i = from; i < words.length; i += 1) {
    spend(1);
    const word = words[i]!;
    if (word === "--") {
      const next = words[i + 1];
      if (command) return next === undefined ? null : { script: next };
      return stdin || next === undefined ? "stdin" : null;
    }
    if (word.startsWith("--")) {
      if (SHELL_ARG_OPTIONS.has(word)) i += 1;
    } else if (/^[-+][A-Za-z]+$/.test(word)) {
      if (word.includes("c")) command = true;
      if (word.startsWith("-") && word.includes("s")) stdin = true;
      // `-o pipefail`, `-euo pipefail`, `-O extglob`, `+O extglob`: the option's name.
      if (/[oO]$/.test(word)) i += 1;
    } else if (command) {
      return { script: word };
    } else {
      return stdin ? "stdin" : null;
    }
  }
  return command ? null : "stdin";
}

/**
 * The text of a Windows shell call as the coarse rules read it: each
 * PowerShell code point escape read as its character, then the quoting
 * and escaping characters dropped.
 */
function windowsPlainText(text: string): string {
  return text
    .replace(POWERSHELL_CODE_POINT_RE, (escape, hex: string) => {
      const point = Number.parseInt(hex, 16);
      return point <= 0x10ffff ? String.fromCodePoint(point) : escape;
    })
    .replace(WINDOWS_QUOTE_CHARS_RE, "");
}

/**
 * The verb the text of a Windows shell call, every word after its program
 * joined with one space, holds as words, compared without case: the coarse
 * rule of the header, item 5.
 */
function windowsOwnerVerb(text: string): VerbMatch | null {
  spend(text.length);
  const plain = windowsPlainText(text).toLowerCase();
  for (const binary of plain.matchAll(WINDOWS_BINARY_RE)) {
    const after = plain.slice(binary.index + binary[0].length).trimStart();
    if (![...OWNER_VERB_STARTS].some((start) => after.startsWith(start))) continue;
    spend(after.length);
    // Read up to the command's end, so that the `--help` of a later command is not taken for
    // this one's, and whole, since a separator may stand inside a quoted operand.
    for (const text of [after.split(WINDOWS_COMMAND_END_RE, 1)[0]!, after]) {
      const words = text.split(WINDOWS_SEPARATORS_RE);
      const plainWords = words.map((word) => WINDOWS_WORD_RE.exec(word)?.[0] ?? null);
      const found = ownerVerbIn(plainWords, true);
      if (found?.writes) return { words: `o2b ${found.name}`, computed: false, at: null };
    }
  }
  return null;
}

/**
 * Whether a value of `op=` in the text of a Windows shell call can reach
 * the bridge as `write`: as it stands, or decoded as the body of a JSON
 * string (its escapes, such as `\u0077`), compared without case.
 */
function windowsValueIsWrite(value: string): boolean {
  if (value.toLowerCase() === "write") return true;
  try {
    const decoded: unknown = JSON.parse(`"${value}"`);
    return typeof decoded === "string" && decoded.toLowerCase() === "write";
  } catch {
    return false;
  }
}

/**
 * The same coarse rule for the bridge's write of the board (item 6 of the
 * header): after the binary's word and `tool-call`, `brain_pulse` anywhere
 * and any `op=` value that can reach the bridge as `write`, in either
 * order. The text is read twice, with the quoting characters dropped, and
 * with each `\"` first read as the quote it escapes, so a JSON string
 * passed through `cmd` decodes too. Coarse like the owner's verbs: a write
 * named as data, or followed by a later `op`, is denied as well.
 */
function windowsShellHoldsToolWrite(text: string): boolean {
  spend(text.length);
  for (const variant of [text, text.replaceAll('\\"', '"')]) {
    const plain = windowsPlainText(variant);
    const call = WINDOWS_TOOL_CALL_RE.exec(plain);
    if (call === null) continue;
    const after = plain.slice(call.index + call[0].length);
    if (!WINDOWS_PULSE_TOOL_RE.test(after)) continue;
    for (const op of after.matchAll(WINDOWS_OP_VALUE_RE)) {
      if (windowsValueIsWrite(op[1] ?? "")) return true;
    }
  }
  return false;
}

/**
 * What the matcher looks for: the verb at a word of a segment, and the
 * coarse rule for the text of a Windows shell call.
 */
interface VerbMatcher {
  /** What the words, from `at` on, run; `binary`: see {@link BinaryAlso}. */
  readonly verb: (
    words: ReadonlyArray<ShellWord>,
    at: number,
    binary: BinaryAlso,
  ) => VerbMatch | null;
  readonly windows: (text: string) => VerbMatch | null;
  /** The matcher for the string that the shell or `eval` at `at` runs; without it this one. */
  readonly inside?: (words: ReadonlyArray<ShellWord>, at: number) => VerbMatcher;
  /** The verb as a refusal names it. */
  readonly name: string;
}

/** The part of a command that was read as a verb, for the answer of a refusal. */
interface VerbMatch {
  /** The program and the words of the verb, nothing else of the command. */
  readonly words: string;
  /** Whether one of the words that decided is computed by the shell. */
  readonly computed: boolean;
  /** Where the first of them stands in the command line; null inside a command string. */
  readonly at: number | null;
}

/**
 * The script a shell runs when its words (from the shell's own word on,
 * after an optional `env` with its flags and assignments) hold an option
 * cluster with `c`: the first plain argument after the options, as `sh`
 * reads it. Null when the words do not start such a shell (a script file,
 * standard input, another program).
 */
export function shellScriptOf(words: ReadonlyArray<string>): string | null {
  const input = shellInputOf(words);
  return input === null || input === "stdin" ? null : input.script;
}

/** Every program name the tables below know, for {@link programOf}. */
function knownProgram(name: string): boolean {
  return (
    LAUNCHERS.has(name) ||
    RUNNERS.has(name) ||
    RUNNER_SUBCOMMANDS.has(name) ||
    RUNTIMES.has(name) ||
    WRAPPING_SHELLS.has(name) ||
    WINDOWS_SHELLS.has(name) ||
    name === "eval"
  );
}

/**
 * The program name of a word: from its value, or from the word as written
 * when only that names a known program. A backslash is an escape to a POSIX
 * shell and a folder separator in a Windows path (`C:\tools\bash.exe`), so
 * both readings are tried.
 */
function programOf(word: ShellWord): string {
  const fromValue = programName(word.value);
  if (knownProgram(fromValue)) return fromValue;
  const fromRaw = programName(word.raw);
  return knownProgram(fromRaw) ? fromRaw : fromValue;
}

/**
 * What counts as the verb's binary besides `o2b` itself: after a package
 * runner its package name, after a runtime an entry file of the product
 * (`src/cli/main.ts`, the file the `o2b` script of the `scripts` folder runs,
 * and `src/cli/deps-bootstrap.ts`, which installs the dependencies first).
 */
type BinaryAlso = "none" | "package" | "entry-file";

/**
 * An entry file of the product, any case, the extension left to the runtime:
 * by its last three path segments, or by the name that is the product's own.
 */
const ENTRY_FILE_RE = /(?:^|\/)(?:src\/cli\/main|deps-bootstrap)(?:\.[cm]?[jt]sx?)?$/i;

/**
 * A path with either slash as `/`, and its empty, `.` and `..` segments
 * resolved. A `..` with nothing before it leaves the folder the path stands
 * in, which is not known, so the rest starts at a folder.
 */
function resolvedPath(path: string): string {
  const [first = "", ...others] = path.replaceAll("\\", "/").split("/");
  const kept = first === "." || first === ".." ? [""] : [first];
  for (const segment of others) {
    if (segment === "..") {
      if (kept.length > 1) kept.pop();
      else kept[0] = "";
    } else if (segment !== "" && segment !== ".") kept.push(segment);
  }
  return kept.length === 1 && others.length > 0 ? `${kept[0]}/` : kept.join("/");
}

/** Whether a word names the product's entry file. */
const isEntryFile = (word: ShellWord): boolean =>
  ENTRY_FILE_RE.test(resolvedPath(word.value)) || ENTRY_FILE_RE.test(resolvedPath(word.raw));

/** True when the word names the verb's binary (or, after a runner, its package; after a runtime, the entry file). */
function isBinary(word: ShellWord, also: BinaryAlso): boolean {
  return (
    O2B_BINARY_NAMES.has(baseName(word.value)) ||
    O2B_BINARY_NAMES.has(baseName(word.raw)) ||
    (also === "package" && O2B_PACKAGE_RE.test(word.value)) ||
    (also === "entry-file" && isEntryFile(word))
  );
}

/** A file name no part of which the shell computes. */
const PLAIN_FILE_NAME_RE = /^[\w.@+-]+$/;

/** The end of an entry file's path below a folder the shell computes: `$W/main.ts`, `$H/../cli/main.ts`. */
const ENTRY_FILE_END_RE =
  /^(?:[^/$`]*[$`][^/]*)?\/?(?:(?:src\/)?cli\/)?(?:main|deps-bootstrap)(?:\.[a-z]+)?$/i;

/** How the name of the product, its binary or its package, starts. */
const PRODUCT_NAME_RE = /^(?:o2b|open-second-brain)/i;

/**
 * Whether a word may be the verb's binary: it names it, or the shell
 * computes it and it does not end in the name of another file (`$O2B`,
 * `$D/o2b-dev` and `$W/main.ts` may be, `$D/run.sh` is not; a package
 * runner takes a folder of any name). The words behind it decide: they are
 * the owner's verb, written out.
 */
function mayBeBinary(word: ShellWord, also: BinaryAlso): boolean {
  if (isBinary(word, also)) return true;
  if (!word.computed) return false;
  const name = word.raw.slice(word.raw.lastIndexOf("/") + 1).replaceAll(/["'\\]/g, "");
  return (
    also === "package" ||
    !PLAIN_FILE_NAME_RE.test(name) ||
    PRODUCT_NAME_RE.test(name) ||
    ENTRY_FILE_END_RE.test(resolvedPath(word.value))
  );
}

/** A word that is one parameter by its name and nothing else, in double quotes or not. */
const LONE_PARAMETER_RE = /^("?)\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})\1$/;

/**
 * The program of a match as a refusal may show it: the binary as `o2b`, a
 * word that is one parameter by that name, and any other computed word by
 * nothing of its text, which may hold a secret (`${KEY:-...}`,
 * `$(login 'pa$word')`).
 */
function shownProgram(word: ShellWord): string {
  if (!word.computed) return "o2b";
  const parameter = LONE_PARAMETER_RE.exec(word.raw);
  return parameter === null ? "<computed word>" : `$${parameter[2] ?? parameter[3]}`;
}

/** The owner's verb the words run from `at` on, the one of the binary, its own words written out. */
function verbAt(words: ReadonlyArray<ShellWord>, at: number, binary: BinaryAlso): VerbMatch | null {
  const program = words[at];
  const first = words[at + 1];
  if (program === undefined || first === undefined || first.computed) return null;
  if (!OWNER_VERB_STARTS.has(first.value) || !mayBeBinary(program, binary)) return null;
  spend(words.length - at);
  const found = ownerVerbIn(words.slice(at + 1).map((word) => (word.computed ? null : word.value)));
  return !found?.writes
    ? null
    : {
        words: `${shownProgram(program)} ${found.name}`,
        computed: program.computed,
        at: program.at,
      };
}

/** The flags of `o2b tool-call` that take a value, as its parser reads them. */
const TOOL_CALL_VALUE_FLAGS: ReadonlySet<string> = new Set(["vault", "tool-arg"]);

/** A `--tool-arg` value decoded as the bridge decodes it: JSON first, else the text. */
function decodedToolArg(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** The `op` of a `--tool-arg` the shell computes: it may be `write`. */
const COMPUTED_OP = Symbol("computed op");

/** A `--tool-arg` value whose name before its first `=` is written out, not computed. */
const LITERAL_ARG_NAME_RE = /^[A-Za-z_][A-Za-z0-9_-]*=/;

/**
 * The tool and the effective `op` of the words after `o2b tool-call`, read as
 * the command's flag parser reads them (item 6 of the header); `undefined`
 * for a tool the shell computes and for words the parser refuses (an unknown
 * flag, a value flag with no value), which call nothing. A computed
 * `--tool-arg` value whose name is `op`, or is itself computed, gives
 * {@link COMPUTED_OP}, which may be `write`; a later written-out `op` still
 * decides.
 */
function bridgeCallOf(
  args: ReadonlyArray<ShellWord>,
): { readonly tool: string; readonly op: unknown } | undefined {
  let tool: ShellWord | null = null;
  let op: unknown = undefined;
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i]!;
    if (word.value === "--") {
      tool ??= args[i + 1] ?? null;
      break;
    }
    if (!word.value.startsWith("--")) {
      tool ??= word;
      continue;
    }
    const eq = word.value.indexOf("=");
    const name = eq === -1 ? word.value.slice(2) : word.value.slice(2, eq);
    if (name === "json") {
      if (eq !== -1) return undefined;
      continue;
    }
    if (!TOOL_CALL_VALUE_FLAGS.has(name)) return undefined;
    const holder = eq === -1 ? args[++i] : word;
    if (holder === undefined) return undefined;
    if (name !== "tool-arg") continue;
    const value = eq === -1 ? holder.value : holder.value.slice(eq + 1);
    const split = value.indexOf("=");
    if (holder.computed && (value.startsWith("op=") || !LITERAL_ARG_NAME_RE.test(value))) {
      if (op !== "write") op = COMPUTED_OP;
    } else if (split !== -1 && value.slice(0, split) === "op") {
      op = decodedToolArg(value.slice(split + 1));
    }
  }
  return tool === null || tool.computed ? undefined : { tool: tool.value, op };
}

/** The call of the bridge the words run from `at` on, `tool-call` and the tool written out. */
function bridgeCallAt(words: ReadonlyArray<ShellWord>, at: number, binary: BinaryAlso) {
  const program = words[at];
  const call = words[at + 1];
  if (program === undefined || call === undefined || call.computed) return null;
  if (call.value !== "tool-call" || !mayBeBinary(program, binary)) return null;
  spend(words.length - at);
  const called = bridgeCallOf(words.slice(at + 2));
  return called === undefined ? null : { program, ...called };
}

/**
 * The bridge's write of the board the words run from `at` on: `tool-call`
 * and `brain_pulse` written out, with an `op` that is or may be `write`.
 */
function toolWriteAt(
  words: ReadonlyArray<ShellWord>,
  at: number,
  binary: BinaryAlso,
): VerbMatch | null {
  const call = bridgeCallAt(words, at, binary);
  if (call === null || call.tool !== "brain_pulse") return null;
  const { program, op } = call;
  if (op !== "write" && op !== COMPUTED_OP) return null;
  return {
    words: `${shownProgram(program)} tool-call brain_pulse`,
    computed: program.computed || op === COMPUTED_OP,
    at: program.at,
  };
}

/** The owner's verbs of the header, items 1 to 5. */
const OWNER_MATCHER: VerbMatcher = {
  verb: verbAt,
  windows: windowsOwnerVerb,
  name: "a command of the owner",
};

/** The bridge's write of the board, item 6. */
const BRIDGE_MATCHER: VerbMatcher = {
  verb: toolWriteAt,
  windows: (text) =>
    windowsShellHoldsToolWrite(text)
      ? { words: "o2b tool-call brain_pulse", computed: false, at: null }
      : null,
  name: "a write through o2b tool-call brain_pulse",
};

/**
 * A call of `brain_decision` through the bridge, for the guard that asks for a
 * record. Nothing is denied by it: what the call did, its answer says. A
 * command inside a Windows shell is not looked for.
 */
const DECISION_MATCHER: VerbMatcher = {
  verb: (words, at, binary) => {
    const call = bridgeCallAt(words, at, binary);
    return call?.tool === "brain_decision"
      ? { words: "o2b tool-call brain_decision", computed: false, at: call.program.at }
      : null;
  },
  windows: () => null,
  name: "a decision through o2b tool-call",
};

/**
 * What a package runner's words, from `from` (its first flag) on, run:
 * through the binary or the package, or through the command string of `-c`,
 * `--call` or `--call=`, which reads `stdin` on standard input. pnpm's `-c`
 * is a flag (shell mode) before the command's words, so after `-c` and
 * `--call` the next word is also read as the binary.
 */
function runnerRunsWrite(scan: CommandScan, from: number): VerbMatch | null {
  const { words, depth, stdin, m } = scan;
  let at = from;
  while (at < words.length) {
    spend(1);
    const flag = words[at]!.value;
    if (flag === "--") {
      at += 1;
      break;
    }
    if (flag.length < 2 || !flag.startsWith("-")) break;
    if (RUNNER_COMMAND_FLAGS.has(flag)) {
      const match = writeInString(words[at + 1]?.value ?? "", depth, stdin, m);
      if (match !== null) return match;
      at += 1;
    } else if (flag.startsWith(RUNNER_CALL_PREFIX)) {
      const match = writeInString(flag.slice(RUNNER_CALL_PREFIX.length), depth, stdin, m);
      if (match !== null) return match;
      at += 1;
    } else {
      at += RUNNER_ARG_FLAGS.has(flag) ? 2 : 1;
    }
  }
  return m.verb(words, at, "package");
}

/** One segment being read for the verb. */
interface CommandScan {
  readonly words: ReadonlyArray<ShellWord>;
  readonly values: ReadonlyArray<string>;
  readonly depth: number;
  readonly stdin: ReadonlyArray<string>;
  readonly m: VerbMatcher;
}

/** What a command string inside a command runs. A place in it means nothing outside it. */
function writeInString(
  script: string,
  depth: number,
  stdin: ReadonlyArray<string>,
  m: VerbMatcher,
): VerbMatch | null {
  const match = writeIn(script, depth + 1, stdin, m);
  return match === null ? null : { ...match, at: null };
}

/**
 * What one segment, its words with quotes removed, runs. `inherited` holds
 * the here-strings of the outer segment whose command string this segment
 * is part of: what a shell here reads on standard input when the segment has
 * no here-string of its own.
 */
function segmentRunsWrite(
  segment: ReadonlyArray<ShellWord>,
  depth: number,
  inherited: ReadonlyArray<string>,
  m: VerbMatcher,
): VerbMatch | null {
  const stdin = stdinScripts(segment, inherited);
  const words = withoutRedirections(segment);
  const values = words.map((word) => word.value);
  const match = commandRunsWrite({ words, values, depth, stdin, m });
  // A verb inside a command string is named by the segment that holds it.
  return match === null || match.at !== null ? match : { ...match, at: segment[0]!.at };
}

/**
 * What the words of a segment run when the shell computes the program, the
 * word at `at`: it may be the binary, a launcher or a runtime of any later
 * word that may be the binary, or a shell with a command string.
 */
function computedProgramRunsWrite(scan: CommandScan, at: number): VerbMatch | null {
  const { words, values, depth, stdin, m } = scan;
  for (let i = at; i < words.length; i += 1) {
    spend(1);
    const match = m.verb(words, i, i === at ? "none" : "entry-file");
    if (match !== null) return match;
  }
  const input = inputAfterShell(values, at + 1);
  return input === null || input === "stdin" ? null : writeInString(input.script, depth, stdin, m);
}

/** What the segment's words run (items 2 to 5 of the header). */
function commandRunsWrite(scan: CommandScan): VerbMatch | null {
  const { words, values, depth, stdin, m } = scan;
  /** The words from `from` on, joined as one text. */
  const joinedFrom = (from: number): string => {
    const text = values.slice(from).join(" ");
    spend(text.length);
    return text;
  };
  let i = 0;
  // Keywords, assignments and launchers, in any order and any number.
  for (;;) {
    spend(READING_STEPS);
    const word = words[i];
    if (word === undefined) return null;
    if (LEADING_KEYWORDS.has(word.raw) || ASSIGNMENT_RE.test(word.raw)) {
      i += 1;
      continue;
    }
    if (word.computed && !knownProgram(programOf(word))) return computedProgramRunsWrite(scan, i);
    const name = programOf(word);
    const launcher = LAUNCHERS.get(name);
    if (launcher === undefined) break;
    i += 1;
    while (i < values.length && values[i]!.startsWith("-")) {
      spend(1);
      const flag = values[i]!;
      // `env`'s lone `-` is a flag (POSIX for `-i`); for another launcher it is a word.
      if (flag === "-" && name !== "env") break;
      if (flag === "--") {
        i += 1;
        break;
      }
      if (name === "env" && ENV_SPLIT_FLAGS.has(flag)) {
        const match = writeInString(values[i + 1] ?? "", depth, stdin, m);
        if (match !== null) return match;
        i += 2;
        continue;
      }
      if (name === "env" && /^(?:-S|--split-string=)/.test(flag)) {
        const script = flag.startsWith("-S") ? flag.slice(2) : flag.slice("--split-string=".length);
        const match = writeInString(script, depth, stdin, m);
        if (match !== null) return match;
        i += 1;
        continue;
      }
      i += launcher.argFlags.has(flag) ? 2 : 1;
    }
    i += launcher.operands;
  }

  const program = programOf(words[i]!);
  const inner = m.inside?.(words, i) ?? m;
  // A Windows shell: coarse, its whole text after the program is read.
  if (WINDOWS_SHELLS.has(program)) return m.windows(joinedFrom(i + 1));
  // A package runner in front of the binary or the package.
  if (RUNNERS.has(program)) return runnerRunsWrite(scan, i + 1);
  if (RUNNER_SUBCOMMANDS.get(program)?.has(values[i + 1] ?? "") === true) {
    return runnerRunsWrite(scan, i + 2);
  }
  // A runtime in front of a path to the binary.
  if (RUNTIMES.has(program)) {
    let at = skipFlags(values, i + 1, RUNTIME_ARG_FLAGS);
    spend(at - i);
    if (program === "bun" && values[at] === "run")
      at = skipFlags(values, at + 1, RUNTIME_ARG_FLAGS);
    // Computed words with the entry file behind them hold flags of the runtime.
    let entry = at;
    while (words[entry]?.computed && !isEntryFile(words[entry]!)) entry += 1;
    if (entry > at) {
      spend(entry - at);
      entry = skipFlags(values, entry, RUNTIME_ARG_FLAGS);
      if (words[entry] !== undefined && isEntryFile(words[entry]!)) at = entry;
    }
    return m.verb(words, at, "entry-file");
  }
  // A shell or eval inside the command string; a shell that reads its
  // script from standard input runs the here-strings it reads there.
  if (WRAPPING_SHELLS.has(program)) {
    const input = inputAfterShell(values, i + 1);
    if (input === null) return null;
    if (input !== "stdin") return writeInString(input.script, depth, stdin, inner);
    return firstMatch(stdin, (script) => writeInString(script, depth, [], inner));
  }
  if (program === "eval") return writeInString(joinedFrom(i + 1), depth, stdin, inner);
  return m.verb(words, i, "none");
}

/** The first match `find` gives for one of `items`. */
function firstMatch<T>(items: Iterable<T>, find: (item: T) => VerbMatch | null): VerbMatch | null {
  for (const item of items) {
    const match = find(item);
    if (match !== null) return match;
  }
  return null;
}

// ---- Here-documents ----------------------------------------------------
//
// A here-document's body is text for its consumer, not a command line. The
// matcher reads it as data only when that is certain; every other body stays
// in the text as the lines it has always been (item 8 of the header).

/**
 * The commands that do nothing a body could ride on: they run no program
 * and read no script (`ls`, `cat` of other files). A command line of a data
 * here-document may hold only these besides its writers.
 */
const HARMLESS_COMMANDS: ReadonlySet<string> = new Set([
  "mkdir",
  "cd",
  "ls",
  "echo",
  "printf",
  "pwd",
  "true",
  "false",
  ":",
  "touch",
  "cat",
  "date",
  "head",
  "tail",
  "wc",
  // The word that closes an `if` around them. A loop is not on the list:
  // `for NAME do` runs its list with no separator in front of it.
  "fi",
]);

/** The words of a segment without its redirections and leading keywords. */
function afterKeywords(segment: ReadonlyArray<ShellWord>): ShellWord[] {
  const kept = withoutRedirections(segment);
  let at = 0;
  while (at < kept.length && LEADING_KEYWORDS.has(kept[at]!.raw)) at += 1;
  return kept.slice(at);
}

/** Whether the words of a segment, written out, are a command of some kind. */
type CommandTest = (words: ReadonlyArray<string | null>) => boolean;

/**
 * The variables that set only the language, the time zone or the colours of
 * the command behind them. Any other may make it run a program (`PATH`,
 * `LD_PRELOAD`, `GIT_PAGER`).
 */
const DISPLAY_ASSIGNMENT_RE = /^(?:LC_[A-Z]+|LANG|LANGUAGE|TZ|NO_COLOR)=/;

/** Whether a segment runs nothing but the commands of {@link HARMLESS_COMMANDS} and `also`, or none at all. */
function isHarmlessSegment(segment: ReadonlyArray<ShellWord>, also?: CommandTest): boolean {
  const words = afterKeywords(segment);
  while (words[0]?.computed === false && DISPLAY_ASSIGNMENT_RE.test(words[0].raw)) words.shift();
  const command = words[0];
  if (command === undefined) return true;
  if (command.computed) return false;
  if (HARMLESS_COMMANDS.has(command.value)) return true;
  return also?.(words.map((word) => (word.computed ? null : word.value))) ?? false;
}

/** Whether the text runs nothing but harmless commands, command substitutions included. */
function runsOnlyHarmless(text: string, depth: number): boolean {
  if (depth > PULSE_MATCH_DEPTH) return false;
  const substitutions: string[] = [];
  const segments = shellSegments(text, substitutions);
  return (
    segments.every((segment) => isHarmlessSegment(segment)) &&
    substitutions.every((body) => runsOnlyHarmless(body, depth + 1))
  );
}

/**
 * The files the segment redirects its standard output to: the target word,
 * glued or not, of each `>` or `>>` (an optional `1` in front). A
 * descriptor copy (`>&2`), another descriptor (`2>`) and a missing target
 * (`>(cmd)` is read as a segment of its own, and so is the target of `>|`,
 * which is not placed at all) are no file.
 */
function outputTargets(segment: ReadonlyArray<ShellWord>): string[] {
  const targets: string[] = [];
  for (let i = 0; i < segment.length; i += 1) {
    const match = /^1?>>?/.exec(segment[i]!.raw);
    if (match === null || segment[i]!.raw[match[0].length] === "&") continue;
    const glued = segment[i]!.value.slice(match[0].length);
    if (glued !== "") targets.push(glued);
    else if (segment[i + 1] !== undefined) targets.push(segment[i + 1]!.value);
  }
  return targets;
}

/**
 * A path under `/dev/` or `/proc/`: a descriptor, a socket or another
 * process may stand behind it (`/dev/stdin`, `/dev/fd/3`, `/dev/tcp/...`,
 * a descriptor of the process file system), so what is written there is
 * not known to be data.
 */
const DEVICE_PATH_RE = /^\/+(?:dev|proc)\//;

/** Whether the separators after a segment send its output into a pipe. */
const pipesOn = (separators: string): boolean => separators.replaceAll("||", "").includes("|");

/**
 * Whether the segment is a plain writer whose standard input is a
 * here-document and whose output goes to a file or nowhere that runs it:
 * `cat` redirected to a file (`>`, `>>`), `tee` with a file operand, or a
 * bare redirection (`> file <<EOF`), none of them piped on, and none
 * writing under `/dev/` or `/proc/` (`tee` may send its own output to
 * `/dev/null`). The list is short on purpose: a consumer not named here
 * may run its body.
 */
function isPlainWriter(segment: ReadonlyArray<ShellWord>, separators: string): boolean {
  if (pipesOn(separators)) return false;
  const [command, ...operands] = afterKeywords(segment);
  if (command?.computed) return false;
  const tee = command?.value === "tee";
  const targets = outputTargets(segment);
  if (targets.some((path) => DEVICE_PATH_RE.test(path) && !(tee && path === "/dev/null")))
    return false;
  if (!tee) return (command === undefined || command.value === "cat") && targets.length > 0;
  const files = operands.filter((word) => !word.value.startsWith("-"));
  return files.length > 0 && !files.some((word) => DEVICE_PATH_RE.test(word.value));
}

/**
 * The commands the shell runs when it expands a text in which quotes do not
 * stop an expansion (the body of an unquoted here-document, the inside of a
 * `${...}`): the bodies of its `$(...)` and backticks, an escaped `$` or
 * backtick starting none. Quotes are not read, since a here-document's body
 * has none, so `shellSegments` is not the reader here. One that is never
 * closed is read up to the text's end. After `${ ` or `${|` (Bash 5.3 runs
 * the command list up to a `}` that only its parser can find) the whole
 * rest of the text is read as commands, and the scan goes on inside it.
 */
function bodySubstitutions(body: string): string[] {
  const found: string[] = [];
  spend(body.length);
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (ch === "\\") {
      i += 1;
    } else if (ch === "$" && body[i + 1] === "{" && /[\s|]/.test(body[i + 2] ?? "")) {
      found.push(body.slice(i + 3));
    } else if (ch === "`" || (ch === "$" && body[i + 1] === "(")) {
      const from = ch === "`" ? i + 1 : i + 2;
      i = ch === "`" ? closingBacktick(body, from) : closingParen(body, from);
      found.push(body.slice(from, i));
    }
  }
  return found;
}

/** What a command line holds once its here-documents are read. */
interface HereDocReading {
  /** The segments of the line itself, without any body. */
  readonly segments: ShellWord[][];
  /** What the line and its unquoted bodies expand: command substitutions, to be judged as commands. */
  readonly substitutions: string[];
  /** Whether every body is data, so that the segments are all the line runs. */
  readonly data: boolean;
  /** The here-documents, in the order of their bodies. */
  readonly docs: ReadonlyArray<HereDoc>;
}

/**
 * The here-documents of a command line, read as the shell reads them, or
 * null when it holds none. The bodies are data when all of these hold
 * (otherwise the line is judged as it stands, every body line a segment,
 * and the substitutions of what may be an unquoted body besides):
 *   - the matcher can place them with certainty: the text holds no carriage
 *     return, NUL, `((` or `[[`, and the tokenizer met no doubt
 *     ({@link HereDocScan});
 *   - every body ends at a terminator line that is found, and every
 *     consumer is a plain writer ({@link isPlainWriter});
 *   - the rest of the line runs nothing but harmless commands
 *     ({@link HARMLESS_COMMANDS}), so no file a body writes runs later in
 *     the same line;
 *   - the substitutions of the line and of the unquoted bodies are
 *     harmless, and the end of none of them may be misplaced
 *     ({@link MISPLACEABLE_SUBSTITUTION_RE}).
 */
function readHereDocs(text: string): HereDocReading | null {
  if (!text.includes("<<")) return null;
  const scan: HereDocScan = { docs: [], separators: [], doubt: false };
  const substitutions: string[] = [];
  const segments = shellSegments(text, substitutions, scan);
  const { docs, separators } = scan;
  if (docs.length === 0) return null;
  const writers = new Set<number>();
  let data = !scan.doubt && !/[\r\0]|\(\(|\[\[/.test(text);
  for (const doc of docs) {
    // Judged once per segment: one may hold many here-documents.
    data &&=
      doc.terminated &&
      (writers.has(doc.segment) ||
        isPlainWriter(segments[doc.segment] ?? [], separators[doc.segment] ?? ""));
    if (data) writers.add(doc.segment);
    if (!doc.quoted) substitutions.push(...bodySubstitutions(doc.body));
  }
  data &&=
    segments.every((segment, at) => writers.has(at) || isHarmlessSegment(segment)) &&
    substitutions.every(
      (body) => !MISPLACEABLE_SUBSTITUTION_RE.test(body) && runsOnlyHarmless(body, 1),
    );
  return { segments, substitutions, data, docs };
}

/**
 * The verb `command` runs, `stdin` being the here-strings its shell reads on
 * standard input (none at the top).
 */
function writeIn(
  command: string,
  depth: number,
  stdin: ReadonlyArray<string>,
  m: VerbMatcher,
): VerbMatch | null {
  if (depth > PULSE_MATCH_DEPTH) return null;
  return firstMatch(textReadings(command), (text) => {
    // Only the command line itself is read for here-documents: one inside a
    // command string or a substitution is judged as it stands, since what the
    // rest of the line runs is out of its sight.
    const docs = depth === 0 ? readHereDocs(text) : null;
    if (docs === null) return textRunsWrite(text, depth, stdin, m);
    // What the reading found is judged in every case (a quote left open in a
    // body hides the lines after its terminator from the text read as it
    // stands); the text as it stands is judged too unless the bodies are data.
    return (
      readingRunsWrite(text, docs, depth, stdin, m) ??
      (docs.data ? null : textRunsWrite(text, depth, stdin, m))
    );
  });
}

/** What the segments of a text and its command substitutions run. */
function readingRunsWrite(
  text: string,
  read: {
    readonly segments: ReadonlyArray<ReadonlyArray<ShellWord>>;
    readonly substitutions: ReadonlyArray<string>;
  },
  depth: number,
  stdin: ReadonlyArray<string>,
  m: VerbMatcher,
): VerbMatch | null {
  return (
    firstMatch(read.segments, (segment) =>
      firstMatch(fieldReadings(segment), (words) => segmentRunsWrite(words, depth, stdin, m)),
    ) ??
    firstMatch(read.substitutions, (body) => {
      const match = writeInString(body, depth, stdin, m);
      // Where the substitution stands, for the answer: two equal ones run the same.
      return match === null ? null : { ...match, at: text.indexOf(body) };
    })
  );
}

/** What one reading of a command, split into segments, runs. */
function textRunsWrite(
  text: string,
  depth: number,
  stdin: ReadonlyArray<string>,
  m: VerbMatcher,
): VerbMatch | null {
  const substitutions: string[] = [];
  const segments = shellSegments(text, substitutions);
  return readingRunsWrite(text, { segments, substitutions }, depth, stdin, m);
}

/**
 * The texts a command may be to the shell that runs it: as written; with
 * every CRLF line end read as a newline (a host that hands the shell LF
 * line ends turns a backslash before CRLF into a line continuation); and,
 * when it holds a NUL, with every NUL dropped (Bash drops one read from a
 * file or a pipe) and cut at the first one (the end of a string the shell
 * is given).
 */
function textReadings(command: string): string[] {
  const readings = [command];
  if (command.includes("\r\n")) readings.push(command.replaceAll("\r\n", "\n"));
  const nul = command.indexOf("\0");
  if (nul !== -1) readings.push(command.replaceAll("\0", ""), command.slice(0, nul));
  return readings;
}

/**
 * A segment as written, and, when a word of it holds an unquoted `$IFS`,
 * with every such word replaced by the fields the shell splits it into.
 */
function fieldReadings(segment: ReadonlyArray<ShellWord>): ReadonlyArray<ShellWord>[] {
  if (!segment.some((word) => word.fields !== undefined)) return [segment];
  return [segment, segment.flatMap((word) => word.fields ?? [word])];
}

/**
 * True when `command` runs one of the owner's verbs (`OWNER_VERBS`) written
 * out, in any of its segments, by the grammar above.
 */
export function runsPulseWrite(command: string): boolean {
  return pulseWriteCause(command) !== null;
}

/**
 * The part of `command` {@link runsPulseWrite} matches, as a sentence for
 * the answer of a refusal, or null when nothing matches. It repeats the
 * words of the verb and the name of a parameter and no other text of the
 * command.
 */
export function pulseWriteCause(command: string): string | null {
  return causeIn(command, OWNER_MATCHER);
}

/** The uses of `git` that read or record a text; others start a command (`rebase -x`, an alias of `-c`). */
const GIT_TEXT_COMMANDS: ReadonlySet<string> = new Set([
  "add",
  "commit",
  "diff",
  "grep",
  "log",
  "push",
  "show",
  "status",
  "tag",
]);

/** The uses of `gh` that send a text; others start a command (an alias, an extension). */
const GH_TEXT_COMMANDS: ReadonlySet<string> = new Set(["issue", "pr", "release"]);

/** A script of `sed -n` that prints lines and does nothing else: `10p`, `/a/p`, `/a/,/b/p`. */
const SED_PRINT_RE = /^(?:\d+|\/[^/]*\/)(?:,(?:\d+|\$|\/[^/]*\/))?p$/;

/** A word with which `awk` starts a program, writes a file, or reads its own program from one. */
const AWK_RUNS_RE = /system|getline|@\s*(?:include|load)|[|>]|^-[A-Za-z]*[Efil]|^--/;

/** An option of `rg` that starts a program. */
const RG_RUNS_RE = /^--(?:pre|hostname-bin)(?:=|$)/;

/**
 * The options of the uses of `git` above that start a program, the short
 * forms `git` takes for a long one included: `--receive-pack` and `--exec`
 * of `push`, `-O` and `--open-files-in-pager` of `grep`. A letter before the
 * `O` that takes a value of its own (`-eTODO`) makes it part of that value.
 */
const GIT_RUNS_RE: ReadonlyMap<string, RegExp> = new Map([
  ["push", /^--(?:e|rece)/],
  ["grep", /^(?:-[^-ABCefm]*O|--op)/],
]);

/**
 * Whether the words after `git` use it to read, record or send a text. Of
 * the options in front of the use only two are passed over: `-c`,
 * `--exec-path` and `--paginate` can start a program.
 */
function gitHandlesText(words: ReadonlyArray<string | null>): boolean {
  let at = 0;
  while (words[at] === "-C" || words[at] === "--no-pager") at += words[at] === "-C" ? 2 : 1;
  const [use, ...rest] = words.slice(at);
  if (typeof use !== "string" || !GIT_TEXT_COMMANDS.has(use)) return false;
  const runs = GIT_RUNS_RE.get(use);
  return runs === undefined || !rest.some((word) => word !== null && runs.test(word));
}

/**
 * Whether a command only searches, records or sends a text, besides
 * {@link HARMLESS_COMMANDS}. The shell bridge is one: what it writes holds
 * an agent's authority, whatever its text says.
 */
const handlesText: CommandTest = ([program, first, second, third, ...rest]) =>
  program === "grep" ||
  (program === "rg" &&
    ![first, second, third, ...rest].some((word) => RG_RUNS_RE.test(word ?? ""))) ||
  program === "jq" ||
  (program === "sed" &&
    first === "-n" &&
    SED_PRINT_RE.test(second ?? "") &&
    ![third, ...rest].some((word) => word === null || word?.startsWith("-"))) ||
  (program === "awk" &&
    ![first, second, third, ...rest].some(
      (word) => word === null || AWK_RUNS_RE.test(word ?? ""),
    )) ||
  (program === "o2b" && first === "tool-call") ||
  (program === "gh" && GH_TEXT_COMMANDS.has(first ?? "")) ||
  (program === "git" && gitHandlesText([first ?? null, second ?? null, third ?? null, ...rest]));

/** A name of the product, or the first word of an owner's verb, in a text without quotes. */
const PRODUCT_NAMED_RE = new RegExp(
  `o2b|${O2B_PACKAGE}|src[\\\\/]+cli[\\\\/]|\\b(?:${[...OWNER_VERB_STARTS].join("|")})\\b`,
  "i",
);

/** Where the text of a message that is written as `"$(cat <<'EOF'` and a here-document begins. */
const MESSAGE_BODY_RE =
  /(?<=\s(?:-m|--message|-b|--body|-n|--notes)[ =])"\$\(cat <<(['"])(\w+)\1(?=\n)/;

/** A whole quoted part of a command, or an escaped character. */
const QUOTED_PART_RE = /\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g;

/**
 * `text` with every such message left empty: the shell takes it up to the
 * terminator line, while an apostrophe or a bracket in the prose would
 * misplace the end of the substitution for the reader of quotes. One that
 * may stand inside a quoted text or a comment is no message and stays, and
 * so does one behind an ANSI-C string or another here-document, past which
 * the pairs of plain quotes are not certain.
 */
function withoutMessageBodies(text: string): string {
  let kept = "";
  let rest = text;
  for (;;) {
    spend(rest.length);
    const start = MESSAGE_BODY_RE.exec(rest);
    if (start === null) return kept + rest;
    const terminator = `\n${start[2]!}\n)"`;
    const end = rest.indexOf(terminator, start.index + start[0].length);
    // The first line that is the delimiter ends the body, whatever follows it.
    if (end === -1 || rest.indexOf(`\n${start[2]!}\n`, start.index) !== end) return kept + rest;
    const before = rest.slice(0, start.index);
    if (/\$'|<</.test(before) || /['"#]/.test(before.replace(QUOTED_PART_RE, "")))
      return kept + rest;
    kept += `${before}""`;
    rest = rest.slice(end + terminator.length);
  }
}

/**
 * Whether a text runs nothing but commands that run no verb, however it
 * names one. None of them runs what it reads, so the body of a here-document
 * whose end is certain is no command, in a substitution either.
 */
function runsOnlyText(text: string, depth = 0): boolean {
  if (depth > PULSE_MATCH_DEPTH) return false;
  const scan: HereDocScan = { docs: [], separators: [], doubt: false };
  const substitutions: string[] = [];
  const segments = shellSegments(text, substitutions, scan);
  if (scan.doubt || scan.docs.some((doc) => !doc.terminated)) return false;
  for (const doc of scan.docs) if (!doc.quoted) substitutions.push(...bodySubstitutions(doc.body));
  return (
    segments.every((segment) => isHarmlessSegment(segment, handlesText)) &&
    substitutions.every(
      (body) => !MISPLACEABLE_SUBSTITUTION_RE.test(body) && runsOnlyText(body, depth + 1),
    )
  );
}

/** Where ANSI-C quoting begins, a line continuation in it or not. */
const ANSI_C_OPEN_RE = /\$(?:\\\n)*'/;

/** A text without the quotes, backslashes and line continuations the shell takes away. */
const withoutQuoting = (text: string): string =>
  joinedAcrossQuotesAndContinuations(text).replaceAll("\\", "");

/**
 * Whether a word of `text`, as the shell passes it on, holds the owner's
 * statement: `$'--as\x2downer'`, in a command string and a substitution too.
 */
function wordHoldsStatement(text: string, depth = 0): boolean {
  if (depth > PULSE_MATCH_DEPTH) return false;
  const substitutions: string[] = [];
  const values = shellSegments(text, substitutions).flatMap((segment) =>
    segment.map((word) => word.value),
  );
  return (
    values.some((value) => value.includes(OWNER_STATEMENT_FLAG)) ||
    [...values.filter((value) => value !== text), ...substitutions].some(
      (inner) => ANSI_C_OPEN_RE.test(inner) && wordHoldsStatement(inner, depth + 1),
    )
  );
}

/**
 * The sentence for a command that states the owner makes the call (item 11
 * of the header), or null. `beside` is text the command reads its words from
 * besides its own: the positional parameters of a shell started with an
 * argument array. A statement that stands there is refused whatever the
 * command does with it.
 */
export function ownerStatementCause(command: string, beside = ""): string | null {
  for (const text of textReadings(command)) {
    const kept = `${withoutDataBodies(text)}\n${beside}`;
    const plain = withoutQuoting(kept);
    const stated =
      plain.includes(OWNER_STATEMENT_FLAG) ||
      // Escapes are decoded only where there are some: a second reading costs time.
      (ANSI_C_OPEN_RE.test(kept) && judged(() => wordHoldsStatement(kept), false));
    if (!stated) continue;
    if (
      // The path of an entry file on Windows is one with its backslashes only.
      (PRODUCT_NAMED_RE.test(plain) || PRODUCT_NAMED_RE.test(kept)) &&
      (withoutQuoting(beside).includes(OWNER_STATEMENT_FLAG) ||
        !judged(() => runsOnlyText(withoutMessageBodies(text)), false))
    )
      return `The part that was read as that statement: \`${OWNER_STATEMENT_FLAG}\`.`;
  }
  return null;
}

/** What a refusal says of a command that is past the bound of the matcher's work. */
const EXCEEDED_CAUSE =
  "This command could not be judged: it is too long or nested too deeply for the gate to read in " +
  "time, so it is refused without a match. If it runs none of these, split it into shorter commands.";

/** The sentence for what `m` finds in `command`, or null when it finds nothing. */
export const causeIn = (command: string, m: VerbMatcher): string | null =>
  judged(() => {
    const match = writeIn(command, 0, [], m);
    return match === null ? null : causeOf(command, match, m);
  }, EXCEEDED_CAUSE);

/** The sentence that names a match and where it stands. */
function causeOf(command: string, match: VerbMatch, m: VerbMatcher): string {
  const where =
    match.at === null ? "" : ` on line ${command.slice(0, match.at).split("\n").length}`;
  const computed = match.computed
    ? " A word of it is computed by the shell and was taken for the one that makes it such a call: " +
      "if this command does something else, the same command with that word written out passes."
    : "";
  return `The part that was read as ${m.name}: \`${match.words}\`${where}.${computed}`;
}

/**
 * True when `command` runs the shell bridge's write of the board, `o2b
 * tool-call brain_pulse` with the effective `op` `write` (item 6 of the
 * header), in any of its segments, by the same grammar. The gate denies it
 * to a subagent and a child session only; its misses are the ones listed
 * above.
 */
export function runsPulseToolWrite(command: string): boolean {
  return pulseToolWriteCause(command) !== null;
}

/** What {@link runsPulseToolWrite} matches, as {@link pulseWriteCause} words it. */
export function pulseToolWriteCause(command: string): string | null {
  return causeIn(command, BRIDGE_MATCHER);
}

/**
 * An address of the pulse page's write routes (item 9 of the header; change
 * pulse-notices, design D8): a colon; a port from 7857 to 7866, the page's
 * default port and the nine it moves to (`PULSE_WEB_PORT` of
 * `src/core/pages/pulse/web-settings.ts`, `PULSE_WEB_PORT_MOVES` of
 * `src/core/pages/pulse/web-port.ts`), written with any
 * number of leading zeros and not followed by a digit; any run of
 * characters that are neither white space nor a quote; then `/seen` or
 * `/order`, not followed by a letter, a digit or one of `_`, `-`, `.`, `%`,
 * `/`. The run, the port and the route are three patterns, so that a long
 * run is read once and not once for each of its ports.
 */
const PULSE_PAGE_RUN_RE = /[^\s'"`]+/g;
const PULSE_PAGE_PORT_RE = /:0*(785[7-9]|786[0-6])(?![0-9])/;
const PULSE_PAGE_ROUTE_RE = /\/(seen|order)(?![A-Za-z0-9_.%/-])/;

/** The port and the route of the first such address in `text`, or null. */
function pageAddress(text: string): { port: string; route: string } | null {
  for (const [run] of text.matchAll(PULSE_PAGE_RUN_RE)) {
    const port = PULSE_PAGE_PORT_RE.exec(run);
    if (port === null) continue;
    const route = PULSE_PAGE_ROUTE_RE.exec(run.slice(port.index + port[0].length));
    if (route !== null) return { port: port[1]!, route: route[1]! };
  }
  return null;
}

/**
 * A copy of `text` from which every backslash-newline pair and every
 * single and double quote character is removed: the shell joins the parts
 * a quote or a line continuation separates into one word, so an address
 * the text holds only across those characters is found in the copy. A
 * backtick, white space and everything else stay.
 */
const joinedAcrossQuotesAndContinuations = (text: string): string =>
  text.replaceAll("\\\n", "").replaceAll("'", "").replaceAll('"', "");

/** `text` without the bodies of its here-documents that are data. */
function withoutDataBodies(text: string): string {
  // Past the bound no body is held to be data: the whole text is judged.
  const reading = judged<HereDocReading | null>(() => readHereDocs(text), null);
  if (reading === null || !reading.data) return text;
  let at = 0;
  let kept = "";
  for (const doc of reading.docs) {
    kept += text.slice(at, doc.from);
    at = doc.to;
  }
  return kept + text.slice(at);
}

/** The address of the page's write routes that stands in `text`, or null. */
function pagePostIn(text: string): ReturnType<typeof pageAddress> {
  const kept = withoutDataBodies(text);
  return pageAddress(kept) ?? pageAddress(joinedAcrossQuotesAndContinuations(kept));
}

/**
 * True when the text of `command` names an address of the pulse page's
 * write routes (item 9 of the header). The text is matched as one string,
 * with no shell parsing, in each reading of {@link textReadings}, and a
 * copy of it without quotes and backslash-newline pairs is judged as
 * well; only the bodies of here-documents that item 8 holds to be data
 * are left out.
 */
export function runsPulsePagePost(command: string): boolean {
  return pulsePagePostCause(command) !== null;
}

/** What {@link runsPulsePagePost} matches, by its port and route alone, for the answer of a refusal. */
export function pulsePagePostCause(command: string): string | null {
  for (const text of textReadings(command)) {
    const match = pagePostIn(text);
    if (match !== null)
      return `The part that was read as such a post: an address with port ${match.port} and the route /${match.route}.`;
  }
  return null;
}

// ---- Runtime detection (§4-tail) ---------------------------------------

/**
 * Which runtime is invoking the hook. `unknown` is the fail-safe and
 * renders byte-identical reminder text to the v0.10.4 baseline, so
 * a future runtime that breaks both signals never crashes the hook.
 */
export type HookRuntime = "claudecode" | "codex" | "grok" | "opencode" | "unknown";

const CLAUDE_TRANSCRIPT_NEEDLES = ["/.claude/projects/", "/.claude/sessions/"] as const;

/**
 * Infer the runtime from a hook payload by shape. First-hit wins,
 * order matches the design doc:
 *
 *   1. Grok: camelCase payload shape (`hookEventName` / `workspaceRoot`) or a
 *      `GROK_*` hook env var. Grok ships no `transcript_path` and uses
 *      camelCase keys Claude/Codex never send, so this is unambiguous.
 *   2. `hook_host: "opencode"` - the explicit marker the opencode
 *      plugin's synthetic payloads carry (plugins/opencode/
 *      open-second-brain.ts states the same literal; the plugin is
 *      copied alone and cannot import this module). An honest marker,
 *      where a fabricated Claude Code `tool_use_id` would mislabel
 *      every audit row the lane writes - and it outranks the
 *      apply_patch shape, which an opencode patch payload shares.
 *   3. `transcript_path` substring (`/.claude/projects/`, `/.claude/sessions/`),
 *      or a path below `projects` of the folder `CLAUDE_CONFIG_DIR` names.
 *   4. `transcript_path` under a Codex session root: the one fact of the
 *      host layer, asked of the caller and only at this step.
 *   5. Claude Code distinctive triple (`session_id` + `cwd` + `tool_use_id`).
 *   6. Claude Code Stop shape: `hook_event_name === "Stop"` with
 *      `stop_hook_active` and `last_assistant_message` but no `turn_id`
 *      (Codex adds `turn_id` to every Stop payload). Catches a Claude Code
 *      whose transcripts live outside `~/.claude` where the hook's environment
 *      does not name the folder.
 *   7. Codex apply_patch shape (`tool_name === "apply_patch"` with
 *      a patch body in `tool_input.input`).
 *   8. `"unknown"`.
 *
 * `normalizeHookPayload` preserves grok's original camelCase keys, so this
 * works whether it runs before or after normalization. Malformed payloads
 * (`null`, primitives, missing fields, wrong types) resolve to `"unknown"`
 * without throwing — the hook never crashes on detection.
 */
export function runtimeOfPayload(
  payload: unknown,
  env: Record<string, string | undefined>,
  sessionRootsOfCodex: () => ReadonlyArray<string>,
): HookRuntime {
  if (payload === null || typeof payload !== "object") return "unknown";
  const p = payload as Record<string, unknown>;

  if (typeof p["hookEventName"] === "string" || typeof p["workspaceRoot"] === "string") {
    return "grok";
  }
  if (env["GROK_HOOK_EVENT"] || env["GROK_SESSION_ID"] || env["GROK_WORKSPACE_ROOT"]) {
    return "grok";
  }

  // The opencode plugin's synthetic payloads state their host outright -
  // the most explicit signal there is, ahead of every shape guess. It
  // must outrank the apply_patch shape below: an opencode patch payload
  // carries the same `*** Begin Patch` body a Codex one does.
  if (p["hook_host"] === "opencode") return "opencode";

  const raw = p["transcript_path"];
  // On Windows the host sends a native path (`C:\Users\u\.claude\projects\…`);
  // the needles are written with `/`, so fold separators before matching.
  const tp = typeof raw === "string" ? raw.replaceAll("\\", "/") : raw;
  if (typeof tp === "string") {
    if (CLAUDE_TRANSCRIPT_NEEDLES.some((n) => tp.includes(n))) {
      return "claudecode";
    }
    // The folder of its own a Claude Code writes to, read as the host layer
    // reads it (`claudeCodeRoots` of `host-facts.ts`).
    const claudeDir = env["CLAUDE_CONFIG_DIR"] ?? "";
    const claudeProjects = `${claudeDir.replace(/[\\/]+$/, "")}/projects`;
    if (claudeDir.trim() !== "" && isTranscriptUnderSessionRoot(tp, claudeProjects)) {
      return "claudecode";
    }
    if (sessionRootsOfCodex().some((root) => isTranscriptUnderSessionRoot(tp, root))) {
      return "codex";
    }
  }

  if (
    typeof p["session_id"] === "string" &&
    typeof p["cwd"] === "string" &&
    typeof p["tool_use_id"] === "string"
  ) {
    return "claudecode";
  }

  if (
    p["hook_event_name"] === "Stop" &&
    typeof p["stop_hook_active"] === "boolean" &&
    "last_assistant_message" in p &&
    !("turn_id" in p)
  ) {
    return "claudecode";
  }

  if (p["tool_name"] === "apply_patch") {
    const ti = p["tool_input"];
    if (ti !== null && typeof ti === "object") {
      const input = (ti as Record<string, unknown>)["input"];
      if (typeof input === "string" && input.includes("*** Begin Patch")) {
        return "codex";
      }
    }
  }

  return "unknown";
}

/** The folders Codex writes its transcripts to, by the host facts handed in. */
export function codexSessionRoots(
  facts: Pick<
    typeof import("../../src/core/runtime/host-facts.ts"),
    "resolveSessionRootsFor" | "SESSION_RUNTIME_ID"
  >,
  env: Record<string, string | undefined>,
): ReadonlyArray<string> {
  return facts
    .resolveSessionRootsFor(facts.SESSION_RUNTIME_ID.codex, {
      home: env["HOME"] ?? env["USERPROFILE"] ?? homedir(),
      env,
    })
    .map((root) => root.path);
}

/**
 * `detectHookRuntime` of `./host-context-ceiling.ts` for a hook that needs
 * nothing else of the host: the host facts are loaded only for a payload
 * whose transcript lies outside Claude Code's folders.
 */
export async function detectHookRuntimeOnDemand(
  payload: unknown,
  env: Record<string, string | undefined> = process.env,
): Promise<HookRuntime> {
  let asked = false;
  const runtime = runtimeOfPayload(payload, env, () => {
    asked = true;
    return [];
  });
  if (!asked) return runtime;
  const facts = await import("../../src/core/runtime/host-facts.ts");
  return runtimeOfPayload(payload, env, () => codexSessionRoots(facts, env));
}

function resolveTranscriptPath(path: string): string {
  const normalized = path.replaceAll("\\", "/");
  return /^[A-Za-z]:\//.test(normalized) ? normalized : resolve(normalized).replaceAll("\\", "/");
}

function isTranscriptUnderSessionRoot(transcriptPath: string, rootPath: string): boolean {
  const path = resolveTranscriptPath(transcriptPath);
  const resolvedRoot = resolveTranscriptPath(rootPath);
  const windowsPath = /^[A-Za-z]:\//.test(path) && /^[A-Za-z]:\//.test(resolvedRoot);
  if (windowsPath) {
    return path.toLowerCase().startsWith(`${resolvedRoot.replace(/\/+$/, "").toLowerCase()}/`);
  }

  const root = resolvedRoot === "/" ? "/" : resolvedRoot.replace(/\/+$/, "");
  return path.startsWith(root === "/" ? root : `${root}/`);
}
