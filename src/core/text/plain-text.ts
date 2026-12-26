/**
 * Plain prose forms of a text. Quoted source text as one plain line:
 * without newlines and without an Obsidian-only wikilink form, shared by
 * the view pages and the topic review, below both. The deterministic
 * session codec: a reversible whitespace collapse of session prose that
 * the signal writer, the memory pages and the `brain codec` command share.
 * The quoting of a path in a printed command.
 */

export type WikiLinkFormat = "preserve" | "full" | "short";

export const WIKI_LINK_FORMATS: ReadonlyArray<WikiLinkFormat> = Object.freeze([
  "preserve",
  "full",
  "short",
]);

export function isWikiLinkFormat(value: string): value is WikiLinkFormat {
  return (WIKI_LINK_FORMATS as ReadonlyArray<string>).includes(value);
}

const WIKILINK_RE = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;

/** One line of quoted source text: no newlines, no Obsidian-only links. */
export function plainText(text: string): string {
  return text
    .replaceAll(WIKILINK_RE, (_all, target: string, alias: string | undefined) =>
      (alias ?? target).trim(),
    )
    .replaceAll(/\s+/g, " ")
    .trim();
}

/**
 * The text scan of the hardcoded home path hygiene check
 * (`hygiene/hardcoded-paths.ts` holds the file walk and its full
 * description). Pure and text-based.
 */

// ----- Public types ---------------------------------------------------------

/** Stable detector identifiers so callers can filter without parsing. */
export type HardcodedPathDetector = "unix-home" | "windows-home";

export interface HardcodedPathFinding {
  /** File the match came from, exactly as the caller passed it. */
  readonly file: string;
  /** 1-based line number of the match. */
  readonly line: number;
  /** 1-based column (UTF-16 code unit) of the match start. */
  readonly column: number;
  /** The matched path prefix, e.g. `/home/someuser`. */ // hygiene:allow-path
  readonly match: string;
  /** The offending user segment, e.g. `someuser`. */
  readonly segment: string;
  /** Which detector fired. */
  readonly detector: HardcodedPathDetector;
}

// ----- Detectors ------------------------------------------------------------

/**
 * POSIX home prefix: `/home/<seg>` or `/Users/<seg>`. The segment must
 * start with an alphanumeric so a literal `/Users/...` placeholder does
 * not capture a segment and therefore never fires.
 */
const UNIX_HOME_RE = /\/(?:home|Users)\/([A-Za-z0-9][A-Za-z0-9._-]*)/g;

/**
 * Windows home prefix: `X:\Users\<seg>`. Tolerates both a raw backslash
 * (Markdown / shell text) and an escaped `\\` (inside a source string
 * literal) between the components.
 */
const WINDOWS_HOME_RE = /[A-Za-z]:\\{1,2}Users\\{1,2}([A-Za-z0-9][A-Za-z0-9._-]*)/g;

/**
 * Marker that suppresses findings on the line that carries it. Keep the
 * literal out of any scanned example by placing it in a comment.
 */
export const HYGIENE_ALLOW_MARKER = "hygiene:allow-path";

/**
 * Segments treated as intentional placeholders rather than real
 * accounts. Case-insensitive. Anything one or two characters long
 * (`u`, `x`, `me`, …) is also treated as a placeholder - real leaks are
 * full usernames, and short stand-ins are ubiquitous in examples.
 */
const PLACEHOLDER_SEGMENTS: ReadonlySet<string> = new Set([
  "user",
  "users",
  "username",
  "youruser",
  "you",
  "your",
  "yourname",
  "yourusername",
  "name",
  "someone",
  "somebody",
  "example",
  "changeme",
  "home",
  "alice",
  "bob",
  "carol",
  "dave",
  "foo",
  "bar",
  "baz",
  "qux",
]);

function isPlaceholderSegment(segment: string): boolean {
  if (segment.length <= 2) return true;
  return PLACEHOLDER_SEGMENTS.has(segment.toLowerCase());
}

// ----- Scanning -------------------------------------------------------------

/**
 * Scan a single text blob. `file` is echoed verbatim into every finding
 * so the caller controls whether paths are absolute or repo-relative.
 * Lines carrying {@link HYGIENE_ALLOW_MARKER} contribute no findings.
 */
export function scanHardcodedPaths(content: string, file: string): HardcodedPathFinding[] {
  const findings: HardcodedPathFinding[] = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.includes(HYGIENE_ALLOW_MARKER)) continue;
    collect(line, i + 1, file, UNIX_HOME_RE, "unix-home", findings);
    collect(line, i + 1, file, WINDOWS_HOME_RE, "windows-home", findings);
  }
  return findings;
}

function collect(
  line: string,
  lineNumber: number,
  file: string,
  re: RegExp,
  detector: HardcodedPathDetector,
  out: HardcodedPathFinding[],
): void {
  // `re` is a module-level global regex; reset lastIndex per line so the
  // stateful `.exec` loop starts clean and never skips a line's first hit.
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const segment = m[1]!;
    if (isPlaceholderSegment(segment)) continue;
    out.push({
      file,
      line: lineNumber,
      column: m.index + 1,
      match: m[0],
      segment,
      detector,
    });
  }
}

/*
 * The deterministic session codec (Vault portability suite, Feature 1):
 * the codec version, the sentinel and its escape, `expand`, which restores
 * the exact original text, and `compress`, the reversible whitespace
 * collapse.
 */

export const CODEC_VERSION = "1";

export const CODEC_ESC = "";
export const CODEC_ESC_LITERAL = `${CODEC_ESC}x`;

const MARKER_RE = new RegExp(`${CODEC_ESC}([sn])(\\d+)${CODEC_ESC}`, "g");

/** Expand a codec form back to the exact original text. */
export function expand(text: string): string {
  if (!text.includes(CODEC_ESC)) return text;
  const restored = text.replace(MARKER_RE, (_full, kind: string, nStr: string) => {
    const n = Number(nStr);
    return (kind === "n" ? "\n" : " ").repeat(n);
  });
  // Unescape literal ESC last; marker scanning above already consumed the
  // structural ESCs, so the only pairs left are escapes.
  return restored.split(CODEC_ESC_LITERAL).join(CODEC_ESC);
}

// Fenced code blocks and single-line inline code spans: their interior
// whitespace is significant, so it is left uncollapsed (still escaped for
// ESC safety). The capture group puts protected spans at odd split indices.
const PROTECTED_RE = /(```[\s\S]*?```|`[^`\n]*`)/g;

/** Escape any literal ESC so it can never be read as a marker on expand. */
function escapeEsc(s: string): string {
  return s.includes(CODEC_ESC) ? s.split(CODEC_ESC).join(CODEC_ESC_LITERAL) : s;
}

/** Escape, then collapse long whitespace / blank-line runs reversibly. */
function collapseFree(seg: string): string {
  return escapeEsc(seg)
    .replace(/\n{4,}/g, (m) => `${CODEC_ESC}n${m.length}${CODEC_ESC}`)
    .replace(/ {4,}/g, (m) => `${CODEC_ESC}s${m.length}${CODEC_ESC}`);
}

/** Compress `text` into its reversible codec form. */
export function compress(text: string): string {
  if (text.length === 0) return text;
  const parts = text.split(PROTECTED_RE);
  let out = "";
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    // Odd indices are protected spans: escape only, never collapse.
    out += i % 2 === 1 ? escapeEsc(part) : collapseFree(part);
  }
  return out;
}

/** What a value is, in the words a refusal prints: its kind, and a scalar itself. */
export function describe(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (Array.isArray(value)) return `array(${value.length})`;
  if (typeof value === "object") return "object";
  return `${typeof value}(${JSON.stringify(value)})`;
}

// --- How a printed command quotes a path ------------------------------------

/**
 * The one shell quoting of every command this product prints.
 *
 * A command an operator copies is read by a shell, so a path with a space
 * in it has to be quoted or the shell splits it in two. The quoting is
 * the shell's, not the product's: a POSIX shell and `cmd.exe` disagree
 * about it, so the two forms are here, chosen by the platform the
 * command is printed for.
 *
 * The POSIX form is single quotes. A quote inside the value closes the
 * string, emits an escaped quote and reopens it; inside single quotes a
 * backslash, a `$` and a backtick are literal, so nothing else needs
 * escaping. Single quotes rather than double because an interactive bash
 * history-expands `!` inside double quotes even when the escaper never
 * mentions it; inside single quotes nothing expands, so the quote itself
 * is the only character needing a spell.
 *
 * On Windows the shell is not known, and the two there disagree:
 * `cmd.exe` passes a single-quoted word through with its quotes,
 * expands `%NAME%` inside double quotes, and expands `!NAME!` when
 * delayed expansion is enabled; PowerShell expands `$name` and the
 * backtick inside double quotes. A double-quoted path holding none of
 * `$`, `` ` ``, `%` and `!` reads as itself in both (a Windows path
 * cannot hold a double quote), so that one form is printed. A path
 * holding one of them has no form both read alike: {@link
 * windowsShellWords} gives each shell its own, and the caller prints
 * both, naming the shell of each - or only PowerShell's, for a `%` or
 * `!` that `cmd.exe` would expand.
 */

/**
 * A word a POSIX shell needs no quoting for: ids like `ent-people-ada`,
 * bare dates and vault-relative paths echo as themselves, everything
 * else gets {@link shellQuote}'d.
 *
 * The plain set is deliberately narrower than bash's own safe-word list
 * (`[A-Za-z0-9_@%+=:,./-]`): the extra characters are safe in a shell
 * but quoting them costs one spelling and saves one audit, and one
 * shared set means every echoed command line quotes by the same rule.
 */
const POSIX_PLAIN_WORD = /^[A-Za-z0-9_./-]+$/u;

/**
 * A word `cmd.exe` needs no quoting for. The set is the POSIX one plus
 * the two characters a Windows path is full of (`:` and `\`), so an
 * ordinary `C:\vault\brain.sqlite` echoes as itself.
 */
const WINDOWS_PLAIN_WORD = /^[A-Za-z0-9_.:\\/-]+$/u;

/**
 * Single-quote a value for bash: a quote inside the value closes the
 * string, emits an escaped quote and reopens it. Inside single quotes a
 * backslash, a `$` and a backtick are literal, so nothing else needs
 * escaping.
 */
export function shellQuote(value: string): string {
  return "'" + value.replace(/'/gu, "'\\''") + "'";
}

/** One shell-safe argv word for a POSIX shell: bare when plain, single-quoted otherwise. */
export function shellWord(value: string): string {
  return POSIX_PLAIN_WORD.test(value) ? value : shellQuote(value);
}

/**
 * One shell-safe argv word for `cmd.exe`: bare when plain, double-quoted
 * otherwise.
 *
 * A double quote cannot occur in a Windows path, so the quoted form is
 * exact; a `"` in a value that is not a path is escaped by doubling it,
 * which is what `cmd.exe` reads as one literal quote.
 */
export function cmdWord(value: string): string {
  if (WINDOWS_PLAIN_WORD.test(value)) return value;
  return '"' + value.replace(/"/gu, '""') + '"';
}

/**
 * One argv word for each Windows shell. Bare when plain, the same
 * double-quoted word for both when it holds nothing either shell expands
 * there, and otherwise a single-quoted PowerShell word, in which nothing
 * expands and a quote (a typographic one too) is doubled. `cmd.exe` gets
 * null for a value with `!` or `%`: it substitutes `%NAME%` even inside
 * double quotes and expands `!NAME!` when delayed expansion is enabled.
 * Neither has a quoting form that keeps it literal in all cmd.exe modes.
 */
export function windowsShellWords(value: string): {
  readonly cmd: string | null;
  readonly powershell: string;
} {
  const cmd = value.includes("%") || value.includes("!") ? null : cmdWord(value);
  // PowerShell also closes a string on the typographic quotes: `“`, `”`
  // and `„` a double-quoted one, `‘`, `’`, `‚` and `‛` a single-quoted
  // one, where doubling any of them keeps it literal.
  if (!/[$`%!\u201C-\u201E]/u.test(value)) return { cmd, powershell: cmdWord(value) };
  return { cmd, powershell: "'" + value.replace(/['\u2018-\u201B]/gu, "$&$&") + "'" };
}

/**
 * `o2b <verb> --vault <vault>` in backticks, as printed for an operator.
 * Where the two Windows shells need the path quoted differently, each form
 * names its shell.
 */
export function vaultCommand(verb: string, vault: string, platform: NodeJS.Platform): string {
  const command = (word: string): string => `\`o2b ${verb} --vault ${word}\``;
  if (platform !== "win32") return command(shellWord(vault));
  const { cmd, powershell } = windowsShellWords(vault);
  if (cmd === powershell) return command(powershell);
  return `${command(powershell)} in PowerShell${cmd === null ? "" : `, ${command(cmd)} in cmd.exe`}`;
}
