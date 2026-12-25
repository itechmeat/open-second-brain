/**
 * What a rule or a signal the caller may read says of pages the caller may
 * not: the references it keeps, the links in its texts and the uses its
 * counts are made of. Every reader below local reach that serves the fields
 * of a record takes them through here, and loads this module only there: at
 * local reach a record is served as it is stored.
 */

import { logDayReader } from "../../core/audit/log-days.ts";
import type { ArtifactRefView, FrontmatterCache } from "../../core/brain/artifact-ref-view.ts";
import type { BrainLogEntry } from "../../core/brain/log.ts";
import {
  logEntriesAtReach,
  logEntryAtReach,
  textShown,
} from "../../core/brain/log-events-at-reach.ts";
import {
  BRAIN_APPLY_RESULT,
  BRAIN_PREFERENCE_STATUS,
  type BrainConfig,
  type BrainPreference,
  type BrainRetired,
} from "../../core/brain/types.ts";
import { brainArtifactSlug } from "../../core/brain/wikilink.ts";
import { defaultConfigPath } from "../../core/config.ts";
import { BRAIN_LOG_EVENT_KIND, TRANSPORT_REACH } from "../../core/paths/index.ts";
import {
  type EvidenceFigures,
  type EvidenceRow,
  openRules,
  type RulesDiagnosticReadsGroup,
  type RulesDreamPassGroup,
  type RulesDreamScanGroup,
  type RuleShown,
} from "../../core/rules/index.ts";
import { isPathReadableAtReach } from "../../core/sources/provenance/reach-read.ts";
import { laneVaultRoot } from "../../core/store/lane-pages.ts";
import { memoryFromStore } from "../../core/store/read/memory-ids.ts";
import type { FrontmatterMap } from "../../core/text/index.ts";
import { formatFrontmatter, parseFrontmatterText } from "../../core/vault.ts";
import { recordedSources, type ShownLinks, shownLinks } from "./reach-readable.ts";

/** The list every rule has, empty or not. */
const EVIDENCE_LIST = "evidenced_by";

/**
 * The fields of references, one or a list of them: one the caller may not
 * follow is left out, and the field with the last of them.
 */
const REFERENCES: ReadonlySet<string> = new Set([
  EVIDENCE_LIST,
  "aliases",
  "source",
  "supersedes",
  "merged_into",
  "session_ref",
  // The relations between pages (`core/graph/relation-vocab.ts`).
  "related",
  "extends",
  "depends_on",
  "refines",
  "contradicts",
  "superseded_by",
  "promised_to",
]);

/** The fields of text: a link the caller may not follow gives way to a fixed word. */
const TEXTS: ReadonlySet<string> = new Set([
  "topic",
  "principle",
  "raw",
  "retired_by",
  "user_rejected_reason",
]);

/** The sections of a rule page that list its evidence, one line each. */
const EVIDENCE_SECTIONS: ReadonlySet<string> = new Set([
  "Origin",
  "Recent applications",
  "Recent violations",
]);

/** What a rule states about its uses. */
const EVIDENCE_FIELDS = [
  "applied_count",
  "violated_count",
  "last_evidence_at",
  "confidence",
  "confidence_value",
] as const satisfies ReadonlyArray<keyof EvidenceFigures>;

/** What of a rule page follows from the uses of the rule, beside its trend. */
const USE_FIELDS = [...EVIDENCE_FIELDS, "status", "confirmed_at"] as const;

/** How the uses came lately: worked out from all of them, and by the dream pass alone. */
const TREND = "freshness_trend";

type Rule = BrainPreference | BrainRetired;

/** The records of one request as its caller may see them. */
export interface RecordAtReach {
  /** `fields` without what they say of a page the caller may not read. */
  readonly fields: <T extends object>(fields: T) => T;
  /** A text of a record, its links judged. */
  readonly text: (text: string) => string;
  /**
   * The rule with the figures of the uses the caller may see, those `log` holds
   * and those of the rules merged into it, and with the standing that follows
   * from them; the rule itself when no use of it is withheld.
   */
  readonly rule: <T extends Rule>(stored: T, log: ReadonlyArray<BrainLogEntry>) => T;
  /** The page of the rule `stored`, `shown` by {@link rule}; with nothing to hide it stays as it is. */
  readonly page: (text: string, stored: Rule, shown: Rule) => string;
}

/** The settings the confidence is worked out by; the defaults when they cannot be read. */
async function confidenceSettings(vault: string | null): Promise<BrainConfig> {
  const configPath = defaultConfigPath();
  const { openPolicy } = await import("../../core/brain/policy/index.ts");
  const policy = openPolicy({ vault, configPath });
  try {
    const { loadBrainConfig, DEFAULT_BRAIN_CONFIG } = await policy.settings();
    try {
      return loadBrainConfig(vault, configPath);
    } catch {
      return DEFAULT_BRAIN_CONFIG;
    }
  } finally {
    policy.close();
  }
}

/**
 * Bind the rule to one request below local reach. `links` judges the
 * references and links of its records, `refs` is the view the request judges
 * its log rows by, `vault` the root its records are read from and `served` the
 * vault it serves, if any.
 */
export async function recordAtReach(
  links: ShownLinks,
  refs: ArtifactRefView,
  vault: string,
  served: string | null,
): Promise<RecordAtReach> {
  const { rule } = await evidenceAtReach(refs, vault, served);
  const fields = fieldsAtReach(links);

  return {
    fields,
    text: links.text,
    rule,
    page: (text, stored, shown) => {
      const [meta, body] = parseFrontmatterText(text);
      const judged: Record<string, unknown> = { ...fields(meta) };
      const [was, is]: Array<Partial<Record<string, unknown>>> = [{ ...stored }, { ...shown }];
      for (const key of USE_FIELDS) {
        // An old page has the name without the underscore.
        for (const name of [`_${key}`, key]) {
          if (name in meta && is![key] !== was![key]) judged[name] = is![key] ?? "null";
        }
      }
      if (shown !== stored) delete judged[TREND];
      const evidence = withoutHiddenEvidence(refs, body);
      const keys = Object.keys(meta);
      const same =
        evidence === body &&
        Object.keys(judged).length === keys.length &&
        keys.every((key) => judged[key] === meta[key]);
      return same
        ? text
        : formatFrontmatter(judged as FrontmatterMap, evidence.replace(/\n$/u, ""));
    },
  };
}

/** The fields of a record without what they say of a page `links` withholds. */
function fieldsAtReach(links: ShownLinks): RecordAtReach["fields"] {
  const field = (key: string, value: unknown): unknown => {
    const name = key.replace(/^_/u, "");
    if (REFERENCES.has(name) && Array.isArray(value)) {
      const kept = value.filter((ref) => typeof ref !== "string" || links.ref(ref));
      if (kept.length === value.length) return value;
      // A list a record need not have goes when nothing is left of it.
      return kept.length === 0 && name !== EVIDENCE_LIST ? undefined : kept;
    }
    if (typeof value !== "string") return value;
    if (REFERENCES.has(name)) return links.ref(value) ? value : undefined;
    return TEXTS.has(name) ? links.text(value) : value;
  };
  return <T extends object>(from: T): T => {
    const judged = Object.entries(from).map(([key, value]) => [key, field(key, value)] as const);
    return Object.fromEntries(judged.filter(([, value]) => value !== undefined)) as T;
  };
}

/**
 * The log events that tell of a use, of the rule whose uses these became, and
 * of a pass that counted them.
 */
const USES: ReadonlySet<string> = new Set([
  BRAIN_LOG_EVENT_KIND.applyEvidence,
  BRAIN_LOG_EVENT_KIND.merge,
  BRAIN_LOG_EVENT_KIND.dream,
]);

/** The {@link USES} in the whole log of `vault`, read once, when they are first asked for. */
function wholeLogOf(vault: string | null): () => ReadonlyArray<BrainLogEntry> {
  let log: ReadonlyArray<BrainLogEntry> | undefined;
  return () => {
    if (log === undefined) {
      const days = logDayReader(vault, { eventTypes: USES });
      log = days.dates.flatMap((date) => days.day(date).entries);
    }
    return log;
  };
}

/**
 * The rules of a digest as the reader `refs` judges for may see them: their
 * figures, and what their fields say of other pages.
 */
export async function rulesAtReach(
  refs: ArtifactRefView,
  vault: string | null,
): Promise<RuleShown> {
  const { rule, wholeLog } = await evidenceAtReach(refs, vault, vault);
  const cache: FrontmatterCache = new Map();
  const { visible } = refs;
  // The page rule too: a file beside the page of a withheld skill is no page of its own.
  const readable = (rel: string): boolean =>
    visible(rel) && isPathReadableAtReach(vault, rel, TRANSPORT_REACH.remote, cache);
  const reach = { belowLocal: true, vaultless: vault === null };
  const links = shownLinks(recordedSources(laneVaultRoot(vault), readable, refs, reach));
  const fields = fieldsAtReach(links);
  return (stored) => fields(isUnused(stored) ? stored : rule(stored, wholeLog()));
}

/**
 * How far a confidence worked out anew for the uses a reader may see can be
 * from the one a pass would store: its moment is told by a value of four digits.
 */
const CONFIDENCE_ROUNDING = 2e-4;

/** What a pass reads the rules and their uses with, as far as it reads them. */
export type RuleReads = Partial<
  Pick<RulesDiagnosticReadsGroup, "parsePreference" | "storePreferenceRecords"> &
    Pick<RulesDreamScanGroup, "parsePreferenceMeta"> &
    Pick<
      RulesDreamPassGroup,
      "computeConfidence" | "readEvidenceDays" | "storePreferenceEntries" | "wouldRewritePreference"
    >
>;

/**
 * `policy` for a pass whose findings follow from how a rule was used (the
 * doctor, the hygiene scan, the preview of a dream): each rule has the figures
 * the reader `refs` judges for may see, and the log the uses. The references of
 * a rule stay whole, for a check that looks for a page that is missing. What is
 * stored of a rule with a withheld use counts that use, so a preview compares
 * what it would write with the rule as the reader sees it.
 */
export async function countedRuleReads<T extends RuleReads>(
  refs: ArtifactRefView,
  vault: string | null,
  policy: T,
): Promise<T> {
  const { rule, wholeLog } = await evidenceAtReach(refs, vault, vault);
  const narrowed = new Map<string, BrainPreference>();
  const counted = (stored: BrainPreference): BrainPreference => {
    if (isUnused(stored)) return stored;
    const shown = rule(stored, wholeLog());
    if (shown !== stored) narrowed.set(brainArtifactSlug(stored.id), shown);
    return shown;
  };
  const { parsePreference, parsePreferenceMeta, readEvidenceDays, storePreferenceRecords } = policy;
  const { computeConfidence, storePreferenceEntries, wouldRewritePreference } = policy;
  const reads: RuleReads = {
    ...(parsePreference && {
      parsePreference: (...args) => counted(parsePreference(...args)),
    }),
    ...(parsePreferenceMeta && {
      parsePreferenceMeta: (...args) => counted(parsePreferenceMeta(...args)),
    }),
    ...(readEvidenceDays && {
      readEvidenceDays: (...args) =>
        readEvidenceDays(...args).map((day) => ({
          ...day,
          entries: logEntriesAtReach(refs, day.entries),
        })),
    }),
    ...(storePreferenceRecords && {
      storePreferenceRecords: (...args) => {
        const read = storePreferenceRecords(...args);
        return { ...read, records: read.records.map((r) => ({ ...r, pref: counted(r.pref) })) };
      },
    }),
    ...(storePreferenceEntries && {
      storePreferenceEntries: (...args) =>
        new Map(
          [...storePreferenceEntries(...args)].map(([slug, entry]) => {
            const shown = narrowed.get(slug);
            if (shown === undefined) return [slug, entry];
            const { applied_count, violated_count } = shown;
            const counters = { ...entry.sharedCounters, applied_count, violated_count };
            const state = { ...entry.state, counters };
            return [slug, { ...entry, state, sharedCounters: counters }];
          }),
        ),
    }),
    ...(computeConfidence && {
      computeConfidence: (applied, violated, last, ...rest) => {
        const now = computeConfidence(applied, violated, last, ...rest);
        const same = [...narrowed.values()].find(
          (shown) =>
            shown.applied_count === applied &&
            shown.violated_count === violated &&
            shown.last_evidence_at === last &&
            shown.confidence === now.band &&
            Math.abs((shown.confidence_value ?? Infinity) - now.value) <= CONFIDENCE_ROUNDING,
        );
        return { ...now, value: same?.confidence_value ?? now.value };
      },
    }),
    ...(wouldRewritePreference && {
      wouldRewritePreference: (at, input, ...rest) => {
        const shown = narrowed.get(input.slug);
        return shown === undefined
          ? wouldRewritePreference(at, input, ...rest)
          : USE_FIELDS.some((key) => input[key] !== shown[key]);
      },
    }),
  };
  return { ...policy, ...reads };
}

/** Whether no use of a rule is in its figures. */
const isUnused = (rule: EvidenceFigures): boolean =>
  rule.applied_count + rule.violated_count === 0 && rule.last_evidence_at === null;

/** The figures of the rules under `vault`, their confidence worked out by the settings of `served`. */
async function evidenceAtReach(
  refs: ArtifactRefView,
  vault: string | null,
  served: string | null,
): Promise<
  Pick<RecordAtReach, "rule"> & { readonly wholeLog: () => ReadonlyArray<BrainLogEntry> }
> {
  const cfg = await confidenceSettings(served);
  const { evidenceShown } = await openRules().evidenceFigures();
  // The store counts the uses itself and leaves its `private` partition out.
  const liveCounts = memoryFromStore(vault);
  const usesOf = usesBySlug(refs);
  const wholeLog = wholeLogOf(served);
  let merged: UsesBySlug | undefined;
  const rowsOf = (id: string, log: ReadonlyArray<BrainLogEntry>): ReadonlyArray<EvidenceRow> => {
    const slug = brainArtifactSlug(id);
    merged ??= mergedUses(wholeLog(), usesOf(wholeLog()), liveCounts);
    return [...(usesOf(log).get(slug) ?? []), ...(merged.get(slug) ?? [])];
  };
  return {
    wholeLog,
    rule: (stored, log) => {
      if (isUnused(stored)) return stored;
      const rows = rowsOf(stored.id, log);
      const counted = evidenceShown(stored, rows, cfg, liveCounts);
      if (EVIDENCE_FIELDS.every((key) => counted[key] === stored[key])) return stored;
      const standing =
        stored.kind === "brain-retired" ? {} : standingShown(stored, counted, rows, cfg);
      const shown = { ...stored, ...counted, ...standing };
      Reflect.deleteProperty(shown, TREND);
      return shown;
    },
  };
}

/**
 * The state of a live rule and the moment it was confirmed, over the uses the
 * reader may see, by the rules of the dream pass. A rule that only a withheld
 * use confirmed stays confirmed, as one confirmed when it was made: the reader
 * is to follow it still.
 */
function standingShown(
  stored: BrainPreference,
  { applied_count: applied, violated_count: violated }: EvidenceFigures,
  rows: ReadonlyArray<EvidenceRow>,
  cfg: BrainConfig,
): Pick<BrainPreference, "status" | "confirmed_at"> {
  const { confirmed, quarantine } = BRAIN_PREFERENCE_STATUS;
  // The condition `planRefresh` of the dream pass sets a rule in quarantine by.
  const isDoubted = violated >= applied && applied > cfg.confidence.low_max_applied;
  const isSettled = stored.status === confirmed || stored.status === quarantine;
  const settledAs = isDoubted ? quarantine : confirmed;
  const status = isSettled ? settledAs : stored.status;

  const timeOf = (iso: string | null): number => Date.parse(iso ?? "");
  const uses = rows.filter((row) => row.result === BRAIN_APPLY_RESULT.applied);
  const confirmedBy = uses.filter((row) => timeOf(row.timestamp) === timeOf(stored.confirmed_at));
  if (!confirmedBy.some((row) => !row.shown) || confirmedBy.some((row) => row.shown)) {
    return { status, confirmed_at: stored.confirmed_at };
  }
  const first = uses
    .filter((row) => row.shown && timeOf(row.timestamp) <= timeOf(stored.unconfirmed_until))
    .toSorted((a, b) => timeOf(a.timestamp) - timeOf(b.timestamp))[0];
  return { status, confirmed_at: first?.timestamp ?? stored.created_at };
}

type UsesBySlug = ReadonlyMap<string, ReadonlyArray<EvidenceRow>>;

/** A merge of the log: the rule kept, the one dropped, and when. */
interface Merge {
  readonly at: number;
  readonly keep: string;
  readonly drop: string;
}

/**
 * For each rule the uses of the rules merged into it, also through a third one:
 * its figures count them, and the log has them under the slug they were made
 * for. A slug can be used again after its rule was merged. On page files a pass
 * counts every use of a slug for the rule it was last merged into
 * (`resolveMergeAlias` of the dream pass); a merge since then, and each one in
 * the store (`liveCounts`), handed over what the rule had by that moment.
 */
function mergedUses(
  log: ReadonlyArray<BrainLogEntry>,
  uses: UsesBySlug,
  liveCounts: boolean,
): UsesBySlug {
  const merges: Merge[] = [];
  let lastPass = -Infinity;
  for (const { eventType, timestamp, body } of log) {
    const at = Date.parse(timestamp);
    if (eventType === BRAIN_LOG_EVENT_KIND.dream && !liveCounts) lastPass = Math.max(lastPass, at);
    if (eventType !== BRAIN_LOG_EVENT_KIND.merge) continue;
    const { keep, drop } = body;
    if (typeof keep !== "string" || typeof drop !== "string") continue;
    merges.push({ at, keep: brainArtifactSlug(keep), drop: brainArtifactSlug(drop) });
  }
  const inOrder = merges.toSorted((a, b) => a.at - b.at);
  const merged = new Map<string, ReadonlyArray<EvidenceRow>>();
  const add = (slug: string, rows: ReadonlyArray<EvidenceRow>): void => {
    const had = merged.get(slug) ?? [];
    // A rule that gets back what it handed over has it among its uses already.
    const known = new Set([...(uses.get(slug) ?? []), ...had]);
    merged.set(slug, [...had, ...rows.filter((row) => !known.has(row))]);
  };

  const keptAs = new Map<string, string>();
  for (const { at, keep, drop } of inOrder) if (at <= lastPass) keptAs.set(drop, keep);
  for (const dropped of keptAs.keys()) {
    const passed = new Set([dropped]);
    let kept = keptAs.get(dropped);
    while (kept !== undefined && !passed.has(kept)) {
      passed.add(kept);
      add(kept, uses.get(dropped) ?? []);
      kept = keptAs.get(kept);
    }
  }
  for (const { at, keep, drop } of inOrder) {
    // The pass counted the uses of a slug merged by then for another rule.
    if (at <= lastPass || keptAs.has(drop)) continue;
    const own = (uses.get(drop) ?? []).filter((row) => Date.parse(row.timestamp) <= at);
    add(keep, [...own, ...(merged.get(drop) ?? [])]);
  }
  return merged;
}

/** The uses of each rule in a log, by its slug, sorted out once for each log. */
function usesBySlug(refs: ArtifactRefView): (log: ReadonlyArray<BrainLogEntry>) => UsesBySlug {
  const read = new WeakMap<ReadonlyArray<BrainLogEntry>, Map<string, EvidenceRow[]>>();
  return (log) => {
    let uses = read.get(log);
    if (uses !== undefined) return uses;
    uses = new Map();
    for (const entry of log) {
      if (entry.eventType !== BRAIN_LOG_EVENT_KIND.applyEvidence) continue;
      const { preference, result, outcome } = entry.body;
      // What the `private` partition holds is in no count a shared rule has.
      if (typeof preference !== "string" || entry.fromPrivatePartition === true) continue;
      const slug = brainArtifactSlug(preference);
      const row: EvidenceRow = {
        timestamp: entry.timestamp,
        result,
        outcome,
        shown: logEntryAtReach(refs, entry) !== null,
      };
      const rows = uses.get(slug);
      if (rows === undefined) uses.set(slug, [row]);
      else rows.push(row);
    }
    read.set(log, uses);
    return uses;
  };
}

/** A line of a list, by any mark a page of rules may have. */
const LIST_LINE_RE = /^ {0,3}[-*+][ \t]/u;

/** The body of a rule page without the evidence lines that name a withheld page. */
function withoutHiddenEvidence(refs: ArtifactRefView, body: string): string {
  const kept: string[] = [];
  let changed = false;
  for (const section of body.split(/^(?=## )/mu)) {
    const [heading = "", ...lines] = section.split("\n");
    const left = EVIDENCE_SECTIONS.has(heading.slice(3).trim())
      ? lines.filter((line) => !LIST_LINE_RE.test(line) || textShown(refs, line))
      : lines;
    if (left.length === lines.length) {
      kept.push(section);
      continue;
    }
    changed = true;
    // A section all of whose lines are withheld is one the page never had.
    if (left.some((line) => LIST_LINE_RE.test(line))) kept.push([heading, ...left].join("\n"));
  }
  return changed ? `${kept.join("").trimEnd()}\n` : body;
}
