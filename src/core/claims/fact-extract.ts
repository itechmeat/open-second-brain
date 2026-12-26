/**
 * Structural fact extraction (Memory Integrity Suite, t_d0782ab2;
 * made language-agnostic in t_80cbefa1).
 *
 * Captures structured facts from USER turns in real time, without an
 * LLM call. The families are deliberately limited to signals that can
 * be recognised WITHOUT knowing any human language: a URL, an e-mail
 * address, and a quantity bound to a language-neutral symbol (currency
 * symbol, ISO-4217 code, or percent). Prose-framed families that used
 * to depend on English trigger phrases ("my name is", "I prefer",
 * "yes, the X is ...") were removed: we cannot enumerate the world's
 * languages, so a per-language phrase list is a defect, not a feature
 * (see PR #84, which applied the same rule to search and classification).
 *
 * The HANDOFF carve-out is applied at its conservative core: callers
 * only feed user-authored text (role === "user"); bare assistant
 * output is never auto-extracted. The capture boundary runs FIRST -
 * suppressed or ignored input never reaches these patterns.
 *
 * Precision beats recall: fenced/inline code is stripped, quoted lines
 * (`> ...`) are dropped, and a quantity needs an explicit unit symbol
 * so arbitrary numbers never match. A missed fact costs nothing (the
 * dream pass has other sources); a hallucinated fact pollutes memory.
 */

import type { RulePolicyPort } from "../brain/policy/index.ts";
import { createHash } from "node:crypto";
import {
  isoDateAt,
  isoSecondAt,
  requireDeviceIdReader,
  type DeviceIdReader,
  type PlatformDirsEnv,
  requirePolicyOperations,
  REVIEW_LANE,
} from "../paths/index.ts";

import { appendLogEvent } from "../brain/log.ts";
import { BRAIN_LOG_EVENT_KIND } from "../paths/index.ts";
import { BRAIN_SIGNAL_SOURCE_TYPE } from "../brain/types.ts";
import {
  PRIVATE_REGION_PLACEHOLDER,
  REDACTION_PLACEHOLDER,
  sanitiseTextField,
  stripPrivateRegions,
} from "../redactor.ts";
import { brainDirsForWrite } from "../brain/paths.ts";
import type { DedupIndexEntry } from "../brain/dedup-hash.ts";
import { buildEntityIndex, mayNameEntity } from "./entities/index-builder.ts";
import {
  MIN_ANCHOR_FORM_LENGTH,
  entityMatchForms,
  matchFormVariants,
  matchVariantsOccurIn,
  normalizeEntityName,
  sanitizeEntityLabel,
  validateEntityLabel,
} from "./entities/canonical.ts";
import { resolveEntityLexicon } from "./entities/lexicon.ts";
import { ENTITY_STATUS_SCOPE, entityStatusInScope } from "./entities/status-scope.ts";

export type FactFamily = "url" | "email" | "quantity";

export interface ExtractedFact {
  readonly family: FactFamily;
  /** Whitespace-collapsed matched span, length-capped. */
  readonly text: string;
  /** 1-based line number in the (sanitised) input, its private regions cut. */
  readonly line: number;
}

const MAX_FACT_CHARS = 200;

/** Milliseconds in one day - the ambient TTL granularity (`ambient_ttl_days`). */
const DAY_MS = 24 * 60 * 60 * 1000;

// Defence-in-depth cap: extractFacts runs on raw user turns, so a single
// pathologically long line is never scanned in full. A real fact lives well
// within this bound; anything longer is sliced before matching so the capture
// hot path can never be turned into a CPU sink by crafted input.
const MAX_LINE_SCAN_CHARS = 4000;

// ----- Quantity structuring (t_220c313e; language-agnostic in t_80cbefa1) ----

// A number tied to a language-neutral unit: a leading currency glyph, or a
// trailing percent sign or ISO-4217-style 3-letter code. The English action
// verbs and grammar stop-word list that used to frame this were removed.
//
// The trailing-unit branch is anchored with `(?<![\d.])` so a match can only
// begin at the start of a number, never mid-run. Without it, a long digit run
// lets the engine retry the greedy `\d+` at every interior offset (each retry
// backtracks the whole run before failing the unit assertion), which is
// quadratic on untrusted input - extractFacts runs on raw user turns.
const QUANTITY_SPAN_RE = /([$€£¥])\d+(?:\.\d+)?|(?<![\d.])\d+(?:\.\d+)?\s?(%|[A-Z]{3}\b)/gu;

// Currency glyph -> canonical ISO-4217 code. These are standardised symbols,
// not natural-language words, so the map is language-neutral.
const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = Object.freeze({
  $: "usd",
  "€": "eur",
  "£": "gbp",
  "¥": "jpy",
});

// Family patterns. Each regex is line-scoped (callers split lines) and
// recognises a language-neutral structural signal only - no human-language
// trigger words. Quantity must carry an explicit unit symbol (currency
// glyph, ISO-4217 code, or percent) so arbitrary numbers never match.
const FAMILY_PATTERNS: ReadonlyArray<readonly [FactFamily, RegExp]> = Object.freeze([
  ["url", /\bhttps?:\/\/[^\s)>\]]+/giu],
  ["email", /\b[\w.+-]+@[\w.-]+\.\w{2,}\b/giu],
  ["quantity", QUANTITY_SPAN_RE],
] as const);

export interface ParsedQuantityFact {
  readonly value: number;
  /** Canonical unit token (`usd`, `eur`, `percent`, lowercased ISO code). */
  readonly unit: string;
}

/**
 * Structure a quantity span into (value, unit). A leading currency glyph
 * maps to its ISO code; a trailing `%` normalizes to `percent`; a trailing
 * 3-letter code lowercases to the unit. Returns null when the text carries
 * no unit-bound number - the caller treats that as "not a quantity".
 */
export function parseQuantityFact(text: string): ParsedQuantityFact | null {
  if (!text || text.trim() === "") return null;
  const re = new RegExp(QUANTITY_SPAN_RE.source, "u");
  const m = re.exec(text);
  if (m === null) return null;
  const value = Number(m[0].replace(/[^\d.]/g, ""));
  if (!Number.isFinite(value)) return null;
  let unit: string;
  if (m[1] !== undefined) {
    unit = CURRENCY_SYMBOLS[m[1]] ?? m[1];
  } else if (m[2] === "%") {
    unit = "percent";
  } else {
    unit = m[2]!.toLowerCase();
  }
  return Object.freeze({ value, unit });
}

/** Strip fenced code blocks, inline code, and quoted lines. */
function sanitise(text: string): string {
  const noFences = text.replace(/```[\s\S]*?```/g, "");
  const noInline = noFences.replace(/`[^`\n]*`/g, "");
  return noInline
    .split(/\r?\n/)
    .map((line) => (line.trimStart().startsWith(">") ? "" : line))
    .join("\n");
}

function collapse(span: string): string {
  return span.replace(/\s+/g, " ").trim().slice(0, MAX_FACT_CHARS);
}

/**
 * Extract every fact the {@link FAMILY_PATTERNS} families recognise -
 * url, email, quantity - in (line, family table) order. Deterministic:
 * same input, same output.
 */
export function extractFacts(text: string): ExtractedFact[] {
  if (!text || text.trim().length === 0) return [];
  // A fact goes into an open signal, so a private region gives none.
  const lines = sanitise(stripPrivateRegions(text)).split(/\r?\n/);
  const out: ExtractedFact[] = [];
  const seenSpans = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    if (raw.trim().length === 0) continue;
    const line = raw.length > MAX_LINE_SCAN_CHARS ? raw.slice(0, MAX_LINE_SCAN_CHARS) : raw;
    // URLs are matched first (family-table order); their character ranges are
    // recorded so the email and quantity passes never re-read inside a URL -
    // a `user:pass@host` userinfo is not an e-mail, and a `?n=50USD` query is
    // not a measured quantity.
    const urlRanges: Array<readonly [number, number]> = [];
    for (const [family, pattern] of FAMILY_PATTERNS) {
      pattern.lastIndex = 0;
      for (const m of line.matchAll(pattern)) {
        const start = m.index ?? 0;
        const end = start + m[0]!.length;
        if (family !== "url" && urlRanges.some(([s, e]) => start < e && end > s)) continue;
        // What is left of a login link names no page; the span may be cut before it.
        // Nor does a link with a private part: what stands behind it may be its key.
        if (
          family === "url" &&
          [REDACTION_PLACEHOLDER, PRIVATE_REGION_PLACEHOLDER].some((mark) => m[0]!.includes(mark))
        ) {
          urlRanges.push([start, end] as const);
          continue;
        }
        const span = collapse(m[0]!);
        if (span.length === 0) continue;
        // NUL separator cannot collide with sanitised span text; written
        // as an escape so the file stays text-diffable.
        const spanKey = `${family}\u0000${span.toLowerCase()}`;
        if (seenSpans.has(spanKey)) continue;
        seenSpans.add(spanKey);
        if (family === "url") urlRanges.push([start, end] as const);
        out.push(Object.freeze({ family, text: span, line: i + 1 }));
      }
    }
  }
  return out;
}

/**
 * Stable dedup hash over (family, case/whitespace-normalised text).
 * Same shape as the pre-compact extraction hash so re-imports and
 * repeated prompts dedup identically.
 */
export function factDedupHash(fact: Pick<ExtractedFact, "family" | "text">): string {
  const normalised = fact.text.replace(/\s+/g, " ").trim().toLowerCase();
  return createHash("sha256").update(`${fact.family}\n${normalised}`).digest("hex").slice(0, 16);
}

// ----- Routing ---------------------------------------------------------------

/** The fields of the signal one routed fact is written as (`WriteSignalInput`). */
export interface RoutedFactSignal {
  readonly topic: string;
  readonly signal: "positive";
  readonly agent: string;
  readonly principle: string;
  readonly created_at: string;
  readonly date: string;
  readonly slug: string;
  readonly source: ReadonlyArray<string>;
  readonly source_type: typeof BRAIN_SIGNAL_SOURCE_TYPE.extracted;
  readonly dedup_hash: string;
  readonly session_ref: string;
  readonly expiration_date?: string;
  readonly raw?: string;
}

/**
 * The rule lifecycle's operations the router runs a fact through: the
 * durability gate (`classifyDurability`, and `resolveDurabilityDenylist`
 * for the operator denylist of the default configuration) and the signal
 * writer (`writeSignal`). The rule lifecycle is a later module, so the
 * caller supplies them (`FACT_ROUTE_HOST` of `signal.ts`); each is called
 * where the router called it before.
 */
export interface FactRouteHost {
  readonly classifyDurability: (
    text: string,
    opts: { readonly denylist: ReadonlyArray<RegExp> },
  ) => { readonly durable: boolean; readonly reason: string | null };
  readonly resolveDurabilityDenylist: (platformDirsEnv: PlatformDirsEnv) => ReadonlyArray<RegExp>;
  readonly writeSignal: (
    vault: string,
    input: RoutedFactSignal,
    options: {
      readonly targetDir?: string;
      readonly platformDirsEnv: PlatformDirsEnv;
      readonly readDeviceId: DeviceIdReader;
      readonly policy: RulePolicyPort;
      readonly warn?: ((path: string, field: string, message: string) => void) | undefined;
    },
  ) => { readonly id: string; readonly path: string };
}

export interface RouteFactsInput {
  /** The policy operations the signal writer reads from its caller. */
  readonly policy: RulePolicyPort;
  readonly facts: ReadonlyArray<ExtractedFact>;
  /** The durability gate and the signal writer (required; see {@link FactRouteHost}). */
  readonly host: FactRouteHost;
  readonly agent: string;
  /** Platform directories of the host, for the durability denylist read. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** Reads this machine's device id, forwarded to the signal writer. */
  readonly readDeviceId: DeviceIdReader;
  /** The warning sink of the caller for the permissions document read. */
  readonly warn?: ((path: string, field: string, message: string) => void) | undefined;
  readonly now: Date;
  /** `<path-or-session>#<turn-id>` provenance pointer. */
  readonly sessionRef: string;
  /** Shared dedup index (the caller owns it across turns/files). */
  readonly dedup: Map<string, DedupIndexEntry>;
  readonly dryRun?: boolean;
  /**
   * Pre-compiled operator durability denylist (A2). When omitted the router
   * resolves `durability.denylist` from the plugin config on the first
   * non-dry write; tests inject a compiled list directly so the wiring is
   * exercised without touching the default config path.
   */
  readonly durabilityDenylist?: ReadonlyArray<RegExp>;
  /**
   * Write-approval toggle (A3). When omitted the router resolves
   * `write_approval.enabled` from the plugin config on a non-dry write;
   * tests inject the boolean directly. Enabled -> the durable signal is
   * STAGED into `Brain/pending/`; disabled -> it lands in `Brain/inbox/`
   * exactly as before (byte-for-byte).
   */
  readonly writeApprovalEnabled?: boolean;
  /**
   * Config file and environment the write-approval toggle resolves
   * against when `writeApprovalEnabled` is not injected. Required: this
   * module resolves no config location and reads no process state.
   */
  readonly configPath: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * Ambient extraction consent (Task 11): `guardrails.ambient_writeback`
   * of the vault, which the caller reads through the settings group of the
   * policy module (`loadGuardrailsConfigSafe`). Required. An explicit
   * `false` withholds the WHOLE capture before any gate runs: no signal
   * is written, no dedup entry is consumed, and one counted, logged
   * `ambient-withheld` event records the withholding (real runs only).
   * `true` keeps the lane running.
   */
  readonly ambientWriteback: boolean;
  /**
   * Ambient signal TTL in days (Task 11): `guardrails.ambient_ttl_days`
   * of the vault, read by the caller with the consent above. Required.
   * `N > 0` stamps
   * `expiration_date = created + N` on every ambient-extracted signal
   * through the validated `writeSignal` chokepoint, so `filterExpired`
   * drops it at read; `0` (the default) stamps nothing, byte-identical.
   */
  readonly ambientTtlDays: number;
  /**
   * Told of each fact whose signal write was refused (a busy lock, a store
   * failure), for a caller that counts such skips (the session capture
   * hook). The fact is not counted as created either way, and the capture
   * goes on with the next one.
   */
  readonly onWriteRefused?: (error: unknown) => void;
  /**
   * Told of each line about a skipped fact that the log refused, by a
   * caller that captures the event again. Absent, a store counts the lost
   * line and nobody else is told.
   */
  readonly onLogRefused?: (error: unknown) => void;
  /** Asked before each fact: `true` leaves it and the rest to a later call of the caller. */
  readonly stopped?: () => boolean;
  /**
   * Link-derived entity ids the CALLER resolved from this capture's
   * source page, in the page's first-occurrence (body) order
   * (note-change truth maintenance, F4). The kernel unions them into
   * every signal this capture writes: link-derived ids first - the
   * first body-order link leads the persisted `entities:` line, so it
   * is the primary anchor when both mechanisms match the same fact -
   * followed by the text-derived ids that are not already present.
   *
   * The resolution and its withholding are the CALLER's job, done
   * server-side before this call: a page-sourced caller maps the page's
   * outbound wikilinks through the page-link resolver, which drops
   * withheld entity pages before any id is produced. This kernel takes
   * the ids as given - it reads no pages, resolves no links and never
   * widens the list on its own. A session-sourced capture passes
   * nothing (or an empty list), which is byte-identical to before this
   * parameter existed; a dry run forecasts unchanged either way.
   */
  readonly linkDerivedEntityIds?: ReadonlyArray<string>;
}

export interface RouteFactsResult {
  readonly created: number;
  /**
   * Facts a dry run would have written. Zero on a real run, so `created: 0`
   * plus `withheld: n` is a rehearsal and `created: 0` plus `withheld: 0` is
   * a pass that genuinely found nothing durable to write.
   */
  readonly withheld: number;
  readonly deduped: number;
  /**
   * Facts the durability gate (A2) rejected as transient operational
   * content before the write. Each rejection is also a logged
   * `durability-skip` event - this count is the additive result-shape
   * surface, never a silent drop.
   */
  readonly durabilityRejected: number;
  /**
   * Facts withheld by ambient consent (Task 11) - the whole capture when
   * `guardrails.ambient_writeback: false` is in force, before any gate
   * ran. Each suppressed capture also logs one `ambient-withheld` event
   * carrying the same count (real runs only), so a withheld lane is
   * counted, never silent. Always zero when consent is on.
   */
  readonly ambientWithheld: number;
}

/** Max length of the redacted fact text carried onto a `durability-skip` log. */
const DURABILITY_LOG_TEXT_MAX_LEN = 200;

/**
 * A registry entity reduced to its clean, matchable label forms, each
 * expanded once into its separator-variant match forms (note-change truth
 * maintenance, F3) and the expansion Set-deduped. Precomputed HERE - once
 * per capture, not once per fact - so the per-fact kernel never re-derives
 * a variant.
 */
export interface AnchorableEntity {
  readonly id: string;
  readonly forms: ReadonlyArray<string>;
}

/**
 * Reduce the active registry to anchorable entities: sanitise each label
 * (name + aliases) through the quality gate before normalisation and keep
 * only the valid forms. The store-learned lexicon is resolved beside the
 * structural gate (recall-quality A2), so a stored junk form the lexicon
 * refuses is dropped here exactly as the creation gate refuses it; a null
 * handle (no fresh artifact) keeps every verdict byte-identical to the
 * pre-lexicon behavior. When the stored NAME fails the gate the skip is
 * logged (via a dedicated event kind) and contained - a logging failure
 * never aborts the enclosing capture, and `doctor` surfaces the same node
 * as a prune candidate. The entity is still anchored on its remaining
 * VALID forms (aliases that pass the gate): a node with at least one valid
 * form is never silently excluded, matching the atomic-facts anchoring path.
 */
export function buildAnchorables(
  vault: string,
  index: ReturnType<typeof buildEntityIndex>,
  agent: string,
  now: Date,
  onLogRefused?: (error: unknown) => void,
): AnchorableEntity[] {
  const lexicon = resolveEntityLexicon(vault);
  const out: AnchorableEntity[] = [];
  for (const entity of index.entities) {
    if (!entityStatusInScope(entity.status, ENTITY_STATUS_SCOPE.canonical)) continue;
    const nameVerdict = validateEntityLabel(sanitizeEntityLabel(entity.name), { lexicon });
    if (!nameVerdict.valid) {
      try {
        appendLogEvent(
          vault,
          {
            timestamp: isoSecondDate(now),
            eventType: BRAIN_LOG_EVENT_KIND.entityAnchorSkip,
            body: { entity: entity.id, name: entity.name, reason: nameVerdict.reason!, agent },
          },
          { failOpen: onLogRefused === undefined },
        );
      } catch (err) {
        // A skip that cannot be logged must still not break capture.
        onLogRefused?.(err);
      }
      // Fall through: entityMatchForms drops the junk name form itself, so a
      // valid alias still yields an anchorable form.
    }
    // Match-variant expansion (F3) happens ONCE here, per capture: the
    // gate-filtered normalized forms fold to their canonical-join match
    // variants (at most the full form plus a folder-prefixed tail).
    // MIN_ANCHOR_FORM_LENGTH still gates the ORIGINAL forms - an
    // expansion never rescues a short one.
    const forms = [
      ...new Set(
        entityMatchForms([entity.name, ...entity.aliases], { lexicon })
          .filter((f) => f.length >= MIN_ANCHOR_FORM_LENGTH)
          .flatMap((f) => matchFormVariants(f)),
      ),
    ];
    if (forms.length === 0) continue;
    out.push({ id: entity.id, forms });
  }
  return out;
}

/**
 * Resolve canonical-entity anchors for a fact: every anchorable registry
 * entity whose match forms occur in the fact text. The canonicalization
 * kernel is the comparison boundary, so facts and the registry compare
 * like with like - and since F3 (note-change truth maintenance) both
 * sides fold: the haystack folds through {@link matchFormVariants} once
 * per fact, each entity's precomputed variants are compared through the
 * shared leading-edge rule ({@link matchVariantsOccurIn}), so a spaced
 * text anchors a hyphenated or folder-prefixed form while the fold never
 * plants a mid-word hit nothing anchored before.
 */
function entityAnchors(anchorables: ReadonlyArray<AnchorableEntity>, factText: string): string[] {
  if (anchorables.length === 0) return [];
  const haystackVariants = matchFormVariants(normalizeEntityName(factText));
  const ids: string[] = [];
  for (const entity of anchorables) {
    if (matchVariantsOccurIn(entity.forms, haystackVariants)) ids.push(entity.id);
  }
  return ids;
}

/**
 * The persisted anchor union for one capture: the caller's link-derived
 * ids first, in the body order they arrived (the first body-order link
 * is the primary when both mechanisms match the same fact), then the
 * text-derived anchors the kernel found, deduped across the two
 * mechanisms. Absent or empty link ids answer the text anchors verbatim,
 * so a session-sourced capture is byte-identical to before the parameter
 * existed.
 */
function unionAnchors(
  linkDerived: ReadonlyArray<string> | undefined,
  textAnchors: ReadonlyArray<string>,
): ReadonlyArray<string> {
  if (linkDerived === undefined || linkDerived.length === 0) return textAnchors;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of [...linkDerived, ...textAnchors]) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** The policy members the lane read and the signal writer read of a routed fact. */
const FACT_ROUTE_POLICY_MEMBERS = Object.freeze([
  "loadPermissionsDocumentFor",
  "resolveWriteApprovalLane",
  "appendDecisionLedger",
] as const satisfies ReadonlyArray<keyof RulePolicyPort>);

/**
 * Write extracted facts as `source_type: extracted` signals. Facts
 * that name a registered canonical entity (or alias) carry the
 * canonical id in the signal body - the anchor the entity task's
 * value proposition is about. Runs ONLY on text that already passed
 * the capture boundary; both seams pin that order with tests.
 */
export function routeExtractedFacts(
  vault: string,
  input: RouteFactsInput,
  configPath: string,
): RouteFactsResult {
  if (
    typeof input.host?.classifyDurability !== "function" ||
    typeof input.host.resolveDurabilityDenylist !== "function" ||
    typeof input.host.writeSignal !== "function"
  ) {
    throw new TypeError(
      "routeExtractedFacts requires the durability gate and the signal writer from the caller",
    );
  }
  requireDeviceIdReader(input.readDeviceId, "routeExtractedFacts");
  if (input.facts.length === 0) {
    requirePolicyOperations(input.policy, FACT_ROUTE_POLICY_MEMBERS, "routeExtractedFacts");
    return { created: 0, withheld: 0, deduped: 0, durabilityRejected: 0, ambientWithheld: 0 };
  }
  // The write-approval toggle below is resolved from the caller's config
  // path and environment and its resolution failure is tolerated, so a
  // missing host input is refused here, before any write, instead of
  // being read as "approval off".
  if (input.writeApprovalEnabled === undefined && !input.dryRun) {
    if (typeof input.configPath !== "string" || input.configPath === "") {
      throw new TypeError("routeExtractedFacts requires a config path from the caller");
    }
    if (typeof input.env !== "object" || input.env === null) {
      throw new TypeError("routeExtractedFacts requires an environment from the caller");
    }
  }
  let created = 0;
  let withheld = 0;
  let deduped = 0;
  let durabilityRejected = 0;

  // Ambient consent and TTL (Task 11), read once per capture by the caller
  // from the vault guardrails config. Unlike the A2/A3 seams below, they
  // bind dry runs too, deliberately: consent changes what a dry run may
  // forecast, so a dry run against a consent-off vault must forecast nothing
  // rather than promise writes the operator withheld. An ABSENT config falls
  // open to today's behaviour (lane on, no stamp) inside the caller's safe
  // loader; a PRESENT-but-unreadable one raises the named BrainConfigError
  // there - an unreadable file is where
  // an explicit `ambient_writeback: false` would most likely live, and
  // answering with the default would silently open the lane the operator
  // closed.
  if (typeof input.ambientWriteback !== "boolean") {
    throw new TypeError("routeExtractedFacts requires ambientWriteback from the caller");
  }
  if (typeof input.ambientTtlDays !== "number" || !Number.isFinite(input.ambientTtlDays)) {
    throw new TypeError("routeExtractedFacts requires ambientTtlDays from the caller");
  }
  // Asked before any write: the lane read below falls back to "off" and a refused signal
  // write is only counted, which a missing operation must never look like.
  requirePolicyOperations(input.policy, FACT_ROUTE_POLICY_MEMBERS, "routeExtractedFacts");
  const ambientWriteback = input.ambientWriteback;
  const ambientTtlDays = input.ambientTtlDays;

  // Consent boundary: an explicit `ambient_writeback: false` withholds the
  // whole capture BEFORE any gate or dedup consumption - no signal is
  // written and the dedup index is left untouched, so a later consent-on
  // capture writes the facts instead of silently skipping them as seen.
  // One counted, logged event per capture (never per fact), carrying the
  // count only: withheld content must not be captured even redacted.
  if (!ambientWriteback) {
    const count = input.facts.length;
    if (!input.dryRun) {
      try {
        appendLogEvent(
          vault,
          {
            timestamp: isoSecondDate(input.now),
            eventType: BRAIN_LOG_EVENT_KIND.ambientWithheld,
            agent: input.agent,
            body: { count: String(count), session_ref: input.sessionRef, agent: input.agent },
          },
          { failOpen: input.onLogRefused === undefined },
        );
      } catch (err) {
        input.onLogRefused?.(err);
        // A withheld capture that cannot be logged must still stay withheld.
      }
    }
    return { created: 0, withheld: 0, deduped: 0, durabilityRejected: 0, ambientWithheld: count };
  }

  // A dry run never touches `input.dedup`, so a fact repeated within one
  // rehearsal has to be recognised here to be forecast once.
  const withheldHashes = new Set<string>();
  let entityIndex: ReturnType<typeof buildEntityIndex>;
  try {
    entityIndex = buildEntityIndex(vault);
  } catch {
    entityIndex = { entities: [], byKey: new Map(), byAlias: new Map(), conflicts: [] };
  }
  // Precompute anchorable entities once (a dry run writes nothing, so it
  // neither anchors nor logs skips). Junk-label nodes are skipped-with-log here.
  const anchorables = input.dryRun
    ? []
    : buildAnchorables(vault, entityIndex, input.agent, input.now, input.onLogRefused);

  // Resolve the operator durability denylist once (an injected list wins so
  // tests exercise the wiring without the default config path). Tolerant: a
  // bad config never crashes capture, and the built-in structural detectors
  // remain the primary gate.
  let durabilityDenylist: ReadonlyArray<RegExp> = input.durabilityDenylist ?? [];
  if (input.durabilityDenylist === undefined && !input.dryRun) {
    try {
      durabilityDenylist = input.host.resolveDurabilityDenylist(input.platformDirsEnv);
    } catch {
      durabilityDenylist = [];
    }
  }

  // Staging decision (A3), resolved once AFTER the durability gate would run:
  // an injected toggle wins (tests); otherwise the config decides. A durable
  // signal is staged into Brain/pending/ when enabled, or written to
  // Brain/inbox/ (targetDir undefined = byte-for-byte legacy path) when not.
  let writeApprovalEnabled = input.writeApprovalEnabled ?? false;
  if (input.writeApprovalEnabled === undefined && !input.dryRun) {
    try {
      writeApprovalEnabled = input.policy.resolveWriteApprovalLane(
        REVIEW_LANE.signals,
        input.configPath,
        input.env,
      );
    } catch {
      writeApprovalEnabled = false;
    }
  }
  const targetDir = writeApprovalEnabled ? brainDirsForWrite(vault).pending : undefined;

  for (const fact of input.facts) {
    if (input.stopped?.() === true) break;
    const hash = factDedupHash(fact);
    // Chain order: dedup -> durability -> staging -> write. A deduped item
    // never reaches the durability gate.
    if (input.dedup.has(hash)) {
      deduped++;
      continue;
    }
    // Durability gate (A2): reject transient operational content before the
    // write. A rejected fact is a counted, logged skip - never a silent drop.
    const verdict = input.host.classifyDurability(fact.text, { denylist: durabilityDenylist });
    if (!verdict.durable) {
      durabilityRejected++;
      if (!input.dryRun) {
        try {
          appendLogEvent(
            vault,
            {
              timestamp: isoSecondDate(input.now),
              eventType: BRAIN_LOG_EVENT_KIND.durabilitySkip,
              agent: input.agent,
              body: {
                family: fact.family,
                reason: verdict.reason!,
                // Secret-redacted for the LOG surface only (matching the
                // attribute-write audit); the fact is skipped, not written.
                text: sanitiseTextField(fact.text, {
                  maxLen: DURABILITY_LOG_TEXT_MAX_LEN,
                  singleLine: true,
                }),
                hash,
                agent: input.agent,
              },
            },
            { failOpen: input.onLogRefused === undefined },
          );
        } catch (err) {
          input.onLogRefused?.(err);
          // A skip that cannot be logged must still not break capture.
        }
      }
      continue;
    }
    if (input.dryRun) {
      if (withheldHashes.has(hash)) {
        deduped++;
        continue;
      }
      withheldHashes.add(hash);
      withheld++;
      continue;
    }
    // The signal is open, so the name of a private entity stays off it.
    const anchors = unionAnchors(
      input.linkDerivedEntityIds,
      entityAnchors(anchorables, fact.text),
    ).filter((id) => {
      const entity = entityIndex.entities.find((each) => each.id === id);
      return entity === undefined || mayNameEntity(vault, null, entity);
    });
    const topic = `fact-${fact.family}`;
    try {
      const result = input.host.writeSignal(
        vault,
        {
          topic,
          signal: "positive",
          agent: input.agent,
          principle: fact.text,
          created_at: isoSecondDate(input.now),
          date: isoDateDate(input.now),
          slug: topic,
          source: [`[[${input.sessionRef}]]`],
          source_type: BRAIN_SIGNAL_SOURCE_TYPE.extracted,
          dedup_hash: hash,
          session_ref: input.sessionRef,
          // Ambient TTL (Task 11): `created + N` through the validated
          // writeSignal chokepoint, so the read side's `filterExpired`
          // drops the signal once the window lapses. `0` stamps nothing
          // and keeps the write byte-identical.
          ...(ambientTtlDays > 0
            ? {
                expiration_date: isoSecondDate(
                  new Date(input.now.getTime() + ambientTtlDays * DAY_MS),
                ),
              }
            : {}),
          ...(anchors.length > 0 ? { raw: `entities: ${anchors.join(", ")}` } : {}),
        },
        {
          ...(targetDir !== undefined ? { targetDir } : {}),
          platformDirsEnv: input.platformDirsEnv,
          readDeviceId: input.readDeviceId,
          policy: input.policy,
          warn: input.warn,
        },
      );
      input.dedup.set(hash, { id: result.id, path: result.path });
      created++;
    } catch (err) {
      // One unwritable fact must not break capture; the next turn retries.
      // A caller that counts skipped writes is told.
      try {
        input.onWriteRefused?.(err);
      } catch {
        // the count is diagnostics
      }
    }
  }
  return {
    created,
    withheld,
    deduped,
    durabilityRejected,
    ambientWithheld: 0,
  };
}

function isoSecondDate(value: Date): string {
  if (!Number.isFinite(value.getTime())) value.toISOString();
  return isoSecondAt({ nowMs: value.getTime() });
}

function isoDateDate(value: Date): string {
  if (!Number.isFinite(value.getTime())) value.toISOString();
  return isoDateAt({ nowMs: value.getTime() });
}
