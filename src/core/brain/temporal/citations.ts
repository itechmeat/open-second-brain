/**
 * Inline source-citation promotion (Source pipeline integrity suite,
 * Q1, t_a3d1adb0).
 *
 * Notes carry prose provenance as a fixed structural marker:
 *
 *     [Source: <name>, YYYY-MM-DD]
 *
 * This module promotes each well-formed citation parsed by the kernel
 * text parser into the temporal timeline as a dated `source-citation`
 * provenance event, stamped at the citation date so it lands on the
 * timeline where the source was dated rather than when it was scanned.
 *
 * The marker is a FIXED grammar (the literal `[Source:` prefix and a
 * comma separator), never a natural-language heuristic. The date is
 * parsed purely structurally: an ISO `YYYY-MM-DD` shape validated as a
 * real calendar date. Month names or other localized date forms are NOT
 * recognised - they surface as malformed markers, never silently parsed.
 *
 * Dedup key is (normalized name, date) against already-logged
 * `source-citation` events, so a re-scan of an unchanged vault promotes
 * nothing and leaves the log byte-identical. Malformed markers are
 * reported explicitly and skipped; they never abort the surrounding scan.
 */

import { requirePolicyOperations, type PlatformDirsEnv } from "../../paths/index.ts";
import { readFileSync } from "node:fs";
import { relative, sep } from "node:path";

import { appendLogEvent } from "../log.ts";
import { logDayReader, withLogReadPass } from "../log-days.ts";
import type { NotesWalkGroup, NoteWalkPolicy } from "../notes/index.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../paths/index.ts";
import { normalizeCitationName, parseCitations } from "../../text/index.ts";

export { normalizeCitationName, parseCitations } from "../../text/index.ts";
export type { CitationMarker, CitationParseResult, MalformedCitation } from "../../text/index.ts";

/** Per-file scan cap, matching the inline-marker scanner (1 MiB). */
const MAX_FILE_SIZE_BYTES = 1_048_576;

/** The operations a citation scan reads from its caller. */
export type CitationScanPolicy = NoteWalkPolicy &
  Pick<NotesWalkGroup, "buildNoteWalkRules" | "resolveNoteRoots" | "walkMarkdownFiles">;

/** The members of {@link CitationScanPolicy}, asked for by name before the first read. */
const CITATION_SCAN_POLICY_MEMBERS = Object.freeze([
  "buildNoteWalkRules",
  "resolveNoteRoots",
  "walkMarkdownFiles",
  "getBrainSettingAt",
  "carryOverBrainSetting",
  "loadNotesConfigSafe",
  "loadVaultMap",
  "resolveTokens",
  "resolveVaultScopeAt",
  "matchScope",
  "mayDescend",
  "pathCovers",
] as const satisfies ReadonlyArray<keyof CitationScanPolicy>);

export interface ScanCitationsOptions {
  /** The policy operations the module reads from its caller. */
  readonly policy: CitationScanPolicy;
  /** The machine config path host or entry code resolved. */
  readonly configPath: string;
  /** Platform directories of the host, for the note roots read. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** Agent identity stamped on every promoted event. */
  readonly agent: string;
  /** When true, report promotions without writing any events. */
  readonly dryRun?: boolean;
  /** Narrow the walker to vault-relative subdirs only. */
  readonly paths?: ReadonlyArray<string>;
  /** Additional vault-relative exclude prefixes. */
  readonly exclude?: ReadonlyArray<string>;
}

export interface CitationScanError {
  readonly path: string;
  readonly message: string;
}

export interface CitationScanMalformed {
  readonly path: string;
  readonly line: number;
  readonly raw: string;
  readonly reason: string;
}

export interface CitationScanFileSummary {
  readonly path: string;
  readonly citations: number;
}

export interface CitationScanResult {
  /** Files walked. */
  readonly scanned: number;
  /** Well-formed markers found. */
  readonly found: number;
  /** Events written (0 on a dry run). */
  readonly promoted: number;
  /** Well-formed markers skipped as duplicates of already-logged events. */
  readonly deduped: number;
  /** Malformed marker count. */
  readonly malformed: number;
  readonly malformedMarkers: ReadonlyArray<CitationScanMalformed>;
  readonly errors: ReadonlyArray<CitationScanError>;
  readonly filesWithCitations: ReadonlyArray<CitationScanFileSummary>;
}

/**
 * Lazily-built per-date set of `${normalizedName}` keys already present
 * as `source-citation` events in that day's log. Because a promoted
 * event is always stamped at its citation date, dedup only needs that
 * one day's log rather than the whole timeline.
 */
class DedupIndex {
  private readonly byDate = new Map<string, Set<string>>();

  constructor(private readonly vault: string) {}

  private forDate(date: string): Set<string> {
    const cached = this.byDate.get(date);
    if (cached !== undefined) return cached;
    const seen = new Set<string>();
    // Read when the day is first asked, as the day file was: events this
    // scan appended before then are part of it.
    const { entries } = logDayReader(this.vault).day(date);
    for (const entry of entries) {
      if (entry.eventType !== BRAIN_LOG_EVENT_KIND.sourceCitation) continue;
      const name = entry.body["name"];
      const at = entry.body["date"];
      if (typeof name === "string" && typeof at === "string" && at === date) {
        seen.add(normalizeCitationName(name));
      }
    }
    this.byDate.set(date, seen);
    return seen;
  }

  has(name: string, date: string): boolean {
    return this.forDate(date).has(normalizeCitationName(name));
  }

  add(name: string, date: string): void {
    this.forDate(date).add(normalizeCitationName(name));
  }
}

/**
 * Walk the configured note folders, parse citation markers, and promote
 * each unique well-formed citation into a dated `source-citation` event.
 * Read-only when `dryRun` is set. Malformed markers and per-file read
 * errors are collected and reported, never silently swallowed.
 */
export function scanCitations(vault: string, opts: ScanCitationsOptions): CitationScanResult {
  requirePolicyOperations(opts?.policy, CITATION_SCAN_POLICY_MEMBERS, "scanCitations");
  // One log read pass: the dedup index reads one day per marker date, and
  // a store-only machine then reads its log once, not once per date (the
  // pass still sees what the scan appends).
  return withLogReadPass(() => scanCitationsInPass(vault, opts));
}

function scanCitationsInPass(vault: string, opts: ScanCitationsOptions): CitationScanResult {
  const errors: CitationScanError[] = [];
  const malformedMarkers: CitationScanMalformed[] = [];
  const filesWithCitations: CitationScanFileSummary[] = [];

  let scanned = 0;
  let found = 0;
  let promoted = 0;
  let deduped = 0;

  const roots = opts.policy.resolveNoteRoots(
    vault,
    opts.configPath,
    opts.platformDirsEnv,
    opts.policy,
    opts.paths,
  );
  if (roots.length === 0) {
    return freezeResult({
      scanned,
      found,
      promoted,
      deduped,
      malformedMarkers,
      errors,
      filesWithCitations,
    });
  }

  const rules = opts.policy.buildNoteWalkRules(vault, opts.configPath, opts.policy, opts.exclude);
  const dedup = new DedupIndex(vault);

  for (const file of opts.policy.walkMarkdownFiles(vault, roots, rules, opts.policy, {
    maxFileSizeBytes: MAX_FILE_SIZE_BYTES,
    onOversize: (oversize, size) => {
      errors.push({
        path: oversize.absPath,
        message: `file too large to scan (${size} bytes; cap ${MAX_FILE_SIZE_BYTES})`,
      });
    },
  })) {
    scanned++;
    let content: string;
    try {
      content = readFileSync(file.absPath, "utf8");
    } catch (err) {
      errors.push({
        path: file.absPath,
        message: `read failed: ${(err as Error).message ?? String(err)}`,
      });
      continue;
    }

    const parsed = parseCitations(content);
    for (const bad of parsed.malformed) {
      malformedMarkers.push({
        path: file.absPath,
        line: bad.line,
        raw: bad.raw,
        reason: bad.reason,
      });
    }
    if (parsed.markers.length === 0) continue;
    found += parsed.markers.length;
    filesWithCitations.push({ path: file.absPath, citations: parsed.markers.length });

    const vaultRelSource = relative(vault, file.absPath).split(sep).join("/");
    for (const marker of parsed.markers) {
      if (dedup.has(marker.name, marker.date)) {
        deduped++;
        continue;
      }
      if (opts.dryRun) {
        // Count the promotion the run WOULD make, and record it in the
        // in-memory index so repeated markers within one dry run still
        // dedup against the first.
        promoted++;
        dedup.add(marker.name, marker.date);
        continue;
      }
      try {
        appendLogEvent(
          vault,
          {
            timestamp: `${marker.date}T00:00:00Z`,
            eventType: BRAIN_LOG_EVENT_KIND.sourceCitation,
            body: {
              agent: opts.agent,
              name: marker.name,
              date: marker.date,
              source: `[[${vaultRelSource}]]`,
            },
          },
          // Not a hook: a store write that does not land is this scan's
          // error to report (below), never a citation counted as promoted.
        );
        dedup.add(marker.name, marker.date);
        promoted++;
      } catch (err) {
        errors.push({
          path: file.absPath,
          message: `promote failed: ${(err as Error).message ?? String(err)}`,
        });
      }
    }
  }

  return freezeResult({
    scanned,
    found,
    promoted,
    deduped,
    malformedMarkers,
    errors,
    filesWithCitations,
  });
}

function freezeResult(r: {
  scanned: number;
  found: number;
  promoted: number;
  deduped: number;
  malformedMarkers: CitationScanMalformed[];
  errors: CitationScanError[];
  filesWithCitations: CitationScanFileSummary[];
}): CitationScanResult {
  return Object.freeze({
    scanned: r.scanned,
    found: r.found,
    promoted: r.promoted,
    deduped: r.deduped,
    malformed: r.malformedMarkers.length,
    malformedMarkers: Object.freeze(r.malformedMarkers),
    errors: Object.freeze(r.errors),
    filesWithCitations: Object.freeze(r.filesWithCitations),
  });
}
