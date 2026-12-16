/**
 * Pure structural parsing of inline source-citation markers.
 *
 * Notes carry prose provenance as a fixed structural marker:
 *
 *     [Source: <name>, YYYY-MM-DD]
 *
 * This module parses that marker out of note prose. The marker is a FIXED
 * grammar (the literal `[Source:` prefix and a comma separator), never a
 * natural-language heuristic. The date is parsed purely structurally: an
 * ISO `YYYY-MM-DD` shape validated as a real calendar date. Month names or
 * other localized date forms are NOT recognised - they surface as
 * malformed markers, never silently parsed.
 */

/**
 * Candidate marker: the literal `[Source:` prefix, an inner payload with
 * no closing bracket, then `]`. The inner payload is validated separately
 * so a bracket-shaped-but-invalid marker is reported as malformed rather
 * than missed.
 */
const CANDIDATE_RE = /\[Source:\s*([^\]]*)\]/g;

/**
 * Structural split of a candidate's inner payload into `<name>` and an
 * ISO `YYYY-MM-DD` date anchored at the end. The name is everything up to
 * the LAST comma that precedes the trailing date, so names may themselves
 * contain commas. The date shape is validated for real calendar bounds by
 * {@link isRealIsoDate}.
 */
const INNER_RE = /^(.*\S)\s*,\s*(\d{4})-(\d{2})-(\d{2})$/;

const DAYS_IN_MONTH: ReadonlyArray<number> = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** One well-formed citation marker parsed from note prose. */
export interface CitationMarker {
  /** Raw citation name, trimmed. Whitespace preserved as written. */
  readonly name: string;
  /** ISO `YYYY-MM-DD` citation date (validated as a real calendar date). */
  readonly date: string;
  /** 1-based line number the marker was found on. */
  readonly line: number;
}

/** A bracket-shaped marker that failed structural validation. */
export interface MalformedCitation {
  /** 1-based line number the candidate was found on. */
  readonly line: number;
  /** The raw candidate text, verbatim. */
  readonly raw: string;
  /** Structural reason the candidate was rejected. */
  readonly reason: string;
}

export interface CitationParseResult {
  readonly markers: ReadonlyArray<CitationMarker>;
  readonly malformed: ReadonlyArray<MalformedCitation>;
}

/**
 * Normalize a citation name for dedup: trim, collapse internal runs of
 * whitespace to a single space, and case-fold. Case folding is Unicode
 * general (`toLowerCase`), never a per-language table.
 */
export function normalizeCitationName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** True when `y-m-d` is a real calendar date (leap years accounted for). */
function isRealIsoDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12) return false;
  if (d < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const max = m === 2 && leap ? 29 : DAYS_IN_MONTH[m - 1]!;
  return d <= max;
}

/**
 * Parse every `[Source: <name>, YYYY-MM-DD]` marker out of `content`.
 * Well-formed markers land in `markers`; bracket-shaped candidates that
 * fail structural validation land in `malformed` with a reason. Pure and
 * deterministic; performs no I/O.
 */
export function parseCitations(content: string): CitationParseResult {
  const markers: CitationMarker[] = [];
  const malformed: MalformedCitation[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const lineNumber = i + 1;
    CANDIDATE_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = CANDIDATE_RE.exec(line)) !== null) {
      const raw = match[0]!;
      const inner = match[1]!.trim();
      const parsed = INNER_RE.exec(inner);
      if (parsed === null) {
        malformed.push({
          line: lineNumber,
          raw,
          reason: "expected '<name>, YYYY-MM-DD' (missing comma or non-ISO date shape)",
        });
        continue;
      }
      const name = parsed[1]!.trim();
      const year = Number(parsed[2]!);
      const month = Number(parsed[3]!);
      const day = Number(parsed[4]!);
      if (name.length === 0) {
        malformed.push({ line: lineNumber, raw, reason: "empty citation name" });
        continue;
      }
      if (!isRealIsoDate(year, month, day)) {
        malformed.push({
          line: lineNumber,
          raw,
          reason: `not a real calendar date: ${parsed[2]}-${parsed[3]}-${parsed[4]}`,
        });
        continue;
      }
      markers.push({ name, date: `${parsed[2]}-${parsed[3]}-${parsed[4]}`, line: lineNumber });
    }
  }

  return Object.freeze({
    markers: Object.freeze(markers),
    malformed: Object.freeze(malformed),
  });
}
