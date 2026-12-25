/**
 * What a rule or a signal the caller may read says of pages the caller may
 * not: the references it keeps, the links in its texts and the uses its
 * counts are made of. Every reader below local reach that serves the fields
 * of a record takes them through here, and loads this module only there: at
 * local reach a record is served as it is stored.
 */

import { logDayReader } from "../../core/audit/log-days.ts";
import type { ArtifactRefView } from "../../core/brain/artifact-ref-view.ts";
import type { BrainLogEntry } from "../../core/brain/log.ts";
import { logEntryAtReach, textShown } from "../../core/brain/log-events-at-reach.ts";
import type { BrainConfig } from "../../core/brain/types.ts";
import { brainArtifactSlug } from "../../core/brain/wikilink.ts";
import { defaultConfigPath } from "../../core/config.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../core/paths/index.ts";
import {
  type EvidenceFigures,
  type EvidenceRow,
  openRules,
  type RuleShown,
} from "../../core/rules/index.ts";
import { memoryFromStore } from "../../core/store/read/memory-ids.ts";
import type { FrontmatterMap } from "../../core/text/index.ts";
import { formatFrontmatter, parseFrontmatterText } from "../../core/vault.ts";
import type { ShownLinks } from "./reach-readable.ts";

/** The list every rule has, empty or not. */
const EVIDENCE_LIST = "evidenced_by";

/** The fields that list references: one the caller may not follow is left out. */
const REFERENCE_LISTS: ReadonlySet<string> = new Set([EVIDENCE_LIST, "aliases", "source"]);

/** The fields that hold one reference: the field is left out with it. */
const REFERENCES: ReadonlySet<string> = new Set(["supersedes", "superseded_by", "session_ref"]);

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

/** The records of one request as its caller may see them. */
export interface RecordAtReach {
  /** `fields` without what they say of a page the caller may not read. */
  readonly fields: <T extends object>(fields: T) => T;
  /** A text of a record, its links judged. */
  readonly text: (text: string) => string;
  /** The figures of the rule `id` over the uses in `log` the caller may see. */
  readonly figures: (
    id: string,
    stored: EvidenceFigures,
    log: ReadonlyArray<BrainLogEntry>,
  ) => EvidenceFigures;
  /** The page of a rule, `stored` its figures; a page with nothing to hide stays as it is. */
  readonly page: (text: string, stored: EvidenceFigures, shown: EvidenceFigures) => string;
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
  const { figures } = await evidenceAtReach(refs, vault, served);

  const field = (key: string, value: unknown): unknown => {
    const name = key.replace(/^_/u, "");
    if (REFERENCE_LISTS.has(name) && Array.isArray(value)) {
      const kept = value.filter((ref) => typeof ref !== "string" || links.ref(ref));
      if (kept.length === value.length) return value;
      // A list a record need not have goes when nothing is left of it.
      return kept.length === 0 && name !== EVIDENCE_LIST ? undefined : kept;
    }
    if (typeof value !== "string") return value;
    if (REFERENCES.has(name) || REFERENCE_LISTS.has(name)) {
      return links.ref(value) ? value : undefined;
    }
    return TEXTS.has(name) ? links.text(value) : value;
  };
  const fields = <T extends object>(from: T): T => {
    const judged = Object.entries(from).map(([key, value]) => [key, field(key, value)] as const);
    return Object.fromEntries(judged.filter(([, value]) => value !== undefined)) as T;
  };

  return {
    fields,
    text: links.text,
    figures,
    page: (text, stored, shown) => {
      const [meta, body] = parseFrontmatterText(text);
      const judged: Record<string, unknown> = { ...fields(meta) };
      for (const [key, value] of Object.entries(shown)) {
        if (value !== stored[key as keyof EvidenceFigures]) judged[`_${key}`] = value ?? "null";
      }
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

/** The log events that tell of a use. */
const USES: ReadonlySet<string> = new Set([BRAIN_LOG_EVENT_KIND.applyEvidence]);

/**
 * The rules of a digest with the figures the reader `refs` judges for may see.
 * The uses are read from the whole log, once, when the first rule that was ever
 * used is asked.
 */
export async function rulesAtReach(
  refs: ArtifactRefView,
  vault: string | null,
): Promise<RuleShown> {
  const { figures } = await evidenceAtReach(refs, vault, vault);
  let log: ReadonlyArray<BrainLogEntry> | undefined;
  const wholeLog = (): ReadonlyArray<BrainLogEntry> => {
    const days = logDayReader(vault, { eventTypes: USES });
    return days.dates.flatMap((date) => days.day(date).entries);
  };
  return (rule) =>
    rule.applied_count + rule.violated_count === 0
      ? rule
      : { ...rule, ...figures(rule.id, rule, (log ??= wholeLog())) };
}

/** The figures of the rules under `vault`, their confidence worked out by the settings of `served`. */
async function evidenceAtReach(
  refs: ArtifactRefView,
  vault: string | null,
  served: string | null,
): Promise<Pick<RecordAtReach, "figures">> {
  const cfg = await confidenceSettings(served);
  const { evidenceShown } = await openRules().evidenceFigures();
  // The store counts the uses itself and leaves its `private` partition out.
  const liveCounts = memoryFromStore(vault);
  const usesOf = usesBySlug(refs);
  return {
    figures: (id, stored, log) =>
      evidenceShown(stored, usesOf(log).get(brainArtifactSlug(id)) ?? [], cfg, liveCounts),
  };
}

/** The uses of each rule in a log, by its slug, sorted out once for each log. */
function usesBySlug(
  refs: ArtifactRefView,
): (log: ReadonlyArray<BrainLogEntry>) => ReadonlyMap<string, ReadonlyArray<EvidenceRow>> {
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

/** The body of a rule page without the evidence lines that name a withheld page. */
function withoutHiddenEvidence(refs: ArtifactRefView, body: string): string {
  const kept: string[] = [];
  let changed = false;
  for (const section of body.split(/^(?=## )/mu)) {
    const [heading = "", ...lines] = section.split("\n");
    const left = EVIDENCE_SECTIONS.has(heading.slice(3).trim())
      ? lines.filter((line) => !line.startsWith("- ") || textShown(refs, line))
      : lines;
    if (left.length === lines.length) {
      kept.push(section);
      continue;
    }
    changed = true;
    // A section all of whose lines are withheld is one the page never had.
    if (left.some((line) => line.startsWith("- "))) kept.push([heading, ...left].join("\n"));
  }
  return changed ? `${kept.join("").trimEnd()}\n` : body;
}
