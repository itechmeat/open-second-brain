/**
 * Quoted source text as one plain line: without newlines and without an
 * Obsidian-only wikilink form. Shared by the view pages and the topic
 * review, below both.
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
