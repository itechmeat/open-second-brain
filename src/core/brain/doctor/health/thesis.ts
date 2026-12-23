/**
 * Declared-thesis register with a new-note support/contradiction monitor (D3).
 *
 * The operator records STANDING POSITIONS - a statement, a supporting- and
 * counter-evidence summary, a review cadence, and a falsification field
 * ("what would make me wrong"). Each thesis is a Markdown page under
 * `Brain/theses/thesis-<slug>.md`: operator-readable in Obsidian,
 * greppable, versionable - mirroring the `obligations.ts` page model.
 *
 * The monitor evaluates each newly-ingested note against the ACTIVE
 * theses and raises one of three flags, all `ask_user` (never
 * auto-resolved):
 *
 *   - `contradict` - the note asserts the OPPOSITE stance on the thesis
 *     subject. This is note-vs-declared-position, distinct from D2's
 *     note-vs-note detector, but built on the same structural,
 *     language-agnostic stance derivation (a negation marker among the
 *     note's tokens flips its sign).
 *   - `support`    - the note closely restates the thesis's own claim
 *     (same stance AND high token overlap). A same-subject same-stance
 *     note that merely ADDS COMPLEXITY (overlap below the support
 *     threshold) is deliberately suppressed, per the article ("Don't flag
 *     things that merely add complexity").
 *   - `falsification` - the note's prose matches the thesis's documented
 *     failure scenario (high coverage of the falsification's DISTINCTIVE
 *     tokens - those not already in the statement). The article's "flag it
 *     when live data starts matching the failure scenario you described".
 *
 * Two lifecycle checks reuse the shared cadence machinery:
 *   - {@link detectStaleTheses} flags an active thesis whose `last_updated`
 *     is past its cadence's next-due date (via `obligations.ts`
 *     `nextDueDate`).
 *   - {@link detectThesisGraveyard} flags an active thesis with no
 *     supporting evidence in the last N days (mirroring `stale-claim.ts`),
 *     suggesting a formal close.
 *
 * The kernel never calls a model: stance, overlap, and cadence arithmetic
 * are pure and deterministic, so the same inputs yield the same findings
 * on every Syncthing peer.
 */

import { FileAlreadyExistsError } from "../../../fs-atomic.ts";
import {
  claimedTitleSlot,
  locateTitledPage,
  type TitledPageLocation,
  type TitledPageLookup,
} from "../../../vault.ts";
import { titleSlug } from "../../../text/index.ts";
import {
  nextDueDate,
  parseCadence,
  type ObligationCadence,
} from "../../../commitments/obligations.ts";
import { isValidSlug, thesesDir, thesisPath, validateIsoDate } from "../../paths.ts";
import type { BrainSignalSign } from "../../../paths/index.ts";
import type { BrainCommitmentTier } from "../../types.ts";
import {
  DEFAULT_NEGATION_MARKERS,
  deriveNoteStance,
  stanceJudgeable,
  extractSpan,
  requirePolicyOperations,
  type NoteForContradiction,
  isoDateAt,
  isoSecondAt,
} from "../../../paths/index.ts";
import { jaccard, tokenise, parseIsoUtc } from "../../../text/index.ts";
import {
  assertLaneWrite,
  lanePageExists,
  laneStems,
  listLaneFiles,
  parseLanePage,
  rewriteLaneText,
  writeLaneText,
} from "../../../store/lane-pages.ts";

import type { DoctorPolicy } from "../check.ts";

/** The operations of the rules the thesis pages take: how a commitment tier is read and checked. */
export type ThesisCommitmentPort = Pick<
  DoctorPolicy,
  "readCommitmentTier" | "validateCommitmentTier"
>;

const COMMITMENT_MEMBERS = ["readCommitmentTier", "validateCommitmentTier"] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** A thesis is either an active standing position or formally closed. */
export const THESIS_STATUS = {
  active: "active",
  closed: "closed",
} as const;
export type ThesisStatus = (typeof THESIS_STATUS)[keyof typeof THESIS_STATUS];

export class ThesisError extends Error {}

export interface ThesisPage {
  readonly slug: string;
  /** The declared position, quoted verbatim when a finding cites it. */
  readonly statement: string;
  readonly supportingEvidence: string;
  readonly counterEvidence: string;
  /** "What would make me wrong" - the documented failure scenario. */
  readonly falsification: string;
  readonly status: ThesisStatus;
  /** Review cadence driving the staleness check. */
  readonly cadence: ObligationCadence;
  readonly createdAt: string;
  /** Last time the operator revised the thesis (`YYYY-MM-DD`). */
  readonly lastUpdated: string;
  /** Last time supporting evidence landed, or null if never. */
  readonly lastSupportAt: string | null;
  readonly agent: string;
  /**
   * Optional commitment tier (Belief lifecycle suite, B3): how firmly the
   * standing position is held. `null` when unset; round-trips through
   * frontmatter, emitted only when set so unset theses stay byte-identical.
   */
  readonly commitment: BrainCommitmentTier | null;
  readonly notes: string;
  readonly path: string;
}

export interface RecordThesisInput {
  readonly statement: string;
  readonly supportingEvidence?: string;
  readonly counterEvidence?: string;
  readonly falsification?: string;
  /** Review cadence; defaults to `monthly`. */
  readonly cadence?: string;
  /** Optional commitment tier (B3); validated on write. */
  readonly commitment?: BrainCommitmentTier;
  readonly agent: string;
  readonly notes?: string;
  /** Overrides `last_updated` (defaults to today, UTC). */
  readonly lastUpdated?: string;
  /** Seeds `last_support_at` (defaults to null). */
  readonly lastSupportAt?: string;
  readonly now?: Date;
}

export interface UpdateThesisInput {
  readonly slug: string;
  readonly statement?: string;
  readonly supportingEvidence?: string;
  readonly counterEvidence?: string;
  readonly falsification?: string;
  readonly cadence?: string;
  /** Optional commitment tier (B3); validated on write when supplied. */
  readonly commitment?: BrainCommitmentTier;
  readonly notes?: string;
  readonly now?: Date;
}

// ----- Body-section (de)serialization --------------------------------------
//
// The statement and the machine fields live in frontmatter; the free-form
// prose fields live as body sections so multi-line operator notes survive a
// round-trip without straining the flat frontmatter parser.

const SECTION_SUPPORTING = "Supporting evidence";
const SECTION_COUNTER = "Counter-evidence";
const SECTION_FALSIFICATION = "Falsification";
const SECTION_NOTES = "Notes";

function renderBody(
  page: Pick<ThesisPage, "supportingEvidence" | "counterEvidence" | "falsification" | "notes">,
): string {
  const sections: Array<[string, string]> = [
    [SECTION_SUPPORTING, page.supportingEvidence],
    [SECTION_COUNTER, page.counterEvidence],
    [SECTION_FALSIFICATION, page.falsification],
    [SECTION_NOTES, page.notes],
  ];
  const parts: string[] = [];
  for (const [header, content] of sections) {
    const trimmed = content.trim();
    if (trimmed.length === 0) continue;
    parts.push(`## ${header}\n\n${trimmed}`);
  }
  return parts.join("\n\n");
}

/** Split a rendered body back into its `## `-headed sections. */
function parseSections(body: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = body.split("\n");
  let header: string | null = null;
  let buffer: string[] = [];
  const flush = () => {
    if (header !== null) out.set(header, buffer.join("\n").trim());
    buffer = [];
  };
  for (const line of lines) {
    const match = /^##\s+(.*)$/u.exec(line.trim());
    if (match) {
      flush();
      header = match[1]!.trim();
    } else if (header !== null) {
      buffer.push(line);
    }
  }
  flush();
  return out;
}

function render(page: Omit<ThesisPage, "path">): string {
  const lines = [
    "---",
    `statement: ${JSON.stringify(page.statement)}`,
    `status: ${page.status}`,
    `cadence: ${page.cadence}`,
    `created_at: ${page.createdAt}`,
    `last_updated: ${page.lastUpdated}`,
    `last_support_at: ${page.lastSupportAt ?? ""}`,
    `agent: ${JSON.stringify(page.agent)}`,
  ];
  // Commitment tier (B3): emitted only when set so unset theses stay
  // byte-identical to today.
  if (page.commitment !== null) lines.push(`commitment: ${page.commitment}`);
  lines.push("---", "", renderBody(page), "");
  return lines.join("\n");
}

function parseIsoOrEmpty(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    return validateIsoDate(value.trim());
  } catch {
    return "";
  }
}

function parseStatus(raw: unknown): ThesisStatus {
  return raw === THESIS_STATUS.closed ? THESIS_STATUS.closed : THESIS_STATUS.active;
}

function parsePage(
  vault: string,
  slug: string,
  operations: ThesisCommitmentPort,
): ThesisPage | null {
  const path = thesisPath(vault, slug);
  if (!lanePageExists(vault, path)) return null;
  const [meta, body] = parseLanePage(vault, path);
  let cadence: ObligationCadence;
  try {
    cadence = parseCadence(typeof meta["cadence"] === "string" ? meta["cadence"] : "");
  } catch {
    cadence = "monthly";
  }
  const sections = parseSections(body);
  const lastSupport = parseIsoOrEmpty(meta["last_support_at"]);
  return Object.freeze({
    slug,
    statement: typeof meta["statement"] === "string" ? meta["statement"] : "",
    supportingEvidence: sections.get(SECTION_SUPPORTING) ?? "",
    counterEvidence: sections.get(SECTION_COUNTER) ?? "",
    falsification: sections.get(SECTION_FALSIFICATION) ?? "",
    status: parseStatus(meta["status"]),
    cadence,
    createdAt: typeof meta["created_at"] === "string" ? meta["created_at"] : "",
    lastUpdated: parseIsoOrEmpty(meta["last_updated"]),
    lastSupportAt: lastSupport.length > 0 ? lastSupport : null,
    agent: typeof meta["agent"] === "string" ? meta["agent"] : "",
    commitment: operations.readCommitmentTier(meta),
    notes: sections.get(SECTION_NOTES) ?? "",
    path,
  });
}

/** Create a declared-thesis page. Refuses to clobber an existing slug. */
export function recordThesis(
  vault: string,
  input: RecordThesisInput,
  operations: ThesisCommitmentPort,
): ThesisPage {
  requirePolicyOperations(operations, COMMITMENT_MEMBERS, "recordThesis");
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertLaneWrite(vault);
  const statement = input.statement.trim();
  if (statement.length === 0) throw new ThesisError("thesis statement must not be empty");
  const cadence = parseCadence(input.cadence ?? "monthly");
  const now = input.now ?? new Date();
  // The same statement already stored, under its slug or the Latin-only
  // slug an older release filed it under, is refused like any taken slug,
  // never written a second time beside the first; so is a different
  // statement that already holds this statement's slug.
  // So is a statement whose slug is another thesis's own new slug (that
  // thesis's exact statement, filed under its old slug), or that is itself
  // another thesis's listed slug: the lookup by statement and by slug
  // would then name two theses.
  const stored = locateThesis(vault, statement, operations);
  const claimed =
    stored.page !== null ? null : claimedTitleSlot(statement, thesisLookup(vault, operations));
  const slug = stored.page !== null ? stored.slug : (claimed ?? titleSlug(statement));
  if (stored.page !== null || claimed !== null || lanePageExists(vault, thesisPath(vault, slug))) {
    throw new ThesisError(`thesis already exists: ${slug} (remove it first to recreate)`);
  }
  const page = {
    slug,
    statement,
    supportingEvidence: (input.supportingEvidence ?? "").trim(),
    counterEvidence: (input.counterEvidence ?? "").trim(),
    falsification: (input.falsification ?? "").trim(),
    status: THESIS_STATUS.active,
    cadence,
    createdAt: isoSecondAt({ nowMs: now.getTime() }),
    lastUpdated: input.lastUpdated
      ? validateIsoDate(input.lastUpdated)
      : isoDateAt({ nowMs: now.getTime() }),
    lastSupportAt: input.lastSupportAt ? validateIsoDate(input.lastSupportAt) : null,
    agent: input.agent,
    commitment: operations.validateCommitmentTier(input.commitment),
    notes: (input.notes ?? "").trim(),
  };
  const path = thesisPath(vault, slug);
  // An exclusive create: a second process creating the same slug between
  // the check above and this write is refused, not folded over the first.
  try {
    writeLaneText(vault, path, render(page), { exclusive: true });
  } catch (err) {
    if (err instanceof FileAlreadyExistsError) {
      throw new ThesisError(`thesis already exists: ${slug} (remove it first to recreate)`);
    }
    throw err;
  }
  return Object.freeze({ ...page, path });
}

/** Revise a thesis; bumps `last_updated` to now (or the injected clock). */
export function updateThesis(
  vault: string,
  input: UpdateThesisInput,
  operations: ThesisCommitmentPort,
): ThesisPage {
  requirePolicyOperations(operations, COMMITMENT_MEMBERS, "updateThesis");
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertLaneWrite(vault);
  const { slug, page: prior } = locateThesis(vault, input.slug, operations);
  if (prior === null) throw new ThesisError(`no thesis: ${slug}`);
  const now = input.now ?? new Date();
  const page = {
    slug: prior.slug,
    statement: input.statement?.trim() || prior.statement,
    supportingEvidence:
      input.supportingEvidence !== undefined
        ? input.supportingEvidence.trim()
        : prior.supportingEvidence,
    counterEvidence:
      input.counterEvidence !== undefined ? input.counterEvidence.trim() : prior.counterEvidence,
    falsification:
      input.falsification !== undefined ? input.falsification.trim() : prior.falsification,
    status: prior.status,
    cadence: input.cadence ? parseCadence(input.cadence) : prior.cadence,
    createdAt: prior.createdAt,
    lastUpdated: isoDateAt({ nowMs: now.getTime() }),
    lastSupportAt: prior.lastSupportAt,
    agent: prior.agent,
    commitment:
      input.commitment !== undefined
        ? operations.validateCommitmentTier(input.commitment)
        : prior.commitment,
    notes: input.notes !== undefined ? input.notes.trim() : prior.notes,
  };
  rewriteLaneText(vault, prior.path, render(page));
  return Object.freeze({ ...page, path: prior.path });
}

/**
 * Record that supporting evidence landed for a thesis: advances
 * `last_support_at` (resetting the graveyard clock) and `last_updated`.
 */
export function recordThesisSupport(
  vault: string,
  slug: string,
  operations: ThesisCommitmentPort,
  opts: { date?: string; now?: Date } = {},
): ThesisPage {
  requirePolicyOperations(operations, COMMITMENT_MEMBERS, "recordThesisSupport");
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertLaneWrite(vault);
  const { slug: normalized, page: prior } = locateThesis(vault, slug, operations);
  if (prior === null) throw new ThesisError(`no thesis: ${normalized}`);
  const now = opts.now ?? new Date();
  const date = opts.date ? validateIsoDate(opts.date) : isoDateAt({ nowMs: now.getTime() });
  const page = { ...prior, lastSupportAt: date, lastUpdated: isoDateAt({ nowMs: now.getTime() }) };
  const { path: _path, ...rest } = page;
  rewriteLaneText(vault, prior.path, render(rest));
  return Object.freeze(page);
}

/** Formally close a thesis (the graveyard's recommended action). */
export function closeThesis(
  vault: string,
  slug: string,
  operations: ThesisCommitmentPort,
): ThesisPage {
  requirePolicyOperations(operations, COMMITMENT_MEMBERS, "closeThesis");
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertLaneWrite(vault);
  const { slug: normalized, page: prior } = locateThesis(vault, slug, operations);
  if (prior === null) throw new ThesisError(`no thesis: ${normalized}`);
  const page = { ...prior, status: THESIS_STATUS.closed };
  const { path: _path, ...rest } = page;
  rewriteLaneText(vault, prior.path, render(rest));
  return Object.freeze(page);
}

/** One thesis, or null. */
export function showThesis(
  vault: string,
  slug: string,
  operations: ThesisCommitmentPort,
): ThesisPage | null {
  requirePolicyOperations(operations, COMMITMENT_MEMBERS, "showThesis");
  return locateThesis(vault, slug, operations).page;
}

/**
 * The slug of the thesis page a caller's statement or slug names
 * ({@link locateThesis}); the statement's `titleSlug` when none does.
 */
export function resolveThesisSlug(
  vault: string,
  value: string,
  operations: ThesisCommitmentPort,
): string {
  requirePolicyOperations(operations, COMMITMENT_MEMBERS, "resolveThesisSlug");
  return locateThesis(vault, value, operations).slug;
}

/**
 * The thesis page a caller's statement or listed slug names
 * ({@link locateTitledPage}): a listed slug names the page stored at it; a
 * statement names only a page that stores that same statement, at its
 * `titleSlug` or at the Latin-only slug an older release filed it under,
 * so a statement that merely keys like another never reaches that page.
 * An old slug no thesis page can hold (a bare device name such as `con`,
 * which `thesisPath` refuses) counts as absent, so a valid new statement
 * containing it is still recorded.
 */
function locateThesis(
  vault: string,
  value: string,
  operations: ThesisCommitmentPort,
): TitledPageLocation<ThesisPage> {
  return locateTitledPage(value, thesisLookup(vault, operations));
}

function thesisLookup(
  vault: string,
  operations: ThesisCommitmentPort,
): TitledPageLookup<ThesisPage> {
  return {
    read: (slug) => (isValidSlug(slug) ? parsePage(vault, slug, operations) : null),
    titleOf: (page) => page.statement,
    stems: () => laneStems(vault, thesesDir(vault), "thesis-"),
  };
}

/** All theses sorted by slug; optionally only the active ones. */
export function listTheses(
  vault: string,
  operations: ThesisCommitmentPort,
  options: { activeOnly?: boolean } = {},
): ThesisPage[] {
  requirePolicyOperations(operations, COMMITMENT_MEMBERS, "listTheses");
  const dir = thesesDir(vault);
  if (!lanePageExists(vault, dir)) return [];
  const out: ThesisPage[] = [];
  for (const name of listLaneFiles(vault, dir, "")) {
    if (!name.endsWith(".md") || !name.startsWith("thesis-")) continue;
    const slug = name.replace(/^thesis-/u, "").replace(/\.md$/u, "");
    const page = parsePage(vault, slug, operations);
    if (page === null) continue;
    if (options.activeOnly && page.status !== THESIS_STATUS.active) continue;
    out.push(page);
  }
  return out.toSorted((a, b) => a.slug.localeCompare(b.slug));
}

// ----- Monitor: new note vs declared positions -----------------------------

/**
 * Narrow projection the monitor needs. A full {@link ThesisPage}
 * satisfies it structurally, so callers pass parsed pages directly.
 */
export interface ThesisForMonitor {
  readonly slug: string;
  readonly status: ThesisStatus;
  readonly statement: string;
  readonly falsification?: string;
}

export type ThesisFindingKind = "support" | "contradict" | "falsification";

export interface ThesisNoteFinding {
  readonly thesisSlug: string;
  readonly noteId: string;
  readonly kind: ThesisFindingKind;
  /**
   * The deciding metric: subject jaccard for support/contradict, or the
   * distinctive-token coverage for falsification.
   */
  readonly score: number;
  readonly thesisStance: BrainSignalSign;
  readonly noteStance: BrainSignalSign;
  /** The declared position (or its failure scenario) quoted verbatim. */
  readonly thesisQuote: string;
  /** The subject-bearing span quoted verbatim from the incoming note. */
  readonly noteQuote: string;
  /** Always `ask_user`: findings are surfaced, never auto-resolved. */
  readonly action: "ask_user";
}

export interface MonitorThesesOptions {
  /** Minimum statement-vs-note jaccard for the note to address the thesis. */
  readonly subjectJaccard?: number;
  /** Jaccard at/above which a same-stance note counts as SUPPORT. */
  readonly supportJaccard?: number;
  /** Coverage of the falsification's distinctive tokens that raises an alert. */
  readonly falsificationCoverage?: number;
  /** Negation markers for structural stance derivation (mirrors D2). */
  readonly negationMarkers?: ReadonlySet<string>;
}

const DEFAULT_SUBJECT_JACCARD = 0.3;
const DEFAULT_SUPPORT_JACCARD = 0.6;
const DEFAULT_FALSIFICATION_COVERAGE = 0.6;

/** Directional coverage: fraction of `needle` tokens present in `haystack`. */
function coverage(needle: ReadonlySet<string>, haystack: ReadonlySet<string>): number {
  if (needle.size === 0) return 0;
  let hits = 0;
  for (const t of needle) if (haystack.has(t)) hits++;
  return hits / needle.size;
}

/**
 * Evaluate every note against every ACTIVE thesis, returning support /
 * contradiction / falsification findings. Deterministic and
 * language-agnostic (stance derived structurally from an injected marker
 * set); a statement or a note span whose stance the markers cannot judge
 * (`stanceJudgeable`) gives no support and no contradiction. Never
 * auto-resolves - all findings carry `action: "ask_user"`.
 */
export function monitorNotesAgainstTheses(
  theses: ReadonlyArray<ThesisForMonitor>,
  notes: ReadonlyArray<NoteForContradiction>,
  opts: MonitorThesesOptions = {},
): ThesisNoteFinding[] {
  const subjectJaccard = opts.subjectJaccard ?? DEFAULT_SUBJECT_JACCARD;
  const supportJaccard = opts.supportJaccard ?? DEFAULT_SUPPORT_JACCARD;
  const falsificationCoverage = opts.falsificationCoverage ?? DEFAULT_FALSIFICATION_COVERAGE;
  const markers = opts.negationMarkers ?? DEFAULT_NEGATION_MARKERS;

  const out: ThesisNoteFinding[] = [];
  for (const thesis of theses) {
    if (thesis.status !== THESIS_STATUS.active) continue;
    const statement = thesis.statement.trim();
    if (statement.length === 0) continue;
    const stmtTokens = tokenise(statement);
    if (stmtTokens.size === 0) continue;
    const thesisStance = deriveNoteStance(stmtTokens, markers);
    // A statement whose stance the markers cannot judge supports nothing
    // and is contradicted by nothing (`stanceJudgeable`).
    const thesisJudged = stanceJudgeable(statement, markers);

    // Distinctive falsification tokens: those NOT already in the statement,
    // so the failure-scenario match cannot be triggered by generic subject
    // overlap.
    const falsification = (thesis.falsification ?? "").trim();
    const falsTokens = falsification.length > 0 ? tokenise(falsification) : new Set<string>();
    const distinctive = new Set<string>();
    for (const t of falsTokens) if (!stmtTokens.has(t)) distinctive.add(t);

    for (const note of notes) {
      // 1) Falsification: does the note match the documented failure scenario?
      if (distinctive.size > 0) {
        const falsSpan = extractSpan(note.text, falsTokens);
        const cov = coverage(distinctive, tokenise(falsSpan));
        if (cov >= falsificationCoverage) {
          out.push({
            thesisSlug: thesis.slug,
            noteId: note.id,
            kind: "falsification",
            score: cov,
            thesisStance,
            noteStance: deriveNoteStance(tokenise(falsSpan), markers),
            thesisQuote: falsification,
            noteQuote: falsSpan,
            action: "ask_user",
          });
          continue;
        }
      }

      // 2) Support / contradiction over the subject-bearing span.
      const span = extractSpan(note.text, stmtTokens);
      const spanTokens = tokenise(span);
      const subj = jaccard(stmtTokens, spanTokens);
      if (subj < subjectJaccard) continue;
      // Either stance unknown: no support and no contradiction, never a positive read.
      if (!thesisJudged || !stanceJudgeable(span, markers)) continue;
      const noteStance = deriveNoteStance(spanTokens, markers);
      const base = {
        thesisSlug: thesis.slug,
        noteId: note.id,
        score: subj,
        thesisStance,
        noteStance,
        thesisQuote: statement,
        noteQuote: span,
        action: "ask_user" as const,
      };
      if (noteStance !== thesisStance) {
        out.push({ ...base, kind: "contradict" });
      } else if (subj >= supportJaccard) {
        out.push({ ...base, kind: "support" });
      }
      // Same stance below the support threshold merely adds complexity:
      // deliberately not flagged (per the article).
    }
  }

  out.sort(
    (x, y) =>
      x.thesisSlug.localeCompare(y.thesisSlug) ||
      x.noteId.localeCompare(y.noteId) ||
      x.kind.localeCompare(y.kind),
  );
  return out;
}

// ----- Lifecycle checks -----------------------------------------------------

export interface ThesisForStaleness {
  readonly slug: string;
  readonly status: ThesisStatus;
  readonly cadence: ObligationCadence;
  readonly lastUpdated: string;
}

export interface StaleThesisFinding {
  readonly slug: string;
  readonly lastUpdated: string;
  /** Next-due date derived from the cadence; already in the past. */
  readonly nextDue: string;
  readonly cadence: ObligationCadence;
}

/**
 * Flag active theses whose `last_updated` is past their cadence's next-due
 * date. Reuses `obligations.ts` `nextDueDate` for the cadence arithmetic.
 * Closed theses and those with an unparseable `last_updated` are skipped.
 */
export function detectStaleTheses(
  theses: ReadonlyArray<ThesisForStaleness>,
  opts: { now: Date },
): StaleThesisFinding[] {
  const today = isoDateAt({ nowMs: opts.now.getTime() });
  const out: StaleThesisFinding[] = [];
  for (const t of theses) {
    if (t.status !== THESIS_STATUS.active) continue;
    let nextDue: string;
    try {
      nextDue = nextDueDate(t.cadence, t.lastUpdated);
    } catch {
      continue;
    }
    if (nextDue >= today) continue;
    out.push({ slug: t.slug, lastUpdated: t.lastUpdated, nextDue, cadence: t.cadence });
  }
  out.sort((a, b) => a.nextDue.localeCompare(b.nextDue) || a.slug.localeCompare(b.slug));
  return out;
}

export interface ThesisForGraveyard {
  readonly slug: string;
  readonly status: ThesisStatus;
  readonly createdAt: string;
  readonly lastSupportAt: string | null;
}

export interface GraveyardThesisFinding {
  readonly slug: string;
  /** The date support was last seen (or null → measured from `createdAt`). */
  readonly lastSupportAt: string | null;
  readonly ageDays: number;
  /** The recommended action; the operator confirms - never auto-applied. */
  readonly suggestion: "close";
}

/**
 * Flag active theses with no supporting evidence in the last
 * `maxAgeDays` (the "thesis graveyard" pass). A thesis that never had
 * supporting evidence is measured from `createdAt`. Mirrors
 * `stale-claim.ts`; deterministic with an injected clock.
 */
export function detectThesisGraveyard(
  theses: ReadonlyArray<ThesisForGraveyard>,
  opts: { maxAgeDays: number; now: Date },
): GraveyardThesisFinding[] {
  const nowMs = opts.now.getTime();
  const out: GraveyardThesisFinding[] = [];
  for (const t of theses) {
    if (t.status !== THESIS_STATUS.active) continue;
    const anchor = t.lastSupportAt ?? t.createdAt;
    const anchorMs = parseIsoUtc(anchor);
    if (!Number.isFinite(anchorMs)) continue;
    const ageDays = Math.floor((nowMs - anchorMs) / DAY_MS);
    if (ageDays <= opts.maxAgeDays) continue;
    out.push({ slug: t.slug, lastSupportAt: t.lastSupportAt, ageDays, suggestion: "close" });
  }
  out.sort((a, b) => b.ageDays - a.ageDays || a.slug.localeCompare(b.slug));
  return out;
}
