/**
 * Delete and search by exact source file (C6 / t_edde2198).
 *
 * When a benchmark file, log, or accidental import pollutes a Brain, the
 * operator needs to (a) find every derived entry that traces back to one
 * EXACT source path and (b) surgically remove those entries — including
 * the ingest index artifacts (the per-source summary page and the
 * content-manifest entry) — without re-mining the vault or hand-chasing
 * summary pages.
 *
 * Three surfaces, one shared tracer:
 *   - {@link searchBySourceFile} — read-only. Every Brain page that traces
 *     to the exact source.
 *   - {@link deleteBySource} — DRY-RUN BY DEFAULT. Reports the blast radius
 *     and deletes nothing. With `confirm`, removes the derived entries and
 *     the index artifacts; original user notes are removed ONLY with an
 *     explicit `includeOriginals`. Every confirmed cleanup writes a
 *     `source_invalidation` continuity record (auditable).
 *   - {@link traceNoteDerivations} — read-only. The same classification
 *     run for a NOTE path rather than an imported source, so
 *     `noteLifecycle`'s `--delete-linked` cascade decides "derived solely
 *     from this" with this module's rule instead of a second one of its
 *     own. It removes nothing; the caller owns the ladder.
 *
 * Provenance a page can carry back to a source:
 *   - frontmatter `source_path` (the ingest summary page, kind
 *     `brain-source`),
 *   - frontmatter `session_ref` (a session-derived signal),
 *   - a `[[source]]` wikilink in the frontmatter `source` array or in the
 *     page body's `## Sources` provenance section,
 *   - a preference `evidenced_by` link to a signal that itself derives
 *     from the source (transitive fold).
 *
 * Blast-radius safety. A page is only auto-DELETED when it is a
 * single-purpose derived file that traces SOLELY to this source:
 *   - a per-item derivation page (summary / signal / preference / entity /
 *     retired), AND
 *   - it co-references no OTHER source (a signal citing a second source, or
 *     a preference folded from a second signal, is REPORTED, never
 *     deleted).
 * Everything else that merely mentions the source — daily logs, research
 * reports, MOCs, any aggregate surface — is reported as a protected
 * mention so the operator can hand-edit it. This is the "never remove more
 * than intended" guarantee the dry-run report exists to make good on.
 */

import { realPathOf } from "../fs/index.ts";
import {
  assertPageNotLocked,
  isLockedPageFile,
  LockedPageError,
  UnreadablePageError,
} from "../fs-atomic.ts";
import { requirePlatformDirsEnv, type PlatformDirsEnv } from "../paths/index.ts";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  type Stats,
} from "node:fs";
import { join, posix, sep } from "node:path";

import type { FrontmatterMap } from "../text/index.ts";
import type { DestructiveSnapshotGate } from "../brain/types.ts";
import {
  assertOutsideCore,
  canonicalNotePath,
  closedToWriters,
  CoreFolderError,
  ensureInsideVault,
  realpathInsideVault,
  realVaultRelative,
  refusalOfWriters,
  vaultRelative,
} from "../path-safety.ts";
import { formatFrontmatter, parseFrontmatter } from "../vault.ts";
import { AUTHORITY_FIELD } from "../store-engine/index.ts";
import { PREFERENCE_REMOVE_KIND } from "../store/constants.ts";
import {
  assertLaneWrite,
  lanePageExists,
  listLaneTree,
  parseLanePage,
  readLaneText,
  removeLanePage,
} from "../store/lane-pages.ts";
import { isStoreOnly } from "../store/store-only.ts";
import { assertNoteVaultForWrite } from "../vault-adapter/index.ts";
import { stripBrainIdPrefix } from "../brain/wikilink.ts";
import { appendedBeforeFailure, type AppendResult } from "../store/appender.ts";
import { authorityFromOrigin, type DualWriteRecord } from "../store/dual-write.ts";
import { LANE_ENTRY_REMOVE_KIND } from "../store/lane-records.ts";
import { LaneEntryWithheldError, storeWriteAtReach } from "../store/lane-reach-guard.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { withOperationPrivacy } from "../store/operation-scope.ts";
import { storeWrite } from "../store/store-write.ts";
import { signalRemovals } from "../rules/signal-state.ts";
import {
  storeMemoryPageAt,
  storeRecordPages,
  type StoreMemoryPage,
} from "../rules/memory-pages.ts";
import {
  BRAIN_ENTITIES_REL,
  BRAIN_INBOX_REL,
  BRAIN_PREFERENCES_REL,
  BRAIN_REPORTS_REL,
  BRAIN_RETIRED_REL,
  BRAIN_SOURCES_REL,
} from "../brain/path-constants.ts";
import { brainDirs } from "../brain/paths.ts";
import {
  archivesCited,
  discardSourceArchive,
  orphanedArchiveEntries,
  citedArchive,
  stampedArchiveHashes,
  type ArchiveCleanupEntry,
} from "./provenance/source-archive.ts";
import { BRAIN_SOURCE_KIND } from "./ingest/ingest.ts";
import {
  namesPlaceInVault,
  normalizeSourceIdentity,
  vaultShapedIdentity,
} from "./intake/source-trust.ts";
import {
  hashFile,
  manifestPath,
  readManifest,
  writeManifestAtomic,
} from "./ingest/content-manifest.ts";
import { appendContinuitySourceInvalidation } from "../audit/continuity/store.ts";
import { isoSecond } from "../paths/index.ts";
import {
  classifyRecoverability,
  type DestructiveBlastRadius,
  type RecoverabilityVerdict,
} from "../paths/index.ts";
import type { SourceCleanupEffects } from "../brain/notes/index.ts";
import { outranksRemoval, withRuleState } from "../rules/rule-state-place.ts";
import { stringArrayField, wikilinkTarget } from "./source-links.ts";
import { BRAIN_RETIRED_REASON, BRAIN_SNAPSHOT_REASON } from "../brain/types.ts";
import { refuseDocumentDeny } from "../rules/write-disposition.ts";
import type { WriteSubject } from "../rules/index.ts";
import { REVIEW_LANE } from "../paths/index.ts";
import {
  assertCleanupFilesShown,
  assertCleanupMembersAtReach,
  laneRemovals,
  readBackLaneRemovals,
  type CleanupRecord,
} from "./source-cleanup-reach.ts";
import type { ForgottenSources, PageMark, SourceFolder } from "./source-scope.ts";

/** How a page was found to trace back to the source. */
export type SourceCleanupMatch = "source_path" | "session_ref" | "wikilink" | "evidenced_by";

/** The shared empty failure list a dry run (and every clean run) reports. */
const NO_FAILURES: ReadonlyArray<SourceCleanupFailure> = Object.freeze([]);

/** Coarse classification of the referencing page, by its home directory. */
export type SourceCleanupKind =
  | "summary"
  | "signal"
  | "preference"
  | "entity"
  | "retired"
  | "report"
  | "log"
  | "other";

export interface SourceCleanupEntry {
  /** Vault-relative POSIX path of the referencing page. */
  readonly path: string;
  /** Frontmatter `id` when present, else the file basename (no extension). */
  readonly id: string;
  readonly kind: SourceCleanupKind;
  readonly match: SourceCleanupMatch;
  /** True for the ingest summary page — an index artifact, always purged. */
  readonly isIndexArtifact: boolean;
  /**
   * True when the page is a single-purpose derived file tracing SOLELY to
   * this source and is therefore safe to auto-delete on `confirm`. False
   * for aggregate surfaces and shared-derivation pages (reported only).
   */
  readonly deletable: boolean;
}

/**
 * A traced entry plus the one thing a NOTE delete needs and a source
 * delete does not.
 *
 * The extra field is on this type rather than on
 * {@link SourceCleanupEntry} deliberately: `deleteBySource`'s payload is
 * pinned byte-for-byte by
 * `tests/core/brain/gates/recoverability.test.ts`, and its rule is
 * long-settled. Only {@link traceNoteDerivations} reports it.
 */
export interface NoteDerivationEntry extends SourceCleanupEntry {
  /**
   * True when the page names the subject in STRUCTURED provenance - a
   * `source_path`, a `session_ref`, a `source:` link, or the
   * `evidenced_by` fold - rather than only mentioning it in prose.
   *
   * {@link tracesSolelyToSource} is vacuously true for a page carrying no
   * `source:` array at all, so `deletable` alone cannot tell a derivation
   * from a paragraph that happens to write `[[Note]]`. The
   * `--delete-linked` cascade requires this as well before it will put a
   * Brain page in a deletion set.
   */
  readonly structuredProvenance: boolean;
  /** The traced signals a rule rests on, by path: it stays where one of them does. */
  readonly evidence: ReadonlyArray<string>;
}

/**
 * One per-entry removal failure: the vault-relative path that stayed on disk
 * and the named fs error, so a retry knows exactly what is left.
 */
export interface SourceCleanupFailure {
  readonly path: string;
  readonly message: string;
  /** The errno code the removal failed with, when the error carried one. */
  readonly code?: string;
}

/** An original file that stays, with the reason. */
export interface KeptOriginal {
  readonly path: string;
  readonly reason: string;
}

/** An entry a forget of a folder leaves, with the reason. */
export interface StayingEntry {
  readonly path: string;
  readonly id: string;
  readonly kind: SourceCleanupKind;
  readonly reason: string;
}

/** What the forget of a folder says beside the plan every forget has. */
export interface FolderPurge {
  /**
   * The hash of the plan, which the confirmation has to name; `null` when a
   * part of the brain could not be read, so nothing can be confirmed.
   */
  readonly hash: string | null;
  /** How many entries of each kind go. */
  readonly counts: Readonly<Partial<Record<SourceCleanupKind, number>>>;
  /** The entries that name a file of the folder and stay. */
  readonly staying: ReadonlyArray<StayingEntry>;
  /** The rows of the ingest manifest that go. */
  readonly rows: ReadonlyArray<string>;
  /** The rows a confirmed run left, with the reason. */
  readonly keptRows: ReadonlyArray<KeptOriginal>;
  /** Links under `Brain/` into a folder of version control or keys; nothing there is read or removed. */
  readonly closed: ReadonlyArray<string>;
  /** What a last look after the removal still finds of the folder. */
  readonly left: ReadonlyArray<string>;
}

export interface SourceCleanupPlan {
  /** Canonical form of the queried source, or the folder. */
  readonly source: string;
  /** False on a dry run (the default); true only when `confirm` was set. */
  readonly confirmed: boolean;
  readonly includeOriginals: boolean;
  /** Single-purpose derived entries removed (or that would be) on confirm. */
  readonly derived: ReadonlyArray<SourceCleanupEntry>;
  /** Referencing pages reported but NOT auto-deleted (aggregates / shared). */
  readonly mentions: ReadonlyArray<SourceCleanupEntry>;
  /**
   * Originals no cleanup removes, whatever the caller asked for: files in a
   * version control or key folder of the vault, by name or through a link.
   * Absent when there is none.
   */
  readonly keptOriginals?: ReadonlyArray<KeptOriginal>;
  /**
   * The names of sources that led to no file, or to more than one, each as it
   * is stated and with the reason. No file is removed for one. Absent when
   * there is none.
   */
  readonly unresolvedOriginals?: ReadonlyArray<KeptOriginal>;
  /** Original source file(s) outside `Brain/`; removed only with includeOriginals. */
  readonly originals: ReadonlyArray<string>;
  /**
   * The archived texts that no page cites once the entries are gone; after a
   * confirmed run those it discarded. Absent when there is none.
   */
  readonly archives?: ReadonlyArray<ArchiveCleanupEntry>;
  /**
   * The archived texts that stay because another page cites them. Absent when
   * there is none, and below local reach, where that page may be one the caller
   * is not shown.
   */
  readonly keptArchives?: ReadonlyArray<KeptOriginal>;
  /**
   * Manifest key for the source, when the content manifest tracks it. Rows an
   * earlier version kept for other spellings of the same path go with it.
   */
  readonly manifestEntry: string | null;
  /** Paths actually removed this run (empty on a dry run). */
  readonly deleted: ReadonlyArray<string>;
  /**
   * Per-entry removal failures this run, with the named fs error (empty on a
   * dry run and on a clean run). One blocked file never aborts the cleanup:
   * every remaining entry is still attempted, the failures are reported here
   * with the failed paths left on disk, and the audit record counts both
   * sides honestly.
   */
  readonly failed: ReadonlyArray<SourceCleanupFailure>;
  /**
   * On a switched machine, the parts of the brain store the trace could
   * not read (`<partition>/<shard>` of an unreadable `events` shard, or a
   * record whose body has not arrived). A record there may derive from the
   * source too, so a run that carries this field is not a complete
   * forget, whatever `failed` says. Absent when the trace read everything.
   */
  readonly unreachable?: ReadonlyArray<string>;
  readonly manifestEntryRemoved: boolean;
  /** Id of the audit continuity record, when one was written. */
  readonly auditRecordId: string | null;
  /**
   * Run id of the pre-deletion snapshot taken behind the D1 gate, or
   * null when none was taken (a dry run, or a confirmed run with nothing
   * to delete). This is the recovery point the operator can roll back to
   * FOR THE PART OF THE DELETION IT COVERS - see {@link recoverability}.
   */
  readonly snapshotRunId: string | null;
  /** Absolute path of the snapshot archive, paired with {@link snapshotRunId}. */
  readonly snapshotPath: string | null;
  /**
   * What that recovery point is actually worth for this run.
   *
   * `--include-originals` is the reason this field exists. An original is
   * only ever returned when it lies OUTSIDE `Brain/` (see
   * {@link originalAt}), and the snapshot archive holds top-level
   * entries under `Brain/` and nothing else. So a confirmed run with that
   * flag deletes files no archive has ever held while reporting a
   * `snapshotRunId` beside them - a response that reads as fully
   * reversible and is not. The verdict names the uncovered lane instead
   * of leaving the caller to infer it.
   */
  readonly recoverability: RecoverabilityVerdict;
  /** Total referencing pages + originals (the reported blast radius). */
  readonly blastRadius: number;
  /** Present when a folder is forgotten. */
  readonly purge?: FolderPurge;
}

/** Why the forget of a folder is refused. */
export type SourceFolderRefusal = "no-scope" | "hash-missing" | "plan-changed" | "unread";

/** The forget of a folder is refused; nothing was removed. */
export class SourceFolderError extends Error {
  constructor(
    readonly code: SourceFolderRefusal,
    message: string,
  ) {
    super(message);
    this.name = "SourceFolderError";
  }
}

/** The folder `folder` as the scope of a forget; refused when it is no folder of sources. */
export async function openSourceFolder(vault: string, folder: string): Promise<SourceFolder> {
  const { sourceFolder } = await import("./source-scope.ts");
  const scope = sourceFolder(vault, folder);
  if ("refused" in scope) throw new SourceFolderError("no-scope", scope.refused);
  return scope;
}

export interface DeleteBySourceOptions {
  /** The policy operations the module reads from its caller. */
  readonly policy: import("../rules/write-disposition.ts").WriteDispositionPolicy;
  /** Platform directories of the host, for the review-disposition read. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The warning sink of the caller for the permissions document read. */
  readonly warn?: ((path: string, field: string, message: string) => void) | undefined;
  /** Required true to actually delete; absent/false = dry run. */
  readonly confirm?: boolean;
  /** Also remove the original source file(s) outside `Brain/`. */
  readonly includeOriginals?: boolean;
  /** Forget every source of this folder ({@link openSourceFolder}) instead of one source. */
  readonly scope?: SourceFolder;
  /** The hash of the preview a confirmation of a {@link scope} names. */
  readonly expectHash?: string;
  /** Injected clock for the audit record's timestamp. */
  readonly now?: Date;
  /** Agent identity recorded in the audit reason. */
  readonly agent?: string;
  /**
   * May the caller read the page or the original at this vault-relative
   * path? Asked before anything is stat-ed or deleted, so a derived page,
   * a mention, an original or a manifest entry whose source it may not
   * read is planned, counted and left on disk exactly as an absent one
   * would be. Absent includes everything (the CLI, which reads the vault
   * directly).
   */
  readonly include?: (rel: string) => boolean;
  /**
   * The credential-minted subject of the caller (write-side-trust, Task
   * 7), when the transport resolved one. It WINS over `agent` as the
   * identity the permissions document consult answers - a caller-supplied
   * agent is content attribution, never the identity a document's rules
   * answer. Absent (stdio, the CLI) the consult falls back to the config
   * identity, exactly like every other lane.
   */
  readonly subject?: WriteSubject;
}

/**
 * What names ONE subject, and the canonical form it all reduces to.
 *
 * The subject of `deleteBySource` is a source, and every path that names the
 * same file names it: a page an earlier version wrote for `./Articles/a.md`
 * is forgotten with `Articles/a.md`. An address is compared as it is written.
 *
 * A NOTE is the same subject reached from the other side, compared by its
 * path as written. Obsidian writes it two ways, `[[Projects/Note.md]]` and
 * `[[Projects/Note]]`, so a tracer that knew only the first would leave a
 * solely-derived signal unmatched and report it as a protected mention - a
 * safe answer, but the wrong one.
 *
 * The bare `[[Note]]` spelling is deliberately NOT a member of any
 * identity built here. It resolves to one note only when exactly one note
 * in the vault carries the basename (`store/links.ts:66-69`), so
 * attributing it would let a page derived from a DIFFERENT note of the
 * same name into a deletion set. The caller still reports it: the
 * note-delete surface's own inbound probe reads all three spellings.
 */
interface SourceIdentity {
  /** Canonical form of the subject's own path. */
  readonly canonical: string;
  /** The subject as the caller spelled it, for `session_ref` equality. */
  readonly sourceFile: string;
  /** Every wikilink / `source_path` spelling that names the subject, once reduced. */
  readonly canonicalSpellings: ReadonlySet<string>;
  /** The same spellings in match order, for the wikilink probes. */
  readonly spellings: ReadonlyArray<string>;
  /** What a target written on a page is reduced to before it is compared. */
  readonly reduce: (target: string) => string;
  /** Whether a link the {@link spellings} do not hold is reduced and compared too. */
  readonly reducesLinks: boolean;
  /**
   * Whether a `#` after the subject begins a heading of it. Of a subject that
   * could be an address (`example.org/a`) it could as well name another one.
   */
  readonly headingsAreOwn: boolean;
  /** Set when the subject is every source of a folder: it alone says what names one. */
  readonly folder?: SourceFolder;
}

/** What every address with a scheme holds, and no path of a file needs. */
const DOUBLED_SEPARATOR = "//";

/**
 * The path of a source that has not the shape of a place in the vault: a file
 * at its top (`notes.txt`), or below a folder that could be a host
 * (`v1.2/a.md`). Its `.` and `..` are resolved, and the answer is never empty;
 * an address stays as it is written.
 */
function resolvedAsWritten(identity: string): string {
  return identity.includes(DOUBLED_SEPARATOR) ? identity : posix.normalize(identity);
}

/** One source, whichever path names it: `deleteBySource`'s subject. */
function fileSourceIdentity(vault: string, sourceFile: string): SourceIdentity {
  // One trace meets the same few targets on many pages.
  const reduced = new Map<string, string>();
  const reduce = (target: string): string => {
    const known = reduced.get(target);
    if (known !== undefined) return known;
    // Not `sourceIdentity`: that one keeps a spelling its verdict of trust
    // rests on, and what is forgotten is the file. The vault itself reduces to
    // an empty path, which names no source: a comparison with it would take in
    // every page with a link into itself.
    const path =
      vaultShapedIdentity(vault, target) || resolvedAsWritten(normalizeSourceIdentity(target));
    reduced.set(target, path);
    return path;
  };
  const canonical = reduce(sourceFile);
  return Object.freeze({
    canonical,
    sourceFile,
    canonicalSpellings: new Set([canonical]),
    spellings: Object.freeze([canonical]),
    reduce,
    reducesLinks: true,
    // Asked of the reduced path, so that it is one answer for every spelling.
    headingsAreOwn: vaultShapedIdentity(vault, canonical) !== null,
  });
}

/** Every source of a folder: the subject of a forget with a scope. */
function folderIdentity(folder: SourceFolder): SourceIdentity {
  return Object.freeze({
    canonical: folder.folder,
    sourceFile: folder.folder,
    canonicalSpellings: new Set<string>(),
    spellings: Object.freeze([]),
    reduce: canonicalNotePath,
    reducesLinks: true,
    headingsAreOwn: false,
    folder,
  });
}

/** The `.md` suffix, matched case-insensitively as the note surfaces do. */
const MARKDOWN_SUFFIX = ".md";

/** One note path, spelled with and without its `.md` suffix. */
function noteIdentity(notePath: string): SourceIdentity {
  const canonical = canonicalNotePath(notePath);
  const bare = canonical.toLowerCase().endsWith(MARKDOWN_SUFFIX)
    ? canonical.slice(0, -MARKDOWN_SUFFIX.length)
    : canonical;
  const spellings = bare === canonical ? [canonical] : [canonical, bare];
  return Object.freeze({
    canonical,
    sourceFile: notePath,
    canonicalSpellings: new Set(spellings),
    spellings: Object.freeze(spellings),
    reduce: canonicalNotePath,
    reducesLinks: false,
    headingsAreOwn: true,
  });
}

/** Does `target` - any spelling - name this subject? */
function namesSubject(identity: SourceIdentity, target: string): boolean {
  if (identity.folder !== undefined) return identity.folder.placeOf(target) === "whole";
  return identity.canonicalSpellings.has(identity.reduce(target));
}

/** The place of the next `char` at or after a position; asked for positions that only grow. */
function nextOf(text: string, char: string): (from: number) => number {
  let at = -1;
  return (from) => {
    if (at < from) at = text.indexOf(char, from);
    if (at === -1) at = text.length;
    return at;
  };
}

/**
 * The target of every wikilink of a text, before an alias. A target holds no
 * `[`, so brackets left open before a link do not swallow it. One pass over
 * the text, so that the time follows its length.
 */
function* linkTargets(text: string): Generator<string> {
  const [open, bar, close] = [nextOf(text, "["), nextOf(text, "|"), nextOf(text, "]")];
  for (let at = text.indexOf("[["); at !== -1; at = text.indexOf("[[", at + 1)) {
    const from = at + 2;
    const end = Math.min(bar(from), close(from));
    if (end > from && open(from) > end && text.startsWith("]]", close(from))) {
      yield text.slice(from, end);
    }
  }
}

/** The mark of an alias after the target of a link, and that of a heading. */
const ALIAS_MARK = "|";
const HEADING_MARK = "#";

/** Does `text` hold a link to exactly `target`, alone, with an alias or, when asked, a heading? */
function linksTo(text: string, target: string, withHeading: boolean): boolean {
  const opened = `[[${target}`;
  const close = nextOf(text, "]");
  for (let at = text.indexOf(opened); at !== -1; at = text.indexOf(opened, at + 1)) {
    const end = at + opened.length;
    const marked = text[end] === ALIAS_MARK || (withHeading && text[end] === HEADING_MARK);
    const tail = marked ? close(end) : end;
    if (text.startsWith("]]", tail)) return true;
  }
  return false;
}

/**
 * Does a link with this target name the subject, in full or, when asked,
 * before a heading? A `#` begins a heading or is a letter of the file's name,
 * and the subject's own path tells which.
 */
function targetNamesSubject(
  identity: SourceIdentity,
  target: string,
  withHeading: boolean,
): boolean {
  // Of a folder a link counts in full when no reading of it leads elsewhere;
  // one that only partly leads there is a mention.
  if (identity.folder !== undefined) {
    const place = identity.folder.placeOf(target);
    return place === "whole" || (withHeading && place === "part");
  }
  // Reducing a path only takes segments away, and it looks at the disk.
  const { canonical } = identity;
  if (!canonicalNotePath(target).includes(canonical.slice(canonical.lastIndexOf("/") + 1))) {
    return false;
  }
  if (namesSubject(identity, target.trim())) return true;
  if (!withHeading) return false;
  let heading = target.indexOf(HEADING_MARK);
  for (let own = canonical.split(HEADING_MARK).length - 1; own > 0 && heading !== -1; own -= 1) {
    heading = target.indexOf(HEADING_MARK, heading + 1);
  }
  return heading > 0 && namesSubject(identity, target.slice(0, heading).trim());
}

/** An entry of a list that is one wikilink, its target before an alias. */
const ONE_LINK_RE = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/;

const targetOfLink = (link: string): string => ONE_LINK_RE.exec(link.trim())?.[1] ?? link.trim();

/** A source as a page or a row of the manifest names it. */
interface NamedSource {
  readonly target: string;
  /** Whether it is the target of a link, which can end in a heading and leave `.md` out. */
  readonly isLink: boolean;
}

const exactly = (path: string): NamedSource => ({ target: path, isLink: false });

const namedBy = (link: string): NamedSource => {
  const target = targetOfLink(link);
  return { target, isLink: target !== link.trim() };
};

/** The ending of a file's name: `.md`, `.pdf`, and not the `.2` of a version. */
const FILE_ENDING = /\.(?=[^.]*[a-z])[a-z0-9]{1,8}$/iu;

/**
 * The names of files that a source states in full. A link does where its name
 * has a `#` of its own and an ending behind it (`Rapport #3.pdf`): that `#`
 * begins no heading, also where the file is gone.
 */
function statedInFull({ target, isLink }: NamedSource): string[] {
  if (!isLink) return [target];
  let name = target.trim();
  while (name.includes(HEADING_MARK)) {
    if (FILE_ENDING.test(name)) return [name];
    name = name.slice(0, name.lastIndexOf(HEADING_MARK)).trim();
  }
  return [];
}

/**
 * The files of the vault a source can be, the closest reading first. A path is
 * that file and no other. Of a link the whole target comes first, then what
 * stands before each `#`, from the last one back, up to a reading that is the
 * name of a file: one with an ending, one whose `#` begins no heading, or one of
 * `known`, the files that pages and rows state in full. `.md` is added to a
 * reading without an ending alone.
 */
function filesNamed(
  vault: string,
  { target, isLink }: NamedSource,
  known: ReadonlySet<string> = new Set(),
): string[] {
  const files: string[] = [];
  let reading = target.trim();
  while (reading !== "") {
    const path = vaultShapedIdentity(vault, reading);
    const hasEnding = FILE_ENDING.test(reading);
    const names = path === null ? [] : [path];
    if (path !== null && isLink && !hasEnding) names.push(`${path}${MARKDOWN_SUFFIX}`);
    const stated = names.find((name) => known.has(name));
    if (stated !== undefined) return [...files, stated];
    files.push(...names);
    const heading = reading.lastIndexOf(HEADING_MARK);
    if (!isLink || hasEnding || heading === -1 || heading === reading.length - 1) break;
    reading = reading.slice(0, heading).trim();
  }
  return files;
}

/** Does an entry of a page's `source` list name this subject? */
function sourceLinkNamesSubject(identity: SourceIdentity, link: string): boolean {
  if (!identity.reducesLinks) return namesSubject(identity, wikilinkTarget(link));
  const target = ONE_LINK_RE.exec(link.trim())?.[1];
  return target === undefined
    ? namesSubject(identity, link.trim())
    : targetNamesSubject(identity, target, identity.headingsAreOwn);
}

/** Does `text` link to this subject, under any spelling its identity takes in? */
function linksToSubject(identity: SourceIdentity, text: string, withHeading: boolean): boolean {
  if (identity.spellings.some((spelling) => linksTo(text, spelling, withHeading))) return true;
  if (!identity.reducesLinks) return false;
  for (const target of linkTargets(text)) {
    if (targetNamesSubject(identity, target, withHeading)) return true;
  }
  return false;
}

/** Directories whose pages are per-item, single-source derived artifacts. */
const DERIVATION_DIRS: ReadonlyArray<string> = Object.freeze([
  BRAIN_SOURCES_REL,
  BRAIN_INBOX_REL,
  BRAIN_PREFERENCES_REL,
  BRAIN_ENTITIES_REL,
  BRAIN_RETIRED_REL,
]);

function stringField(meta: FrontmatterMap, key: string): string | null {
  const value = meta[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * A preference's evidence links. The writer stores the field under the
 * managed `_evidenced_by` key (with a plain `evidenced_by` on legacy
 * pages), so consult both.
 */
function evidencedByLinks(meta: FrontmatterMap): ReadonlyArray<string> {
  const managed = stringArrayField(meta, "_evidenced_by");
  return managed.length > 0 ? managed : stringArrayField(meta, "evidenced_by");
}

function classifyKind(vault: string, absPath: string): SourceCleanupKind {
  const dirs = brainDirs(vault);
  if (insideDir(absPath, join(vault, BRAIN_SOURCES_REL))) return "summary";
  if (insideDir(absPath, dirs.retired)) return "retired";
  if (insideDir(absPath, dirs.preferences)) return "preference";
  if (insideDir(absPath, dirs.inbox)) return "signal";
  if (insideDir(absPath, dirs.entities)) return "entity";
  if (insideDir(absPath, join(vault, BRAIN_REPORTS_REL))) return "report";
  if (insideDir(absPath, dirs.log)) return "log";
  return "other";
}

/** The `kind` a page of each derivation folder declares in its frontmatter. */
const DECLARED_KINDS: Partial<Record<SourceCleanupKind, string>> = Object.freeze({
  summary: BRAIN_SOURCE_KIND,
  retired: "brain-retired",
  preference: "brain-preference",
  signal: "brain-signal",
  entity: "brain-entity",
});

/** Whether the page says of itself that it is what the folder of `absPath` holds. */
function declaresItsKind(vault: string, absPath: string, meta: FrontmatterMap): boolean {
  const declared = DECLARED_KINDS[classifyKind(vault, absPath)];
  return declared !== undefined && meta["kind"] === declared;
}

function insideDir(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}${sep}`);
}

function inDerivationDir(vault: string, absPath: string): boolean {
  return DERIVATION_DIRS.some((rel) => insideDir(absPath, join(vault, rel)));
}

function readId(meta: FrontmatterMap, absPath: string): string {
  const id = stringField(meta, "id") ?? stringField(meta, "entity_id");
  if (id) return id;
  const base = absPath.slice(absPath.lastIndexOf(sep) + 1);
  return base.endsWith(".md") ? base.slice(0, -3) : base;
}

/** Why an entry stays that names a file of the folder. */
const STAYS = Object.freeze({
  notDerived: "it is no page made from one source",
  otherSource: "it names a source outside the folder",
  noSource: "it does not state its source, it only mentions the folder",
  behindLink: "it lies behind a link and does not belong to this folder of the brain",
  changed: "it changed since the preview",
  onlyStaying: "only entries that stay name it",
  rejected: "the owner rejected this rule, and the page keeps it from being learned again",
  ofOwner: "the owner wrote or ended this rule, and only the owner can remove it",
  locked: "its owner locked it",
  mayBeCited: "a part of the brain could not be read, and a page there may cite it",
  textStayed: "its archived text was not removed",
  unreadable: "it cannot be read, so nothing tells whether it changed since the preview",
});

interface RawMatch {
  readonly absPath: string;
  readonly path: string;
  readonly id: string;
  readonly kind: SourceCleanupKind;
  readonly match: SourceCleanupMatch;
  readonly isIndexArtifact: boolean;
  /**
   * Whether what the page is of can be another source: it states the path of
   * one as its own, or links to the subject only with a `#` that could belong
   * to another address.
   */
  readonly ofAnotherSource: boolean;
  /** Structured source links this page carries (signal `source` array). */
  readonly sourceLinks: ReadonlyArray<string>;
  /** Structured evidence links this page carries (preference `evidenced_by`). */
  readonly evidencedBy: ReadonlyArray<string>;
  /** {@link declaresItsKind}: asked of a page that only a link puts into its folder. */
  readonly declared: boolean;
  /** {@link isRejected} */
  readonly rejected: boolean;
  /** Every source the page states. */
  readonly stated: ReadonlyArray<NamedSource>;
}

/**
 * Classify one Brain page against the canonical source. Returns null when
 * the page does not reference the source at all. Only DIRECT references are
 * detected here (source_path / session_ref / `[[source]]` wikilink); the
 * transitive `evidenced_by` fold is resolved in a second pass once the set
 * of directly-derived signals is known.
 */
function directMatch(
  vault: string,
  absPath: string,
  identity: SourceIdentity,
  storeOnly: boolean,
  passed: {
    readonly unread: (path: string) => void;
    /** The page cites the archived text with this hash. */
    readonly cites: (hash: string, path: string) => void;
  },
): RawMatch | null {
  const page = brainPageAt(vault, absPath, storeOnly, passed.unread);
  if (page === null) return null;
  const cited = citedArchive(page.meta);
  if (typeof cited === "string") passed.cites(cited, vaultRelative(absPath, vault));
  const text = page.text;
  // Unit F: `parseFrontmatter` cannot throw (it reads inside its own try;
  // everything after is string work), so the `catch { meta = {} }` that
  // stood here was unreachable - and its intent is what the parser
  // already does, returning an empty map for a failed read, so a page
  // whose frontmatter is unavailable is still scanned as raw text.
  // Dropped lines are reported centrally; see the "Why most readers keep
  // the two-tuple form" section in src/core/vault.ts.
  const meta = page.meta;

  const kind = classifyKind(vault, absPath);
  const sourceLinks = stringArrayField(meta, "source");
  // Managed `_evidenced_by` links take precedence over the legacy plain key
  // (see evidencedByLinks). Reading only the plain key here let a preference
  // whose evidence lives in `_evidenced_by` slip past the foreign-evidence
  // guard in staysBecause and be auto-deleted as a first-pass wikilink
  // match, even when it is a shared fold.
  const evidencedBy = evidencedByLinks(meta);
  const sourcePath = stringField(meta, "source_path");
  const ofSubject = sourcePath !== null && namesSubject(identity, sourcePath);
  const sessionRef = stringField(meta, "session_ref");
  // Beside the sources of a folder a session kept as a file is one more source.
  const ofOtherFile =
    identity.folder !== undefined &&
    sessionRef !== null &&
    identity.folder.isPlace(sessionRef) &&
    !namesSubject(identity, sessionRef);
  const base = {
    absPath,
    path: vaultRelative(absPath, vault),
    id: readId(meta, absPath),
    kind,
    ofAnotherSource: (sourcePath !== null && !ofSubject) || ofOtherFile,
    sourceLinks,
    evidencedBy,
    declared: declaresItsKind(vault, absPath, meta),
    rejected: isRejected(meta),
    stated: [
      ...[sourcePath, sessionRef].flatMap((path) => (path === null ? [] : [exactly(path)])),
      ...sourceLinks.map(namedBy),
    ],
  };

  if (ofSubject) {
    return {
      ...base,
      match: "source_path",
      isIndexArtifact: meta["kind"] === BRAIN_SOURCE_KIND,
    };
  }

  if (
    sessionRef !== null &&
    (identity.folder !== undefined
      ? namesSubject(identity, sessionRef)
      : sessionRef === identity.sourceFile || identity.reduce(sessionRef) === identity.canonical)
  ) {
    return { ...base, match: "session_ref", isIndexArtifact: false };
  }

  // A source can be stated as a path without the brackets of a link.
  const statesIt =
    identity.folder !== undefined &&
    sourceLinks.some((link) => identity.folder!.placeOf(targetOfLink(link)) !== "none");
  if (statesIt || linksToSubject(identity, text, true)) {
    const inFull =
      identity.headingsAreOwn ||
      linksToSubject(identity, text, false) ||
      (statesIt && sourceLinks.some((link) => sourceLinkNamesSubject(identity, link)));
    return {
      ...base,
      match: "wikilink",
      isIndexArtifact: false,
      ofAnotherSource: base.ofAnotherSource || !inFull,
    };
  }

  return null;
}

/**
 * A directly-derived page traces SOLELY to this source when it declares no
 * OTHER structured source link. A signal whose `source` array names a
 * second source is a shared observation — reported, never auto-deleted.
 */
function tracesSolelyToSource(raw: RawMatch, identity: SourceIdentity): boolean {
  for (const link of raw.sourceLinks) {
    if (!sourceLinkNamesSubject(identity, link)) return false;
  }
  return true;
}

/**
 * Does the page declare the subject as its PROVENANCE, or does it merely
 * mention it?
 *
 * Every match except `wikilink` is structured by construction: a
 * `source_path`, a `session_ref` and the `evidenced_by` fold are all
 * frontmatter this project writes. A wikilink match is structured only
 * when one of the page's own `source:` links names the subject - the same
 * spelling in a paragraph of prose is a reference, not a derivation, and
 * {@link tracesSolelyToSource} cannot tell the two apart because a page
 * with no `source:` array satisfies it vacuously.
 */
function hasStructuredProvenance(raw: RawMatch, identity: SourceIdentity): boolean {
  if (raw.match !== "wikilink") return true;
  return raw.sourceLinks.some((link) => sourceLinkNamesSubject(identity, link));
}

/** Whether the owner rejected the rule of a page: it then holds new signals of its topic off. */
const isRejected = (meta: FrontmatterMap): boolean =>
  stringField(meta, "user_rejected_reason") !== null ||
  meta["retired_reason"] === BRAIN_RETIRED_REASON.userRejected;

/** A rule, live or retired: a page that is traced by the signals it rests on. */
const isRule = ({ kind }: { readonly kind: SourceCleanupKind }): boolean =>
  kind === "preference" || kind === "retired";

/** The id of a rule in the store, in both lives: a retired page's id (`ret-<slug>`) names no record. */
const ruleId = ({ id }: { readonly id: string }): string => `pref-${stripBrainIdPrefix(id)}`;

interface Traced {
  readonly derived: ReadonlyArray<SourceCleanupEntry>;
  readonly mentions: ReadonlyArray<SourceCleanupEntry>;
  /**
   * Vault-relative paths of the pages that named the subject in
   * structured provenance. Carried beside the two lists rather than on
   * the entries so `deleteBySource`'s payload keeps the exact shape it
   * shipped with; {@link traceNoteDerivations} is the one reader.
   */
  readonly structured: ReadonlySet<string>;
  /** The traced signals each rule rests on, by path, beside the lists for the same reason. */
  readonly evidence: ReadonlyMap<string, ReadonlyArray<string>>;
  /** Why each mention stays, by path. */
  readonly reasons: ReadonlyMap<string, string>;
  /** The sources each entry was made from, by path; those of a rule are its signals'. */
  readonly stated: ReadonlyMap<string, ReadonlyArray<NamedSource>>;
  /** The pages that cite an archived text, by its hash, behind a linked folder too. */
  readonly citing: ReadonlyMap<string, ReadonlyArray<string>>;
  /** Links the walk did not follow, into a folder closed to every writer. */
  readonly closed: ReadonlyArray<string>;
  /** The pages and folders of a machine without the store that could not be read. */
  readonly unread: ReadonlyArray<string>;
}

/**
 * Walk `Brain/` and classify every page referencing the source into the
 * deletable-derived set and the reported-only mentions set. Deterministic:
 * both lists are sorted by vault-relative path.
 *
 * `removes` says of a deletable signal whether the caller will remove it: a
 * rule goes with its evidence only where every signal of it goes.
 */
function traceReferences(
  vault: string,
  identity: SourceIdentity,
  removes: (raw: RawMatch) => boolean = () => true,
  lockedStays = true,
): Traced {
  const root = brainDirs(vault).brain;
  // Decided once per trace: every page of both passes is read the same way.
  const storeOnly = isStoreOnly({ vault });
  const rawMatches: RawMatch[] = [];
  const closed = new Set<string>();
  const unread = new Set<string>();
  const cannotRead = (path: string): void => void unread.add(vaultRelative(path, vault));
  const citing = new Map<string, string[]>();
  const cites = (hash: string, path: string): void =>
    void citing.set(hash, [...(citing.get(hash) ?? []), path]);
  const walk = (): string[] =>
    walkBrainMarkdown(vault, root, storeOnly, {
      closed: (path) => closed.add(vaultRelative(path, vault)),
      unread: cannotRead,
    });
  if (storeOnly || existsSync(root)) {
    for (const absPath of walk()) {
      const m = directMatch(vault, absPath, identity, storeOnly, { unread: cannotRead, cites });
      if (m !== null) rawMatches.push(m);
    }
  }

  // Second pass: a preference folded SOLELY from directly-derived signals
  // is itself a derived entry. One evidenced by any foreign signal is a
  // shared fold — reported, never auto-deleted. That holds for a retired rule
  // as well, which a restore could bring back with its words.
  const derivedSignalIds = new Set(
    rawMatches.filter((m) => m.kind === "signal" && !m.ofAnotherSource).map((m) => m.id),
  );
  // The signals of the folder a run that stopped had removed already.
  const forgotten: ReadonlyMap<string, ForgottenSources> =
    storeOnly && identity.folder !== undefined
      ? identity.folder.forgottenSignals((link) => sourceLinkNamesSubject(identity, link))
      : new Map();
  for (const id of forgotten.keys()) derivedSignalIds.add(id);
  const alreadyMatched = new Set(rawMatches.map((m) => m.absPath));
  // Signals of the inbox that stay (a retired or a staged one is no evidence).
  // Two files can carry one id; the store holds it once.
  const keptSignalIds =
    storeOnly || derivedSignalIds.size === 0 ? new Set<string>() : otherInboxIds(vault, rawMatches);
  if (storeOnly || existsSync(root)) {
    for (const absPath of walk()) {
      if (alreadyMatched.has(absPath)) continue;
      const kind = classifyKind(vault, absPath);
      if (!isRule({ kind })) continue;
      // Unit F: unreachable `catch { continue }` removed - see directMatch
      // above. An unreadable page yields an empty map, so it has no
      // `_evidenced_by` links and falls out on the next line exactly as
      // the dead branch intended.
      const meta = brainPageAt(vault, absPath, storeOnly)?.meta ?? {};
      const evidencedBy = evidencedByLinks(meta);
      const targets = evidencedBy.map((link) => wikilinkTarget(link));
      if (targets.length === 0) continue;
      if (!targets.some((t) => derivedSignalIds.has(t))) continue;
      rawMatches.push({
        absPath,
        path: vaultRelative(absPath, vault),
        id: readId(meta, absPath),
        kind,
        match: "evidenced_by",
        isIndexArtifact: false,
        ofAnotherSource: false,
        sourceLinks: [],
        evidencedBy,
        declared: declaresItsKind(vault, absPath, meta),
        rejected: isRejected(meta),
        stated: [],
      });
    }
  }

  // A page a link brings in from outside the vault is not this vault's to
  // remove: it is named beside the other pages to edit by hand. So is one that
  // only a link puts into its folder and that does not say it belongs there,
  // and one that is itself a link: its removal would leave the text.
  const isOurs = (raw: RawMatch): boolean =>
    storeOnly ||
    (realpathInsideVault(raw.absPath, vault) &&
      statOf(raw.absPath, lstatSync)?.isSymbolicLink() !== true &&
      (raw.isIndexArtifact ||
        raw.declared ||
        realPathOf(raw.absPath) === join(realPathOf(vault), raw.path)));
  // A signal that stays keeps the rules that rest on it, also where another
  // page with its id goes.
  const removedSignalIds = new Set<string>(forgotten.keys());
  const reasonOf = (raw: RawMatch): string | null =>
    isOurs(raw)
      ? staysBecause(vault, raw, identity, removedSignalIds, lockedStays)
      : (refusalOfWriters(vault, raw.absPath) ?? STAYS.behindLink);
  for (const raw of rawMatches) {
    if (raw.kind !== "signal") continue;
    const goes = reasonOf(raw) === null && removes(raw);
    (goes ? removedSignalIds : keptSignalIds).add(raw.id);
  }
  for (const id of keptSignalIds) removedSignalIds.delete(id);
  const derived: SourceCleanupEntry[] = [];
  const mentions: SourceCleanupEntry[] = [];
  const structured = new Set<string>();
  const evidence = new Map<string, string[]>();
  const reasons = new Map<string, string>();
  const stated = new Map<string, ReadonlyArray<NamedSource>>();
  for (const raw of rawMatches) {
    stated.set(raw.path, raw.stated);
    if (isRule(raw)) {
      const signals = new Set(raw.evidencedBy.map((link) => wikilinkTarget(link)));
      const held = rawMatches.filter((m) => m.kind === "signal" && signals.has(m.id));
      evidence.set(
        raw.path,
        held.map((m) => m.path),
      );
      const gone = [...signals].flatMap((id) => {
        const { links = [], files = [] } = forgotten.get(id) ?? {};
        return [...links.map(namedBy), ...files.map(exactly)];
      });
      stated.set(raw.path, [...raw.stated, ...held.flatMap((m) => m.stated), ...gone]);
    }
    const reason = reasonOf(raw);
    const deletable = reason === null;
    if (reason !== null) reasons.set(raw.path, reason);
    const entry: SourceCleanupEntry = {
      path: raw.path,
      id: raw.id,
      kind: raw.kind,
      match: raw.match,
      isIndexArtifact: raw.isIndexArtifact,
      deletable,
    };
    if (hasStructuredProvenance(raw, identity)) structured.add(entry.path);
    (deletable ? derived : mentions).push(entry);
  }
  return {
    derived: derived.toSorted(byPath),
    mentions: mentions.toSorted(byPath),
    structured,
    evidence,
    reasons,
    stated,
    citing,
    closed: [...closed].toSorted(),
    unread: [...unread].toSorted(),
  };
}

/**
 * The ids of the inbox pages that are none of the traced signals. The inbox is
 * read by its own paths, as the pass that counts its signals reads it: the
 * walk of the whole brain names a page that a link brings in by its plain path,
 * and does not enter a closed folder, where nothing is removed either.
 */
function otherInboxIds(vault: string, traced: ReadonlyArray<RawMatch>): Set<string> {
  const signals = new Set(
    traced.filter((raw) => raw.kind === "signal").map((raw) => realPathOf(raw.absPath)),
  );
  const ids = new Set<string>();
  for (const [real, path] of markdownBelow(vault, brainDirs(vault).inbox, () => true)) {
    if (!signals.has(real)) ids.add(readId(parseFrontmatter(path)[0], path));
  }
  return ids;
}

function byPath(a: SourceCleanupEntry, b: SourceCleanupEntry): number {
  return a.path.localeCompare(b.path);
}

/** Why a page of this vault is not auto-deleted with the subject, or `null` when it is. */
function staysBecause(
  vault: string,
  raw: RawMatch,
  identity: SourceIdentity,
  removedSignalIds: ReadonlySet<string>,
  lockedStays: boolean,
): string | null {
  // A page behind a link can be a note of the vault, and that its owner locked.
  if (lockedStays && !isStoreOnly({ vault }) && isLockedPageFile(raw.absPath)) return STAYS.locked;
  // The ingest summary page is always an index artifact to purge; with a whole
  // folder only one that names no source outside of it.
  if (raw.isIndexArtifact && identity.folder === undefined) return null;
  // Only per-item derivation pages are ever auto-deleted.
  if (!inDerivationDir(vault, raw.absPath)) return STAYS.notDerived;
  // No restore brings a rejected rule back, and without its page the next
  // signals on its topic would make it again: the owner's decision stays.
  if (raw.kind === "retired" && raw.rejected) return STAYS.rejected;
  // The store keeps what the owner decided over the removal of an agent.
  if (
    isRule(raw) &&
    isStoreOnly({ vault }) &&
    outranksRemoval(ruleId(raw), authorityFromOrigin())
  ) {
    return STAYS.ofOwner;
  }
  // A link does not make the page of another source this source's.
  if (raw.ofAnotherSource) return STAYS.otherSource;
  // An entry that states no source traces to every one it mentions: enough for
  // a source named by itself, and too little for a folder.
  if (identity.folder !== undefined) {
    const states =
      raw.sourceLinks.length > 0 ||
      (isRule(raw) && raw.evidencedBy.length > 0) ||
      hasStructuredProvenance(raw, identity);
    if (!states) return STAYS.noSource;
  }
  // A signal citing a second source is a shared observation — report it.
  if (!tracesSolelyToSource(raw, identity)) return STAYS.otherSource;
  // A preference folded from any foreign signal is a shared fold — report it.
  // This holds however the preference was first matched: a second-pass
  // `evidenced_by` fold OR a first-pass `[[source]]` wikilink match that also
  // carries evidence links. Keying only on match === "evidenced_by" let a
  // wikilink-matched shared preference reach `--confirm` deletion.
  if (isRule(raw) && raw.evidencedBy.length > 0) {
    const stays = raw.evidencedBy
      .map((link) => wikilinkTarget(link))
      .find((target) => !removedSignalIds.has(target));
    if (stays !== undefined) return `it rests on ${stays}, which stays`;
  }
  return null;
}

/**
 * A `Brain/` page as this scan reads it, its raw text and frontmatter: the
 * file on an unswitched machine; on a store-only one the page a lane entry
 * or a memory record (preference, retired, signal) renders. `null` for a
 * page that is not there.
 */
function brainPageAt(
  vault: string,
  absPath: string,
  storeOnly: boolean,
  unread: (path: string) => void = () => {},
): { readonly text: string; readonly meta: FrontmatterMap } | null {
  if (!storeOnly) {
    let text: string;
    try {
      text = readFileSync(absPath, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") unread(absPath);
      return null;
    }
    return { text, meta: parseFrontmatter(absPath)[0] };
  }
  const memory = storeMemoryPageAt(vault, vaultRelative(absPath, vault));
  if (memory !== null) {
    return { text: formatFrontmatter(memory.meta, memory.body), meta: memory.meta };
  }
  const text = readLaneText(vault, absPath);
  return text === null ? null : { text, meta: parseLanePage(vault, absPath)[0] };
}

/**
 * Every `.md` page under `root`: a walk of the tree on an unswitched
 * machine; on a store-only one the lane entries and the memory records'
 * pages, by the paths they had in the legacy tree. Dot folders are skipped
 * in both, as the walk skips them. The version control and key folders of the
 * vault are not entered through a link.
 */
function walkBrainMarkdown(
  vault: string,
  root: string,
  storeOnly: boolean,
  passed: {
    /** A link into a closed folder, which is not followed. */
    readonly closed: (path: string) => void;
    /** A folder that could not be listed. */
    readonly unread: (path: string) => void;
  },
): string[] {
  if (storeOnly) {
    const memory = storeRecordPages(vault, { signalStates: "all" }).map((page) =>
      join(vault, ...page.rel.split("/")),
    );
    const lanes = listLaneTree(vault, root);
    return [...new Set([...memory, ...lanes])]
      .filter(
        (path) =>
          !vaultRelative(path, vault)
            .split("/")
            .some((seg) => seg.startsWith(".")),
      )
      .toSorted();
  }
  const follows = (link: string): boolean => {
    const isClosed = closedToWriters(vault, link);
    if (isClosed) passed.closed(link);
    return !isClosed;
  };
  const pages = markdownBelow(vault, root, follows, passed.unread);
  return [...pages.values()].toSorted();
}

/**
 * The `.md` files below `root`, each real file once, with the path that names
 * it: its plain path where it has one below `root`, unless the path through a
 * linked folder and the page itself both say what it is (`Brain/inbox` a link
 * to `Brain/shared`, and a signal in there). `follows` says of a link whether
 * the walk goes where it leads.
 */
function markdownBelow(
  vault: string,
  root: string,
  follows: (link: string) => boolean,
  unread: (path: string) => void = () => {},
): ReadonlyMap<string, string> {
  const pages = new Map<string, string>();
  const links: string[] = [];
  const seen = new Set<string>();
  const take = (full: string, real: string, isDirectory: boolean, isFile: boolean): void => {
    if (!isDirectory) {
      if (!isFile || !full.endsWith(".md")) return;
      const known = pages.get(real);
      if (known === undefined || (isWhatLinkSays(full, known) && !links.includes(full))) {
        pages.set(real, full);
      }
      return;
    }
    // A folder is read once for each kind its path gives the pages in it.
    const visit = `${classifyKind(vault, full)}\0${real}`;
    if (seen.has(visit)) return;
    seen.add(visit);
    let names: string[];
    try {
      names = readdirSync(full).toSorted();
    } catch {
      unread(full);
      return;
    }
    for (const name of names) {
      if (name.startsWith(".")) continue;
      const path = join(full, name);
      const st = statOf(path, lstatSync);
      if (st === null) continue;
      if (st.isSymbolicLink()) links.push(path);
      else take(path, join(real, name), st.isDirectory(), st.isFile());
    }
  };
  const isWhatLinkSays = (path: string, known: string): boolean =>
    classifyKind(vault, known) === "other" &&
    declaresItsKind(vault, path, parseFrontmatter(path)[0]);
  // The links last, so a page keeps its plain path; those met below a linked
  // folder join the end of the list.
  links.push(root);
  for (const link of links) {
    const st = statOf(link, statSync);
    if (st === null || !follows(link)) continue;
    let real: string;
    try {
      real = realpathSync(link);
    } catch {
      continue;
    }
    take(link, real, st.isDirectory(), st.isFile());
  }
  return pages;
}

/** What `look` answers for `path`, or `null` when it cannot be looked at. */
function statOf(path: string, look: (path: string) => Stats): Stats | null {
  try {
    return look(path);
  } catch {
    return null;
  }
}

/**
 * Every Brain page tracing back to the EXACT source, whichever path names it:
 * the derived entries and the protected mentions, merged and sorted by path.
 * Read-only.
 */
export function searchBySourceFile(
  vault: string,
  sourceFile: string,
  /** Whether the caller may read the page: a rule stays with a signal it cannot remove. */
  include: (rel: string) => boolean = () => true,
): ReadonlyArray<SourceCleanupEntry> {
  const { derived, mentions } = traceReferences(
    vault,
    fileSourceIdentity(vault, sourceFile),
    (raw) => include(raw.path),
  );
  return Object.freeze([...derived, ...mentions].toSorted(byPath));
}

/**
 * Every Brain page tracing back to one NOTE path, classified by the same
 * blast-radius rule {@link deleteBySource} applies to an imported source:
 * `deletable` marks a single-purpose derived file tracing SOLELY to the
 * note, everything else is a reported mention.
 *
 * Read-only. The caller decides what to do with the two lists; this
 * function's whole contribution is that the rule deciding which list a
 * page lands in is the SAME function in both cases, so a note delete and
 * a source delete cannot come to disagree about what "derived solely
 * from" means.
 *
 * Each entry additionally carries
 * {@link NoteDerivationEntry.structuredProvenance}, which the shared rule
 * does not read: a note, unlike an imported source, is something ordinary
 * prose links to, and the cascade needs to tell a declared derivation
 * from a sentence.
 */
export function traceNoteDerivations(
  vault: string,
  notePath: string,
  include: (rel: string) => boolean = () => true,
): ReadonlyArray<NoteDerivationEntry> {
  const identity = noteIdentity(notePath);
  // The cascade removes what declares the note and what its caller may read. A
  // locked page keeps its place in it, because one of them refuses the whole.
  const { derived, mentions, structured, evidence } = traceReferences(
    vault,
    identity,
    (raw) => hasStructuredProvenance(raw, identity) && include(raw.path),
    false,
  );
  return Object.freeze(
    [...derived, ...mentions].toSorted(byPath).map((entry) =>
      Object.freeze({
        ...entry,
        structuredProvenance: structured.has(entry.path),
        evidence: evidence.get(entry.path) ?? [],
      }),
    ),
  );
}

interface Originals {
  /** What `includeOriginals` removes. */
  readonly removable: string[];
  /** What stays whatever the caller asked for. */
  readonly kept: KeptOriginal[];
  /** The names that led to no file, or to more than one, with the reason. */
  readonly unresolved: KeptOriginal[];
}

/**
 * The original of a source outside `Brain/`, the imported artifact itself: the
 * first of `files`, the names the source can have, that is there. The forget of
 * one source and that of a folder both ask here. A link read only up to a `#`
 * names no single file while one stands there that its longer reading begins:
 * `[[Report #3]]` can be a part of `Report.md`, or `Report #3.pdf`, also when
 * that one is gone and one of `known`, the files that pages and rows state in
 * full. No file is taken on such a guess.
 */
function originalAmong(
  vault: string,
  { target, isLink }: NamedSource,
  files: ReadonlyArray<string>,
  include: ((rel: string) => boolean) | undefined,
  known: ReadonlySet<string> = new Set(),
): Originals {
  const unresolved = (reason: string): Originals => ({
    removable: [],
    kept: [],
    unresolved: [Object.freeze({ path: target, reason })],
  });
  for (const [at, file] of files.entries()) {
    const found = originalAt(vault, file, include);
    if (found.kept.length + found.removable.length === 0) continue;
    const longer = files.slice(0, at).filter((name) => file !== `${name}${MARKDOWN_SUFFIX}`);
    const others = isLink ? namesakes(vault, longer, include, known) : [];
    return others.length === 0 ? found : unresolved(`it can be ${[file, ...others].join(" or ")}`);
  }
  const place = vaultShapedIdentity(vault, target);
  if (place === null && !namesPlaceInVault(target)) return NO_ORIGINAL;
  // A link that leads out of the vault reads as a name with nothing under it.
  const asSpelled = place ?? normalizeSourceIdentity(target);
  if (insideDir(join(vault, asSpelled), brainDirs(vault).brain)) return NO_ORIGINAL;
  const others = isLink ? namesakes(vault, files, include, known) : [];
  return unresolved(
    `no file of the vault was found under this name${others.length > 0 ? `; it can be ${others.join(" or ")}` : ""}`,
  );
}

const NO_SUMS: ReadonlyMap<string, string> = new Map();
const NO_ORIGINAL: Originals = { removable: [], kept: [], unresolved: [] };

/**
 * The files beside each of `names` that are called as it is and have one more
 * ending, and those of `known`, which can be gone from the disk.
 */
function namesakes(
  vault: string,
  names: ReadonlyArray<string>,
  include: ((rel: string) => boolean) | undefined,
  known: ReadonlySet<string>,
): string[] {
  const found = new Set<string>();
  for (const name of names) {
    const folder = posix.dirname(name);
    for (const file of known) {
      if (posix.dirname(file) === folder && file.startsWith(`${name}.`)) found.add(file);
    }
    let files: string[];
    try {
      files = readdirSync(ensureInsideVault(join(vault, folder), vault));
    } catch {
      continue;
    }
    for (const file of files) {
      const path = posix.join(folder, file);
      if (!file.startsWith(`${posix.basename(name)}.`)) continue;
      const { removable, kept } = originalAt(vault, path, include);
      if (removable.length + kept.length > 0) found.add(path);
    }
  }
  return [...found].toSorted();
}

/**
 * A source that lives inside `Brain/` (or that has no on-disk file, e.g. a
 * URL identity) contributes no original, and one in the fixed core of the
 * vault, or one its owner locked, only a kept one. So does a file that is
 * itself a link: its removal would leave the text, so the link and the file it
 * leads to are both kept.
 */
function originalAt(
  vault: string,
  canonical: string,
  include: ((rel: string) => boolean) | undefined,
): Originals {
  let abs: string;
  try {
    abs = ensureInsideVault(join(vault, canonical), vault);
  } catch {
    return NO_ORIGINAL;
  }
  // Before the stat: an original the caller may not read is answered as
  // an absent one, so neither its existence nor its removal is decided by
  // a caller that cannot see it.
  if (include?.(canonical) === false) return NO_ORIGINAL;
  if (statOf(abs, statSync)?.isFile() !== true) return NO_ORIGINAL;
  if (insideDir(abs, brainDirs(vault).brain)) return NO_ORIGINAL;
  try {
    assertOutsideCore(vault, abs);
    assertPageNotLocked(abs);
  } catch (err) {
    const stays =
      err instanceof CoreFolderError ||
      err instanceof LockedPageError ||
      err instanceof UnreadablePageError;
    if (!stays) throw err;
    return {
      ...NO_ORIGINAL,
      kept: [Object.freeze({ path: canonical, reason: err.message })],
    };
  }
  if (statOf(abs, lstatSync)?.isSymbolicLink() !== true) {
    return { ...NO_ORIGINAL, removable: [canonical] };
  }
  const real = realVaultRelative(vault, canonical);
  if (real === null || include?.(real) === false) return NO_ORIGINAL;
  return {
    ...NO_ORIGINAL,
    kept: [
      { path: canonical, reason: `it is a link to ${real}; remove it by hand` },
      { path: real, reason: `only the link ${canonical} leads to it; remove it by hand` },
    ],
  };
}

/**
 * Remove one vault-relative file. `false` for an already-absent path (the
 * idempotent re-run), `true` when it was removed. Any other fs error throws:
 * callers that sweep many files collect per-file failures around this call
 * ({@link deleteBySource} does; the retire applier consumes it the same way),
 * never silently. So does a file in the fixed core of the vault and a page its
 * owner locked, judged here once more because the disk may have changed since the caller planned.
 */
export function removeFile(
  vault: string,
  relPath: string,
  snapshotGate: DestructiveSnapshotGate,
): boolean {
  let abs = join(vault, relPath);
  // A page the store holds has no place on disk: nothing there decides on it.
  if (isStoreOnly({ vault }) && insideDir(abs, brainDirs(vault).brain)) {
    return removeStorePage(vault, relPath, abs, snapshotGate);
  }
  try {
    abs = ensureInsideVault(abs, vault);
  } catch {
    return false;
  }
  assertOutsideCore(vault, abs);
  assertPageNotLocked(abs);
  try {
    rmSync(abs);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return false;
    throw err;
  }
}

/**
 * {@link removeFile} for a caller that reports what it did: a page that was
 * not removed and is still there throws, so `false` only means that it was
 * gone already.
 */
export function removeDerivedPage(
  vault: string,
  relPath: string,
  snapshotGate: DestructiveSnapshotGate,
): boolean {
  if (removeFile(vault, relPath, snapshotGate)) return true;
  const abs = join(vault, relPath);
  const stays =
    isStoreOnly({ vault }) && insideDir(abs, brainDirs(vault).brain)
      ? standsInStore(vault, relPath)
      : statOf(abs, lstatSync) !== null;
  if (stays) throw new Error(`${relPath} was not removed`);
  return false;
}

/** Whether the store still shows the page at `relPath`. */
function standsInStore(vault: string, relPath: string): boolean {
  return storeMemoryPageAt(vault, relPath) !== null || lanePageExists(vault, join(vault, relPath));
}

/**
 * Remove one `Brain/` page on a store-only machine, by what holds it: a
 * preference, a retired page or a signal writes its tombstones
 * ({@link memoryRemovalRecords}), any other page removes its lane entry.
 * `false` when there was nothing to remove.
 */
function removeStorePage(
  vault: string,
  relPath: string,
  abs: string,
  snapshotGate: DestructiveSnapshotGate,
): boolean {
  const memory = storeMemoryPageAt(vault, relPath);
  if (memory === null) {
    if (!lanePageExists(vault, abs)) return false;
    removeLanePage(vault, abs, snapshotGate);
    return true;
  }
  const records = memoryRemovalRecords(memory, signalRemovals());
  storeWrite(() => records, { vault });
  // A page its removal record did not take away is a failure the caller
  // reports (it lands in `failed` with this message), never a silent
  // "nothing to remove": this is a request to forget.
  if (storeMemoryPageAt(vault, relPath) !== null) throw stillInStore(relPath);
  return true;
}

function stillInStore(relPath: string): Error {
  return new Error(`${relPath} is still in the brain store after its removal was written`);
}

/**
 * The records that forget a signal, a rule or a retired rule: each a tombstone
 * that carries nothing but an id, placed in the partition it is for.
 */
function memoryRemovalRecords(
  memory: StoreMemoryPage,
  ofSignal: (id: string) => ReadonlyArray<DualWriteRecord>,
): ReadonlyArray<DualWriteRecord> {
  if (memory.kind === "signal") {
    // A request to forget: the signal's tombstone, after which the fold
    // drops it and its content from every read (FORMAT.md, Removal). The
    // store keys a signal by the id it carries, which is not its page
    // name for a page the migration imported (`2026-11-10-x.md` holding
    // `id: sig-x`): forgetting by the page name removed nothing.
    const recordId = memory.meta["id"];
    return ofSignal(
      typeof recordId === "string" && recordId.trim() !== "" ? recordId.trim() : memory.id,
    );
  }
  const preference = ruleId(memory);
  const home = memory.private ? "private" : "shared";
  // A rule the pages show is forgotten there too: its tombstone, which
  // names nothing but the rule, also goes to `shared` (`rule-state-place.ts`).
  const records = withRuleState(preference, [
    {
      stream: "events",
      kind: PREFERENCE_REMOVE_KIND,
      private: memory.private,
      body: { [AUTHORITY_FIELD]: authorityFromOrigin(), preference },
    },
  ]);
  return records
    .filter(({ located }) => located?.partition !== home)
    .map((record) =>
      Object.assign({}, record, {
        located: { partition: record.located?.partition ?? home, content: false },
      }),
    );
}

/** What one append of removals did. */
interface StoreRemovals {
  /** The pages that went (`null`) and those that did not, with the reason; one gone before is in none. */
  readonly outcome: ReadonlyMap<string, Error | null>;
  /** The error that ends the whole cleanup, once what was removed is named. */
  readonly ends?: unknown;
}

/**
 * Remove the `Brain/` pages at `rels` from the store in one append for each
 * partition, `shared` first: of a page with records in both, nobody reads the
 * shared one while the private one still stands. Every page is looked up again
 * as the records are built. A page counts as removed when all its records
 * landed and the store shows it no more. `changed` tells, as the records are
 * built, which pages are no longer those of the plan; they stay.
 */
function removeStorePages(
  vault: string,
  rels: ReadonlyArray<string>,
  changed: (rels: ReadonlyArray<string>) => ReadonlySet<string> = () => new Set(),
): StoreRemovals {
  const outcome = new Map<string, Error | null>();
  let built: ReadonlyArray<CleanupRecord> = [];
  let results: ReadonlyArray<AppendResult | undefined> = [];
  let failure: Error | undefined;
  try {
    results = storeWriteAtReach(() =>
      storeWrite(
        () => {
          const others = changed(rels);
          const pages = rels.flatMap((rel) => {
            const memory = storeMemoryPageAt(vault, rel);
            if (!others.has(rel)) return [{ rel, memory }];
            if (memory !== null || standsInStore(vault, rel)) {
              outcome.set(rel, new Error(STAYS.changed));
            }
            return [];
          });
          const lanes = pages.flatMap(({ rel, memory }) => (memory === null ? [rel] : []));
          const records = [...laneRemovals(vault, lanes)];
          const ofSignal = signalRemovals();
          for (const { rel, memory } of pages) {
            if (memory === null) continue;
            try {
              const own = memoryRemovalRecords(memory, ofSignal);
              if (own.length === 0) throw stillInStore(rel);
              for (const record of own) records.push({ rel, record });
            } catch (err) {
              outcome.set(rel, asError(err));
            }
          }
          const into = (partition: string) =>
            records.filter(({ record }) => record.located?.partition === partition);
          built = [...into("shared"), ...into("private")];
          return built.map(({ record }) => record);
        },
        { vault },
      ),
    );
  } catch (err) {
    // Refused for this caller before any record: the cleanup ends whole.
    if (err instanceof LaneEntryWithheldError) throw err;
    failure = asError(err);
    results = appendedBeforeFailure(failure.cause) ?? [];
  }

  const landed = built.flatMap(({ rel, record }, at) => {
    const result = results[at];
    return result === undefined ? [] : [{ rel, record, result }];
  });
  for (const { rel } of built) outcome.set(rel, null);
  const lanes = landed.filter(({ record }) => record.kind === LANE_ENTRY_REMOVE_KIND);
  const { failed, ends } = readBackLaneRemovals(vault, lanes);
  for (const [rel, error] of failed) outcome.set(rel, error);
  if (failure !== undefined) {
    // A write that ended before it built its records says it of every page.
    for (const rel of built.length > 0 ? [] : rels) outcome.set(rel, failure);
    for (const [at, { rel }] of built.entries()) {
      if (results[at] === undefined) outcome.set(rel, failure);
    }
  }
  for (const [rel, error] of outcome) {
    if (error === null && storeMemoryPageAt(vault, rel) !== null) {
      outcome.set(rel, stillInStore(rel));
    }
  }
  return { outcome, ...(ends !== undefined ? { ends } : {}) };
}

function asError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * The originals of a folder: the files the entries that go and the rows name as
 * their source. Another file of the folder is not even named; one that only
 * entries that stay name is kept, with the reason, and so is one that cannot be
 * read. A name that leads to no single file is named as it is stated.
 */
function originalsOfFolder(
  vault: string,
  scope: SourceFolder,
  traced: Traced,
  derived: ReadonlyArray<SourceCleanupEntry>,
  rows: ReadonlyArray<string>,
  filesOf: (source: NamedSource) => ReadonlyArray<string>,
  include: ((rel: string) => boolean) | undefined,
  known: ReadonlySet<string>,
): Originals & { readonly sums: ReadonlyMap<string, string> } {
  const going = new Set(derived.map(({ path }) => path));
  const statedBy = (goes: boolean): NamedSource[] =>
    [...traced.stated].flatMap(([path, stated]) => (going.has(path) === goes ? stated : []));
  const removable = new Set<string>();
  const kept = new Map<string, string>();
  const unresolved = new Map<string, string>();
  const look = (sources: ReadonlyArray<NamedSource>, take: (path: string) => void): void => {
    for (const source of sources) {
      if (scope.placeOf(source.target) !== "whole") continue;
      const found = originalAmong(vault, source, filesOf(source), include, known);
      for (const { path, reason } of found.kept) kept.set(path, reason);
      for (const { path, reason } of found.unresolved) unresolved.set(path, reason);
      for (const path of found.removable) take(path);
    }
  };
  look([...statedBy(true), ...rows.map(exactly)], (path) => removable.add(path));
  look(statedBy(false), (path) => kept.set(path, STAYS.onlyStaying));
  // What an entry or a row that goes names by its own path goes, however else it is named.
  for (const path of removable) kept.delete(path);
  const sums = new Map<string, string>();
  for (const path of [...removable].toSorted()) {
    try {
      sums.set(path, hashFile(join(vault, path)));
    } catch {
      kept.set(path, STAYS.unreadable);
    }
  }
  return {
    removable: [...sums.keys()],
    sums,
    kept: named(kept),
    unresolved: named(unresolved),
  };
}

const byName = ([a]: readonly [string, string], [b]: readonly [string, string]): number =>
  a < b ? -1 : a > b ? 1 : 0;

/** The paths of `reasons` in order, each with its reason. */
const named = (reasons: ReadonlyMap<string, string>): KeptOriginal[] =>
  [...reasons].toSorted(byName).map(([path, reason]) => Object.freeze({ path, reason }));

interface PlannedFolder {
  readonly purge: FolderPurge;
  readonly marks: ReadonlyMap<string, PageMark>;
  /** The rows that go, with the content each was taken in with. */
  readonly rows: ReadonlyMap<string, string>;
  /** Those of the pages and the originals that are no longer as they were planned. */
  readonly changed: (paths: ReadonlyArray<string>) => ReadonlySet<string>;
}

/** What the preview of a folder shows, and what its confirmation compares and looks at again. */
function planFolder(
  vault: string,
  scope: SourceFolder,
  traced: Traced,
  plan: {
    readonly derived: ReadonlyArray<SourceCleanupEntry>;
    readonly mentions: ReadonlyArray<SourceCleanupEntry>;
    readonly rows: ReadonlyArray<string>;
    /** With the hash of the bytes of each. */
    readonly originals: ReadonlyMap<string, string>;
    readonly includeOriginals: boolean;
    readonly complete: boolean;
    readonly archives: ReadonlyArray<string>;
  },
): PlannedFolder {
  const storeOnly = isStoreOnly({ vault });
  const marks = scope.marksOf(plan.derived, storeOnly);
  const { entries } = readManifest(vault);
  const rows = new Map(plan.rows.map((row) => [row, entries[row]!.sha256]));
  const counts: Partial<Record<SourceCleanupKind, number>> = {};
  for (const { kind } of plan.derived) counts[kind] = (counts[kind] ?? 0) + 1;
  const { derived, originals, archives, includeOriginals } = plan;
  const planned = new Map(derived.map((entry) => [entry.path, entry]));
  const changed = (paths: ReadonlyArray<string>): Set<string> => {
    const now = scope.marksOf(
      paths.flatMap((path) => planned.get(path) ?? []),
      storeOnly,
    );
    const isAsPlanned = (path: string): boolean => {
      if (!planned.has(path)) return hashFile(join(vault, path)) === originals.get(path);
      const mark = marks.get(path);
      return mark !== undefined && now.get(path)?.sum === mark.sum;
    };
    return new Set(paths.filter((path) => !isAsPlanned(path)));
  };
  return {
    marks,
    rows,
    changed,
    purge: Object.freeze({
      hash: plan.complete
        ? scope.hashOf({ entries: derived, marks, rows, originals, archives, includeOriginals })
        : null,
      counts: Object.freeze(counts),
      staying: Object.freeze(
        plan.mentions.map(({ path, id, kind }) =>
          Object.freeze({ path, id, kind, reason: traced.reasons.get(path)! }),
        ),
      ),
      rows: Object.freeze([...plan.rows]),
      keptRows: Object.freeze([]),
      closed: Object.freeze([...traced.closed]),
      left: Object.freeze([]),
    }),
  };
}

const citedBy = (pages: ReadonlyArray<string>): string => `cited by ${pages.join(", ")}`;
const madeFromItStayed = (path: string): string => `${path} made from it was not removed`;

/** Drop the rows of the manifest that are as planned and that no failed removal holds. */
function removeRows(
  vault: string,
  planned: ReadonlyMap<string, string>,
  blockedBy: (row: string) => string | undefined,
): { readonly removed: number; readonly kept: ReadonlyArray<KeptOriginal> } {
  const manifest = readManifest(vault);
  const entries = { ...manifest.entries };
  const kept: KeptOriginal[] = [];
  let removed = 0;
  for (const [row, sum] of planned) {
    if (entries[row] === undefined) continue;
    const blocked = blockedBy(row);
    let reason: string | null = entries[row].sha256 === sum ? null : STAYS.changed;
    if (blocked === row) reason = "the original was not removed";
    else if (blocked !== undefined) reason = madeFromItStayed(blocked);
    if (reason !== null) {
      kept.push(Object.freeze({ path: row, reason }));
      continue;
    }
    delete entries[row];
    removed += 1;
  }
  if (removed > 0) writeManifestAtomic(vault, entries, manifest.contract);
  return { removed, kept };
}

/** What the audit record says of a forgotten folder: counts and the hash, and no page. */
function folderAuditReason(
  purge: FolderPurge,
  done: {
    readonly entries: ReadonlyArray<SourceCleanupEntry>;
    readonly originals: number;
    readonly rows: number;
    readonly archives: number;
    readonly failed: number;
  },
): string {
  const counts = new Map<string, number>();
  for (const { kind } of done.entries) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const kinds = [...counts].map(([kind, count]) => `${kind} ${count}`).toSorted();
  return [
    `forgot a folder: ${kinds.length > 0 ? kinds.join(", ") : "no entry"}`,
    `originals ${done.originals}`,
    `manifest rows ${done.rows}`,
    `archived texts ${done.archives}`,
    `failed ${done.failed}`,
    `plan ${purge.hash}`,
  ].join("; ");
}

/**
 * Plan and (with `confirm`) execute the removal of everything derived from
 * one exact source file. Dry-run by default.
 */
export function deleteBySource(
  vault: string,
  sourceFile: string,
  effects: SourceCleanupEffects,
  opts: DeleteBySourceOptions,
): SourceCleanupPlan {
  requirePlatformDirsEnv(opts?.platformDirsEnv, "deleteBySource");
  const { scope } = opts;
  // A folder holds more than a caller below local reach may know of: neither a
  // count nor a hash of it is given there.
  if (scope !== undefined && privateWithheld()) throw new LaneEntryWithheldError();
  const identity =
    scope === undefined ? fileSourceIdentity(vault, sourceFile) : folderIdentity(scope);
  const canonical = identity.canonical;
  const confirm = opts.confirm === true;
  const includeOriginals = opts.includeOriginals === true;
  // Lane write guard: the vault identity guard on an unswitched machine,
  // the store identity check on a store-only one (design D14 item 13).
  // Dry-run (the default) plans and writes nothing, so it stays ungated.
  if (confirm) assertLaneWrite(vault);
  // Deny-consulted evidence (write-side trust, Task 12): a confirmed
  // cleanup is a mutation lane like update or append - it removes the
  // derived entries and the ingest manifest entry - so the document is
  // resolved against the credential subject and a deny refuses with the
  // SAME typed error BEFORE anything is read for deletion, snapshotted,
  // or removed, one decision-ledger row behind it. A dry run (the
  // default) writes nothing, so it stays a read and stays ungated. With
  // no permissions document this is a no-op and the cleanup proceeds
  // exactly as before.
  const refuseDenied = (target: string): void =>
    refuseDocumentDeny(vault, REVIEW_LANE.ingest, opts.platformDirsEnv, opts.policy, opts.subject, {
      target,
      ...(opts.now !== undefined ? { now: opts.now } : {}),
      warn: opts.warn,
    });
  if (confirm) refuseDenied(canonical);

  // Below local reach a cleanup lists its derived entries and memory records
  // on the fold of every partition first (the write rule): one held in
  // `private` refuses the whole cleanup before the first removal, so no
  // source is left half cleaned, and its dry run gives the same answer
  // (`source-cleanup-reach.ts`).
  assertCleanupMembersAtReach(vault, () =>
    traceReferences(vault, identity).derived.map((entry) => entry.path),
  );
  // A page or a source the caller may not read is planned, counted and
  // left on disk exactly as an absent one: a remote caller can neither
  // learn of a reserved summary page nor delete it.
  const included = (rel: string): boolean => opts.include?.(rel) !== false;
  const traced = traceReferences(vault, identity, (raw) => included(raw.path));
  // Read after the trace, from the folds the trace read.
  const unreachable = [
    ...effects.storeUnreachable(vault),
    ...(scope !== undefined ? traced.unread : []),
  ];
  const unreachableField = () =>
    unreachable.length > 0 ? { unreachable: Object.freeze([...new Set(unreachable)]) } : {};
  const derived = traced.derived.filter((entry) => included(entry.path));
  const mentions = traced.mentions.filter((entry) => included(entry.path));
  const rowsOfFolder =
    scope === undefined
      ? []
      : Object.keys(readManifest(vault).entries)
          .filter((key) => namesSubject(identity, key) && included(key))
          .toSorted();
  const fileOf = (path: string): string => vaultShapedIdentity(vault, path) ?? path;
  const known = new Set(
    scope === undefined
      ? []
      : [...[...traced.stated.values()].flat(), ...rowsOfFolder.map(exactly)].flatMap((one) =>
          statedInFull(one).map(fileOf),
        ),
  );
  const filesOf = (source: NamedSource): string[] =>
    filesNamed(vault, source, known).filter((file) => scope?.placeOf(file) === "whole");
  const found =
    scope === undefined
      ? { ...originalAmong(vault, exactly(canonical), [canonical], opts.include), sums: NO_SUMS }
      : originalsOfFolder(
          vault,
          scope,
          traced,
          derived,
          rowsOfFolder,
          filesOf,
          opts.include,
          known,
        );
  const { removable: originals, kept, unresolved } = found;
  // Before the confirmation is asked for, so the plan refuses as the write does.
  assertCleanupFilesShown(vault, [
    ...(isStoreOnly({ vault }) ? [] : derived.map((entry) => entry.path)),
    ...(includeOriginals ? originals : []),
  ]);
  const keptField = {
    ...(kept.length > 0 ? { keptOriginals: Object.freeze(kept) } : {}),
    ...(unresolved.length > 0 ? { unresolvedOriginals: Object.freeze(unresolved) } : {}),
  };
  // The originals are user-vault files in both modes. On a store-only
  // machine the lane guard above checks the store only, so their removal
  // runs the vault adapter's guard (the bound vault, not frozen) up front.
  if (confirm && includeOriginals && originals.length > 0 && isStoreOnly({ vault })) {
    assertNoteVaultForWrite(vault, "delete_by_source removing originals");
  }
  // The row of the source, and any an earlier version kept for another
  // spelling of it: one left behind would keep the file from being offered
  // again.
  const rowsOfSource = (rows: Readonly<Record<string, unknown>>): string[] =>
    Object.keys(rows).filter((key) => namesSubject(identity, key));
  // Asked of the path itself: a row can be kept for a spelling that is taken
  // for a place in the vault while the path it names (`notes.txt`) is not.
  const manifestKeys =
    scope === undefined && included(canonical) ? rowsOfSource(readManifest(vault).entries) : [];
  const manifestKey = manifestKeys.includes(canonical) ? canonical : (manifestKeys[0] ?? null);
  const blastRadius = derived.length + mentions.length + originals.length;

  /**
   * The lanes this run actually destroys, in the regions the archive is
   * defined over. `mentions` are reported and never deleted, so they are
   * not in it; the manifest entry is a `Brain/` index artifact, so it is.
   */
  const destroyed: DestructiveBlastRadius = {
    brainTopLevel: derived.length > 0 || manifestKey !== null || rowsOfFolder.length > 0,
    // A page reached through a linked folder lies where the link leads.
    outsideBrainRoot:
      (includeOriginals && originals.length > 0) ||
      (!isStoreOnly({ vault }) &&
        derived.some(
          ({ path }) =>
            !insideDir(realPathOf(join(vault, path)), realPathOf(brainDirs(vault).brain)),
        )),
  };

  // Read before the pages that carry the stamps go.
  const stamps = new Map(
    derived.flatMap((entry) =>
      stampedArchiveHashes(vault, [entry]).map((hash) => [entry.path, hash] as const),
    ),
  );
  const stamped = [...new Set(stamps.values())].toSorted();
  const going = new Set(derived.map(({ path }) => path));
  // A part of the brain that could not be read may hold a page that cites one.
  const isWhole = unreachable.length === 0 && traced.unread.length === 0;
  const cited = archivesCited(vault, stamped, going).map(({ hash, path, by }) => ({
    hash,
    path,
    by: [...new Set([...by, ...(traced.citing.get(hash) ?? [])])]
      .filter((page) => !going.has(page))
      .toSorted(),
  }));
  const archives = cited.flatMap(({ hash, path, by }) =>
    isWhole && by.length === 0 ? [Object.freeze({ hash, path })] : [],
  );
  /** The archived texts that stay, with the reason; of one a caller below local reach is told nothing. */
  const staying = new Map<string, string>(
    privateWithheld()
      ? []
      : cited.flatMap(({ path, by }): Array<[string, string]> => {
          if (by.length > 0) return [[path, citedBy(by)]];
          return isWhole ? [] : [[path, STAYS.mayBeCited]];
        }),
  );
  const archivesField = (texts: ReadonlyArray<ArchiveCleanupEntry>) => ({
    ...(texts.length > 0 ? { archives: Object.freeze([...texts]) } : {}),
    ...(staying.size > 0 ? { keptArchives: Object.freeze(named(staying)) } : {}),
  });
  const plannedPurge =
    scope === undefined
      ? undefined
      : planFolder(vault, scope, traced, {
          derived,
          mentions,
          rows: rowsOfFolder,
          originals: found.sums,
          includeOriginals,
          complete: unreachable.length === 0,
          archives: archives.map(({ path }) => path),
        });
  if (confirm && scope !== undefined && plannedPurge !== undefined) {
    if (unreachable.length > 0) {
      throw new SourceFolderError(
        "unread",
        `could not read ${unreachable.join(", ")}; more may derive from this folder, ` +
          "so nothing was removed",
      );
    }
    if (opts.expectHash === undefined) {
      throw new SourceFolderError(
        "hash-missing",
        "a folder is forgotten in two steps: give the hash its preview printed",
      );
    }
    if (opts.expectHash !== plannedPurge.purge.hash) {
      throw new SourceFolderError(
        "plan-changed",
        "what would be removed is not what that preview showed; nothing was removed. " +
          "Look at a new preview and confirm its hash",
      );
    }
    // Every file is asked about under each name it can have.
    const files = [
      ...derived.flatMap(({ path }) => traced.stated.get(path) ?? []),
      ...rowsOfFolder.map(exactly),
    ];
    for (const file of new Set([...files.flatMap(filesOf), ...originals])) {
      refuseDenied(file);
    }
  }

  if (!confirm) {
    return Object.freeze({
      source: canonical,
      confirmed: false,
      includeOriginals,
      derived: Object.freeze(derived),
      mentions: Object.freeze(mentions),
      originals: Object.freeze(originals),
      ...keptField,
      ...archivesField(archives),
      manifestEntry: manifestKey,
      deleted: Object.freeze([]),
      failed: NO_FAILURES,
      ...unreachableField(),
      manifestEntryRemoved: false,
      auditRecordId: null,
      snapshotRunId: null,
      snapshotPath: null,
      // A dry run destroys nothing, so it promises nothing. Reporting the
      // coverage the confirmed run WOULD have would be a claim about an
      // archive that does not exist yet.
      recoverability: classifyRecoverability({ recoveryPoint: false, blastRadius: {} }),
      blastRadius,
      ...(plannedPurge !== undefined ? { purge: plannedPurge.purge } : {}),
    });
  }

  // Confirmed path — delete the derived entries first, then (opt-in) the
  // originals, then drop the manifest entry (an index artifact).
  const deleted: string[] = [];
  const failed: SourceCleanupFailure[] = [];
  /** The archived texts that went with the entries. */
  const discarded: ArchiveCleanupEntry[] = [];
  let manifestEntryRemoved = false;
  /** How many rows went with it: one for each spelling the manifest held. */
  let manifestRowsRemoved = 0;
  // Set when the manifest entry deliberately STAYED because an original's
  // removal failed (review L7) - the audit names the keep, and the result's
  // `manifestEntryRemoved` stays false.
  let manifestEntryKeptForFailure = false;
  let purge = plannedPurge?.purge;
  /** Which pages and originals are no longer those the confirmed preview held. */
  const changed = plannedPurge?.changed ?? (() => new Set<string>());

  /**
   * Attempt one removal, collecting a failure instead of throwing: one
   * blocked file must not abort the entries still queued behind it. The
   * collected failures ride the result and the audit, and the paths stay on
   * disk for a retry.
   */
  const removeCollecting = (relPath: string, before: () => void = () => {}): void => {
    try {
      // Read again: the part may have been written since the plan.
      assertCleanupFilesShown(vault, [relPath]);
      if (existsSync(join(vault, relPath)) && changed([relPath]).has(relPath)) {
        throw new Error(STAYS.changed);
      }
      // Asked before the text it cites goes, for a mark set since the plan.
      if (!isStoreOnly({ vault })) assertPageNotLocked(join(vault, relPath));
      before();
      if (removeDerivedPage(vault, relPath, effects.snapshotGate)) deleted.push(relPath);
    } catch (err) {
      collectFailure(relPath, err);
    }
  };
  const collectFailure = (path: string, err: unknown): void => {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    failed.push({
      path,
      message: (err as Error)?.message ?? String(err),
      ...(typeof code === "string" ? { code } : {}),
    });
  };

  /** The planned archived texts of `hashes` that no page outside `gone` cites. */
  const uncited = (hashes: ReadonlyArray<string>, gone: ReadonlyArray<string>) =>
    orphanedArchiveEntries(vault, hashes, new Set(gone)).filter(({ path }) =>
      archives.some((planned) => planned.path === path),
    );

  /**
   * Discard the archived text that the page at `path` is the last to cite, before
   * that page goes: a run that stops in between leaves the page, which the next
   * preview names, and never a text that nothing names. The page stays with a
   * text that could not go. Another page of the plan that cites the text, also
   * one behind a link, still needs it: the last of them takes it.
   */
  const discardTextOf = (path: string): void => {
    const hash = stamps.get(path);
    const isNeeded = [...stamps].some(
      ([page, cited]) => cited === hash && page !== path && !deleted.includes(page),
    );
    const texts = hash === undefined || isNeeded ? [] : uncited([hash], [...deleted, path]);
    if (!texts.every(discardText)) throw new Error(STAYS.textStayed);
  };
  const discardText = (text: ArchiveCleanupEntry): boolean => {
    try {
      if (discardSourceArchive(vault, text.hash, effects.snapshotGate)) discarded.push(text);
      return true;
    } catch (err) {
      collectFailure(text.path, err);
      return false;
    }
  };

  /** The failed signal the rule at `path` rests on, as the reason that the rule stays. */
  const groundOf = (path: string, stayed: (rel: string) => boolean): Error | undefined => {
    const ground = traced.evidence.get(path)?.find(stayed);
    return ground === undefined
      ? undefined
      : new Error(`it rests on ${ground}, which was not removed`);
  };

  /**
   * Remove the derived pages the store holds in steps: the archived texts that
   * they alone cite ({@link discardTextOf} tells why they go first), the signals
   * and the pages of the other folders, then, once those are read back, the rules
   * whose signals went. A last look names a page that is there again.
   */
  const removeFromStore = (): void => {
    const outcome = new Map<string, Error | null>();
    const take = (paths: ReadonlyArray<string>, isChanged?: typeof changed): unknown => {
      if (paths.length === 0) return undefined;
      const step = removeStorePages(vault, paths, isChanged);
      for (const [path, error] of step.outcome) outcome.set(path, error);
      return step.ends;
    };
    const didNotGo = (path: string): boolean => (outcome.get(path) ?? null) !== null;
    const [rules, pages] = [true, false].map((asked) =>
      derived.filter((entry) => isRule(entry) === asked).map((entry) => entry.path),
    ) as [string[], string[]];
    const others = stamps.size > 0 ? changed(pages) : new Set<string>();
    const texts = uncited(
      stamped,
      pages.filter((path) => !others.has(path)),
    );
    // A text is named by its hash, so it cannot have changed.
    let ends = take(texts.map(({ path }) => path));
    const kept = new Set(texts.flatMap(({ path, hash }) => (didNotGo(path) ? [hash] : [])));
    if (ends === undefined) {
      const holds = (path: string): boolean => kept.has(stamps.get(path) ?? "");
      for (const path of pages.filter(holds)) outcome.set(path, new Error(STAYS.textStayed));
      ends = take(
        pages.filter((path) => !holds(path)),
        changed,
      );
    }
    if (ends === undefined) {
      const goes: string[] = [];
      for (const path of rules) {
        const ground = groundOf(path, didNotGo);
        if (ground === undefined) goes.push(path);
        else outcome.set(path, ground);
      }
      ends = take(goes, changed);
      for (const [path, error] of outcome) {
        if (error === null && standsInStore(vault, path)) outcome.set(path, stillInStore(path));
      }
    }
    for (const { path } of derived) {
      const error = outcome.get(path);
      if (error === null) deleted.push(path);
      else if (error !== undefined) collectFailure(path, error);
    }
    for (const text of texts) {
      const error = outcome.get(text.path);
      if (error === null) discarded.push(text);
      else if (error !== undefined) collectFailure(text.path, error);
    }
    if (ends !== undefined) throw ends;
  };

  // Audit only a run that actually changed something; a no-op re-run writes
  // no record (idempotent). Factored so both the success path AND a partial
  // failure can persist the record of what was already removed.
  const writeInvalidationAudit = (): string | null => {
    const removed = deleted.length + discarded.length;
    if (removed === 0 && !manifestEntryRemoved && !manifestEntryKeptForFailure) return null;
    const agent = opts.agent?.trim() ? opts.agent.trim() : "delete_by_source";
    if (scope !== undefined && plannedPurge !== undefined) {
      // The folder, the counts and the hash, and no word of what was removed.
      const texts = new Set(discarded.map(({ hash }) => hash));
      const isPrivate = [...plannedPurge.marks].some(
        ([path, mark]) =>
          mark.private && (deleted.includes(path) || texts.has(stamps.get(path) ?? "")),
      );
      const reason = `${agent}: ${folderAuditReason(plannedPurge.purge, {
        entries: derived.filter(({ path }) => deleted.includes(path)),
        originals: originals.filter((path) => deleted.includes(path)).length,
        rows: manifestRowsRemoved,
        archives: discarded.length,
        failed: failed.length,
      })}`;
      return withOperationPrivacy(
        () => isPrivate,
        () =>
          appendContinuitySourceInvalidation(vault, {
            createdAt: isoSecond(opts.now ?? new Date()),
            source: { id: canonical, path: canonical, kind: "source" },
            reason,
          }).id,
      );
    }
    const reason =
      `${agent}: removed ${deleted.length} derived/original entr${deleted.length === 1 ? "y" : "ies"}` +
      `${manifestEntryRemoved ? " and the ingest manifest entry" : ""}` +
      `${manifestRowsRemoved > 1 ? ` (kept under ${manifestRowsRemoved} spellings)` : ""}` +
      `${manifestEntryKeptForFailure ? " (ingest manifest entry kept: an original's removal failed)" : ""}` +
      `${includeOriginals ? " (originals included)" : ""}` +
      `${discarded.length > 0 ? ` (archived texts: ${discarded.length})` : ""}` +
      (failed.length > 0
        ? `; failed to remove ${failed.length}: ${failed.map((f) => f.path).join(", ")}`
        : "") +
      (unreachable.length > 0 ? `; incomplete: could not read ${unreachable.join(", ")}` : "");
    const record = appendContinuitySourceInvalidation(vault, {
      createdAt: isoSecond(opts.now ?? new Date()),
      source: { id: canonical, path: canonical, kind: "source" },
      reason,
    });
    return record.id;
  };

  let auditRecordId: string | null = null;

  // The destructive core: remove derived entries, opt-in originals, and
  // the manifest index entry, then audit. Runs behind the D1 snapshot
  // gate so every confirmed cleanup has a pre-deletion recovery point.
  const runDeletion = (): void => {
    try {
      if (isStoreOnly({ vault })) {
        removeFromStore();
      } else {
        // Sorted by path, so the signals of the inbox go before the rules that
        // rest on them; a rule stays where a signal of it did.
        for (const { path } of derived) {
          const ground = groundOf(path, (rel) => failed.some((f) => f.path === rel));
          if (ground === undefined) removeCollecting(path, () => discardTextOf(path));
          else collectFailure(path, ground);
        }
        // The page of a text can have been written anew since and cite another one.
        // One that stays needs the text that it cites now.
        const settled = new Set<unknown>([...discarded, ...failed].map(({ path }) => path));
        for (const page of failed) {
          const cites =
            page.message === STAYS.changed
              ? stampedArchiveHashes(vault, [page])
              : [stamps.get(page.path)];
          for (const hash of cites) settled.add(hash);
        }
        for (const text of uncited(stamped, deleted)) {
          if (!settled.has(text.path) && !settled.has(text.hash)) discardText(text);
        }
      }
      if (includeOriginals) {
        for (const original of originals) {
          // An original of a folder goes only with what was made from it.
          const stayed = failed.find(
            ({ path }) =>
              scope !== undefined &&
              traced.stated.get(path)?.some((one) => filesOf(one).includes(original)),
          );
          if (stayed === undefined) removeCollecting(original);
          else collectFailure(original, new Error(madeFromItStayed(stayed.path)));
        }
      }

      // An original whose removal FAILED keeps its manifest entry (review
      // L7): the source file is still on disk, so dropping the entry would
      // classify it `new` at the next batch plan and the planner would
      // rebuild the very derived pages this run just removed. The audit
      // names the keep.
      const originalRemovalFailed =
        includeOriginals && originals.some((o) => failed.some((f) => f.path === o));
      manifestEntryKeptForFailure = originalRemovalFailed && manifestKey !== null;
      if (scope !== undefined && plannedPurge !== undefined && rowsOfFolder.length > 0) {
        const { removed, kept: keptRows } = removeRows(vault, plannedPurge.rows, (row) => {
          const blocked = failed.find(
            ({ path }) =>
              path === fileOf(row) ||
              traced.stated.get(path)?.some((one) => filesOf(one).includes(fileOf(row))),
          );
          return blocked?.path === fileOf(row) ? row : blocked?.path;
        });
        manifestRowsRemoved = removed;
        manifestEntryRemoved = removed > 0;
        purge = Object.freeze({ ...plannedPurge.purge, keptRows: Object.freeze(keptRows) });
      }
      if (manifestKey !== null && existsSync(manifestPath(vault)) && !originalRemovalFailed) {
        const manifest = readManifest(vault);
        const entries = { ...manifest.entries };
        const rows = rowsOfSource(entries);
        if (rows.length > 0) {
          for (const row of rows) delete entries[row];
          // Round-trip the contract the manifest was read with (t_586d5d8b):
          // a cleanup that only removes an entry must not re-stamp the
          // extraction contract the remaining entries were recorded under -
          // and a v1 read (contract `null`) round-trips as v1, because its
          // survivors were never reprocessed under any fingerprint. Upgrading
          // them here would classify them `unchanged` forever and silently
          // forfeit the owed one-time reprocess.
          manifestEntryRemoved = writeManifestAtomic(vault, entries, manifest.contract);
          manifestRowsRemoved = manifestEntryRemoved ? rows.length : 0;
        }
      }
    } catch (err) {
      // A manifest read/write that throws mid-cleanup would otherwise exit
      // before the audit append, leaving already-deleted paths with no record
      // for a retry to reconstruct. Persist what was removed (and what was
      // collected as failed) so far, then rethrow; never let an audit-write
      // error mask the original failure.
      try {
        writeInvalidationAudit();
      } catch {
        /* swallow: the original error below is the one that matters */
      }
      throw err;
    }
    auditRecordId = writeInvalidationAudit();
  };

  // Only snapshot when there is something to remove. A confirmed run over
  // a source with no derived material, no included originals, and no
  // manifest entry is a no-op and must stay one - snapshotting an empty
  // deletion would churn `.snapshots/` for nothing.
  const hasWork =
    derived.length > 0 ||
    (includeOriginals && originals.length > 0) ||
    manifestKey !== null ||
    rowsOfFolder.length > 0;

  let snapshotRunId: string | null = null;
  let snapshotArchivePath: string | null = null;
  let recoverability: RecoverabilityVerdict;
  if (hasWork) {
    const gated = effects.snapshotGate(vault, BRAIN_SNAPSHOT_REASON.deleteBySource, runDeletion, {
      now: opts.now,
      blastRadius: destroyed,
    });
    snapshotRunId = gated.snapshot.runId;
    snapshotArchivePath = gated.snapshot.path;
    recoverability = gated.recoverability;
  } else {
    runDeletion();
    // No work means no snapshot AND nothing destroyed. The classifier
    // says `nothing_at_risk` for that, which is neither the alarm of
    // `unproven` nor the false comfort of `covered`.
    recoverability = classifyRecoverability({ recoveryPoint: false, blastRadius: destroyed });
  }

  // One more look: what arrived since, and what did not go. The removal is done,
  // so a look that fails is named and takes nothing from the answer.
  try {
    if (purge !== undefined) {
      const now = traceReferences(vault, identity);
      const rows = Object.keys(readManifest(vault).entries).filter((key) =>
        namesSubject(identity, key),
      );
      const left = [...now.derived.map(({ path }) => path), ...rows].toSorted();
      purge = Object.freeze({ ...purge, left: Object.freeze(left) });
      unreachable.push(...effects.storeUnreachable(vault), ...now.unread);
    }
    const settled = new Set([...discarded, ...failed].map(({ path }) => path));
    const texts = archives.filter(({ path }) => !settled.has(path)).map(({ hash }) => hash);
    for (const { path, by } of archivesCited(vault, texts, new Set(deleted))) {
      if (by.length > 0 && !privateWithheld()) staying.set(path, citedBy(by));
    }
  } catch (err) {
    // The message of the file system names a path of this machine.
    const code = (err as NodeJS.ErrnoException | null)?.code ?? "it could not be read";
    unreachable.push(
      `the brain after the removal (${privateWithheld() ? code : asError(err).message})`,
    );
  }

  return Object.freeze({
    source: canonical,
    confirmed: true,
    includeOriginals,
    derived: Object.freeze(derived),
    mentions: Object.freeze(mentions),
    originals: Object.freeze(originals),
    ...keptField,
    ...archivesField(discarded),
    manifestEntry: manifestKey,
    deleted: Object.freeze(deleted),
    failed: Object.freeze(failed),
    ...unreachableField(),
    manifestEntryRemoved,
    auditRecordId,
    snapshotRunId,
    snapshotPath: snapshotArchivePath,
    recoverability,
    blastRadius,
    ...(purge !== undefined ? { purge } : {}),
  });
}
