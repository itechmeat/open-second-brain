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

import { resolveSessionRootsFor, SESSION_RUNTIME_ID } from "../../src/core/runtime/host-facts.ts";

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
//      carriage return (a backslash-newline joins the lines first); an
//      unquoted `(`, `{` (as a word), `$(` or a backtick starts a segment,
//      so a subshell, a group and a command substitution are seen. A
//      substitution inside double quotes runs too, so it is seen as well.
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
//      or inside the word, a backslash, ANSI-C quoting (`$'...'`, its
//      escapes such as `\n`, `\x72`, `\162`, `r` decoded) and locale
//      quoting (`$"..."`, read as double quotes). The command word matches
//      by base name (`o2b`, `o2b.js`, `o2b.exe`, `o2b.cmd`),
//      case-insensitive, with or without a folder; after a package runner
//      the package name `open-second-brain` counts too. The words `brain`,
//      `pulse` and the subcommand are compared exactly. A word whose value
//      the shell computes when it runs (a parameter or arithmetic
//      expansion, a command substitution, a glob, a brace expansion) is
//      compared as written, so it names no subcommand: the substitution's
//      body is still matched as a command of its own, and the arguments of
//      `eval` are matched again as a command string (item 4).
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
//      the program, quotes removed, is one text with the characters `"`,
//      `'`, the backtick and `^` dropped, and the call is denied when the
//      text holds the verb written as words anywhere (an optional path,
//      `o2b`, `brain`, `pulse`, a writing subcommand at a word end),
//      the `o2b` word at the text start or after white space or one of
//      `;&|(){}:=`). So inside these shells the verb named as data is
//      denied too (`cmd /c echo "o2b brain pulse done 5"`); the
//      reading subcommands pass. The same text judges an argument array
//      whose program is one of the three.
//
// Accepted misses, carried by the instructions instead: a script file that
// runs the verb, an alias or a shell function, a command or a word of it
// held in a variable (`$C`) or computed when the shell runs (item 3), a
// runtime or a launcher started through a name
// not listed here, and a shell that reads its script from a pipe or a
// redirected file (`echo ... | bash`, `bash < file`). A line of a
// here-document that starts with the verb is denied even when the document
// is data.

/** The subcommands of `o2b brain pulse` that write the board. */
const PULSE_WRITE_SUBCOMMANDS: ReadonlySet<string> = new Set([
  "answer",
  "done",
  "withdraw",
  "reopen",
  "checkpoint",
  "rename",
]);

/** Base names of the verb's binary, lower case. */
const O2B_BINARY_NAMES: ReadonlySet<string> = new Set(["o2b", "o2b.js", "o2b.exe", "o2b.cmd"]);

/** The package a runner fetches the binary from. */
const O2B_PACKAGE_RE = /^open-second-brain(?:@[^\s/]+)?$/;

/** How many command strings inside a command the matcher follows. */
const PULSE_MATCH_DEPTH = 3;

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
 * The verb written as words in the text of a Windows shell call, compared
 * without case: the word of the binary (an optional path in front of it,
 * whatever is glued to it, a flag as in `/c"o2b ..."` included) at the
 * text start or after white space or a separator, then `brain`,
 * `pulse` and a writing subcommand at a word end.
 */
const WINDOWS_VERB_RE =
  /(?:^|[\s;&|(){}:=])[^\s;&|(){}:=]*o2b(?:\.(?:js|exe|cmd))?\s+brain\s+pulse\s+(?:answer|done|withdraw|reopen|checkpoint|rename)\b/i;
/** The characters a Windows shell quotes or escapes with, dropped from the text before the verb is looked for. */
const WINDOWS_QUOTE_CHARS_RE = /["'`^]/g;
/** A shell's long options that take a separate argument. */
const SHELL_ARG_OPTIONS: ReadonlySet<string> = new Set(["--rcfile", "--init-file"]);

/** An unquoted redirection operator at a word's start (`>`, `2>&1`, `&>>`, `<<-`). */
const REDIRECTION_RE = /^(?:\d+)?(?:&>>?|[<>]&|<<<|<<-?|>>|<>|>\||<|>)/;
/** An unquoted here-string operator at a word's start (`<<<`, `0<<<`). */
const HERE_STRING_RE = /^(?:\d+)?<<</;
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;

/** One shell word: as written, and with its quotes and escapes removed. */
interface ShellWord {
  readonly raw: string;
  readonly value: string;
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

/** The numeric escapes of ANSI-C quoting: the digits each reads, and how many at most. */
const ANSI_C_NUMERIC: ReadonlyMap<string, { readonly digits: RegExp; readonly radix: number }> =
  new Map([
    ["x", { digits: /^[0-9A-Fa-f]{1,2}/, radix: 16 }],
    ["u", { digits: /^[0-9A-Fa-f]{1,4}/, radix: 16 }],
    ["U", { digits: /^[0-9A-Fa-f]{1,8}/, radix: 16 }],
  ]);

/**
 * The ANSI-C quoted string whose body starts at `from` (just after `$'`):
 * the index of its closing quote (the text's end when none) and its value
 * with the escapes decoded as the shell decodes them (`\n`, `\'`, `\x72`,
 * `\162`, `r`, `\cX`); an escape the shell does not know keeps its
 * backslash.
 */
function ansiCQuoted(text: string, from: number): { readonly end: number; readonly value: string } {
  let value = "";
  let i = from;
  while (i < text.length && text[i] !== "'") {
    const ch = text[i]!;
    if (ch !== "\\" || i + 1 >= text.length) {
      value += ch;
      i += 1;
      continue;
    }
    const code = text[i + 1]!;
    const simple = ANSI_C_ESCAPES.get(code);
    const octal = /^[0-7]{1,3}/.exec(text.slice(i + 1, i + 4));
    const numeric = ANSI_C_NUMERIC.get(code);
    const digits = numeric === undefined ? null : numeric.digits.exec(text.slice(i + 2, i + 10));
    if (simple !== undefined) {
      value += simple;
      i += 2;
    } else if (octal !== null) {
      value += String.fromCharCode(parseInt(octal[0], 8) & 0xff);
      i += 1 + octal[0].length;
    } else if (numeric !== undefined && digits !== null) {
      const point = parseInt(digits[0], numeric.radix);
      value += point <= 0x10ffff ? String.fromCodePoint(point) : `\\${code}${digits[0]}`;
      i += 2 + digits[0].length;
    } else if (code === "c" && i + 2 < text.length && text[i + 2] !== "'") {
      const target = text[i + 2]!;
      value +=
        target === "?" ? "\x7f" : String.fromCharCode(target.toUpperCase().charCodeAt(0) & 0x1f);
      i += 3;
    } else {
      value += ch + code;
      i += 2;
    }
  }
  return { end: i, value };
}

/** Index of the `)` that closes a `$(` whose body starts at `from`, or the text's end. */
function closingParen(text: string, from: number): number {
  let depth = 1;
  for (let i = from; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "\\") {
      i += 1;
    } else if (ch === "$" && text[i + 1] === "'") {
      i = ansiCQuoted(text, i + 2).end;
    } else if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      i = end === -1 ? text.length : end;
    } else if (ch === '"') {
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) if (text[i] === "\\") i += 1;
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
    if (text[i] === "\\") i += 1;
    else if (text[i] === "`") return i;
  }
  return text.length;
}

/**
 * The segments of a command line as lists of words. The body of every
 * command substitution (`$(...)` or backticks, unquoted or inside double
 * quotes) goes to `substitutions`, to be matched as a command of its own.
 */
function shellSegments(command: string, substitutions: string[]): ShellWord[][] {
  const text = command.replace(/\\\r?\n/g, "");
  const segments: ShellWord[][] = [];
  let words: ShellWord[] = [];
  let raw = "";
  let value = "";
  let inWord = false;
  const endWord = (): void => {
    if (inWord) words.push({ raw, value });
    raw = "";
    value = "";
    inWord = false;
  };
  const endSegment = (): void => {
    endWord();
    if (words.length > 0) segments.push(words);
    words = [];
  };
  /** A substitution starting at `i` (`$(` or a backtick): its text joins the word. */
  const substitution = (i: number): number => {
    const backtick = text[i] === "`";
    const bodyStart = backtick ? i + 1 : i + 2;
    const end = backtick ? closingBacktick(text, bodyStart) : closingParen(text, bodyStart);
    substitutions.push(text.slice(bodyStart, end));
    const whole = text.slice(i, end + 1);
    raw += whole;
    value += whole;
    inWord = true;
    return end + 1;
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "$" && text[i + 1] === "$") {
      // The shell's own process id: two characters of the word, no quoting.
      raw += "$$";
      value += "$$";
      inWord = true;
      i += 2;
    } else if (ch === "$" && text[i + 1] === "'") {
      // ANSI-C quoting: the value is the string with its escapes decoded.
      const quoted = ansiCQuoted(text, i + 2);
      raw += text.slice(i, quoted.end + 1);
      value += quoted.value;
      inWord = true;
      i = quoted.end + 1;
    } else if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      const stop = end === -1 ? text.length : end;
      raw += text.slice(i, stop + 1);
      value += text.slice(i + 1, stop);
      inWord = true;
      i = stop + 1;
    } else if (ch === '"' || (ch === "$" && text[i + 1] === '"')) {
      // Double quotes, and locale quoting (`$"..."`), which reads the same
      // where no message catalogue translates the string.
      if (ch === "$") {
        raw += ch;
        i += 1;
      }
      raw += '"';
      inWord = true;
      i += 1;
      while (i < text.length && text[i] !== '"') {
        const c = text[i]!;
        if (c === "\\" && i + 1 < text.length) {
          const next = text[i + 1]!;
          raw += c + next;
          value += '$`"\\'.includes(next) ? next : c + next;
          i += 2;
        } else if ((c === "$" && text[i + 1] === "(") || c === "`") {
          i = substitution(i);
        } else {
          raw += c;
          value += c;
          i += 1;
        }
      }
      if (i < text.length) raw += '"';
      i += 1;
    } else if (ch === "\\") {
      if (i + 1 < text.length) {
        raw += ch + text[i + 1]!;
        value += text[i + 1]!;
        inWord = true;
      }
      i += 2;
    } else if ((ch === "$" && text[i + 1] === "(") || ch === "`") {
      i = substitution(i);
    } else if (ch === "&" && inWord && /[<>]$/.test(raw)) {
      // `2>&1`, `<&3`: part of a redirection, not a separator.
      raw += ch;
      value += ch;
      i += 1;
    } else if (";&|\n\r()".includes(ch) || ((ch === "{" || ch === "}") && !inWord)) {
      endSegment();
      i += 1;
    } else if (ch === "#" && !inWord) {
      // A comment runs to the end of its line.
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i += 1;
    } else if (ch === " " || ch === "\t") {
      endWord();
      i += 1;
    } else {
      raw += ch;
      value += ch;
      inWord = true;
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
  if (!WRAPPING_SHELLS.has(shell)) return null;
  let command = false;
  let stdin = false;
  for (i += 1; i < words.length; i += 1) {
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
 * Whether the text of a Windows shell call, every word after its program
 * joined with one space, holds the verb as words: the coarse rule of the
 * header, item 5.
 */
function windowsShellHoldsVerb(text: string): boolean {
  return WINDOWS_VERB_RE.test(text.replace(WINDOWS_QUOTE_CHARS_RE, ""));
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

/** True when the word names the verb's binary (or, after a runner, its package). */
function isBinary(word: ShellWord, packageName: boolean): boolean {
  return (
    O2B_BINARY_NAMES.has(baseName(word.value)) ||
    O2B_BINARY_NAMES.has(baseName(word.raw)) ||
    (packageName && O2B_PACKAGE_RE.test(word.value))
  );
}

/** True when the words, from `at` on, run `o2b brain pulse <write>`. */
function verbAt(words: ReadonlyArray<ShellWord>, at: number, packageName: boolean): boolean {
  const program = words[at];
  return (
    program !== undefined &&
    isBinary(program, packageName) &&
    words[at + 1]?.value === "brain" &&
    words[at + 2]?.value === "pulse" &&
    PULSE_WRITE_SUBCOMMANDS.has(words[at + 3]?.value ?? "")
  );
}

/**
 * True when a package runner's words, from `at` (its first flag) on, run
 * the verb: through the binary or the package, or through the command
 * string of `-c`, `--call` or `--call=`, which reads `stdin` on standard
 * input. pnpm's `-c` is a flag (shell mode) before the command's words, so
 * after `-c` and `--call` the next word is also read as the binary.
 */
function runnerRunsWrite(
  words: ReadonlyArray<ShellWord>,
  from: number,
  depth: number,
  stdin: ReadonlyArray<string>,
): boolean {
  let at = from;
  while (at < words.length) {
    const flag = words[at]!.value;
    if (flag === "--") {
      at += 1;
      break;
    }
    if (flag.length < 2 || !flag.startsWith("-")) break;
    if (RUNNER_COMMAND_FLAGS.has(flag)) {
      if (runsPulseWriteAt(words[at + 1]?.value ?? "", depth + 1, stdin)) return true;
      at += 1;
    } else if (flag.startsWith(RUNNER_CALL_PREFIX)) {
      if (runsPulseWriteAt(flag.slice(RUNNER_CALL_PREFIX.length), depth + 1, stdin)) return true;
      at += 1;
    } else {
      at += RUNNER_ARG_FLAGS.has(flag) ? 2 : 1;
    }
  }
  return verbAt(words, at, true);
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
): boolean {
  const stdin = stdinScripts(segment, inherited);
  const words = withoutRedirections(segment);
  const values = words.map((word) => word.value);
  let i = 0;
  // Keywords, assignments and launchers, in any order and any number.
  for (;;) {
    const word = words[i];
    if (word === undefined) return false;
    if (LEADING_KEYWORDS.has(word.raw) || ASSIGNMENT_RE.test(word.raw)) {
      i += 1;
      continue;
    }
    const name = programOf(word);
    const launcher = LAUNCHERS.get(name);
    if (launcher === undefined) break;
    i += 1;
    while (i < values.length && values[i]!.startsWith("-")) {
      const flag = values[i]!;
      // `env`'s lone `-` is a flag (POSIX for `-i`); for another launcher it is a word.
      if (flag === "-" && name !== "env") break;
      if (flag === "--") {
        i += 1;
        break;
      }
      if (name === "env" && ENV_SPLIT_FLAGS.has(flag)) {
        if (runsPulseWriteAt(values[i + 1] ?? "", depth + 1, stdin)) return true;
        i += 2;
        continue;
      }
      if (name === "env" && /^(?:-S|--split-string=)/.test(flag)) {
        const script = flag.startsWith("-S") ? flag.slice(2) : flag.slice("--split-string=".length);
        if (runsPulseWriteAt(script, depth + 1, stdin)) return true;
        i += 1;
        continue;
      }
      i += launcher.argFlags.has(flag) ? 2 : 1;
    }
    i += launcher.operands;
  }

  const program = programOf(words[i]!);
  // A Windows shell: coarse, its whole text after the program is read.
  if (WINDOWS_SHELLS.has(program)) return windowsShellHoldsVerb(values.slice(i + 1).join(" "));
  // A package runner in front of the binary or the package.
  if (RUNNERS.has(program)) return runnerRunsWrite(words, i + 1, depth, stdin);
  if (RUNNER_SUBCOMMANDS.get(program)?.has(values[i + 1] ?? "") === true) {
    return runnerRunsWrite(words, i + 2, depth, stdin);
  }
  // A runtime in front of a path to the binary.
  if (RUNTIMES.has(program)) {
    let at = skipFlags(values, i + 1, RUNTIME_ARG_FLAGS);
    if (program === "bun" && values[at] === "run")
      at = skipFlags(values, at + 1, RUNTIME_ARG_FLAGS);
    return verbAt(words, at, false);
  }
  // A shell or eval inside the command string; a shell that reads its
  // script from standard input runs the here-strings it reads there.
  if (WRAPPING_SHELLS.has(program)) {
    const input = shellInputOf([program, ...values.slice(i + 1)]);
    if (input === null) return false;
    if (input !== "stdin") return runsPulseWriteAt(input.script, depth + 1, stdin);
    return stdin.some((script) => runsPulseWriteAt(script, depth + 1, []));
  }
  if (program === "eval") return runsPulseWriteAt(values.slice(i + 1).join(" "), depth + 1, stdin);
  return verbAt(words, i, false);
}

/**
 * True when `command` runs a writing subcommand, `stdin` being the
 * here-strings its shell reads on standard input (none at the top).
 */
function runsPulseWriteAt(command: string, depth: number, stdin: ReadonlyArray<string>): boolean {
  if (depth > PULSE_MATCH_DEPTH) return false;
  const substitutions: string[] = [];
  const segments = shellSegments(command, substitutions);
  return (
    segments.some((segment) => segmentRunsWrite(segment, depth, stdin)) ||
    substitutions.some((body) => runsPulseWriteAt(body, depth + 1, stdin))
  );
}

/**
 * True when `command` runs `o2b brain pulse answer`, `done`,
 * `withdraw`, `reopen`, `checkpoint` or `rename` in any of its segments, by the
 * grammar above. What it does not see is listed there as accepted misses;
 * the server instructions carry the rule for those.
 */
export function runsPulseWrite(command: string): boolean {
  return runsPulseWriteAt(command, 0, []);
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
 *   4. `transcript_path` under a Codex session root from host-facts.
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
export function detectHookRuntime(
  payload: unknown,
  env: Record<string, string | undefined> = process.env,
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
    const roots = resolveSessionRootsFor(SESSION_RUNTIME_ID.codex, {
      home: env["HOME"] ?? env["USERPROFILE"] ?? homedir(),
      env,
    });
    if (roots.some((root) => isTranscriptUnderSessionRoot(tp, root.path))) {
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
