/**
 * Write-ahead journal for the skill-proposal accept sequence
 * (no-dead-ends, Unit I).
 *
 * Accepting a proposal is four filesystem steps against three different
 * trees: write the accepted archive, materialize the procedure, remove the
 * pending copy, rebuild the procedural projections. Each individual write
 * is already atomic and exclusive (`writeFrontmatterAtomic` over
 * `atomicCreateFileSyncExclusive`), so the risk is never a torn file - it
 * is a process that stops BETWEEN two of those steps and leaves a
 * duplicate (pending plus accepted), an orphan (an accepted archive with
 * no procedure) or a stale projection.
 *
 * An exception can be compensated in a `catch`; a crash cannot. So the
 * sequence records its intent here BEFORE each step, and the next accept
 * resolves whatever it finds. The journal states the step the writer was
 * ABOUT to perform, never the one it completed - that is what makes a
 * crash inside a step recoverable:
 *
 *   - `archive`     - about to write the accepted archive
 *   - `materialize` - about to write the procedure
 *   - `commit`      - about to remove the pending copy, then reproject
 *
 * `acceptedExisted` / `materializedExisted` are captured before the
 * sequence starts so a rollback never deletes a file the sequence did not
 * create.
 *
 * The materialize step writes ONE artifact, but not always the same kind
 * of one: a mined or declared proposal materializes a procedure inside the
 * vault, and a `mature_page` proposal materializes a `SKILL.md` under the
 * configured skills root, which may sit OUTSIDE the vault. So the journal
 * records the absolute path the step is about to write
 * ({@link SkillAcceptJournalEntry.materializedPath}) rather than leaving
 * the resolver to re-derive it from the slug - a rollback that guessed the
 * wrong tree would leave the real artifact behind and claim it had not.
 * The field is optional: a marker written before it existed names the
 * procedure path implicitly, and the resolver falls back to that.
 *
 * The same guess problem applies to the TREE the path sits in: a caller
 * (CLI flag, MCP server config) can resolve the skills root differently
 * from what recovery would resolve on its next run. So a skill
 * materialization also records the root its accept resolved
 * ({@link SkillAcceptJournalEntry.skillsRoot}); the field is optional and
 * absent on legacy markers and on procedure materializations, which never
 * consult the skills tree.
 *
 * The journal is a repair marker, not history: it is removed as soon as
 * the sequence completes or is resolved. A journal left on disk means a
 * sequence is still outstanding.
 *
 * The marker file itself is agent-writable, and its `materializedPath`
 * drives the rollback's deletion and the restore's rewrite, so the parser
 * refuses (security audit M4, the deletion sink) a `materialized_path` the
 * accept sequence cannot have produced on a marker whose target did not
 * exist - the shape the rollback's `rmSync` reads with no at-use guard in
 * front of it: a relative value (the module writes only absolute paths), or
 * an absolute path resolving outside the vault and the skills root the
 * materialize step used - the root the marker itself records when present,
 * else the default resolution (a legacy marker names no root). On a legacy
 * marker, the one shape left outside both roots stays admissible - a
 * `mature_page` materialization under a caller's override skills root,
 * which the marker cannot name - recognized as an absolute path ending in
 * the skill page filename. On a marker whose target DID exist, the path
 * reaches only the restore branch, whose target is judged before anything
 * is undone; there the parser stays permissive so diagnosis can still read
 * the marker.
 * A refused marker is unreadable data, exactly like a corrupt one: named,
 * retained, and blocking every accept until an operator removes it. A
 * hand-edited journal is not a recovery input.
 *
 * On an unswitched machine the marker lies in the vault, which a sync
 * brings along, so a marker may come from another machine or from anyone
 * who can write into the shared folder. What it says of a file OUTSIDE the
 * vault is therefore no evidence. The writer keeps a second record on this
 * machine alone ({@link judgeSkillAcceptRollback}), and a rollback removes or
 * rewrites such a file only when that record names the same accept and the
 * same bytes.
 *
 * A marker that cannot be READ is a third state, and it used to be a dead
 * end: the sweep runs before every accept, so one unparseable file blocked
 * the verb permanently and the refusal named no way out. There are now two
 * readers - {@link readSkillAcceptJournals}, which reports unreadable
 * markers as data for the diagnosis surface, and
 * {@link listSkillAcceptJournals}, which still refuses, now by name and
 * naming the command that clears them.
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { atomicCopyFileSync, atomicWriteFileSync } from "../fs-atomic.ts";
import { sha256Hex } from "../integrity/index.ts";
import { deviceStateDir, vaultKey } from "../state/layout.ts";
import { machineStatePath, machineStateRoot } from "../state/machine-state.ts";

import { resolveSkillsDir } from "../config.ts";
import { ensureInsideVault } from "../path-safety.ts";
import { requireNextStep } from "../answers/next-step.ts";
import {
  BRAIN_PROCEDURES_REL,
  BRAIN_SKILL_ACCEPT_JOURNAL_REL,
  SKILL_FILE_NAME,
} from "../brain/path-constants.ts";
import { isValidSlug } from "../brain/paths.ts";
import {
  skillAcceptJournalPath,
  skillAcceptPriorContentPath,
} from "../state/machine-state-paths.ts";
import { assertLaneWrite } from "../store/lane-pages.ts";
import { defaultSkillsDir } from "./skills-dir.ts";

/** Step the accept sequence was about to perform when the journal was stamped. */
export type SkillAcceptPhase = "archive" | "materialize" | "commit";

export interface SkillAcceptJournalEntry {
  readonly slug: string;
  readonly id: string;
  readonly phase: SkillAcceptPhase;
  readonly startedAt: string;
  /** The accepted archive was already on disk before the sequence started. */
  readonly acceptedExisted: boolean;
  /** The materialize target was already on disk before the sequence started. */
  readonly materializedExisted: boolean;
  /**
   * Absolute path the materialize step writes. Absent on a marker written
   * before this field existed, where the target is the procedure path the
   * slug derives.
   */
  readonly materializedPath?: string;
  /**
   * The skills root the accept sequence resolved for a skill
   * materialization: the caller's override, the configured `skills_dir`,
   * or the vault's own skills subtree. Recovery and the parse-time guard
   * check the journal's materialized path against this root rather than
   * re-deriving one. Absent on legacy markers and on procedure
   * materializations, which never consult the skills tree; both fall back
   * to the default resolved root.
   */
  readonly skillsRoot?: string;
  /**
   * Vault-side copy of the incumbent bytes, captured before a scored
   * rewrite's materialize step OVERWRITES an existing SKILL.md. Present
   * only when the sequence was about to displace content; the rollback
   * restores the incumbent BODY from it, not just its existence. Absent
   * on markers written before rewrites existed, and on sequences whose
   * materialize target did not exist.
   */
  readonly priorContentPath?: string;
  /**
   * The digest of those bytes, taken by the accept from what it copied,
   * never from the copy on disk. Kept in this machine's own record alone,
   * so an entry read from a marker has none.
   */
  readonly priorSha256?: string;
}

const JOURNAL_SCHEMA_VERSION = 1;
const JOURNAL_SUFFIX = ".json";
/** The end of the name {@link keepSkillAcceptPrior} gives: a file beside the journals that is no page. */
export const KEPT_NAME_RE = /\.kept-\d+\.bak$/;
/** Folder of the device state holding this machine's own record of its accepts, per vault. */
const LOCAL_RECORD_DIR = "skill-accept";
const PHASES: ReadonlySet<string> = new Set<SkillAcceptPhase>(["archive", "materialize", "commit"]);

/** Stamp (or re-stamp) the journal for `entry.slug`. Overwrites by design. */
export function writeSkillAcceptJournal(vault: string, entry: SkillAcceptJournalEntry): void {
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertLaneWrite(vault);
  const path = skillAcceptJournalPath(vault, entry.slug);
  const payload = {
    schema_version: JOURNAL_SCHEMA_VERSION,
    slug: entry.slug,
    id: entry.id,
    phase: entry.phase,
    started_at: entry.startedAt,
    accepted_existed: entry.acceptedExisted,
    // Written under the historical key so a marker this build leaves behind
    // is still readable by the build that shipped the key.
    procedure_existed: entry.materializedExisted,
    ...(entry.materializedPath !== undefined ? { materialized_path: entry.materializedPath } : {}),
    ...(entry.skillsRoot !== undefined ? { skills_root: entry.skillsRoot } : {}),
    ...(entry.priorContentPath !== undefined ? { prior_content_path: entry.priorContentPath } : {}),
  };
  // This machine's own record first: a stop between the two leaves a record
  // without a marker, which nothing reads.
  recordAcceptLocally(vault, entry);
  // A device-local repair marker (machine state), a plain file in both
  // modes: never a lane record, which would sync and outlive its removal.
  mkdirSync(dirname(path), { recursive: true });
  atomicWriteFileSync(path, `${JSON.stringify(payload, null, 2)}\n`);
}

/**
 * Where this machine keeps its own record of the accept whose marker is
 * named `markerName`. Keyed by the folder the vault is, not by how the
 * caller spelled it: an accept through a link and its recovery by the real
 * path look in one place.
 */
function localRecordPath(vault: string, markerName: string): string {
  let real = vault;
  try {
    real = realpathSync(vault);
  } catch {
    // A vault that cannot be resolved is keyed by its spelling.
  }
  const key = vaultKey(process.platform === "win32" ? real.toLowerCase() : real);
  return join(deviceStateDir(null), LOCAL_RECORD_DIR, key, markerName);
}

/** What names one accept in this machine's record of it. */
function acceptIdentity(entry: SkillAcceptJournalEntry): Record<string, unknown> {
  return {
    id: entry.id,
    started_at: entry.startedAt,
    materialized_path: entry.materializedPath ?? null,
    procedure_existed: entry.materializedExisted,
  };
}

/** Keep this machine's record of an accept that writes outside the vault. */
function recordAcceptLocally(vault: string, entry: SkillAcceptJournalEntry): void {
  const target = entry.materializedPath;
  if (target === undefined || !leavesVault(target, vault)) return;
  const path = localRecordPath(vault, `${entry.slug}${JOURNAL_SUFFIX}`);
  const record = {
    schema_version: JOURNAL_SCHEMA_VERSION,
    ...acceptIdentity(entry),
    prior_sha256: entry.priorSha256 ?? null,
  };
  mkdirSync(dirname(path), { recursive: true });
  atomicWriteFileSync(path, `${JSON.stringify(record)}\n`);
}

/** This machine's record of `entry`, or null when it holds none of that very accept. */
function localRecordOf(
  vault: string,
  entry: SkillAcceptJournalEntry,
): { readonly priorSha256: unknown } | null {
  try {
    const record = JSON.parse(
      readFileSync(localRecordPath(vault, `${entry.slug}${JOURNAL_SUFFIX}`), "utf8"),
    ) as Record<string, unknown>;
    const same = Object.entries(acceptIdentity(entry)).every(([key, v]) => record[key] === v);
    return same ? { priorSha256: record["prior_sha256"] } : null;
  } catch {
    // A record that is absent or cannot be read proves nothing.
    return null;
  }
}

/** What a rollback of one accept has to undo at the place the accept materialized. */
export interface SkillAcceptUndo {
  /** Remove the file the accept created there. */
  readonly remove: boolean;
  /** The bytes to write back there, or null when nothing was displaced. */
  readonly restore: Buffer | null;
}

/**
 * Judge a marker that is about to be rolled back, before anything is
 * undone. Throws {@link SkillAcceptRollbackRefusedError} when the marker is
 * no ground to change the file it names.
 *
 * A file in the vault, or one this machine recorded the same accept for, is
 * undone. The bytes to restore are read once, judged and returned, so what
 * is written back is what was judged. A file outside the vault with no
 * record here is refused ({@link SkillAcceptUnprovenError}), unless a
 * rollback would change nothing there: then only the vault side is undone.
 *
 * That last case has a price. The file may be missing only here: when the
 * marker came from another machine that stopped after it wrote its skill
 * page, resolving it here takes the marker and the accepted archive from
 * that machine too, through the sync. Its skill page then stays although
 * the proposal is pending again, and accepting it there is refused until
 * the page is removed by hand. The other way, a refusal, would stop every
 * accept on this machine for a file it does not have, so that is accepted.
 */
export function judgeSkillAcceptRollback(
  vault: string,
  entry: SkillAcceptJournalEntry,
): SkillAcceptUndo {
  const marker = skillAcceptJournalPath(vault, entry.slug);
  const target = entry.materializedPath;
  const displaced = entry.materializedExisted && entry.priorContentPath !== undefined;
  const outside = target !== undefined && leavesVault(target, vault);
  const record = outside ? localRecordOf(vault, entry) : null;
  if (outside && record === null) {
    if (displaced || (!entry.materializedExisted && entryAt(target))) {
      throw new SkillAcceptUnprovenError(marker, target);
    }
    return { remove: false, restore: null };
  }
  if (!displaced) return { remove: !entry.materializedExisted, restore: null };
  if (target === undefined) {
    throw new SkillAcceptRollbackRefusedError(marker, "the journal records no materialized path");
  }
  // The target of a restore is a journal-supplied string (security audit
  // M4): it may only be a file the accept can have written in the vault, or
  // one in the skills root the materialize step resolved, the root the
  // journal records, else the default one for a legacy marker.
  const skillsRoot = entry.skillsRoot ?? resolveJournalSkillsRoot(vault);
  const allowed = isLexicallyInside(target, vault)
    ? isAcceptTargetInVault(target, vault, entry.slug)
    : isLexicallyInside(target, skillsRoot);
  if (!allowed) {
    throw new SkillAcceptRollbackRefusedError(
      marker,
      `the materialized path ${target} is neither a file the accept writes in the vault nor ` +
        `inside the skills root (${skillsRoot}); a hand-edited journal is not a recovery input`,
    );
  }
  // Always at the one derived location: the recorded path only says a copy
  // was taken. A path recorded before the machine state moved names the old
  // place, and a hand-edited one is no recovery input.
  const copy = skillAcceptPriorContentPath(vault, entry.slug);
  let restore: Buffer;
  try {
    restore = readFileSync(copy);
  } catch (cause) {
    throw new SkillAcceptRollbackRefusedError(
      marker,
      `the incumbent body of ${target} cannot be restored, because the prior-content copy is ` +
        `missing or unreadable (${cause instanceof Error ? cause.message : String(cause)})`,
      { cause },
    );
  }
  if (record !== null && record.priorSha256 !== sha256Hex(restore)) {
    throw new SkillAcceptRollbackRefusedError(
      marker,
      `the incumbent body of ${target} cannot be restored, because the prior-content copy ` +
        `${copy} is not the one this accept kept`,
    );
  }
  return { remove: false, restore };
}

/** Whether anything stands at `path`, a dangling link included. A failed look counts as yes. */
function entryAt(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code !== "ENOENT" && code !== "ENOTDIR";
  }
}

/**
 * Whether `target` lies outside `vault` on disk: by its spelling, or
 * through a link in one of its folders. A folder that cannot be resolved
 * counts as outside.
 */
function leavesVault(target: string, vault: string): boolean {
  if (resolve(target) !== target || !isLexicallyInside(target, vault)) return true;
  try {
    const root = realpathSync(vault);
    const real = realpathSync(existingFolderOf(target));
    return real !== root && !isLexicallyInside(real, root);
  } catch {
    return true;
  }
}

/** The deepest folder above `target` that is there. */
function existingFolderOf(target: string): string {
  let folder = dirname(target);
  while (!entryAt(folder)) folder = dirname(folder);
  return folder;
}

/**
 * `target` below `vault` as the caller spells it, when it lies in that very
 * folder under another spelling: an accept made through a link to the vault
 * records paths below the link. Any other path is returned as it is, also one
 * in the vault by its spelling, which {@link leavesVault} judges.
 */
function inSpellingOf(vault: string, target: string): string {
  if (resolve(target) !== target || isLexicallyInside(target, vault)) return target;
  try {
    const folder = existingFolderOf(target);
    const below = relative(realpathSync(vault), realpathSync(folder));
    if (below === ".." || below.startsWith(`..${sep}`) || isAbsolute(below)) return target;
    return join(resolve(vault), below, relative(folder, target));
  } catch {
    return target;
  }
}

/**
 * Remove one marker file by path. Idempotent, vault-guarded and confined
 * to the vault. Exists for the unreadable case, where the slug cannot be
 * trusted to come from the file's own contents.
 */
export function removeSkillAcceptJournalFile(vault: string, path: string): void {
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertLaneWrite(vault);
  // Confined to where the journals live: the vault on an unswitched
  // machine, the device-local state once switched.
  rmSync(ensureInsideVault(path, machineStateRoot(vault)), { force: true });
  rmSync(localRecordPath(vault, basename(path)), { force: true });
}

/**
 * Remove the journal for `slug`, and the prior-content copy beside it
 * when a rewrite captured one. Idempotent: both removals are forced, so
 * clearing a journal that never captured anything is not an error.
 */
export function clearSkillAcceptJournal(vault: string, slug: string): void {
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertLaneWrite(vault);
  rmSync(skillAcceptJournalPath(vault, slug), { force: true });
  rmSync(skillAcceptPriorContentPath(vault, slug), { force: true });
  rmSync(localRecordPath(vault, `${slug}${JOURNAL_SUFFIX}`), { force: true });
}

/**
 * Copy the prior content of `entry` to a name no accept writes or clears,
 * and return its path: a rollback that may not put the text back leaves the
 * only copy of it to the owner, as a file no page tool or search reads and only
 * this account opens, whatever the skill allowed. The first copy stays until the journal is
 * cleared, so a rollback that stops in between can run again.
 */
export function keepSkillAcceptPrior(vault: string, entry: SkillAcceptJournalEntry): string {
  assertLaneWrite(vault);
  const copy = skillAcceptPriorContentPath(vault, entry.slug);
  const started = entry.startedAt.replace(/\D/g, "").slice(0, 20);
  const kept = join(dirname(copy), `${entry.slug}.kept-${started}.bak`);
  atomicCopyFileSync(copy, kept, { mode: 0o600, exactMode: true });
  return kept;
}

/** Registry code for a marker file this module cannot parse. */
export const SKILL_ACCEPT_JOURNAL_UNREADABLE_CODE = "skill-accept-journal-unreadable";

/**
 * Resolved once, at module scope, so a registry that lost the entry fails
 * at import rather than inside the very refusal it is meant to explain.
 */
const UNREADABLE_EXIT = requireNextStep(SKILL_ACCEPT_JOURNAL_UNREADABLE_CODE).nextCommand;

/** One marker file on disk that cannot be parsed back into an entry. */
export interface UnreadableSkillAcceptJournal {
  readonly path: string;
  /** Why it could not be read - a parse failure or a missing field. */
  readonly detail: string;
}

/** Outstanding markers, split into the ones that read and the ones that do not. */
export interface SkillAcceptJournalState {
  readonly entries: ReadonlyArray<SkillAcceptJournalEntry>;
  readonly unreadable: ReadonlyArray<UnreadableSkillAcceptJournal>;
}

/**
 * A marker file that cannot be parsed back into a complete entry.
 *
 * The write is atomic, so this shape never comes from a torn write of
 * ours - it arrives by hand edit, a sync merge or media damage, and it
 * blocks every accept until it is gone. The message therefore names both
 * the file and the command that removes it; without that the operator's
 * only route was reading this module.
 */
export class SkillAcceptJournalUnreadableError extends Error {
  readonly path: string;
  readonly detail: string;
  constructor(entry: UnreadableSkillAcceptJournal) {
    super(
      `skill accept journal is unreadable: ${entry.path} (${entry.detail}). ` +
        `Every accept is blocked until it is resolved: ${UNREADABLE_EXIT}`,
    );
    this.name = "SkillAcceptJournalUnreadableError";
    this.path = entry.path;
    this.detail = entry.detail;
  }
}

/**
 * A readable marker whose rollback is refused before anything is undone.
 * The sweep runs before every accept, so the message names the way out: the
 * command that removes the marker alone.
 */
export class SkillAcceptRollbackRefusedError extends Error {
  readonly path: string;
  constructor(path: string, why: string, options?: ErrorOptions) {
    super(
      `skill accept journal ${path} cannot be rolled back: ${why}. Nothing was rolled back, and ` +
        "every accept is blocked until it is resolved. To give the rollback up, look at the file " +
        `yourself and then remove the marker, which changes no other file: ${UNREADABLE_EXIT}`,
      options,
    );
    this.name = "SkillAcceptRollbackRefusedError";
    this.path = path;
  }
}

/**
 * A marker that would have a rollback remove or rewrite a file outside the
 * vault, while nothing on this machine shows that it started that accept:
 * the marker came with the synced vault, or an earlier release left it.
 * Nothing is changed. The machine that started the accept can still
 * recover it; elsewhere the named command removes the marker alone.
 */
export class SkillAcceptUnprovenError extends SkillAcceptRollbackRefusedError {
  constructor(path: string, target: string) {
    super(
      path,
      `it names the materialized path ${target} outside the vault, and nothing on this machine ` +
        "shows that it started that accept. Recover on the machine that started it",
    );
    this.name = "SkillAcceptUnprovenError";
  }
}

/**
 * Every outstanding journal, slug-ordered, partitioned by whether it
 * parses.
 *
 * This is the DIAGNOSIS surface: it reports an unreadable marker as data
 * so an operator can be shown what is wrong and act on it. The transaction
 * paths use {@link listSkillAcceptJournals} instead, which refuses - a
 * writer must never mistake an unreadable marker for "no outstanding work".
 */
export function readSkillAcceptJournals(vault: string): SkillAcceptJournalState {
  // Where the writers put them: machine state (the vault unswitched, the
  // device-local state once switched).
  const dir = machineStatePath(vault, BRAIN_SKILL_ACCEPT_JOURNAL_REL);
  if (!existsSync(dir)) {
    return Object.freeze({ entries: Object.freeze([]), unreadable: Object.freeze([]) });
  }
  // Resolved once per read: the DEFAULT skills root, used by the
  // parse-time materialized-path guard when a marker records no root of
  // its own (legacy markers, procedure materializations).
  const defaultSkillsRoot = resolveJournalSkillsRoot(vault);
  const entries: SkillAcceptJournalEntry[] = [];
  const unreadable: UnreadableSkillAcceptJournal[] = [];
  for (const name of readdirSync(dir).toSorted()) {
    if (!name.endsWith(JOURNAL_SUFFIX)) continue;
    const path = join(dir, name);
    const parsed = parseJournal(path, vault, defaultSkillsRoot);
    if ("detail" in parsed) unreadable.push(parsed);
    else entries.push(parsed);
  }
  return Object.freeze({ entries: Object.freeze(entries), unreadable: Object.freeze(unreadable) });
}

/**
 * Every outstanding journal, slug-ordered. A file this module cannot parse
 * back into a complete entry is a defect, not a soft skip: it is reported
 * by throwing {@link SkillAcceptJournalUnreadableError} so the caller
 * cannot mistake an unreadable marker for "no outstanding work".
 */
export function listSkillAcceptJournals(vault: string): ReadonlyArray<SkillAcceptJournalEntry> {
  const state = readSkillAcceptJournals(vault);
  const first = state.unreadable[0];
  if (first !== undefined) throw new SkillAcceptJournalUnreadableError(first);
  return state.entries;
}

function parseJournal(
  path: string,
  vault: string,
  defaultSkillsRoot: string,
): SkillAcceptJournalEntry | UnreadableSkillAcceptJournal {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  } catch (cause) {
    return Object.freeze({
      path,
      detail: cause instanceof Error ? cause.message : String(cause),
    });
  }
  const slug = raw["slug"];
  const id = raw["id"];
  const phase = raw["phase"];
  const startedAt = raw["started_at"];
  if (
    typeof slug !== "string" ||
    typeof id !== "string" ||
    typeof phase !== "string" ||
    !PHASES.has(phase) ||
    typeof startedAt !== "string"
  ) {
    return Object.freeze({ path, detail: "a required field is missing or of the wrong type" });
  }
  // Every path of the sequence is derived from the slug, and the derivation
  // trims: a slug with a space around it would name another marker's files.
  if (!isValidSlug(slug) || slug.trim() !== slug) {
    return Object.freeze({ path, detail: `the slug ${JSON.stringify(slug)} names no proposal` });
  }
  // A marker speaks for the proposal its file is named after. Any other
  // name is a copy a sync made of a marker, perhaps one resolved long ago.
  if (basename(path) !== `${slug}${JOURNAL_SUFFIX}`) {
    return Object.freeze({
      path,
      detail: `the file name does not match its slug '${slug}', so this is a copy of a marker`,
    });
  }
  const recordedPath = raw["materialized_path"];
  const materializedPath =
    typeof recordedPath === "string" ? inSpellingOf(vault, recordedPath) : undefined;
  const priorContentPath = raw["prior_content_path"];
  const skillsRoot = raw["skills_root"];
  const recordedSkillsRoot =
    typeof skillsRoot === "string" && skillsRoot.length > 0 ? skillsRoot : undefined;
  const materializedExisted = raw["procedure_existed"] === true;
  // The rollback's rmSync is the one sink a hand-edited path reaches with
  // no at-use guard in front of it. The restore branch validates its own
  // target (security audit M4), and once the target existed mid-sequence
  // the path feeds nothing else - so the parse boundary refuses an
  // unproducible path exactly where the deletion sink reads it, against
  // the skills root the marker itself records when present, else the
  // default resolution.
  if (!materializedExisted && materializedPath !== undefined && materializedPath.length > 0) {
    const refusal = refusedMaterializedPathDetail(
      materializedPath,
      vault,
      slug,
      recordedSkillsRoot ?? defaultSkillsRoot,
      recordedSkillsRoot !== undefined,
    );
    if (refusal !== null) return Object.freeze({ path, detail: refusal });
  }
  return Object.freeze({
    slug,
    id,
    phase: phase as SkillAcceptPhase,
    startedAt,
    acceptedExisted: raw["accepted_existed"] === true,
    materializedExisted,
    ...(materializedPath !== undefined && materializedPath.length > 0 ? { materializedPath } : {}),
    ...(recordedSkillsRoot !== undefined ? { skillsRoot: recordedSkillsRoot } : {}),
    ...(typeof priorContentPath === "string" && priorContentPath.length > 0
      ? { priorContentPath }
      : {}),
  });
}

/**
 * The DEFAULT skills root, used by the parse-time guard when a marker
 * records no root of its own: the configured override, else the vault's
 * own skills subtree. The same resolution a legacy accept performed, so
 * the guard admits exactly the paths such an accept can write.
 */
function resolveJournalSkillsRoot(vault: string): string {
  return resolveSkillsDir() ?? defaultSkillsDir(vault);
}

/**
 * The parse-time refusal for a journal-supplied `materialized_path` on a
 * marker whose target did not exist (the rollback's deletion shape), or
 * null when the accept sequence itself could have written it. Inside the
 * vault {@link isAcceptTargetInVault} says which files those are.
 *
 * `skillsRoot` is the root the marker itself recorded when it names one,
 * else the default resolution; `skillsRootRecorded` says which. A value
 * the module cannot have produced is refused at the boundary both readers
 * share, before any recovery touches the filesystem: a relative value (the
 * module writes only absolute paths), or an absolute path resolving
 * outside the vault and that root - except on a LEGACY marker, where the
 * one shape recovery cannot re-derive stays admissible: a `mature_page`
 * materialization under a caller's override skills root the marker cannot
 * name, recognized as an absolute path ending in the skill page filename
 * (this also keeps legacy markers readable across a skills-dir config
 * change between accept and recovery). A marker that records its root
 * needs no such escape: its recorded root bounds the materialize tree, and
 * only the module's own shape inside it is admitted.
 */
function refusedMaterializedPathDetail(
  value: string,
  vault: string,
  slug: string,
  skillsRoot: string,
  skillsRootRecorded: boolean,
): string | null {
  if (!isAbsolute(value)) {
    return (
      `materialized_path '${value}' is not an absolute path; the accept sequence writes only ` +
      "absolute paths, so this marker was hand-edited and is not a recovery input"
    );
  }
  if (isLexicallyInside(value, vault)) {
    if (isAcceptTargetInVault(value, vault, slug)) return null;
    return (
      `materialized_path '${value}' is neither the procedure page of '${slug}' nor a materialized ` +
      `${SKILL_FILE_NAME} path of the vault; a hand-edited journal is not a recovery input`
    );
  }
  if (isLexicallyInside(value, skillsRoot)) {
    if (!skillsRootRecorded) return null;
    if (basename(value) === SKILL_FILE_NAME) return null;
  } else if (!skillsRootRecorded && basename(value) === SKILL_FILE_NAME) {
    return null;
  }
  return skillsRootRecorded
    ? `materialized_path '${value}' resolves outside the vault and the skills root the accept ` +
        `recorded (${skillsRoot}) and is not a materialized ${SKILL_FILE_NAME} path; ` +
        "a hand-edited journal is not a recovery input"
    : `materialized_path '${value}' resolves outside the vault and the skills root ` +
        `(${skillsRoot}) and is not a materialized ${SKILL_FILE_NAME} path; a hand-edited ` +
        "journal is not a recovery input";
}

/**
 * Whether the accept of `slug` can have written `target`, a file of `vault`:
 * its procedure page (`procedurePath`), or a skill page of a skills root kept
 * in the vault. Any other file there is a page of the user or of the brain,
 * and the journal, which a sync brings along, is no word to change one on.
 */
function isAcceptTargetInVault(target: string, vault: string, slug: string): boolean {
  return (
    basename(target) === SKILL_FILE_NAME ||
    resolve(target) === resolve(vault, BRAIN_PROCEDURES_REL, `proc-${slug}.md`)
  );
}

/**
 * Lexical containment of `target` inside `root`: `path.resolve`
 * normalisation plus the platform separator, for the parse-time guard and
 * the judgement of a rollback alike.
 */
function isLexicallyInside(target: string, root: string): boolean {
  const resolvedTarget = resolve(target);
  const resolvedRoot = resolve(root) + sep;
  return resolvedTarget.startsWith(resolvedRoot);
}
