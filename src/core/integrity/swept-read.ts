/**
 * Sweep reads: a path a sweep could not read, and the uncertainty stream
 * those reads report into.
 *
 * The sweeps that walk the store by hand each used to swallow a failed
 * read in a bare `catch` and return. That produces no findings, and no
 * findings is what every surface renders as a clean bill of health - so
 * the operator was told the vault was fine exactly where the sweep had
 * been unable to look. This module is the one place that answer is
 * replaced: the read still fails soft, and the branch is named in the
 * `uncertain` stream instead of vanishing.
 *
 * One distinction is drawn here rather than at each call site, because
 * getting it wrong in either direction is a defect. A path that is
 * ABSENT was never a subtree to sweep - the common case is a vault whose
 * optional directory has not been created, and it stays as quiet as it
 * always was. Every other failure - a permission denial, a file standing
 * where a directory was expected, an I/O error - is a subtree that
 * exists and was not read, which is precisely what uncertainty means.
 *
 * That reading of `ENOENT` holds only where absence was POSSIBLE, which
 * is why every read here declares where its path came from. At a sweep's
 * own root, absence is the ordinary case. A path the walk DISCOVERED
 * existed a moment earlier, when its parent listed it, so an `ENOENT` on
 * it is a race - something removed the entry under the walk - and a
 * subtree that was skipped like any other.
 *
 * The code is `vault-walk-entry-skipped` from the closed
 * {@link DEGRADATION_CODE} vocabulary, which already names this exact
 * condition for the shared vault walker. It is spelled here, and pinned
 * to the vocabulary by {@link degradationNotice}, which takes the closed
 * union, so a spelling the vocabulary does not hold fails the build.
 *
 * The stream lives beside the reads because they write into it: several
 * sweeps walk overlapping trees, so one unreadable directory is observed
 * by several of them - the symlink walk, the removed-tool scan, the
 * basename sweep and the frontmatter probe all descend through `Brain/`.
 * Appended raw, that is several entries carrying the same code and the
 * same path, differing only in the clause each sweep writes about what it
 * could therefore not claim. On a vault synced with preserved ownership -
 * a shape this project designs for - the operator reads identical lines
 * per affected subtree, and the same array reaches the MCP payload with
 * nothing bounding it.
 *
 * Two rules, both applied here rather than at any call site:
 *
 *   - ONE entry per (code, path). The pair identifies the observation;
 *     the clauses are several readings of it, and they are MERGED onto
 *     the one entry. Keeping only one of them - the first, or the
 *     longest - would drop the questions the other sweeps left
 *     unanswered, which is the entire content of an uncertainty finding.
 *   - A CAP per code, following the removed-tool scan's convention. Per
 *     code rather than over the whole stream, so a tree the walk cannot
 *     enter cannot crowd out the lineage, marker and lock findings -
 *     the ones an operator cannot rediscover by looking at the
 *     filesystem.
 */

import { readdirSync, readFileSync, type Dirent } from "node:fs";

import { degradationNotice, type DegradationNotice } from "./degradation.ts";

/** See the module docblock: spelled, and pinned to the vocabulary by `degradationNotice`. */
const VAULT_WALK_ENTRY_SKIPPED_CODE = "vault-walk-entry-skipped";

/**
 * One uncertainty entry. Distinct from warnings and errors: these are
 * sub-operations a pass attempted but cannot claim completed cleanly
 * (e.g. an instruction file it could not read, a verification step that
 * timed out). Empty on every clean run.
 */
export interface UncertainEntry {
  readonly code: string;
  readonly path?: string;
  readonly message: string;
}

/**
 * Hard cap per code, matching `REMOVED_TOOL_MAX_WARNINGS`: past fifty
 * instances of one condition the operator is reading the same sentence,
 * and the remaining budget is better spent on the other conditions.
 */
export const UNCERTAIN_MAX_PER_CODE = 50;

/**
 * Between the observation and what it cost, and between two such costs.
 * A semicolon rather than a full stop because every clause is about the
 * same failure, and the operator reads them as one `[UNSURE]` line.
 */
export const CLAUSE_SEP = "; ";

/**
 * Record one uncertainty about (code, path), and return the message the
 * stream now holds for it.
 *
 * `clause` is what the reporting sweep can no longer claim. Omitted -
 * the probes that forward a notice whose detail is already complete -
 * the entry stands on its own detail. A clause the entry already
 * carries is not repeated: two sweeps can share one consequence.
 */
export function pushUncertain(
  uncertain: UncertainEntry[],
  entry: UncertainEntry,
  clause?: string,
): string {
  const at = uncertain.findIndex((e) => e.code === entry.code && e.path === entry.path);
  if (at < 0) {
    const message = clause === undefined ? entry.message : `${entry.message}${CLAUSE_SEP}${clause}`;
    if (countFor(uncertain, entry.code) >= UNCERTAIN_MAX_PER_CODE) return message;
    uncertain.push({ ...entry, message });
    return message;
  }
  const held = uncertain[at]!;
  if (clause === undefined || held.message.includes(clause)) return held.message;
  const message = `${held.message}${CLAUSE_SEP}${clause}`;
  uncertain[at] = { ...held, message };
  return message;
}

/** Whether one entry may enter a stream at all. */
export type UncertainAdmission = (entry: UncertainEntry) => boolean;

/**
 * An uncertainty stream that admits only the entries `admit` passes.
 *
 * The per-code cap is counted over what the stream holds, so an entry
 * the reader may not see has to be turned away at the door: dropped only
 * after the cap was spent, fifty withheld entries would crowd out the
 * readable ones, and the number left would say how many were withheld.
 * Every sink - {@link pushUncertain} and a check's own `push` - reaches
 * the stream through `push`, so the one override covers them all.
 */
class AdmittingUncertainStream extends Array<UncertainEntry> {
  /** Derived arrays (`map`, `filter`) are plain ones, with no admission of their own. */
  static override get [Symbol.species](): ArrayConstructor {
    return Array;
  }

  readonly #admit: UncertainAdmission;

  constructor(admit: UncertainAdmission) {
    super();
    this.#admit = admit;
  }

  override push(...entries: UncertainEntry[]): number {
    return super.push(...entries.filter(this.#admit));
  }
}

/**
 * A fresh stream: a plain array when nothing is withheld, so an
 * unfiltered pass is unchanged, otherwise one that admits only what
 * `admit` passes.
 */
export function uncertainStream(admit?: UncertainAdmission): UncertainEntry[] {
  return admit === undefined ? [] : new AdmittingUncertainStream(admit);
}

function countFor(uncertain: ReadonlyArray<UncertainEntry>, code: string): number {
  let n = 0;
  for (const entry of uncertain) if (entry.code === code) n += 1;
  return n;
}

/**
 * What a sweep reports under, and what it consequently cannot claim.
 *
 * `consequence` is written by the sweep because only the sweep knows
 * which question went unanswered: the operator reads it directly under
 * `[UNSURE]`, and "a directory could not be read" on its own does not
 * say what was therefore left unverified.
 */
export interface SweptPath {
  /** Subsystem name recorded on the notice, e.g. `brain.doctor.symlinkEscape`. */
  readonly site: string;
  /** What this sweep can no longer claim, as one clause. */
  readonly consequence: string;
  /** The uncertainty stream of the running pass. */
  readonly uncertain: UncertainEntry[];
}

/**
 * Where the path a read failed on came from, which is what decides
 * whether `ENOENT` means "nothing was ever here" or "it went away under
 * the walk". See the module docblock.
 */
export const SWEEP_ORIGIN = Object.freeze({
  root: "root",
  discovered: "discovered",
} as const);

export type SweepOrigin = (typeof SWEEP_ORIGIN)[keyof typeof SWEEP_ORIGIN];

/** `errno` values meaning nothing is there - not a failure to verify. */
const ABSENT_ERRNO: ReadonlySet<string> = new Set(["ENOENT"]);

/**
 * List `dir`, or report why it could not be listed and return `null`.
 * The caller's control flow is unchanged: `null` means "skip this
 * subtree", exactly as the bare `catch { return; }` it replaces did.
 */
export function readSweptDir(dir: string, swept: SweptPath, origin: SweepOrigin): Dirent[] | null {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    return reportSweptFailure(dir, "directory listing failed", err, swept, origin);
  }
}

/** Read `path` as UTF-8, or report why it could not be read. */
export function readSweptFile(path: string, swept: SweptPath, origin: SweepOrigin): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    return reportSweptFailure(path, "file read failed", err, swept, origin);
  }
}

/**
 * Report a read this module did not itself perform - a listing behind a
 * shared helper, a discovery pass that throws its own error - under the
 * same code and the same absent/failed split. `action` names what was
 * attempted; the errno text and the sweep's consequence are appended.
 *
 * Always returns `null` so a caller can `return reportSweptFailure(...)`
 * from the branch that skips the subtree.
 */
export function reportSweptFailure(
  path: string,
  action: string,
  err: unknown,
  swept: SweptPath,
  origin: SweepOrigin,
): null {
  if (origin === SWEEP_ORIGIN.root && isAbsent(err)) return null;
  reportSweptSkip(path, `${action}: ${describe(err)}`, swept);
  return null;
}

/**
 * Report a path the sweep declined to read for a reason that is not an
 * error - an entry that is neither a regular file nor a directory, so
 * neither branch of the walk consumes it. Skipping it silently is the
 * same false clean bill of health as swallowing a failed read.
 *
 * Returns the composed sentence, for the one caller that must carry the
 * same statement on a warning as well; the walks ignore it.
 */
export function reportSweptSkip(path: string, detail: string, swept: SweptPath): string {
  const notice = degradationNotice({
    code: VAULT_WALK_ENTRY_SKIPPED_CODE,
    site: swept.site,
    path,
    detail,
  });
  return pushUncertain(
    swept.uncertain,
    {
      code: notice.code,
      ...(notice.path !== undefined ? { path: notice.path } : {}),
      message: notice.detail,
    },
    swept.consequence,
  );
}

/**
 * Fold notices a shared walker collected into the same stream, under the
 * same consequence. Used where the sweep does not perform the read
 * itself and the walker reports through the degradation channel.
 */
export function forwardSweepNotices(
  notices: ReadonlyArray<DegradationNotice>,
  swept: SweptPath,
): void {
  for (const notice of notices) {
    pushUncertain(
      swept.uncertain,
      {
        code: notice.code,
        ...(notice.path !== undefined ? { path: notice.path } : {}),
        message: notice.detail,
      },
      swept.consequence,
    );
  }
}

/**
 * Why a path could not be reached, or `null` when the failure means it
 * is not there at all.
 *
 * The same split {@link readSweptDir} applies, exposed for the one
 * caller that must act on the answer rather than report it: a pass
 * entry point, which reports an ABSENT Brain layer as an un-initialized
 * vault and must never say that about one it merely could not read.
 */
export function sweptFailureReason(err: unknown): string | null {
  return isAbsent(err) ? null : describe(err);
}

/**
 * The path an `errno` failure names, or `fallback` when it names none.
 * A shared builder reports the exact directory it stumbled on inside the
 * error, and that is a better answer than the root the caller handed it.
 */
export function sweptFailurePath(err: unknown, fallback: string): string {
  if (typeof err !== "object" || err === null) return fallback;
  const path = (err as { path?: unknown }).path;
  return typeof path === "string" && path.length > 0 ? path : fallback;
}

function isAbsent(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" && ABSENT_ERRNO.has(code);
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
