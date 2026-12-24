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

import { OWNER_SETTINGS } from "../../src/core/store/constants.ts";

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

export interface TurnSummary {
  readonly hadArtifact: boolean;
  /**
   * True when any of `brain_feedback`, `brain_apply_evidence`, or
   * `brain_note` (MCP call or CLI invocation) landed in this turn.
   * §32 (v0.10.8): `event_log_append` no longer counts.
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
    if (isBrainEventToolName(tc.name)) hadBrainEvent = true;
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

// ---- The pulse board's shell write matcher ---------------------------
//
// The writing subcommands of `o2b brain pulse` record the owner's own
// authority, so the pre-tool gate (hooks/pulse-gate.ts) denies them to
// every agent. The everyday ways of writing a command are seen:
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
//      `\x72`, `\x{72}`, `\162`, `r`, `\cR` decoded, and its value
//      cut at the first NUL an escape decodes to, since the shell passes a
//      C string: `$'adopt\0x'` is `adopt`) and locale quoting (`$"..."`).
//      The command word matches by base name (`o2b`, `o2b.js`, `o2b.exe`,
//      `o2b.cmd`), case-insensitive, with or without a folder; after a
//      package runner the package name `open-second-brain` counts too. The
//      words `brain`, `pulse` (or `settings`), the subcommand and the
//      settings command's name operand are compared exactly. A word whose
//      value the shell computes when it runs or reads by the locale (a
//      parameter or arithmetic expansion, a command substitution, a glob,
//      an extended glob, a brace expansion, locale quoting, an ANSI-C
//      escape past ASCII) is not decided here, so it is read in every way
//      it may expand (`slotsFrom`): in each of those places it may spell
//      any word its literal start allows (the subcommand `"$SUB"` is
//      denied, `--project="$P"` never spells a subcommand, and
//      `--vault="$PWD"` stays a flag before the setting's name); an
//      unquoted one, a glob, a brace expansion and `"$@"` may also expand
//      to no word (`$X` unset between the binary and `brain`) or, after
//      the binary written out, to several words that may hold every word
//      of the verb still to come (`$P` holding `brain pulse`). A
//      computed program word may vanish, may be the binary, and may be
//      each program the tables of items 2 and 4 name, read with that
//      program's own flags and operands (`"$L" --` before the binary read
//      as `command --`). What a word writes out it keeps: `$DIR/run.sh`
//      is never the binary, `"$P/accept.log"` never a subcommand (the end
//      of an unquoted word counts for the binary only, since the word may
//      become several and end in an operand). That end counts only where it
//      is certain: not after a substitution whose end the matcher may
//      misplace (it holds a `case`, a comment, a here-document, a backtick,
//      `${`, `$[` or a line continuation, or is not closed), not after an
//      expansion in braces that holds a quote, an escape or another
//      expansion, and not beside `$@` or the elements of an array, which may
//      become several words inside quotes (`"$@.md"`). After a package
//      runner any computed word may be the package (`npx "$R/x/"`).
//      A row of words that are all computed, with no word of the verb written
//      out even in part (`$HV $SCRIPT $LOG`), is read as the verb only when
//      the command speaks of it. One of these is enough:
//        - it names the binary, its entry file, its package as a word of its
//          own, a setting only the owner writes, or a word for each place
//          after the binary, as a command or as data, quotes and escapes
//          removed (`V=view; A=accept`, `printf 'view\naccept\n'`);
//        - it gives the variable in one of the places the word of that place,
//          whole or in pieces (`V=view`, `C=vi; D=ew` for `$C$D`, an element
//          of an array, the list of a loop, a default that an expansion
//          assigns: `${V:=view}`), or fills it (`read`, `mapfile`,
//          `printf -v`, a positional parameter) and holds that word anywhere;
//        - the variable in the binary's place is named after it (`$O2B_BIN`);
//        - a word of the row holds a substitution whose end is not certain.
//      A word split at an unquoted `$IFS` or `${IFS}` is
//      read whole and as its fields. The substitution's body is still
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
//      word end), the `o2b` word at the text start or after white space or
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
//      before or after the tool's name, as the parser takes them. A word
//      the shell computes (item 3) stands for the binary, `tool-call` or
//      the tool's name, and a computed `--tool-arg` value named `op`, or
//      whose name is computed, may be `write`. Inside a
//      Windows shell the rule is coarse, as item 5: after the binary's
//      word and `tool-call`, the text holds `brain_pulse` and an `op=`
//      value that can reach the bridge as `write` (white space after the
//      `=` skipped, as written or decoded as the body of a JSON string,
//      without case, with each `\"` also read as the quote it escapes), in
//      either order.
//   7. After a runtime (`bun`, `bun run`, `node`), the product's own entry
//      file, `src/cli/main.ts` by its last three path segments (the file
//      the `o2b` script of the `scripts` folder runs), counts as the binary
//      for both verbs, and so does that path inside a Windows shell's text.
//      The path is read with its `.`, `..` and empty segments resolved, and
//      with or without its extension (`$HERE/../cli/main.ts`, `src/cli/main`).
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
//      the rules of items 1 to 8; item 9 then judges its whole text, with no
//      body left out.
//  11. The import of a bundle (`o2b brain bank-import`) is the owner's only
//      with `--trusted-restore`, by which it may replace words, a pin or a
//      rejection the owner recorded. The words after it are read as its own
//      parser reads them (`importIsTrusted`): the flag as the value of
//      another flag, behind `--` or beside `--help` is none. A computed word
//      there is the flag when it writes a part of it (`--trusted-$X`) or the
//      command gives it the flag (`F=--trusted-restore`, a value or an array
//      that holds it); a word nothing speaks of (`"$FILE"`) is an operand,
//      so an import of a file held in a variable passes. Accepted miss: the
//      flag in a variable set outside the command. Inside a Windows shell
//      the rule is coarse, as item 5: the verb, then the flag anywhere.
//
// Accepted misses, carried by the instructions instead: a script file that
// runs the verb, an alias or a shell function, a wrapper script of any
// name, a computed program that ends in the name of another file
// (`$D/run.sh view accept`; one named after the binary, `$D/o2b-dev`, is
// seen), the entry file named relative to its own folder or the one above
// (`main.ts`, `../cli/main.ts`), a package runner on an address written out
// that is not the package's name (`npx ./gate`), the
// binary held together with more words of the command in one variable or
// produced with them by one expansion (`$C` holding the whole verb, `$P`
// holding the binary and `brain`, a brace expansion into the binary and
// more words: reading a program word as a whole command would deny
// `$EDITOR notes.md`), several words of the verb held in one variable
// after a computed binary (`"$O" $P` with `P` holding `brain pulse`:
// that reading would deny every `$EDITOR $FILE`), a verb whose every word
// is computed while the command speaks of it in none of the ways of item 3
// (`"$O" "$V" "$S" page` with values from the environment, a file, an
// earlier command, another variable (`V=$W`) or a program that makes them,
// or a word cut into pieces that each stand in a default of their own inside
// one value, and so `while read -r v s; do "$RUN" $v $s page; done < list`: that reading
// would deny every program with two arguments held in
// variables), a computed program that
// is a Windows shell, `IFS`
// set to other characters before a word split at them, a runtime or a
// launcher started through a name not listed here, and a shell that
// reads its script from a pipe or a redirected file (`echo ... | bash`,
// `bash < file`). A line of a here-document that starts with the verb is
// denied when the document is not data by item 8: its consumer is not a plain
// writer, the line also runs something else, or the matcher cannot place the
// body (the conditions listed there, and a here-document inside a command
// string or a substitution). A file a here-document writes and a later
// command line runs is the script file named above. So the gate reaches the
// commands an agent types, not every way
// to run the product: for the bridge's write, the hard stop of a child
// session is the handler's own refusal (`pulseWrite` in
// `src/core/pulse/handler.ts`, answer `child-session`), which holds with
// no gate at all; a subagent shares its session's environment, so the
// server cannot tell it, and only this gate stands in its way.

/**
 * The subcommands of `o2b brain pulse` that write the board, the owner's
 * order, display name, adoption of a 2.2.0 group and item move included
 * (changes pulse-project-order, pulse-project-names and pulse-notices D10).
 */
const PULSE_WRITE_SUBCOMMANDS: ReadonlySet<string> = new Set([
  "answer",
  "done",
  "withdraw",
  "reopen",
  "checkpoint",
  "rename",
  "name",
  "order",
  "adopt",
  "move",
]);

/** The subcommands of the settings verb that write a setting. */
const SETTINGS_WRITE_SUBCOMMANDS: ReadonlySet<string> = new Set(["set", "unset"]);

/** The owner's subcommands of the content repairs' verb. */
const REPAIR_OWNER_SUBCOMMANDS: ReadonlySet<string> = new Set(["undo", "withdraw"]);

/** The import of a bundle, and the flag that makes it the owner's command. */
const IMPORT_SUBCOMMAND = "bank-import";
const TRUSTED_RESTORE_FLAG = "--trusted-restore";

/** The prefix the settings command accepts before every setting name. */
const SETTING_NAME_PREFIX = "brain.";

/**
 * The settings only the owner writes from a shell (change
 * pulse-project-names, design D4.2), by every name the settings command
 * resolves to them: the one list of `OWNER_SETTINGS`, each with and
 * without `brain.`. A word is compared after trimming, as the settings
 * command trims a name.
 */
const OWNER_SETTING_NAMES: ReadonlySet<string> = new Set(
  [...OWNER_SETTINGS].flatMap((key) => [key, `${SETTING_NAME_PREFIX}${key}`]),
);

/** Whether a word names a setting only the owner writes. */
const isOwnerSettingName = (word: string): boolean => OWNER_SETTING_NAMES.has(word.trim());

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
  "(?:^|[\\s;&|(){}:=])[^\\s;&|(){}:=]*(?:o2b(?:\\.(?:js|exe|cmd))?|src[\\\\/]cli[\\\\/]main(?:\\.ts)?)";
/**
 * The verb written as words in the text of a Windows shell call, compared
 * without case: the word of the binary (an optional path in front of it,
 * whatever is glued to it, a flag as in `/c"o2b ..."` included) at the
 * text start or after white space or a separator, then `brain`,
 * `pulse` and a writing subcommand at a word end.
 */
const WINDOWS_VERB_RE = new RegExp(
  `${WINDOWS_BINARY_PATTERN}\\s+(?:view\\s+accept\\b|brain\\s+` +
    `(?:rules\\s+classify\\b|repair\\s+(?:undo|withdraw)\\b|pulse\\s+(?:${[...PULSE_WRITE_SUBCOMMANDS].join("|")})\\b))`,
  "i",
);
/** The settings verb in such a text, up to its operands. */
const WINDOWS_SETTINGS_RE = new RegExp(
  `${WINDOWS_BINARY_PATTERN}\\s+brain\\s+settings\\s+(?:${[...SETTINGS_WRITE_SUBCOMMANDS].join("|")})\\s+`,
  "i",
);
/** A setting only the owner writes among those operands. */
const WINDOWS_OWNER_SETTING_RE = new RegExp(
  `(?:^|\\s)(?:brain\\.)?(?:${[...OWNER_SETTINGS].map((key) => key.replaceAll(".", "\\.")).join("|")})\\b`,
  "i",
);
/** The import in such a text, up to its operands, and its flag of trust anywhere among them. */
const WINDOWS_IMPORT_RE = new RegExp(
  `${WINDOWS_BINARY_PATTERN}\\s+brain\\s+${IMPORT_SUBCOMMAND}(?=\\s)`,
  "i",
);
const WINDOWS_TRUST_RE = new RegExp(`\\s${TRUSTED_RESTORE_FLAG}(?![\\w-])`, "i");
/** The characters a Windows shell quotes or escapes with, dropped from the text before the verb is looked for. */
const WINDOWS_QUOTE_CHARS_RE = /["'`^]/g;
/** PowerShell's escape of a code point inside a double-quoted string (`` `u{77} ``), read as that character first. */
const POWERSHELL_CODE_POINT_RE = /`u\{([0-9a-f]{1,6})\}/gi;
/**
 * The bridge's call in the text of a Windows shell call, compared without
 * case (item 6 of the header): the binary's word as for
 * {@link WINDOWS_VERB_RE}, then `tool-call`.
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
   * keeps such a part as written; in a place the verb is read from, the
   * word is read in every way it may expand (item 3 of the header).
   */
  readonly computed: boolean;
  /**
   * Where in `value` the first part the shell computes starts (`-1` when
   * none): what stands before it is the word's literal start, which a
   * computed word keeps whatever it expands to (`--vault=$PWD` is a flag).
   */
  readonly computedFrom: number;
  /**
   * The literal text after the last part the shell computes (`/run.sh` of
   * `$R/run.sh`), which a computed word keeps whatever it expands to; empty
   * when nothing stands there or when what stands there is not certain to
   * stay or to be the end of one word: a brace or bracket pattern, locale
   * quoting, an expansion that may become several words inside quotes
   * (`"$@.md"`), or one whose end the matcher may misplace.
   */
  readonly tail: string;
  /**
   * True when the word holds a command substitution whose end the matcher
   * may misplace ({@link MISPLACEABLE_SUBSTITUTION_RE}) or does not find:
   * what the word is, is then not known.
   */
  readonly misread: boolean;
  /** True when the word holds a bracket or brace pattern or an extended glob. */
  readonly pattern: boolean;
  /** The word's parts in order: the text it writes out, and each part the shell computes. */
  readonly pieces: ReadonlyArray<WordPiece>;
  /**
   * True when the word may expand to no word at all: it holds no quotes
   * and no literal character outside its expansions (`$X`, `$(cmd)`), or
   * a glob or a brace expansion (`*` under `nullglob`, `{,}`), or it is
   * `"$@"` alone.
   */
  readonly vanishes: boolean;
  /**
   * True when the word may expand to several words: it holds an unquoted
   * expansion, a glob or a brace expansion, or `"$@"`.
   */
  readonly spreads: boolean;
  /**
   * The fields the shell's field splitting makes of the word at each
   * unquoted `$IFS` or `${IFS}` (`o2b${IFS}brain`), empty fields dropped;
   * absent when the word holds none.
   */
  readonly fields?: ReadonlyArray<ShellWord>;
}

/** A run of a word's text, as written, computed by the shell or not. */
interface WordPiece {
  readonly computed: boolean;
  text: string;
}

/** What a part of a word is, for what the word may expand to. */
type WordPart =
  /** An unquoted character the shell passes as it is. */
  | "literal"
  /** Text inside quotes or after a backslash, passed as it is. */
  | "quoted"
  /** A quoted part the shell computes (an expansion in double quotes, locale quoting, an ANSI-C escape past ASCII). */
  | "quoted-computed"
  /** An unquoted parameter or arithmetic expansion, or a command substitution. */
  | "expansion"
  /** An unquoted glob or brace expansion character. */
  | "glob"
  /** `"$@"` and its kin: no word, one, or several. */
  | "splat";

/** The word, or the field of a word, being read: its text and what its parts were. */
class WordBuilder {
  at = 0;
  raw = "";
  /** The last character of `raw`, kept beside it: reading it there costs the length of a long word. */
  last = "";
  value = "";
  computedFrom = -1;
  quoted = false;
  literal = false;
  glob = false;
  spreads = false;
  /** Where in `value` the text after the last computed part starts. */
  tailFrom = 0;
  /** Set when a later part of the word does not stand for itself: no tail is kept. */
  openEnd = false;
  misread = false;
  pattern = false;
  readonly pieces: WordPiece[] = [];

  add(rawPart: string, valuePart: string, part: WordPart): void {
    const computed = part !== "literal" && part !== "quoted";
    if (computed && this.computedFrom === -1) this.computedFrom = this.value.length;
    this.raw += rawPart;
    this.last = rawPart.at(-1) ?? this.last;
    this.value += valuePart;
    if (computed) this.tailFrom = this.value.length;
    const last = this.pieces.at(-1);
    if (last !== undefined && !computed && !last.computed) last.text += valuePart;
    else this.pieces.push({ computed, text: valuePart });
    if (part === "glob" && (valuePart === "[" || valuePart === "{")) this.pattern = true;
    if (part === "splat" || this.pattern) this.openEnd = true;
    if (part === "literal") this.literal = true;
    if (part === "quoted" || part === "quoted-computed") this.quoted = true;
    if (part === "glob") this.glob = true;
    if (part === "expansion" || part === "glob" || part === "splat") this.spreads = true;
  }

  /** The character before the end was a glob's own: an extended glob's `@`, `!` or `+` before its `(`. */
  globFromLast(): void {
    const at = this.value.length - 1;
    if (this.computedFrom === -1 || at < this.computedFrom) this.computedFrom = Math.max(at, 0);
    this.glob = true;
    this.spreads = true;
    this.openEnd = true;
    this.pattern = true;
  }

  build(fields?: ReadonlyArray<ShellWord>): ShellWord {
    return {
      at: this.at,
      raw: this.raw,
      value: this.value,
      computed: this.computedFrom !== -1,
      computedFrom: this.computedFrom,
      tail: this.openEnd ? "" : this.value.slice(this.tailFrom),
      misread: this.misread,
      pattern: this.pattern,
      pieces: this.pieces,
      vanishes: !this.quoted && this.spreads && (!this.literal || this.glob),
      spreads: this.spreads,
      ...(fields !== undefined ? { fields } : {}),
    };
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

/** A double-quoted text that is `$@`, or the elements of an array, alone (`"${@:2}"`, `"${a[@]}"`). */
const SPLAT_RE = /^"\$(?:@|\{@[^}"]*\}|\{[A-Za-z_][A-Za-z0-9_]*\[@\][^}"]*\})"/;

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
 * A braced expansion after its `$` that ends where the matcher finds its
 * `}` and stays one word inside quotes: no quote, escape, nested expansion
 * or parenthesis in it, and neither `@` nor `!`, which may name an array.
 */
const CERTAIN_BRACES_RE = /^\{[^'"\\`{}$()<>@!]*\}$/;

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
 * what its parts were (see {@link ShellWord}) and the fields an unquoted
 * `$IFS` splits it into.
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
  const add = (rawPart: string, valuePart: string, part: WordPart): void => {
    if (!inWord) word.at = mark;
    word.add(rawPart, valuePart, part);
    field.add(rawPart, valuePart, part);
    inWord = true;
  };
  /** The rest of the word is not certain to be its end. */
  const openEnd = (): void => {
    word.openEnd = true;
    field.openEnd = true;
  };
  const endField = (): void => {
    if (field.value !== "") (fields ??= []).push(field.build());
    field = new WordBuilder();
  };
  /** An unquoted `$IFS` or `${IFS}`, written `written`: the word goes on, a new field starts. */
  const splitField = (written: string): void => {
    word.add(written, written, "expansion");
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
  const substitution = (
    start: number,
    bodyStart: number,
    backtick: boolean,
    quoted: boolean,
  ): number => {
    const end = backtick ? closingBacktick(text, bodyStart) : closingParen(text, bodyStart);
    const body = text.slice(bodyStart, end);
    substitutions.push(body);
    const misplaceable = MISPLACEABLE_SUBSTITUTION_RE.test(body) || body.includes("$$'");
    if (end >= text.length || (!backtick && misplaceable)) {
      openEnd();
      word.misread = true;
      field.misread = true;
    }
    const whole = text.slice(start, end + 1);
    add(whole, whole, quoted ? "quoted-computed" : "expansion");
    return end + 1;
  };
  /**
   * Double quotes opening at `quote`, after `prefix` (`$` for locale
   * quoting, which a message catalogue may translate): a substitution in
   * them runs, an expansion is computed, a backslash-newline is removed.
   * `"$@"` alone is a splat: no word, one, or several.
   */
  const doubleQuoted = (quote: number, prefix: string): number => {
    const splat = prefix === "" ? SPLAT_RE.exec(text.slice(quote)) : null;
    if (splat !== null) {
      add(splat[0], splat[0].slice(1, -1), "splat");
      return quote + splat[0].length;
    }
    add(`${prefix}"`, "", prefix !== "" ? "quoted-computed" : "quoted");
    if (prefix !== "") {
      // A message catalogue may replace the whole string.
      openEnd();
    }
    let i = quote + 1;
    while (i < text.length && text[i] !== '"') {
      const c = text[i]!;
      if (c === "\\" && text[i + 1] === "\n") {
        i += 2;
      } else if (c === "\\" && i + 1 < text.length) {
        const next = text[i + 1]!;
        add(c + next, '$`"\\'.includes(next) ? next : c + next, "quoted");
        i += 2;
      } else if (c === "$") {
        i = dollar(i, true);
      } else if (c === "`") {
        i = substitution(i, i + 1, true, true);
      } else {
        add(c, c, "quoted");
        i += 1;
      }
    }
    if (i < text.length) add('"', "", "quoted");
    return i + 1;
  };
  /** A `$` at `at`, unquoted or inside double quotes: what it starts, and where reading goes on. */
  const dollar = (at: number, quoted: boolean): number => {
    const j = skipJoins(text, at + 1);
    const next = text[j] ?? "";
    const expansion: WordPart = quoted ? "quoted-computed" : "expansion";
    if (!quoted && next === "'") {
      // ANSI-C quoting: the value is the string with its escapes decoded.
      const ansi = ansiCQuoted(text, j + 1);
      add(text.slice(at, ansi.end + 1), ansi.value, ansi.computed ? "quoted-computed" : "quoted");
      return ansi.end + 1;
    }
    if (!quoted && next === '"') return doubleQuoted(j, "$");
    if (next === "(") return substitution(at, j + 1, false, quoted);
    let end = -1;
    if (next === "{" || next === "[") {
      end = closingBrace(text, j + 1, next === "{" ? "}" : "]") + 1;
      // A substitution inside `${x:-$(...)}` runs when the expansion reaches
      // it, and so does the command list of `${ ...; }`.
      substitutions.push(...bodySubstitutions(`$${text.slice(j, end)}`));
      const braces = text.slice(j, end);
      if (scan !== null && !BRACED_NAME_RE.test(braces)) scan.doubt = true;
      if (!CERTAIN_BRACES_RE.test(braces)) openEnd();
    } else if (PARAMETER_NAME_RE.test(next)) {
      end = j + PARAMETER_NAME_RE.exec(text.slice(j))![0].length;
    } else if (SPECIAL_PARAMETER_RE.test(next)) {
      end = j + 1;
      if (next === "@") openEnd();
    }
    if (end === -1) {
      add("$", "$", quoted ? "quoted" : "literal");
      return at + 1;
    }
    // A parameter or arithmetic expansion: kept as written, computed.
    const written = text.slice(at, end);
    const name = text.slice(j, end);
    if (!quoted && (name === "IFS" || name === "{IFS}")) splitField(written);
    else add(written, written, expansion);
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
      for (const c of "<<<") add(c, c, "literal");
      return at + 3;
    }
    const strip = text[at + 2] === "-";
    const operator = strip ? "<<-" : "<<";
    if (!(inWord && /^\d+$/.test(word.raw))) endWord();
    add(operator, operator, "literal");
    endWord();
    let from = at + operator.length;
    while (text[from] === " " || text[from] === "\t") from += 1;
    const match = DELIMITER_RE.exec(text.slice(from));
    if (match === null) {
      scan!.doubt = true;
      return from;
    }
    add(match[0], match[0], "literal");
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
      add(text.slice(i, stop + 1), text.slice(i + 1, stop), "quoted");
      i = stop + 1;
    } else if (ch === '"') {
      i = doubleQuoted(i, "");
    } else if (ch === "\\") {
      if (i + 1 < text.length) add(ch + text[i + 1]!, text[i + 1]!, "quoted");
      i += 2;
    } else if (ch === "`") {
      i = substitution(i, i + 1, true, false);
    } else if (ch === "&" && inWord && "<>".includes(word.last)) {
      // `2>&1`, `<&3`: part of a redirection, not a separator.
      add(ch, ch, "literal");
      i += 1;
    } else if (
      ch === "{" &&
      !inWord &&
      !GROUP_BRACE_FOLLOWER_RE.test(text[skipJoins(text, i + 1)] ?? "")
    ) {
      // A `{` glued to a word opens a brace expansion, not a group.
      add(ch, ch, "glob");
      i += 1;
    } else if (";&|\n\r()".includes(ch) || ((ch === "{" || ch === "}") && !inWord)) {
      // A `(` right after `@`, `!`, `+`, `*` or `?` may open an extended glob.
      if (ch === "(" && inWord && EXTGLOB_PREFIXES.includes(word.last)) {
        word.globFromLast();
        field.globFromLast();
      }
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
      add(ch, ch, GLOB_CHARS.includes(ch) ? "glob" : "literal");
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
 * joined with one space, holds as words: the coarse rule of the header,
 * item 5.
 */
function windowsOwnerVerb(text: string): VerbMatch | null {
  spend(text.length);
  const plain = windowsPlainText(text);
  let matched = WINDOWS_VERB_RE.exec(plain);
  if (matched === null) {
    // The first such call has every later one's operands behind it.
    const settings = WINDOWS_SETTINGS_RE.exec(plain);
    const operands = settings === null ? "" : plain.slice(settings.index + settings[0].length);
    if (WINDOWS_OWNER_SETTING_RE.test(operands)) matched = settings;
  }
  if (matched === null) {
    const restore = WINDOWS_IMPORT_RE.exec(plain);
    const operands = restore === null ? "" : plain.slice(restore.index + restore[0].length);
    if (WINDOWS_TRUST_RE.test(operands)) matched = restore;
  }
  return matched === null ? null : windowsMatch(matched[0], "an owner's verb in a Windows shell");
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
  /**
   * True when the words, from `at` on, run the verb (`binary`: what counts
   * as the binary besides `o2b` itself, see {@link BinaryAlso}). `failed`
   * holds the readings of these words already found to be none.
   */
  readonly verb: (
    words: ReadonlyArray<ShellWord>,
    at: number,
    binary: BinaryAlso,
    failed: Set<number>,
  ) => boolean;
  readonly windows: (text: string) => boolean;
  /** What matched, filled in by the first match; every reader stops there. */
  readonly found: { match: VerbMatch | null };
  /**
   * The command strings already judged at their depth and found to run
   * nothing: a row of computed words gives the same ones many times over.
   */
  readonly passed: Set<string>;
}

/** The part of a command that was read as a verb, for the answer of a refusal. */
interface VerbMatch {
  /** The verb it was read as. */
  readonly verb: string;
  /** The words as {@link shownWord} writes them. */
  readonly words: string;
  /** Whether a word of them is computed by the shell. */
  readonly computed: boolean;
  /** Where the first of them stands in the command line; null inside a command string. */
  at: number | null;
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
 * runner its package name, after a runtime the product's own entry file
 * (`src/cli/main.ts`, the file the `o2b` script of the `scripts` folder runs).
 */
type BinaryAlso = "none" | "package" | "entry-file";

/** The product's entry file as a path below a folder, with and without its extension. */
const ENTRY_FILE_PATHS: ReadonlyArray<string> = ["/src/cli/main.ts", "/src/cli/main"];

/** The product's entry file by its last three path segments, any case, the extension left to the runtime. */
const ENTRY_FILE_RE = /(?:^|\/)src\/cli\/main(?:\.[cm]?[jt]sx?)?$/i;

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

/** A word's literal start: what it keeps whatever its computed part expands to. */
const literalStart = (word: ShellWord): string =>
  word.computed ? word.value.slice(0, word.computedFrom) : word.value;

/**
 * Whether a computed word may spell one of `spellings`: one of them starts
 * with the word's literal start, so `--project=$P` never spells a
 * subcommand, and, for a word that stays one word, ends with its literal
 * end, so `"$DIR/a.log"` does not either. A word that may expand to several
 * words keeps its end on the last of them, which may be an operand
 * (`$A.md` with `A` holding `accept about-me`), so only its start counts.
 */
const maySpell = (word: ShellWord, spellings: ReadonlyArray<string>): boolean =>
  fits(literalStart(word), word.spreads ? "" : word.tail, spellings);

/** Whether one of `spellings` starts with `start` and ends with `end`, the two not overlapping. */
const fits = (start: string, end: string, spellings: ReadonlyArray<string>): boolean =>
  spellings.some(
    (spelling) =>
      spelling.length >= start.length + end.length &&
      spelling.startsWith(start) &&
      spelling.endsWith(end),
  );

const BINARY_NAMES: ReadonlyArray<string> = [...O2B_BINARY_NAMES];
/** What a package runner takes for the binary. */
const RUNNABLE_NAMES: ReadonlyArray<string> = [...BINARY_NAMES, O2B_PACKAGE];

/**
 * Whether a computed word may name the binary (`isBinary` for `also`), by
 * the literal text that ends it: `$DIR/o2b` may, `$DIR/run.sh` may not,
 * whatever `DIR` holds. After a package runner every computed word may: it
 * may be an address of the package (a folder, an archive, a repository). A
 * word that may become several may hold the runner itself (`$P@latest` with
 * `P` holding `npx open-second-brain`), so there an end of the package's
 * name or its version may be the binary too.
 */
function mayBeBinary(word: ShellWord, also: BinaryAlso): boolean {
  const end = word.tail.toLowerCase();
  if (end === "" || also === "package") return true;
  if (word.spreads && (end.startsWith("@") || end.includes(O2B_PACKAGE))) return true;
  return NAMED_AFTER_BINARY_RE.test(end) || endsAsBinary(end, also);
}

/** A file named after the binary at the end of a path (`/o2b.ps1`, `/o2b-dev`): a launcher of it. */
const NAMED_AFTER_BINARY_RE = /[\\/]o2b[^\\/]*$/i;

/**
 * Whether `end`, the literal end of a word in lower case, fits a name of
 * the binary. A folder in it settles the base name; an end without one may
 * be the end of any of the names.
 */
function endsAsBinary(end: string, also: BinaryAlso): boolean {
  const base = baseName(end);
  const wholeName = base.length < end.length;
  const names = also === "package" ? RUNNABLE_NAMES : BINARY_NAMES;
  if (names.some((name) => (wholeName ? name === base : name.endsWith(end)))) return true;
  if (also === "package") return false;
  const path = resolvedPath(end);
  // The entry file runs by itself as well as after a runtime, a folder after one only.
  if (path === "/") return also === "entry-file";
  if (ENTRY_FILE_RE.test(path)) return true;
  const stem = path.replace(/\.[cm]?[jt]sx?$/, "");
  return ENTRY_FILE_PATHS.some((entry) => entry.endsWith(path) || entry.endsWith(stem));
}

/**
 * Whether a computed word writes a part of one of `spellings` out: what
 * stands before and after the text the shell computes is not empty and
 * fits it (`ac$X`, `"$X"cept`). Such a part names the verb as a whole
 * word does.
 */
const writesPartOf = (start: string, end: string, spellings: ReadonlyArray<string>): boolean =>
  start.length + end.length > 0 && fits(start, end, spellings);

/** {@link writesPartOf} for the binary, by the base name of what is written. */
function writesPartOfBinary(word: ShellWord, also: BinaryAlso): boolean {
  if (!mayBeBinary(word, also)) return false;
  if (also === "package" && word.raw.toLowerCase().includes(O2B_PACKAGE)) return true;
  const end = word.tail.toLowerCase();
  // A folder after the computed part leaves only the name behind it.
  if (/[\\/]/.test(end))
    return endsAsBinary(end, also) && (also !== "none" || !/^\/main\b/.test(resolvedPath(end)));
  const start = baseName(literalStart(word));
  return (
    writesPartOf(start, end, BINARY_NAMES) ||
    (also === "package" && writesPartOf(start.split("@")[0]!, "", RUNNABLE_NAMES)) ||
    (also === "package" && writesPartOf("", end.split("@")[0]!, RUNNABLE_NAMES)) ||
    (also === "entry-file" && writesPartOf(start, end, ["main.ts"]))
  );
}

/** The characters of a glob or brace pattern, which stand for others. */
const PATTERN_CHARS_RE = /[[\]{}(),|!@+*?^-]/g;

/**
 * Whether a bracket, brace or extended glob pattern writes two or more
 * characters of one of `spellings` in a row (`[o]2b`, `{a,}ccept`).
 */
function patternWrites(word: ShellWord, spellings: ReadonlyArray<string>): boolean {
  if (!word.pattern) return false;
  const letters = word.pieces.map((piece) => (piece.text.startsWith("$") ? "/" : piece.text));
  const runs = letters
    .join("")
    .replace(PATTERN_CHARS_RE, "")
    .toLowerCase()
    .split(/[^a-z0-9.]+/);
  // The hyphen is a pattern's character, so it is dropped from both sides.
  return runs.some(
    (run) =>
      run.length > 1 && spellings.some((spelling) => spelling.replaceAll("-", "").includes(run)),
  );
}

/** One place of the verb's words: the word it takes, and the spellings a computed word may take there. */
interface Slot {
  readonly is: (word: ShellWord) => boolean;
  /** Whether a word the shell computes may stand here. */
  readonly may: (word: ShellWord) => boolean;
  /** Whether such a word writes a part of this place's word out ({@link writesPartOf}). */
  readonly part: (word: ShellWord) => boolean;
  /** The words that stand here written out. */
  readonly spellings: ReadonlyArray<string>;
  /** Whether this is the place of the binary, compared by base name and without case. */
  readonly binary: boolean;
  /** Whether a word that may expand to several words may stand for this place and every later one. */
  readonly spreads: boolean;
}

/** The place of one fixed word (`brain`, `pulse`, `tool-call`). */
const wordSlot = (expected: string): Slot => oneOfSlot(new Set([expected]));

/** The place of a subcommand of `names`. */
const oneOfSlot = (names: ReadonlySet<string>): Slot => {
  const spellings = [...names];
  return {
    is: (word) => names.has(word.value),
    may: (word) => maySpell(word, spellings),
    part: (word) =>
      writesPartOf(literalStart(word), word.tail, spellings) || patternWrites(word, spellings),
    spellings,
    binary: false,
    spreads: true,
  };
};

/**
 * The place of the binary: `o2b` (with `also`), or a word the shell
 * computes whose literal end allows it ({@link mayBeBinary}). A word that
 * may expand to several words is not read as the whole command here: that
 * would deny `$EDITOR notes.md` (an accepted miss, see the header).
 */
const binarySlot = (also: BinaryAlso): Slot => ({
  is: (word) => isBinary(word, also),
  may: (word) => mayBeBinary(word, also),
  part: (word) => writesPartOfBinary(word, also) || patternWrites(word, BINARY_NAMES),
  spellings: BINARY_NAMES,
  binary: true,
  spreads: false,
});

/** That place for each of its readings. */
const BINARY_SLOTS: Readonly<Record<BinaryAlso, Slot>> = {
  none: binarySlot("none"),
  package: binarySlot("package"),
  "entry-file": binarySlot("entry-file"),
};
const BINARY_SLOT_COUNT = Object.keys(BINARY_SLOTS).length;

/**
 * Whether the words from `at` on can be read as `slots`, then as `rest`
 * judges the words after them, in every way the shell may expand them
 * (item 3 of the header): a word is its slot's word as written, or a
 * computed word that may spell it; a word that may expand to nothing is
 * also read as gone; and, after a first word written out as its slot's
 * word (the binary as written), a word that may expand to several words
 * may stand for its slot and every later one (`rest` then has nothing
 * left to judge: the words it expands to may be anything). After a
 * computed first word that reading is left out: it would deny every
 * `$EDITOR $FILE` (an accepted miss, see the header).
 *
 * A reading in which no word is written out, not even in part, every place
 * taken by a computed word (`$A $B $C`), says nothing about the verb: it
 * counts only when `named` finds the verb in the rest of the command, or
 * `gives` finds the text of one of the words there, or when a word is misread (item 3 of the
 * header). Returns the index after the last word of the reading, or -1.
 *
 * `failed` holds the readings that led nowhere. Where a reading goes on from
 * a word does not depend on where it began, so all places of a segment share
 * it, `verb` telling the verbs apart.
 */
function slotsFrom(row: {
  readonly words: ReadonlyArray<ShellWord>;
  readonly at: number;
  readonly slots: ReadonlyArray<Slot>;
  readonly rest: (next: number) => boolean;
  /** Whether the command names the verb, `next` being the first word after it. */
  readonly named: (next: number) => boolean;
  readonly gives: Evidence["gives"];
  readonly failed: Set<number>;
  readonly verb: number;
}): number {
  const { words, slots, rest, named, gives, failed, verb } = row;
  const program = Object.values(BINARY_SLOTS).indexOf(slots[0]!);
  // `binary`: the first word is written out; `any`: some word is, or a part of one.
  const from = (j: number, p: number, binary: boolean, any: boolean): number => {
    if (p === slots.length) return rest(j) && (any || named(j)) ? j : -1;
    const word = words[j];
    if (word === undefined) return -1;
    // The binary's reading counts only while its place is open.
    const place = p === 0 ? program : p + BINARY_SLOT_COUNT;
    const key = ((j * 8 + verb) * 8 + place) * 4 + (binary ? 2 : 0) + (any ? 1 : 0);
    if (failed.has(key)) return -1;
    spend(READING_STEPS);
    const slot = slots[p]!;
    if (word.vanishes) {
      const end = from(j + 1, p, binary, any);
      if (end !== -1) return end;
    }
    const asWritten = slot.is(word);
    const may = !asWritten && word.computed && slot.may(word);
    if (asWritten || may) {
      const names = any || asWritten || word.misread || slot.part(word) || gives(word, slot);
      const end = from(j + 1, p + 1, p === 0 ? asWritten : binary, names);
      if (end !== -1) return end;
    }
    if (binary && slot.spreads && word.spreads && (may || slot.may(word))) return j + 1;
    failed.add(key);
    return -1;
  };
  return from(row.at, 0, false, false);
}

/** What a command says about the words the shell computes in it. */
interface Evidence {
  /** Whether it names the verb of `slots`: the binary, or a word for each place after it. */
  readonly names: (slots: ReadonlyArray<Slot>) => boolean;
  /** Whether it gives `word`, or a part of it, the text of its place. */
  readonly gives: (word: ShellWord, slot: Slot) => boolean;
  /** The place of the last computed word of a row it gives the name of a setting only the owner writes. */
  readonly lastSetting: (words: ReadonlyArray<ShellWord>) => number;
}

/** The binary named in a text, as a program: not a part of a longer name (`o2b-hook`, `.o2b-vault.json`). */
const BINARY_NAMED_RE = /(?<![a-z0-9_])o2b(?:\.(?:js|exe|cmd))?(?![a-z0-9_-]|\.[a-z0-9])/;
/** The package named in a text as a word of its own: a folder of that name says nothing. */
const PACKAGE_NAMED_RE = /(?<![a-z0-9_/\\.-])open-second-brain(?![a-z0-9_/\\.-])/;
/** The entry file named in a text. */
const ENTRY_FILE_NAMED_RE = /src[\\/]+cli[\\/]+main(?![a-z0-9_-])/;
/** A run of letters: any other character may be what the command splits words at (`IFS=_ read ...`). */
const NAME_RE = /[a-z]+/g;

/** The shell's own `set` with its options, which is no name either. */
const SHELL_OPTIONS_SET_RE = /\bset\s+[-+]/g;

/** An escape of one character by its number, as ANSI-C quoting and `printf` read it. */
const NUMBERED_ESCAPE_RE =
  /\\(?:x\{([0-9A-Fa-f]+)\}?|x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,4}))/g;
/** An escape of white space or of a control character by its letter (`\n`, `\t`). */
const LETTER_ESCAPE_RE = /\\[abefnrtv]/g;

/** The text with the numbered escapes replaced by their characters, a NUL by a space: a word ends there. */
const escapesDecoded = (text: string): string =>
  text.replace(NUMBERED_ESCAPE_RE, (_escape, ...groups: (string | undefined)[]) => {
    const at = groups.findIndex((digits) => digits !== undefined);
    const digits = groups[at]!;
    const code = at === 4 ? Number.parseInt(digits, 8) : Number.parseInt(digits.slice(-6), 16);
    const point = at === 2 || at === 3 ? code : code & 0xff;
    return point === 0 || point > 0x7f ? " " : String.fromCharCode(point);
  });

/** The text without its quotes, backslashes, line continuations and NULs, in lower case. */
const quotesRemoved = (text: string): string =>
  text
    .replaceAll("\\\n", "")
    .replace(/\$(?=["'])|["'\\\0]/g, "")
    .toLowerCase();

/**
 * An assignment in a text without its quotes: the name, `+` when it
 * appends, and the value, or the `(` of an array's. The search for the end
 * of an index stops at the second `[` in it, so that a text of many `a[`
 * is not read to its end from each of them.
 */
const VALUE_GIVEN_RE =
  /(?<![a-z0-9_-])([a-z_][a-z0-9_]*)(?:\[(?:[^[\]\n]|\[[^[\]\n]*\])*\])?(\+?)=(\(|[^\s;&|()<>`]*)/g;
/** The start of a default an expansion assigns: `${V:=view}`, `${V=view}`, with or without an index. */
const DEFAULT_GIVEN_RE = /\$\{([a-z_][a-z0-9_]*)(?:\[(?:[^[\]\n]|\[[^[\]\n]*\])*\])?:?=/g;
/** The names and the list of a loop. */
const LOOP_LIST_RE = /\b(?:for|select)\s+([a-z_][a-z0-9_]*)\s+in\s+([^;\n]*)/g;
/** A command that fills variables from what it reads, up to the end of its words. */
const FILLING_RE = /\b(?:read|mapfile|readarray|getopts|printf\s+-v)\b([^;&|<>()\n]*)/g;

/** More of an assigned value, behind an expansion in it. */
const VALUE_REST_RE = /[^\s;&|()<>`]*/y;
/** A parameter without braces inside an assigned value. */
const PARAMETER_IN_VALUE_RE = /\$(?:[a-z_][a-z0-9_]*|[0-9@*#?!$-])/y;

/**
 * Where each expansion of a text ends: the index of the `{` of a `${`, of
 * the `(` of a `$(` or of an opening backtick, to that of the character that
 * closes it. One pass finds them all, so that a text of many openings is
 * not read to its end from each of them; one that is never closed has no
 * entry. A `}` closes the nearest `${` alone, as in Bash: a plain `{` opens
 * nothing.
 */
function expansionEnds(text: string): ReadonlyMap<number, number> {
  spend(text.length);
  const ends = new Map<number, number>();
  const open: { readonly ch: string; readonly at: number }[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    const top = open.at(-1)?.ch;
    if (ch === "\\") {
      i += 1;
    } else if (ch === "$" && (text[i + 1] === "{" || text[i + 1] === "(")) {
      i += 1;
      open.push({ ch: text[i]!, at: i });
    } else if (ch === "'" && top !== '"') {
      const end = text.indexOf("'", i + 1);
      if (end === -1) continue;
      i = end;
    } else if ((ch === '"' || ch === "`") && top !== ch) {
      open.push({ ch, at: i });
    } else if (ch === "(" && top === "(") {
      open.push({ ch, at: i });
    } else if (
      ((ch === '"' || ch === "`") && top === ch) ||
      (ch === "}" && top === "{") ||
      (ch === ")" && top === "(")
    ) {
      ends.set(open.pop()!.at, i);
    }
  }
  return ends;
}

/** The text a value writes out between the expansions in it, in lower case and without quotes. */
function writtenPieces(value: string): string[] {
  const ends = expansionEnds(value);
  const pieces: string[] = [];
  let from = 0;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch !== "$" && ch !== "`") continue;
    let end = i;
    if (ch === "`") end = ends.get(i) ?? i;
    else if (value[i + 1] === "{" || value[i + 1] === "(") end = ends.get(i + 1) ?? value.length;
    else {
      PARAMETER_IN_VALUE_RE.lastIndex = i;
      end = i + (PARAMETER_IN_VALUE_RE.exec(value)?.[0].length ?? 1) - 1;
    }
    if (end === i) continue;
    pieces.push(value.slice(from, i));
    i = end;
    from = end + 1;
  }
  pieces.push(value.slice(from));
  return pieces.map(quotesRemoved);
}

/**
 * The assigned value that goes on from `at` in a text: up to white space or
 * an operator outside its expansions, a command substitution without its
 * body, since what a program makes is not text the command writes out.
 */
function assignedValue(text: string, at: number, ends: ReadonlyMap<number, number>): string {
  let value = "";
  let i = at;
  for (;;) {
    VALUE_REST_RE.lastIndex = i;
    const run = VALUE_REST_RE.exec(text)![0];
    spend(run.length + 1);
    // A `${` in it whose body holds what else would end the value is stepped over.
    let brace = run.indexOf("${");
    while (brace !== -1 && (ends.get(i + brace + 1) ?? 0) < i + run.length)
      brace = run.indexOf("${", brace + 2);
    const end = brace === -1 ? undefined : ends.get(i + brace + 1);
    if (end !== undefined) {
      value += text.slice(i, end + 1);
      spend(end + 1 - i);
      i = end + 1;
      continue;
    }
    value += run;
    i += run.length;
    const close = ends.get(i);
    if (close === undefined || (text[i] === "(" && !run.endsWith("$"))) return value;
    value += text[i] === "(" ? "()" : "``";
    i = close + 1;
  }
}

/** Every word of every verb a computed word may be given. */
const GIVEN_SPELLINGS: ReadonlyArray<string> = [
  ...BINARY_NAMES,
  ..."view accept brain rules classify repair pulse settings".split(" "),
  ...REPAIR_OWNER_SUBCOMMANDS,
  ...PULSE_WRITE_SUBCOMMANDS,
  ...SETTINGS_WRITE_SUBCOMMANDS,
  ...OWNER_SETTING_NAMES,
  IMPORT_SUBCOMMAND,
  TRUSTED_RESTORE_FLAG,
];

/** The words of a verb that hold a hyphen, each with the text that names it in a command. */
const HYPHENED_NAMES: ReadonlyArray<readonly [string, string]> = [
  [IMPORT_SUBCOMMAND, IMPORT_SUBCOMMAND],
  [TRUSTED_RESTORE_FLAG, TRUSTED_RESTORE_FLAG.slice(2)],
];

/**
 * An assignment word: the name and its value as a run of adjacent quoted,
 * ANSI-C quoted and unquoted segments the shell joins into one word.
 */
const ASSIGNED_WORD_RE =
  /(?<![a-z0-9_-])([a-z_][a-z0-9_]*)\+?=((?:\$'(?:[^'\\]|\\[^])*'|\$?"(?:[^"\\]|\\[^])*"|'[^']*'|\\[^]|[^\s;&|()<>`'"\\])+)/gi;

/** The value an assignment word writes out, with each segment's quoting decoded. */
function assignedValueText(value: string): string {
  let out = "";
  for (let i = 0; i < value.length;) {
    const ch = value[i]!;
    if (ch === "$" && value[i + 1] === "'") {
      const ansi = ansiCQuoted(value, i + 2);
      out += ansi.value;
      i = ansi.end + 1;
    } else if (ch === "$" && value[i + 1] === '"') {
      i += 1;
    } else if (ch === '"') {
      i += 1;
      while (i < value.length && value[i] !== '"') {
        const inner = value[i]!;
        if (inner === "\\" && i + 1 < value.length) {
          const next = value[i + 1]!;
          if ('$`"\\\n'.includes(next)) {
            if (next !== "\n") out += next;
          } else {
            out += inner + next;
          }
          i += 2;
        } else {
          out += inner;
          i += 1;
        }
      }
      i += 1;
    } else if (ch === "'") {
      const end = value.indexOf("'", i + 1);
      const stop = end === -1 ? value.length : end;
      out += value.slice(i + 1, stop);
      i = stop + 1;
    } else if (ch === "\\") {
      if (i + 1 < value.length && value[i + 1] !== "\n") out += value[i + 1];
      i += 2;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out.toLowerCase();
}

/** The elements of a list a command writes out: at every character no word holds, and with the hyphen kept. */
const listPieces = (list: string): string[] => [
  ...list.split(/[^a-z0-9.]+/),
  ...list.split(/[^a-z0-9.-]+/),
];

/** What a command gives a variable, as far as it can make a word of a verb. */
interface GivenValues {
  /** Values, or pieces of a list, that are a part of such a word. */
  readonly parts: Set<string>;
  /** Such words that stand inside a value, for an expansion that cuts it. */
  readonly inside: Set<string>;
  /** Whether a value is appended to another. */
  appended: boolean;
  /** Whether a value holds a part that is itself computed (`V=vi$X`). */
  open: boolean;
}

/** What {@link commandEvidence} reads of a command, once. */
interface CommandReading {
  /** The binary, its entry file, its package or a setting only the owner writes stands in it. */
  readonly namesProduct: boolean;
  readonly names: ReadonlySet<string>;
  readonly given: ReadonlyMap<string, GivenValues>;
  /** The variables it fills from what it reads. */
  readonly filled: ReadonlySet<string>;
}

function readEvidence(text: string): CommandReading {
  const joined = quotesRemoved(escapesDecoded(text));
  // Read again with `\n` and its kin as the white space `printf` writes.
  const spaced = quotesRemoved(escapesDecoded(text.replace(LETTER_ESCAPE_RE, " ")));
  const readings = [...new Set([text.toLowerCase(), joined, spaced])];
  spend(text.length * readings.length);
  const names = new Set(
    readings.flatMap((reading) => reading.replace(SHELL_OPTIONS_SET_RE, " ").match(NAME_RE) ?? []),
  );
  // The `done` that ends a loop is no name: one counts past those of the loops.
  if ((joined.match(/\bdone\b/g) ?? []).length <= (joined.match(/\bdo\b/g) ?? []).length)
    names.delete("done");
  for (const [word, named] of HYPHENED_NAMES)
    if (readings.some((reading) => reading.includes(named))) names.add(word);
  const given = new Map<string, GivenValues>();
  const valuesOf = (to: string): GivenValues => {
    let values = given.get(to);
    if (values === undefined) {
      values = { parts: new Set(), inside: new Set(), appended: false, open: false };
      given.set(to, values);
    }
    return values;
  };
  const give = (to: string, asWritten: string, appended: boolean): void => {
    const value = quotesRemoved(asWritten);
    const values = valuesOf(to);
    spend(GIVEN_SPELLINGS.length + value.length);
    const pieces = writtenPieces(asWritten);
    if (pieces.length > 1) values.open = true;
    values.appended ||= appended || pieces.length > 1;
    for (const spelling of GIVEN_SPELLINGS) {
      if (value.includes(spelling)) values.inside.add(spelling);
      for (const piece of pieces)
        if (piece !== "" && spelling.includes(piece)) values.parts.add(piece);
    }
  };
  const filled = new Set(["reply", "mapfile"]);
  // The text as it is, too: a quoted `}` closes no expansion in it.
  for (const reading of readings) {
    const ends = expansionEnds(reading);
    for (const { 0: whole, 1: to, 2: plus, 3: value, index } of reading.matchAll(VALUE_GIVEN_RE)) {
      const from = index + whole.length;
      const values =
        value === "("
          ? listPieces(reading.slice(from, closingParen(reading, from)))
          : [assignedValue(reading, from - value!.length, ends)];
      for (const one of values) give(to!, one, plus !== "");
    }
    for (const { 0: whole, 1: to, index } of reading.matchAll(DEFAULT_GIVEN_RE)) {
      const from = index + whole.length;
      const end = ends.get(index + 1) ?? reading.indexOf("}", from);
      give(to!, reading.slice(from, end === -1 ? undefined : end), false);
    }
    for (const [, to, list] of reading.matchAll(LOOP_LIST_RE))
      for (const one of listPieces(list!)) give(to!, one, false);
    for (const [, words] of reading.matchAll(FILLING_RE))
      for (const one of words!.match(/[a-z_][a-z0-9_]*/g) ?? []) filled.add(one);
  }
  // The flag of a value of several words (`ARGS="b.json --trusted-restore"`).
  // Resumed behind each `=` so a value read inside a quoted text cannot hide
  // a later assignment.
  const assigned = new RegExp(ASSIGNED_WORD_RE);
  for (let found = assigned.exec(text); found !== null; found = assigned.exec(text)) {
    const [whole, to, value] = found;
    spend(whole.length);
    if (quotesRemoved(assignedValueText(value!)).includes(TRUSTED_RESTORE_FLAG))
      valuesOf(to!.toLowerCase()).inside.add(TRUSTED_RESTORE_FLAG);
    assigned.lastIndex = found.index + whole.length - value!.length;
  }
  return {
    namesProduct: readings.some(
      (reading) =>
        BINARY_NAMED_RE.test(reading) ||
        PACKAGE_NAMED_RE.test(reading) ||
        ENTRY_FILE_NAMED_RE.test(reading) ||
        [...OWNER_SETTINGS].some((key) => reading.includes(key)),
    ),
    names,
    given,
    filled,
  };
}

/** The parameter a computed part of a word expands, and whether it is that parameter alone. */
const PARAMETER_RE = /^\$(?:\{[#!]?([a-z_][a-z0-9_]*|[0-9]+|[@*])|([a-z_][a-z0-9_]*|[0-9@*]))/;

/**
 * Whether the text a command gives the parts of `word` makes `spelling`: a
 * part written out as it is, a variable as each value given to it (values
 * appended to each other in any order), any other part as any text. At
 * least one character has to be given.
 */
function givenAs(word: ShellWord, spelling: string, slot: Slot, reading: CommandReading): boolean {
  const { given, filled, names } = reading;
  // How far the parts so far spell it: by any text alone, or with a character given.
  let open = new Set([0]);
  let sure = new Set<number>();
  for (const piece of word.pieces) {
    spend(1);
    const text = slot.binary ? piece.text.toLowerCase() : piece.text;
    const step = (from: ReadonlySet<number>, part: string): number[] =>
      [...from].filter((at) => spelling.startsWith(part, at)).map((at) => at + part.length);
    if (!piece.computed) {
      // A folder in front of the binary leaves only the name behind it.
      const name = slot.binary ? baseName(text) : text;
      if (name.length < text.length) [open, sure] = [new Set([0]), new Set()];
      if (name !== "")
        [open, sure] = [new Set(), new Set([...step(open, name), ...step(sure, name)])];
      continue;
    }
    const lower = piece.text.toLowerCase();
    const parameter = PARAMETER_RE.exec(lower);
    const variable = parameter?.[1] ?? parameter?.[2] ?? "";
    const values = given.get(variable);
    const reads = filled.has(variable) || /^[0-9@*]/.test(variable);
    if (values?.inside.has(spelling) || (reads && names.has(spelling))) return true;
    const beyond = (from: ReadonlySet<number>): Set<number> => {
      const first = Math.min(...from);
      return new Set(Array.from({ length: spelling.length + 1 }, (_, at) => at).slice(first));
    };
    if (values?.open) open = beyond(open);
    let reached = new Set(sure);
    for (let more = true; more;) {
      more = false;
      for (const part of values?.parts ?? [])
        for (const at of [...step(open, part), ...step(reached, part)])
          if (!reached.has(at)) {
            reached.add(at);
            more = values!.appended;
          }
    }
    if (values?.open) reached = beyond(reached);
    open = beyond(open);
    sure = sure.size > 0 ? new Set([...beyond(sure), ...reached]) : reached;
  }
  return sure.has(spelling.length);
}

/** The names of the parameters in a word, which are no text of it. */
const PARAMETER_NAMES_RE = /\$\{?[A-Za-z_][A-Za-z0-9_]*/g;
/** A parameter named after the binary (`$O2B_BIN`). */
const BINARY_PARAMETER_RE = /^\$\{?[a-z0-9_]*o2b/i;

/**
 * Whether a computed word has the text of its place from the command: it is
 * a parameter named after the binary, holds the word in what it writes out
 * (`$(echo view)`), or is given it ({@link givenAs}).
 */
const givesPlace = (word: ShellWord, slot: Slot, reading: CommandReading): boolean =>
  (slot.binary &&
    word.pieces.some((piece) => piece.computed && BINARY_PARAMETER_RE.test(piece.text))) ||
  (word.raw.replace(PARAMETER_NAMES_RE, "$").match(/[A-Za-z]+/g) ?? []).some((name) =>
    slot.spellings.includes(name),
  ) ||
  HYPHENED_NAMES.some(
    ([spelling]) => slot.spellings.includes(spelling) && quotesRemoved(word.raw).includes(spelling),
  ) ||
  slot.spellings.some((spelling) => givenAs(word, spelling, slot, reading));

/**
 * What the command whose whole text is `text` says about its computed words
 * (item 3 of the header). It is read as it is and with its numbered escapes
 * decoded and its quotes, backslashes, line continuations and NULs removed,
 * so a name put together by quoting counts, at any depth. Asked only for
 * a reading in which every word is computed, and read once per command.
 */
function commandEvidence(text: string): Evidence {
  let read: CommandReading | null = null;
  const reading = (): CommandReading => (read ??= readEvidence(text));
  // One word stands in many readings, and equal words in many lines.
  const judgedWords = new Map<Slot, Map<string, boolean>>();
  const evidence: Evidence = {
    names: (slots) =>
      reading().namesProduct ||
      slots.slice(1).every((slot) => slot.spellings.some((word) => reading().names.has(word))),
    gives: (word, slot) => {
      let known = judgedWords.get(slot);
      if (known === undefined) judgedWords.set(slot, (known = new Map()));
      let given = known.get(word.raw);
      if (given === undefined) known.set(word.raw, (given = givesPlace(word, slot, reading())));
      return given;
    },
    lastSetting: lastWhere((word) => word.computed && evidence.gives(word, OWNER_SETTING_SLOT)),
  };
  return evidence;
}

/** The words of the verbs, which a refusal may repeat. */
const VERB_WORDS: ReadonlySet<string> = new Set([
  ..."view accept brain rules classify repair pulse settings tool-call brain_pulse".split(" "),
  IMPORT_SUBCOMMAND,
  ...REPAIR_OWNER_SUBCOMMANDS,
  ...PULSE_WRITE_SUBCOMMANDS,
  ...SETTINGS_WRITE_SUBCOMMANDS,
]);

/** A word that is one parameter by its name and nothing else, in double quotes or not. */
const LONE_PARAMETER_RE = /^("?)\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})\1$/;

/**
 * A matched word as a refusal may show it: a word of the verb as it is,
 * the binary as `o2b`, a word that is one parameter by that name, and any
 * other computed word by nothing of its text, which may hold a secret
 * (`${KEY:-...}`, `$(login 'pa$word')`).
 */
function shownWord(word: ShellWord): string {
  if (!word.computed) return VERB_WORDS.has(word.value) ? word.value : "o2b";
  const parameter = LONE_PARAMETER_RE.exec(word.raw);
  return parameter === null ? "<computed word>" : `$${parameter[2] ?? parameter[3]}`;
}

/** The words from `at` to `end`, read as `verb`. */
const verbMatch = (
  words: ReadonlyArray<ShellWord>,
  at: number,
  end: number,
  verb: string,
): VerbMatch => {
  const matched = words.slice(at, end);
  return {
    verb,
    words: matched.map(shownWord).join(" "),
    computed: matched.some((word) => word.computed),
    at: words[at]!.at,
  };
};

/** The words of the verb in the text a Windows shell matched, nothing else of it. */
const windowsMatch = (matched: string, verb: string): VerbMatch => ({
  verb,
  words: ["o2b", ...matched.split(/\s+/).filter((word) => VERB_WORDS.has(word.toLowerCase()))].join(
    " ",
  ),
  computed: false,
  at: null,
});

/** The settings command's flags that take their value as the next word. */
const SETTINGS_VALUE_FLAGS: ReadonlySet<string> = new Set(["--vault", "--agent"]);

/** A flag whose name is written out: `--json`, or `--vault=` before a value the shell may compute. */
const LITERAL_FLAG_RE = /^--[A-Za-z][A-Za-z0-9-]*(?:=|$)/;

/** Whether a word is a flag by its literal start (`--vault="$PWD"` is, `"$F"` is not). */
const isLiteralFlag = (word: ShellWord): boolean => LITERAL_FLAG_RE.test(literalStart(word));

/** The names of the settings only the owner writes, as a computed word may spell them. */
const OWNER_SETTING_SPELLINGS: ReadonlyArray<string> = [...OWNER_SETTING_NAMES];

/** Such a name as a place of its own, for what the command gives a computed word there. */
const OWNER_SETTING_SLOT = oneOfSlot(OWNER_SETTING_NAMES);

/** Whether a computed word may spell a setting only the owner writes (the command trims a name). */
const maySpellOwnerSetting = (word: ShellWord): boolean => {
  const start = literalStart(word).trimStart();
  return OWNER_SETTING_SPELLINGS.some((name) => name.startsWith(start));
};

/**
 * Whether the setting name the settings command reads from `words`, from
 * `next` on (its first operand, after its flags, as its flag parser reads them), may be
 * one only the owner writes although no word spells it as written: a
 * computed word before or in the name's place that may spell such a name.
 * A flag written out (`--json`, `--vault="$PWD"`) is a flag, and a
 * `--vault` or `--agent` written out takes the next word as its value.
 */
function settingNameComputed(words: ReadonlyArray<ShellWord>, next: number): boolean {
  for (let i = next; i < words.length; i += 1) {
    spend(1);
    const word = words[i]!;
    if (word.value === "--" && !word.computed) {
      const name = words[i + 1];
      return name !== undefined && name.computed && maySpellOwnerSetting(name);
    }
    if (isLiteralFlag(word)) {
      if (!word.computed && SETTINGS_VALUE_FLAGS.has(word.value)) i += 1;
      continue;
    }
    // A computed word may be the name, or vanish, or be a flag before it.
    if (word.computed) {
      if (maySpellOwnerSetting(word)) return true;
      continue;
    }
    return false;
  }
  return false;
}

/** The place of the last word of a row that `is` holds for, -1 for none, looked for once per row. */
function lastWhere(is: (word: ShellWord) => boolean): (words: ReadonlyArray<ShellWord>) => number {
  const known = new WeakMap<ReadonlyArray<ShellWord>, number>();
  return (words) => {
    let last = known.get(words);
    if (last === undefined) {
      spend(words.length);
      known.set(words, (last = words.findLastIndex(is)));
    }
    return last;
  };
}

/** The last word of a row that is a setting only the owner writes, as written. */
const lastOwnerSetting = lastWhere((word) => isOwnerSettingName(word.value));

/** One of the owner's verbs: its name in a refusal, its places after the binary, and what its operands, from `next` on, must hold. */
interface OwnerVerb {
  readonly verb: string;
  readonly slots: ReadonlyArray<Slot>;
  readonly rest?: (words: ReadonlyArray<ShellWord>, next: number, evidence: Evidence) => boolean;
  /** Whether those operands name the verb where all its own words are computed. */
  readonly restNames?: OwnerVerb["rest"];
}

/** The flag of trust as a place of its own, for what the command gives a computed word there. */
const TRUSTED_RESTORE_SLOT = wordSlot(TRUSTED_RESTORE_FLAG);

/** The import's flags that take their value as the next word. */
const IMPORT_VALUE_FLAGS: ReadonlySet<string> = new Set(["--vault", "--mode", "--agent"]);

/**
 * Whether a computed word is the flag of trust: it writes a part of it
 * (`--trusted-$X`), or the command gives it the flag. A word it says nothing
 * of (`"$FILE"`) is an operand, or every import of a file held in a variable
 * would be refused (an accepted miss, see the header).
 */
const holdsTrust = (word: ShellWord, evidence: Evidence): boolean =>
  TRUSTED_RESTORE_SLOT.part(word) || evidence.gives(word, TRUSTED_RESTORE_SLOT);

/**
 * Whether the words after `bank-import`, from `next` on, carry the flag of
 * trust as the command's own parser reads them: not as the value of another
 * flag written out, not behind `--`, and not beside a `--help`, which that
 * parser refuses with the whole call. Behind a computed word, which may be
 * a flag that takes the next word, none of these is certain and each
 * written flag counts.
 */
function importIsTrusted(
  words: ReadonlyArray<ShellWord>,
  next: number,
  evidence: Evidence,
): boolean {
  // The verb's own word may hold more words (`bank-$X`, `X` holding both).
  const verb = words[next - 1]!;
  if (verb.computed && verb.spreads && evidence.gives(verb, TRUSTED_RESTORE_SLOT)) return true;
  let trusted = false;
  let help = false;
  let certain = true;
  for (let i = next; i < words.length; i += 1) {
    spend(1);
    const word = words[i]!;
    if (word.computed) {
      // `--vault="$V"` is that flag; without the quotes more words may follow it.
      if (isLiteralFlag(word) && literalStart(word).includes("=") && !word.spreads) continue;
      if (holdsTrust(word, evidence)) return true;
      certain = false;
    } else if (certain && word.value === "--") break;
    else if (certain && IMPORT_VALUE_FLAGS.has(word.value)) {
      i += 1;
      const value = words[i];
      if (value?.computed && value.spreads) {
        if (holdsTrust(value, evidence)) return true;
        // Empty, it is no word, and the flag takes the word behind it.
        certain = false;
      }
    } else if (word.value === TRUSTED_RESTORE_FLAG) trusted = true;
    else if (word.value === "--help") help = true;
  }
  return trusted && !(help && certain);
}

/**
 * Whether the flag in a row of computed words names the verb by itself: it
 * is written out or given, and not only begun (`--$X`) in a command that
 * speaks of it nowhere.
 */
const trustIsNamed = (words: ReadonlyArray<ShellWord>, next: number, evidence: Evidence): boolean =>
  words
    .slice(next)
    .some((word) =>
      word.computed
        ? evidence.gives(word, TRUSTED_RESTORE_SLOT) &&
          (!/^--?$/.test(literalStart(word)) || evidence.names([TRUSTED_RESTORE_SLOT]))
        : word.value === TRUSTED_RESTORE_FLAG,
    );

const OWNER_VERB_PLACES: ReadonlyArray<OwnerVerb> = [
  // The owner's verbs of the rule pages (change about-me): applying a
  // large edit of a view page and classifying rules as the owner.
  { verb: "o2b view accept", slots: [wordSlot("view"), wordSlot("accept")] },
  {
    verb: "o2b brain rules classify",
    slots: [wordSlot("brain"), wordSlot("rules"), wordSlot("classify")],
  },
  // The owner's undo of content repairs (`src/core/repairs/undo.ts`) and
  // withdrawal of a store requirement (`src/core/repairs/requirements.ts`).
  {
    verb: "o2b brain repair undo or withdraw",
    slots: [wordSlot("brain"), wordSlot("repair"), oneOfSlot(REPAIR_OWNER_SUBCOMMANDS)],
  },
  {
    verb: "a writing subcommand of o2b brain pulse",
    slots: [wordSlot("brain"), wordSlot("pulse"), oneOfSlot(PULSE_WRITE_SUBCOMMANDS)],
  },
  {
    verb: "o2b brain settings set or unset of a setting of the owner",
    slots: [wordSlot("brain"), wordSlot("settings"), oneOfSlot(SETTINGS_WRITE_SUBCOMMANDS)],
    rest: (words, next) => lastOwnerSetting(words) >= next || settingNameComputed(words, next),
    restNames: (words, next, evidence) => evidence.lastSetting(words) >= next,
  },
  // The import that replaces what the owner recorded
  // (`src/cli/brain/verbs/bank-import.ts`). A word that may hold more than
  // the verb's own is judged with the operands, so that an import without
  // the flag passes.
  {
    verb: `o2b brain ${IMPORT_SUBCOMMAND} ${TRUSTED_RESTORE_FLAG}`,
    slots: [wordSlot("brain"), { ...wordSlot(IMPORT_SUBCOMMAND), spreads: false }],
    rest: importIsTrusted,
    restNames: trustIsNamed,
  },
];

/**
 * The match when the words, from `at` on, run the pulse verb's writing
 * subcommands, or the settings verb's `set` or `unset` of a setting only
 * the owner writes (its name anywhere among the words after the
 * subcommand, flags included, or a setting name the shell computes). The
 * words are read in every way the shell may expand them ({@link slotsFrom}),
 * `evidence` telling what the command says of the computed ones.
 */
function verbAt(
  words: ReadonlyArray<ShellWord>,
  at: number,
  binary: BinaryAlso,
  failed: Set<number>,
  evidence: Evidence,
): VerbMatch | null {
  const program = BINARY_SLOTS[binary];
  const first = words[at];
  if (first === undefined || (!first.computed && !program.is(first))) return null;
  for (const [index, { verb, slots, rest, restNames }] of OWNER_VERB_PLACES.entries()) {
    const places = [program, ...slots];
    const end = slotsFrom({
      words,
      at,
      slots: places,
      rest: (next) => rest === undefined || rest(words, next, evidence),
      named: (next) => evidence.names(places) || restNames?.(words, next, evidence) === true,
      gives: evidence.gives,
      failed,
      verb: index,
    });
    if (end !== -1) return verbMatch(words, at, end, verb);
  }
  return null;
}

/** The words from `next` on, which `rest` of a verb goes through. */
function wordsFrom(words: ReadonlyArray<ShellWord>, next: number): ReadonlyArray<ShellWord> {
  spend(words.length - next);
  return words.slice(next);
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
 * The effective `op` of the words after `o2b tool-call` when its tool is
 * `brain_pulse` (or a word the shell computes), read as the command's flag
 * parser reads them (item 6 of the header); `undefined` for another tool,
 * no `op`, or words the parser refuses (an unknown flag, a value flag with
 * no value), which write nothing. A computed `--tool-arg` value whose name
 * is `op`, or is itself computed, gives {@link COMPUTED_OP}, which may be
 * `write`; a later written-out `op` still decides.
 */
function pulseToolCallOp(args: ReadonlyArray<ShellWord>): unknown {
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
  return tool !== null && (tool.value === "brain_pulse" || tool.computed) ? op : undefined;
}

/**
 * True when the words, from `at` on, run `o2b tool-call brain_pulse` with
 * the effective `op` `write`, read in every way the shell may expand the
 * binary and `tool-call` ({@link slotsFrom}), a computed word standing for
 * the tool's name, and for an `op` that may be `write`.
 */
function toolWriteAt(
  words: ReadonlyArray<ShellWord>,
  at: number,
  binary: BinaryAlso,
  failed: Set<number>,
): VerbMatch | null {
  const end = slotsFrom({
    words,
    at,
    slots: [BINARY_SLOTS[binary], TOOL_CALL_SLOT],
    rest: (next) => {
      const op = pulseToolCallOp(wordsFrom(words, next));
      return op === "write" || op === COMPUTED_OP;
    },
    // An `op` is read from a `--tool-arg` written out, which names the bridge.
    named: () => true,
    gives: () => true,
    failed,
    verb: 0,
  });
  return end === -1 ? null : verbMatch(words, at, end, BRIDGE_VERB);
}

const TOOL_CALL_SLOT = wordSlot("tool-call");

/** The bridge's write as a refusal names it. */
const BRIDGE_VERB = "a write through o2b tool-call brain_pulse";

/** A matcher that keeps what `verb` or `windows` finds first. */
function matcher(
  verb: (...asked: Parameters<VerbMatcher["verb"]>) => VerbMatch | null,
  windows: (text: string) => VerbMatch | null,
): VerbMatcher {
  const found: { match: VerbMatch | null } = { match: null };
  const keep = (match: VerbMatch | null): boolean => {
    if (match !== null) found.match = match;
    return match !== null;
  };
  return {
    verb: (...asked) => keep(verb(...asked)),
    windows: (text) => keep(windows(text)),
    found,
    passed: new Set(),
  };
}

/** The owner's verbs of the header, items 1 to 5, looked for in a command whose whole text is `text`. */
function ownerVerbs(text: string): VerbMatcher {
  const evidence = commandEvidence(text);
  return matcher((...asked) => verbAt(...asked, evidence), windowsOwnerVerb);
}

/** The bridge's write of the board, item 6. */
const bridgeWrite = (): VerbMatcher =>
  matcher(toolWriteAt, (text) =>
    windowsShellHoldsToolWrite(text) ? windowsMatch("tool-call brain_pulse", BRIDGE_VERB) : null,
  );

/**
 * True when a package runner's words, from `at` (its first flag) on, run
 * the verb: through the binary or the package, or through the command
 * string of `-c`, `--call` or `--call=`, which reads `stdin` on standard
 * input. pnpm's `-c` is a flag (shell mode) before the command's words, so
 * after `-c` and `--call` the next word is also read as the binary.
 */
function runnerRunsWrite(scan: CommandScan, from: number): boolean {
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
      if (runsPulseWriteAt(words[at + 1]?.value ?? "", depth + 1, stdin, m)) return true;
      at += 1;
    } else if (flag.startsWith(RUNNER_CALL_PREFIX)) {
      if (runsPulseWriteAt(flag.slice(RUNNER_CALL_PREFIX.length), depth + 1, stdin, m)) return true;
      at += 1;
    } else {
      at += RUNNER_ARG_FLAGS.has(flag) ? 2 : 1;
    }
  }
  return verbInScan(scan, at, "package");
}

/**
 * The program names a program word the shell computes may be: every one
 * the tables of the header read (the launchers with their flags and
 * operands, the package runners, the runtimes, the shells, `eval`). A
 * Windows shell is not among them (its coarse rule would deny the verb
 * named as data after any computed program).
 */
const COMPUTED_PROGRAM_CANDIDATES: ReadonlyArray<string> = [
  ...new Set([
    ...LAUNCHERS.keys(),
    ...RUNNERS,
    ...RUNNER_SUBCOMMANDS.keys(),
    ...RUNTIMES,
    ...WRAPPING_SHELLS,
    "eval",
  ]),
];

/** One segment being read for the verb, and the readings of it already tried. */
interface CommandScan {
  readonly words: ReadonlyArray<ShellWord>;
  readonly values: ReadonlyArray<string>;
  readonly depth: number;
  readonly stdin: ReadonlyArray<string>;
  readonly m: VerbMatcher;
  readonly tried: Set<number>;
  /** The places the verb was looked for at and not found: many readings end at one. */
  readonly judged: Set<number>;
  /** The segment as `eval` reads it ({@link reread}), once it was asked for. */
  again: { readonly scan: CommandScan; readonly from: number } | null;
  /** The readings of the words found to be no verb ({@link slotsFrom}). */
  readonly failed: Set<number>;
}

/** Whether the words of the segment from `at` on run the verb, judged once per place. */
function verbInScan(scan: CommandScan, at: number, binary: BinaryAlso): boolean {
  const key = at * 4 + (binary === "none" ? 0 : binary === "package" ? 1 : 2);
  if (scan.judged.has(key)) return false;
  scan.judged.add(key);
  return scan.m.verb(scan.words, at, binary, scan.failed);
}

/**
 * The segment as `eval` reads it when it joins the words from some word on
 * and reads the text again: one scan for all those texts, each of which ends
 * the others. It holds from the word `from` on, behind the last word whose
 * value is not one plain word again. A segment without quotes and escapes is
 * read as it is.
 */
function reread(scan: CommandScan): { readonly scan: CommandScan; readonly from: number } {
  if (scan.again !== null) return scan.again;
  const words = [...scan.words];
  let from = words.length;
  let changed = false;
  while (from > 0) {
    const word = words[from - 1]!;
    if (word.raw !== word.value) {
      const segments = shellSegments(word.value, []);
      const again = segments[0]?.[0];
      if (segments.length !== 1 || segments[0]!.length !== 1 || again === undefined) break;
      if (again.raw !== word.value || again.fields !== undefined) break;
      if (REDIRECTION_RE.test(again.raw) || again.raw !== again.value) break;
      words[from - 1] = { ...again, at: word.at };
      changed = true;
    }
    from -= 1;
  }
  const { depth } = scan;
  const inside: CommandScan = {
    ...scan,
    words,
    depth: depth + 1,
    tried: new Set(),
    judged: new Set(),
    failed: new Set(),
    again: null,
  };
  return (scan.again = { scan: changed ? inside : scan, from });
}

/**
 * True when one segment, its words with quotes removed, runs a writing
 * subcommand. `inherited` holds the here-strings of the outer segment whose
 * command string this segment is part of: what a shell here reads on
 * standard input when the segment has no here-string of its own.
 */
function segmentRunsWrite(
  segment: ReadonlyArray<ShellWord>,
  depth: number,
  inherited: ReadonlyArray<string>,
  m: VerbMatcher,
): boolean {
  const stdin = stdinScripts(segment, inherited);
  const words = withoutRedirections(segment);
  const values = words.map((word) => word.value);
  const scan: CommandScan = {
    words,
    values,
    depth,
    stdin,
    m,
    tried: new Set(),
    judged: new Set(),
    again: null,
    failed: new Set(),
  };
  if (!commandRunsWrite(scan, 0, null)) return false;
  // A place inside a command string means nothing outside it: the segment
  // that holds the string is named instead.
  const match = m.found.match!;
  if (depth > 0) match.at = null;
  else match.at ??= segment[0]!.at;
  return true;
}

/**
 * True when the segment's words from `start` on run a writing subcommand,
 * the word at `start` read as the program `as` when it is given. A
 * program word the shell computes is read in every way it may expand
 * (item 3 of the header): as nothing when it may vanish, as each program
 * of {@link COMPUTED_PROGRAM_CANDIDATES} with that program's own grammar
 * (`"$L" -- o2b ...` read as `command -- o2b ...`), and as the binary.
 */
function commandRunsWrite(scan: CommandScan, start: number, as: string | null): boolean {
  const key = start * 64 + (as === null ? 0 : COMPUTED_PROGRAM_CANDIDATES.indexOf(as) + 1);
  if (scan.tried.has(key)) return false;
  scan.tried.add(key);
  spend(READING_STEPS);
  const { words, values, depth, stdin, m } = scan;
  /** The words from `from` on, joined as one text. */
  const joinedFrom = (from: number): string => {
    const text = values.slice(from).join(" ");
    spend(text.length);
    return text;
  };
  const nameAt = (k: number): string => (k === start && as !== null ? as : programOf(words[k]!));
  let i = start;
  // Keywords, assignments and launchers, in any order and any number.
  for (;;) {
    const word = words[i];
    if (word === undefined) return false;
    const given = i === start && as !== null;
    if (!given && (LEADING_KEYWORDS.has(word.raw) || ASSIGNMENT_RE.test(word.raw))) {
      i += 1;
      continue;
    }
    if (!given && word.computed) {
      if (word.vanishes && commandRunsWrite(scan, i + 1, null)) return true;
      for (const candidate of COMPUTED_PROGRAM_CANDIDATES) {
        if (commandRunsWrite(scan, i, candidate)) return true;
      }
      break;
    }
    const name = nameAt(i);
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
        if (runsPulseWriteAt(values[i + 1] ?? "", depth + 1, stdin, m)) return true;
        i += 2;
        continue;
      }
      if (name === "env" && /^(?:-S|--split-string=)/.test(flag)) {
        const script = flag.startsWith("-S") ? flag.slice(2) : flag.slice("--split-string=".length);
        if (runsPulseWriteAt(script, depth + 1, stdin, m)) return true;
        i += 1;
        continue;
      }
      i += launcher.argFlags.has(flag) ? 2 : 1;
    }
    i += launcher.operands;
  }

  const program = nameAt(i);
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
    return verbInScan(scan, at, "entry-file");
  }
  // A shell or eval inside the command string; a shell that reads its
  // script from standard input runs the here-strings it reads there.
  if (WRAPPING_SHELLS.has(program)) {
    const input = inputAfterShell(values, i + 1);
    if (input === null) return false;
    if (input !== "stdin") return runsPulseWriteAt(input.script, depth + 1, stdin, m);
    return stdin.some((script) => runsPulseWriteAt(script, depth + 1, [], m));
  }
  // The string of `eval`, whose words are mostly the ones that stand here.
  if (program === "eval" && i + 1 >= reread(scan).from) {
    const inside = reread(scan).scan;
    return inside.depth <= PULSE_MATCH_DEPTH && commandRunsWrite(inside, i + 1, null);
  }
  if (program === "eval") return runsPulseWriteAt(joinedFrom(i + 1), depth + 1, stdin, m);
  return verbInScan(scan, i, "none");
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

/** Whether a segment runs nothing but the commands of {@link HARMLESS_COMMANDS} (or no command at all). */
function isHarmlessSegment(segment: ReadonlyArray<ShellWord>): boolean {
  const command = afterKeywords(segment)[0];
  if (command === undefined) return true;
  return !command.computed && HARMLESS_COMMANDS.has(command.value);
}

/**
 * Whether the text runs nothing but harmless commands, command
 * substitutions included.
 */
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
 * True when `command` runs a writing subcommand, `stdin` being the
 * here-strings its shell reads on standard input (none at the top).
 */
function runsPulseWriteAt(
  command: string,
  depth: number,
  stdin: ReadonlyArray<string>,
  m: VerbMatcher,
): boolean {
  if (depth > PULSE_MATCH_DEPTH) return false;
  const key = depth === 0 ? "" : JSON.stringify([depth, command, ...stdin]);
  spend(key.length);
  if (m.passed.has(key)) return false;
  const runs = textReadings(command).some((text) => {
    // Only the command line itself is read for here-documents: one inside a
    // command string or a substitution is judged as it stands, since what the
    // rest of the line runs is out of its sight.
    const docs = depth === 0 && stdin.length === 0 ? readHereDocs(text) : null;
    if (docs === null) return textRunsWrite(text, depth, stdin, m);
    // What the reading found is judged in every case (a quote left open in a
    // body hides the lines after its terminator from the text read as it
    // stands); the text as it stands is judged too unless the bodies are data.
    return (
      docs.substitutions.some((body) => substitutionRunsWrite(text, body, depth, stdin, m)) ||
      docs.segments.some((segment) =>
        fieldReadings(segment).some((words) => segmentRunsWrite(words, depth, stdin, m)),
      ) ||
      (!docs.data && textRunsWrite(text, depth, stdin, m))
    );
  });
  if (!runs) m.passed.add(key);
  return runs;
}

/** True when `body`, a command substitution of `text`, runs a writing subcommand. */
function substitutionRunsWrite(
  text: string,
  body: string,
  depth: number,
  stdin: ReadonlyArray<string>,
  m: VerbMatcher,
): boolean {
  if (!runsPulseWriteAt(body, depth + 1, stdin, m)) return false;
  // Where the substitution stands, for the answer: two equal ones run the same.
  const at = depth === 0 ? text.indexOf(body) : -1;
  m.found.match!.at = at === -1 ? null : at;
  return true;
}

/** True when one reading of a command, split into segments, runs a writing subcommand. */
function textRunsWrite(
  text: string,
  depth: number,
  stdin: ReadonlyArray<string>,
  m: VerbMatcher,
): boolean {
  const substitutions: string[] = [];
  const segments = shellSegments(text, substitutions);
  return (
    segments.some((segment) =>
      fieldReadings(segment).some((words) => segmentRunsWrite(words, depth, stdin, m)),
    ) || substitutions.some((body) => substitutionRunsWrite(text, body, depth, stdin, m))
  );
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
 * True when `command` runs `o2b brain pulse answer`, `done`,
 * `withdraw`, `reopen`, `checkpoint`, `rename`, `name`, `order` or `adopt`,
 * the settings verb's `set` or `unset` of a key of `OWNER_SETTINGS`
 * (`pulse.project_names`, `pulse.project_order`, `repairs.off`,
 * `rules.strike_limit`), `o2b view accept`, `o2b brain rules classify` or
 * `o2b brain repair undo` or `withdraw`, in any of its segments, by the
 * grammar above. What it does not see is listed there as accepted misses;
 * the server instructions carry the rule for those.
 */
export function runsPulseWrite(command: string): boolean {
  return pulseWriteCause(command) !== null;
}

/**
 * The part of `command` {@link runsPulseWrite} matches, as a sentence for
 * the answer of a refusal, or null when nothing matches. It repeats the
 * words of the verb and the names of parameters and no other text of the
 * command. `beside` is text the command reads its words from besides its
 * own (the positional parameters of a shell started with an argument
 * array): it is no command, but it may name the verb.
 */
export function pulseWriteCause(command: string, beside = ""): string | null {
  const text = beside === "" ? command : `${command}\n${beside}`;
  return causeIn(command, ownerVerbs(text));
}

/** What a refusal says of a command that is past the bound of the matcher's work. */
const EXCEEDED_CAUSE =
  "This command could not be judged: it is too long or nested too deeply for the gate to read in " +
  "time, so it is refused without a match. If it runs none of these, split it into shorter commands.";

/** The sentence for what `m` finds in `command`, or null when it finds nothing. */
const causeIn = (command: string, m: VerbMatcher): string | null =>
  judged(
    () => (runsPulseWriteAt(command, 0, [], m) ? causeOf(command, m.found.match!) : null),
    EXCEEDED_CAUSE,
  );

/** The sentence that names a match and where it stands. */
function causeOf(command: string, match: VerbMatch): string {
  const where =
    match.at === null ? "" : ` on line ${command.slice(0, match.at).split("\n").length}`;
  const computed = match.computed
    ? " A word the shell computes counts as any word it may become: if this command does something " +
      "else, the refusal is a false alarm, and the same command with those words written out passes."
    : "";
  return `The part that was read as ${match.verb}: \`${match.words}\`${where}.${computed}`;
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
  return causeIn(command, bridgeWrite());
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

/** The address of the page's write routes that stands in `text`, or null. */
function pagePostIn(text: string): ReturnType<typeof pageAddress> {
  // Past the bound no body is held to be data: the whole text is judged.
  const reading = judged<HereDocReading | null>(() => readHereDocs(text), null);
  let kept = text;
  if (reading !== null && reading.data) {
    let at = 0;
    kept = "";
    for (const doc of reading.docs) {
      kept += text.slice(at, doc.from);
      at = doc.to;
    }
    kept += text.slice(at);
  }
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
 *   3. `transcript_path` substring (`/.claude/projects/`, `/.claude/sessions/`).
 *   4. `transcript_path` under a Codex session root: the one fact of the
 *      host layer, asked of the caller and only at this step.
 *   5. Claude Code distinctive triple (`session_id` + `cwd` + `tool_use_id`).
 *   6. Claude Code Stop shape: `hook_event_name === "Stop"` with
 *      `stop_hook_active` and `last_assistant_message` but no `turn_id`
 *      (Codex adds `turn_id` to every Stop payload). Catches a Claude Code
 *      install whose transcripts live outside `~/.claude` (`CLAUDE_CONFIG_DIR`).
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
