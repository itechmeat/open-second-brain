/**
 * The multi-lane pending queue (write-side trust, Task 9).
 *
 * One store, three review lanes. The A3 signals queue keeps its flat
 * `Brain/pending/sig-*.md` directory byte-compatibly; note creates stage
 * into `Brain/pending/notes/` and the ingest summary page into
 * `Brain/pending/ingest/`. Every lane shares the same rules:
 *
 *   - The staged document is BYTE-FOR-BYTE what the publish target would
 *     have received - staging is purely a change of directory, so apply
 *     moves the bytes verbatim (exclusive create, then unlink - the A3
 *     order, with {@link PendingApplyConflictError} on an occupied
 *     target and the exclusive create as the real race gate).
 *   - The pending id is self-describing. `sig-` ids keep the A3 grammar;
 *     a `note-` id carries the REVERSIBLE percent-encoding of the publish
 *     target, minus its final `.md` only where that suffix is exactly
 *     lowercase and nothing shorter would be ambiguous - any other
 *     spelling rides whole, so apply publishes into the caller's exact
 *     target (`Notes/Foo.MD` stays `Notes/Foo.MD`, the file createNote
 *     would have written); an `ing-` id carries the deterministic publish
 *     basename (the ingest publish path is a pure function of the source
 *     identity, so the basename suffices).
 *   - {@link listPendingLane} sorts deterministically and PARTITIONS
 *     unreadable entries: a corrupt or mis-named file is named with a
 *     reason instead of breaking the listing or vanishing.
 *   - Reject renders into `Brain/retired/` with the retire-shaped
 *     frontmatter, stamping `o2b_pending_lane` at reject time only -
 *     reject transforms, publish never does.
 *
 * Dispositions resolve in the rules module, whose operations a writer
 * takes from its caller; this module forwards none of its names. The
 * signal readers and writers of the signals lane and the decision ledger
 * arrive from the caller too.
 *
 * This module is the queue's engine; `../pending.ts` remains the
 * historical import surface and delegates here.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { atomicCreateFileSyncExclusive, FileAlreadyExistsError } from "../../../fs-atomic.ts";
import { BRAIN_ROOT_REL, inCoreFolder } from "../../../fs/index.ts";
import { assertOutsideCore, ensureInsideVault, realVaultRelative } from "../../../path-safety.ts";
import {
  brainPathsIn,
  linkTargetsIn,
  parseFrontmatter,
  readPageToReplace,
  vaultPagesNamedIn,
  writeFrontmatterAtomic,
} from "../../../vault.ts";
import type { FrontmatterMap } from "../../../text/index.ts";
import type { PermissionSubject } from "../../policy/index.ts";
import type { BrainDirs } from "../../paths.ts";
import { BRAIN_INBOX_REL, BRAIN_SOURCES_REL } from "../../path-constants.ts";
import { brainDirs, isUnderBrainRoot } from "../../paths.ts";
import type {
  PendingPageResolutionPolicy,
  PendingResolutionPolicy,
  PendingSignalReads,
  NotesWarningSink,
} from "../note-walk.ts";
import { readStoreEntities } from "../../../store/read/store-entities.ts";
import { isStoreOnly } from "../../../store/store-only.ts";
import type { BrainSignal, DestructiveSnapshotGate } from "../../types.ts";
import {
  requirePolicyOperations,
  REVIEW_LANE,
  type ReviewLane,
  PendingStageConflictError,
} from "../../../paths/index.ts";

import {
  assertLaneWrite,
  lanePageExists,
  listLaneFiles,
  parseLanePage,
  readLanePageToReplace,
  readLaneFile,
  moveLanePage,
  removeLanePage,
  writeLaneText,
} from "../../../store/lane-pages.ts";
import {
  assertStagedTargetsAtReach as stagedTargetsAtReach,
  type StagedEntryReads,
} from "./staged-reach.ts";
import { signalRawShape } from "../../../store/dual-write-records.ts";
import {
  isPrivateEntry,
  laneTextLandsPrivate,
  lanePagesInStore,
} from "../../../store/lane-entry-store.ts";
import { PRIVATE_REGION_PLACEHOLDER } from "../../../redactor.ts";
import type { SettledWrite, StagedWritePort } from "./settlement.ts";
import { spellingsOf } from "../../../short-name.ts";

export { PENDING_STAGE_CONFLICT_CODE, PendingStageConflictError } from "../../../paths/index.ts";

/** The lane stamp of a rejected entry, and every spelling of it a copy drops (`short-name.ts`). */
const [PENDING_LANE_KEY] = spellingsOf("pendingLaneKey");
const PENDING_LANE_KEYS: ReadonlyArray<string> = spellingsOf("pendingLaneKey");

// ----- Typed errors ---------------------------------------------------------

/** Typed error for a missing / already-processed pending id (never a no-op). */
export class PendingSignalNotFoundError extends Error {
  readonly id: string;
  constructor(id: string) {
    super(`pending signal not found: ${JSON.stringify(id)}`);
    this.name = "PendingSignalNotFoundError";
    this.id = id;
  }
}

/** Typed error for an id whose shape could not be a pending entry name. */
export class InvalidPendingIdError extends Error {
  readonly id: string;
  constructor(id: string) {
    super(`invalid pending id ${JSON.stringify(id)} - expected ${PENDING_LANE_ID_SOURCE}`);
    this.name = "InvalidPendingIdError";
    this.id = id;
  }
}

/**
 * The publish target this id would move into is already occupied.
 *
 * The exclusive create in {@link applyPendingLane} has always refused
 * this as a raw filesystem error on the signals lane; it is a named
 * error because the dry run has to refuse it too - a preview that
 * reported a move the apply would then reject would be a preview that
 * lied. The exclusive create stays as the actual race gate.
 */
export class PendingApplyConflictError extends Error {
  readonly id: string;
  readonly path: string;
  constructor(id: string, path: string) {
    super(`publish target already occupied for ${JSON.stringify(id)}: ${path}`);
    this.name = "PendingApplyConflictError";
    this.id = id;
    this.path = path;
  }
}

/**
 * A publish target (or its encoding) cannot be staged or applied: the
 * encoded name would exceed the filesystem's 255-character filename
 * bound, the encoding is malformed, or the decoded path escapes the
 * vault. Named rather than truncated - a target that cannot stage
 * refuses the write by name rather than colliding with a sibling.
 */
export class PendingTargetPathError extends Error {
  readonly target: string;
  constructor(message: string, target: string) {
    super(message);
    this.name = "PendingTargetPathError";
    this.target = target;
  }
}

// ----- Pending ids ----------------------------------------------------------

/**
 * One grammar for every lane's pending id. The `sig-` shape is
 * byte-compatible with the A3 queue (its previous grammar allowed
 * exactly `[A-Za-z0-9._-]`, all of which remain legal here); the
 * `note-` suffix adds `%` because it carries the percent-encoded publish
 * target, and the `ing-` suffix carries the publish basename.
 */
export const PENDING_LANE_ID_RE = /^(sig|note|ing)-\d{4}-\d{2}-\d{2}-[A-Za-z0-9][A-Za-z0-9._%-]*$/;

/** Human-readable restatement of the grammar, for refusals. */
const PENDING_LANE_ID_SOURCE = "sig-|note-|ing-<YYYY-MM-DD>-<name>";

/** The lane a pending id belongs to, from its prefix. */
export function laneOfId(id: string): ReviewLane {
  if (id.startsWith("sig-")) return REVIEW_LANE.signals;
  if (id.startsWith("note-")) return REVIEW_LANE.notes;
  return REVIEW_LANE.ingest;
}

// ----- Target path encoding -------------------------------------------------

/**
 * Longest publish-target suffix one pending filename can carry. The
 * classic filesystem bound is 255 bytes per filename component; the
 * longest composed name is `note-<YYYY-MM-DD>-<encoded>.md`, whose fixed
 * part is 19 bytes (`note-` + the 10-byte date + the separating dash +
 * `.md`), so the arithmetic allows 236. This bound sits conservatively
 * below that; the composed-name check in {@link stageForReview} is the
 * exact 255-byte gate.
 */
const MAX_ENCODED_SUFFIX_BYTES = 231;

/** The filename bound every composed pending name must fit, in bytes. */
export const PENDING_FILENAME_MAX_BYTES = 255;

/**
 * Encode a vault-relative publish target into the reversible,
 * Windows-legal suffix of a `note-` pending id.
 *
 * Unreserved characters (`A-Za-z0-9._-`) pass through; EVERY other byte
 * of the UTF-8 encoding - separators, spaces, letters beyond ASCII, the escape character
 * itself - becomes an uppercase `%XX` triplet. The output therefore
 * matches the pending-id grammar exactly, carries no character Windows
 * forbids in a filename, and decodes to exactly the input. An encoded
 * result past {@link MAX_ENCODED_SUFFIX_BYTES} refuses by name: a
 * target that cannot stage refuses the write rather than truncating
 * into a collision.
 */
export function encodePendingTargetPath(relPath: string): string {
  const bytes = new TextEncoder().encode(relPath);
  let out = "";
  for (const byte of bytes) {
    const chr = String.fromCharCode(byte);
    if (/[A-Za-z0-9._-]/.test(chr)) {
      out += chr;
    } else {
      out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    }
  }
  if (Buffer.byteLength(out, "utf8") > MAX_ENCODED_SUFFIX_BYTES) {
    throw new PendingTargetPathError(
      `publish target ${JSON.stringify(relPath)} encodes to ${Buffer.byteLength(out, "utf8")} ` +
        `bytes, past the ${MAX_ENCODED_SUFFIX_BYTES}-byte suffix bound (the 255-byte ` +
        "filesystem filename bound minus the id prefix); shorten the target path - " +
        "it is refused, not truncated",
      relPath,
    );
  }
  return out;
}

/**
 * The strict inverse of {@link encodePendingTargetPath}: decode a
 * percent-encoded suffix back into the publish target. A malformed
 * escape is a named error, never a silent passthrough - a hand-edited
 * queue must not apply into a path nobody meant.
 */
export function decodePendingTargetPath(encoded: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i++) {
    const chr = encoded[i]!;
    if (chr !== "%") {
      bytes.push(encoded.charCodeAt(i));
      continue;
    }
    const hex = encoded.slice(i + 1, i + 3);
    if (!/^[0-9A-Fa-f]{2}$/.test(hex)) {
      throw new PendingTargetPathError(
        `pending target encoding ${JSON.stringify(encoded)} has a malformed percent escape at ` +
          `offset ${i}; the queue entry is corrupt and must be rejected or removed by hand`,
        encoded,
      );
    }
    bytes.push(parseInt(hex, 16));
    i += 2;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    throw new PendingTargetPathError(
      `pending target encoding ${JSON.stringify(encoded)} is not valid UTF-8; ` +
        "the queue entry is corrupt and must be rejected or removed by hand",
      encoded,
    );
  }
}

// ----- Lane registry --------------------------------------------------------

/** Absolute directory a lane stages into, under resolved Brain dirs. */
function pendingLaneDirIn(dirs: BrainDirs, lane: ReviewLane): string {
  if (lane === REVIEW_LANE.notes) return join(dirs.pending, REVIEW_LANE.notes);
  if (lane === REVIEW_LANE.ingest) return join(dirs.pending, REVIEW_LANE.ingest);
  return dirs.pending;
}

/** Absolute directory a lane stages into. Signals stay flat in `Brain/pending/`. */
export function pendingLaneDir(vault: string, lane: ReviewLane): string {
  return pendingLaneDirIn(brainDirs(vault), lane);
}

/**
 * The vault-relative publish target one pending id applies into. The
 * suffix starts after `<prefix><YYYY-MM-DD>-`, so the split is
 * width-based, not dash-search-based: encoded targets carry dashes of
 * their own.
 */
function publishTargetForId(vault: string, id: string): string {
  const lane = laneOfId(id);
  const prefix =
    lane === REVIEW_LANE.signals ? "sig-" : lane === REVIEW_LANE.notes ? "note-" : "ing-";
  const suffix = id.slice(prefix.length + "YYYY-MM-DD-".length);
  if (lane === REVIEW_LANE.signals) return `${BRAIN_INBOX_REL}/${id}.md`;
  if (lane === REVIEW_LANE.notes) {
    const decoded = decodePendingTargetPath(suffix);
    // Suffixes staged before the extension could ride the encoding - and
    // suffixes of exactly-lowercase targets today - carry the publish
    // target WITHOUT its `.md`; a decode that still ends in one, whatever
    // its case, is the caller's own spelling and publishes verbatim.
    return MARKDOWN_SUFFIX_RE.test(decoded) ? decoded : `${decoded}.md`;
  }
  return `${BRAIN_SOURCES_REL}/${suffix}.md`;
}

// ----- Dispositions ---------------------------------------------------------

/**
 * Who is writing. Since Task 12 this IS the permissions substrate's
 * subject type, re-exported under the queue's historical name - the
 * structural twin this module used to declare is gone, so there is one
 * subject shape and one resolver that reads it.
 */
export type { PermissionSubject };

// ----- Staging --------------------------------------------------------------

export interface StageForReviewResult {
  readonly pendingId: string;
  readonly path: string;
}

/**
 * Stage one write for review: write `render()`'s bytes VERBATIM into the
 * lane's pending directory under the vault-identity write guard, named
 * by the lane's deterministic pending id. A target already held by an
 * open entry refuses with {@link PendingStageConflictError} - the queue
 * never silently replaces one proposal with another.
 *
 * `onStaged` hears of the staged write, for a caller whose owner wants the
 * agent told what became of it (`settlement.ts`).
 */
export function stageForReview(
  vault: string,
  lane: ReviewLane,
  publishTarget: string,
  render: () => string,
  onStaged?: StagedWritePort,
): StageForReviewResult {
  if (lane === REVIEW_LANE.signals) {
    throw new PendingTargetPathError(
      "the signals lane stages through the writeSignal allocator " +
        "(stagePendingSignal); its pending ids carry collision suffixes a " +
        "deterministic id cannot express",
      publishTarget,
    );
  }
  // Write intent: the vault-identity assertion runs here, in the queue,
  // so a staged write is guarded exactly like a published one.
  assertLaneWrite(vault);
  const laneDir = pendingLaneDirIn(brainDirs(vault), lane);
  const suffix =
    lane === REVIEW_LANE.notes
      ? encodePendingTargetPath(stripMarkdownSuffix(publishTarget))
      : basename(publishTarget).replace(/\.md$/i, "");
  const at = new Date();
  const date = at.toISOString().slice(0, "YYYY-MM-DD".length);
  const prefix = lane === REVIEW_LANE.notes ? "note-" : "ing-";
  const pendingId = `${prefix}${date}-${suffix}`;
  if (!PENDING_LANE_ID_RE.test(pendingId)) {
    throw new PendingTargetPathError(
      `publish target ${JSON.stringify(publishTarget)} produces the pending id ` +
        `${JSON.stringify(pendingId)}, which the queue grammar ` +
        `(${PENDING_LANE_ID_SOURCE}) cannot carry; refusing rather than writing a name ` +
        "the queue could not list or apply",
      publishTarget,
    );
  }
  // Below local reach the open entries are read on the fold of every
  // partition too (the write rule): one held in `private` refuses here.
  assertStagedTargetsAtReach(vault, lane, [publishTarget]);
  // One open entry per publish target. The comparison is on the DECODED
  // target, so it catches the two-day case (two ids, one target) as well
  // as the same-day one (one id, silently rewritten bytes); an unreadable
  // entry names no target and so holds none.
  for (const path of laneDirFiles(vault, laneDir)) {
    const entry = readLaneEntry(vault, lane, path, null);
    if (entry.unreadableReason !== undefined) continue;
    if (entry.publishTarget === publishTarget) {
      throw new PendingStageConflictError(publishTarget, entry.id);
    }
  }
  const stagedPath = ensureInsideVault(join(laneDir, `${pendingId}.md`), vault);
  const composed = `${pendingId}.md`;
  if (Buffer.byteLength(composed, "utf8") > PENDING_FILENAME_MAX_BYTES) {
    throw new PendingTargetPathError(
      `pending filename ${JSON.stringify(composed)} is ${Buffer.byteLength(composed, "utf8")} ` +
        `bytes, past the ${PENDING_FILENAME_MAX_BYTES}-byte filesystem bound`,
      publishTarget,
    );
  }
  // A staged note or ingest page is a pending-lane page: a store record
  // on a store-only machine (task 2.10 WP6).
  const text = render();
  writeLaneText(vault, stagedPath, text);
  onStaged?.({
    lane,
    id: pendingId,
    target: publishTarget,
    private: laneTextLandsPrivate(vault, stagedPath, text),
    at,
  });
  return { pendingId, path: stagedPath };
}

/**
 * Whether what became of a settled entry must be told without its path and
 * reason: the page it was published as, or the retired copy of a rejected
 * one, is private by now or not there to tell, or the reason or the page at
 * its path names something private.
 */
export function settledEntryIsPrivate(vault: string, write: SettledWrite): boolean {
  const { id, target, rejected, reason } = write;
  if (!PENDING_LANE_ID_RE.test(id)) return true;
  const at = rejected ? join(brainDirs(vault).retired, `${id}.md`) : join(vault, target);
  const path = ensureInsideVault(at, vault);
  if (!lanePageExists(vault, path)) return true;
  const links = linkTargetsIn(reason);
  const isPageThere = (page: string): boolean => lanePageExists(vault, join(vault, page));
  // One with a blank may be the rest of a sentence.
  const isPage = (page: string): boolean => !/\s/.test(page) || isPageThere(page);
  // The reason is judged as it is told: without its private regions.
  const [{ retired_reason: _, ...fields }, body] = parseLanePage(vault, path);
  const told = {
    target,
    reason: reason.replaceAll(PRIVATE_REGION_PLACEHOLDER, ""),
    // The judge knows a path only as a text of its own, and no link in code
    // or by the folder of a lane.
    paths: [...brainPathsIn(reason).filter(isPage), ...vaultPagesNamedIn(vault, reason)],
    links: links.map((target) => `[[${target}]]`),
    linked: links.map((target) => `${BRAIN_ROOT_REL}/${target}.md`).filter(isPageThere),
  };
  return isPrivateEntry(vault, { ...fields, told }, body);
}

/**
 * Below local reach, refuse with the fixed answer a staging for any of
 * `targets` an open entry of `lane` held in `private` already holds
 * (`pending/staged-reach.ts`), read from this queue.
 */
export function assertStagedTargetsAtReach(
  vault: string,
  lane: ReviewLane,
  targets: ReadonlyArray<string>,
): void {
  stagedTargetsAtReach(vault, lane, targets, STAGED_READS);
}

/** The queue's reads the staging guard of `pending/staged-reach.ts` uses. */
const STAGED_READS: StagedEntryReads = {
  dir: (vault, lane) => pendingLaneDirIn(brainDirs(vault), lane),
  files: laneDirFiles,
  // Only pages are staged through this queue; a signal is staged by its writer.
  entry: (vault, lane, path) => readLaneEntry(vault, lane, path, null),
};

/** A trailing `.md` in any casing - the extension a note target ends in. */
const MARKDOWN_SUFFIX_RE = /\.md$/i;

/**
 * Strip the publish target's trailing `.md` before it encodes into a
 * `note-` pending id - but only where the strip is REVERSIBLE at publish
 * time: exactly-lowercase, and only when the remainder cannot itself be
 * read as ending in a `.md` (any casing), which would be ambiguous with a
 * target carried whole. Every other spelling stays in the id verbatim,
 * so `Notes/Foo.MD` applies into `Notes/Foo.MD` - the file createNote
 * would have written - instead of folding into a different `Notes/Foo.md`
 * on a case-sensitive vault.
 */
function stripMarkdownSuffix(target: string): string {
  if (!target.endsWith(".md")) return target;
  const stripped = target.slice(0, -".md".length);
  return MARKDOWN_SUFFIX_RE.test(stripped) ? target : stripped;
}

// ----- Listing --------------------------------------------------------------

/** One staged entry, or one named unreadable file, in the queue. */
export interface PendingLaneEntry {
  readonly lane: ReviewLane;
  readonly id: string;
  /** Absolute path of the staged document. */
  readonly path: string;
  /** Vault-relative path this entry applies into. */
  readonly publishTarget?: string;
  /** Parsed signal, for the signals lane. */
  readonly signal?: BrainSignal;
  /** Parsed frontmatter, for the notes and ingest lanes. */
  readonly frontmatter?: FrontmatterMap;
  /** Body below the frontmatter, for the notes and ingest lanes. */
  readonly body?: string;
  /**
   * Present when the file could not be read as a queue entry; the
   * content fields are then absent. Named, never silently skipped.
   */
  readonly unreadableReason?: string;
}

export interface PendingLaneListing {
  /** Every readable entry, sorted by id. */
  readonly entries: ReadonlyArray<PendingLaneEntry>;
  /** Files in a lane directory that could not be read as entries. */
  readonly unreadable: ReadonlyArray<{ readonly path: string; readonly reason: string }>;
}

/** List one lane's `.md` files (the directory may not exist yet). */
function laneDirFiles(vault: string, dir: string): string[] {
  if (lanePagesInStore(vault)) return listLaneFiles(vault, dir).map((name) => join(dir, name));
  if (!existsSync(dir)) return [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names.toSorted()) {
    if (!name.endsWith(".md")) continue;
    const full = join(dir, name);
    try {
      if (!statSync(full).isFile()) continue;
    } catch {
      continue;
    }
    out.push(full);
  }
  return out;
}

/** Read one staged file into an entry, or into a named-unreadable row. */
function readLaneEntry(
  vault: string,
  lane: ReviewLane,
  path: string,
  policy: PendingSignalReads | null,
): PendingLaneEntry {
  const id = basename(path).slice(0, -".md".length);
  const base: PendingLaneEntry = { lane, id, path };
  if (!PENDING_LANE_ID_RE.test(id)) {
    return { ...base, unreadableReason: "name does not match the pending id grammar" };
  }
  try {
    if (policy !== null) {
      return {
        ...base,
        signal: policy.parseSignal(path),
        publishTarget: publishTargetForId(vault, id),
      };
    }
    const [meta, body] = parseLanePage(vault, path);
    return {
      ...base,
      frontmatter: meta,
      body,
      publishTarget: publishTargetForId(vault, id),
    };
  } catch (err) {
    return {
      ...base,
      unreadableReason: err instanceof Error ? err.message : String(err),
    };
  }
}

/** The signal readers a listing of the signals lane reads from its policy value. */
const PENDING_SIGNAL_READS = Object.freeze([
  "parseSignal",
  "parseStoreSignal",
] as const satisfies ReadonlyArray<keyof PendingSignalReads>);

/**
 * List the queue. `lane` selects one lane or `"all"`. Deterministic:
 * sorted by id, with unreadable files partitioned into a named list
 * rather than skipped silently or allowed to break the listing.
 */
export function listPendingLane(
  vault: string,
  lane: ReviewLane | "all",
  policy: PendingSignalReads,
): PendingLaneListing {
  requirePolicyOperations(policy, PENDING_SIGNAL_READS, "listPendingLane");
  const lanes: ReadonlyArray<ReviewLane> =
    lane === "all" ? [REVIEW_LANE.signals, REVIEW_LANE.notes, REVIEW_LANE.ingest] : [lane];
  return listLanes(vault, lanes, policy);
}

/** The lanes that stage pages: notes and ingest summaries. */
export type PendingPageLane = Exclude<ReviewLane, "signals">;

/** {@link listPendingLane} for one lane of staged pages, which reads no signal. */
export function listPendingPages(vault: string, lane: PendingPageLane): PendingLaneListing {
  return listLanes(vault, [lane], null);
}

function listLanes(
  vault: string,
  lanes: ReadonlyArray<ReviewLane>,
  signalReads: PendingSignalReads | null,
): PendingLaneListing {
  const entries: PendingLaneEntry[] = [];
  const unreadable: { path: string; reason: string }[] = [];
  for (const one of lanes) {
    const policy = one === REVIEW_LANE.signals ? signalReads : null;
    // Store-only (task 2.10): the signals lane is the staged signals of the
    // store's signal fold; the other lanes stage notes and pages.
    if (policy !== null && isStoreOnly({ vault })) {
      entries.push(...storeStagedSignals(vault, unreadable, policy));
      continue;
    }
    for (const path of laneDirFiles(vault, pendingLaneDir(vault, one))) {
      const entry = readLaneEntry(vault, one, path, policy);
      if (entry.unreadableReason !== undefined) {
        unreadable.push({ path, reason: entry.unreadableReason });
      } else {
        entries.push(entry);
      }
    }
  }
  entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  unreadable.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { entries, unreadable: unreadable };
}

// ----- Apply / reject -------------------------------------------------------

/** Whether the store's signal fold holds signal `id` as staged. */
function stagedInStore(id: string): boolean {
  return readStoreEntities()?.signals.get(id)?.state === "staged";
}

/** The operations a resolved page of the queue reads from its policy value. */
const PENDING_PAGE_POLICY_MEMBERS = Object.freeze([
  "appendDecisionLedger",
] as const satisfies ReadonlyArray<keyof PendingPageResolutionPolicy>);

/** The operations a resolved signal of the queue reads from its policy value. */
const PENDING_RESOLUTION_POLICY_MEMBERS = Object.freeze([
  ...PENDING_PAGE_POLICY_MEMBERS,
  "routeSignalState",
] as const satisfies ReadonlyArray<keyof PendingResolutionPolicy>);

/**
 * The writes of a resolution, from the caller: the decision ledger append,
 * and for a `sig-` id the signal state writer. A preview writes nothing and
 * reads neither, so only a dry run may leave them out.
 */
type PendingResolutionWrites =
  | { readonly dryRun: true; readonly policy?: PendingPageResolutionPolicy }
  | {
      /** True previews the move and writes nothing; false performs it. */
      readonly dryRun?: boolean;
      readonly policy: PendingPageResolutionPolicy | PendingResolutionPolicy;
    };

/** Refuse, before any read or write, a real resolution without an operation its lane writes through. */
function requireResolutionWrites(
  opts: PendingResolutionWrites | undefined,
  lane: ReviewLane,
  consumer: string,
): void {
  if (opts?.dryRun === true) return;
  requirePolicyOperations(
    opts?.policy,
    lane === REVIEW_LANE.signals ? PENDING_RESOLUTION_POLICY_MEMBERS : PENDING_PAGE_POLICY_MEMBERS,
    consumer,
  );
}

/** The writes of a signal's resolution, which {@link requireResolutionWrites} asked for. */
function signalWrites(
  policy: PendingPageResolutionPolicy | PendingResolutionPolicy,
): PendingResolutionPolicy {
  if ("routeSignalState" in policy) return policy;
  throw new TypeError("a resolved signal requires the policy operation routeSignalState");
}

export type PendingLaneApplyOptions = PendingResolutionWrites &
  PendingResolver & {
    /** What an applied note asks before it is published, a preview included. */
    readonly viewGuard?: PendingViewGuard;
  };

/** Who resolves the entry. */
interface PendingResolver {
  /**
   * The identity resolving the door, for the resolution row the apply
   * appends. Absent means the operator surface answered and the row
   * records that; a caller that resolved a credential hands its agent
   * through (`via` beside it).
   */
  readonly actor?: string;
  /** The credential path `actor` arrived by. Absent means the operator. */
  readonly via?: PermissionSubject["via"];
  /** Where a warning about the resolution row goes; the standard error of the process when absent. */
  readonly warn?: NotesWarningSink;
}

/** The view folder guard of the caller, which knows the machine config it judges by. */
export interface PendingViewGuard {
  /** Why `relPath` is not `surface`'s to write, or `null` when it is free. */
  viewFolderRefusal(vault: string, relPath: string, surface: string): string | null;
}

/** Refuse a note whose publish target is a page of the human view, a missing one too. */
function assertTargetOutsideView(
  vault: string,
  target: string,
  guard: PendingViewGuard | undefined,
): void {
  requirePolicyOperations(guard, ["viewFolderRefusal"], "applyPendingLane");
  const refusal = guard!.viewFolderRefusal(vault, target, "the review queue");
  if (refusal !== null) throw new PendingTargetPathError(refusal, target);
}

export interface PendingLaneApplyResult {
  readonly id: string;
  readonly path: string;
  /** True when this was a preview and nothing moved. */
  readonly dryRun: boolean;
}

export type PendingLaneRejectOptions = PendingResolutionWrites &
  PendingResolver & {
    /** Injected clock for a deterministic `retired_at`. Defaults to now. */
    readonly now?: Date;
  };

/**
 * The staged page's frontmatter and body: none for a store-only signal
 * (its fields are the fold's), the lane page of a staged note or ingest
 * page, the file of a staged signal on an unswitched machine. One that
 * cannot be read throws: the retired copy replaces it.
 */
function readStaged(
  vault: string,
  src: string,
  storeOnly: boolean,
  asLanePage: boolean,
): readonly [FrontmatterMap, string] {
  if (storeOnly) return [{}, ""];
  return asLanePage ? readLanePageToReplace(vault, src) : readPageToReplace(src);
}

export interface PendingLaneRejectResult {
  readonly id: string;
  readonly path: string;
  /** True when this was a preview and nothing moved. */
  readonly dryRun?: boolean;
}

/**
 * Resolve a pending id to its staged file without writing. `forWrite`
 * selects the guarded directory resolver, following the one rule the
 * appliers share: the vault-identity assertion runs only when the call
 * will write. A dry run resolves the same paths ungated, because gating
 * a preview refuses the surface an operator reaches for to find out
 * what is wrong.
 */
function pendingLaneFilePath(vault: string, id: string, forWrite: boolean): string {
  if (!PENDING_LANE_ID_RE.test(id)) throw new InvalidPendingIdError(id);
  // The write guard of the lane page store: the identity guard on an
  // unswitched machine, the store's own checks once switched.
  if (forWrite) assertLaneWrite(vault);
  const laneDir = pendingLaneDirIn(brainDirs(vault), laneOfId(id));
  return ensureInsideVault(join(laneDir, `${id}.md`), vault);
}

/** The `source` spelling every resolution row carries. */
const REVIEW_DOOR_SOURCE = "review-door";

/** Write `line` to the caller's sink, or to the standard error of the process when it supplied none. */
function writeNotesWarning(sink: NotesWarningSink | undefined, line: string): void {
  if (sink !== undefined) sink(line);
  else process.stderr.write(line);
}

/**
 * Append the ONE decision-ledger resolution row a real apply or reject
 * owes (the audit trail of the approval door). A preview writes nothing,
 * so it records nothing either. Never throws: a row that cannot land
 * surfaces as a named stderr line, the same treatment the disposition
 * rows get - an unrecorded resolution must not read, in every later
 * audit, like a publish or retire nobody resolved.
 */
function recordResolutionRow(
  vault: string,
  id: string,
  target: string,
  verdict: "resolved" | "rejected",
  opts: {
    readonly policy: Pick<PendingResolutionPolicy, "appendDecisionLedger">;
    readonly actor?: string;
    readonly via?: PermissionSubject["via"];
    readonly warn?: NotesWarningSink;
  },
  reason: string,
  ts?: Date,
): void {
  const appended = opts.policy.appendDecisionLedger(vault, {
    ts: (ts ?? new Date()).toISOString(),
    actor: opts.actor ?? "operator",
    via: opts.via ?? "operator",
    action: "resolution",
    target,
    verdict,
    source: REVIEW_DOOR_SOURCE,
    reason,
    correlation_id: id,
  });
  if (!appended.logged) {
    writeNotesWarning(
      opts.warn,
      `warning: decision-ledger append failed for the ${verdict} row on ` +
        `${JSON.stringify(target)}: ${appended.audit_reason ?? "unknown reason"}\n`,
    );
  }
}

/**
 * Apply a staged entry: move it into its decoded publish target
 * UNCHANGED. The bytes are copied verbatim and the staged copy is
 * removed only after the target copy lands, behind an exclusive create
 * that refuses an occupied target. A missing id is a typed error.
 *
 * `dryRun` reports the move and writes nothing. The preview runs every
 * check the apply runs - id shape, staged file present, target free,
 * decoded target inside the vault - and stops before the two calls that
 * touch disk, so the report it gives is the move the apply would make
 * rather than a guess at it.
 */
export function applyPendingLane(
  vault: string,
  id: string,
  snapshotGate: DestructiveSnapshotGate,
  opts: PendingLaneApplyOptions,
): PendingLaneApplyResult {
  requireResolutionWrites(opts, laneOfId(id), "applyPendingLane");
  const dryRun = opts.dryRun === true;
  if (laneOfId(id) === REVIEW_LANE.signals) return applyPendingSignal(vault, id, opts);
  const src = pendingLaneFilePath(vault, id, !dryRun);
  if (!lanePageExists(vault, src)) throw new PendingSignalNotFoundError(id);
  const target = publishTargetForId(vault, id);
  let dest: string;
  let landsAt: string | null;
  try {
    dest = ensureInsideVault(join(vault, target), vault);
    landsAt = realVaultRelative(vault, target);
  } catch (err) {
    throw new PendingTargetPathError(
      `pending id ${JSON.stringify(id)} decodes to ${JSON.stringify(target)}, which is no ` +
        `place in the vault: ${err instanceof Error ? err.message : String(err)}`,
      target,
    );
  }
  // Only a note names its target: the other lanes publish under `Brain/`.
  if (laneOfId(id) === REVIEW_LANE.notes) {
    // A release without the fixed core may have staged such a note.
    if (inCoreFolder(target) || inCoreFolder(landsAt ?? "")) {
      throw new PendingTargetPathError(
        `pending id ${JSON.stringify(id)} decodes to ${JSON.stringify(target)}, which lies in a ` +
          `version control or key folder: no note is written there`,
        target,
      );
    }
    // An intake stages its entity pages here, and they name their place in `Brain/`.
    if (!isUnderBrainRoot(target) && isUnderBrainRoot(landsAt ?? "")) {
      throw new PendingTargetPathError(
        `pending id ${JSON.stringify(id)} decodes to ${JSON.stringify(target)}, which leads ` +
          `into the Brain machinery root through a link: no note is written there`,
        target,
      );
    }
    assertTargetOutsideView(vault, target, opts.viewGuard);
  }
  if (lanePageExists(vault, dest)) throw new PendingApplyConflictError(id, dest);
  if (dryRun) return { id, path: dest, dryRun: true };

  const contents = readLaneFile(vault, src);
  // Exclusive create: never clobber an existing target with the same
  // name. This is the real gate - the check above makes the preview
  // honest, it does not replace the atomic one. A target under `Brain/`
  // is a lane record once switched; a note in the user's vault is a file,
  // behind the vault adapter's guard.
  // The publish runs ahead of the staged copy's removal and behind its
  // recovery point, so a point that cannot be written refuses the apply
  // before `dest` exists.
  removeLanePage(vault, src, snapshotGate, () =>
    writeLaneText(vault, dest, contents, { exclusive: true }),
  );
  // The door's audit trail: one resolution row per real apply, naming
  // the decoded publish path it published into.
  recordResolutionRow(vault, id, target, "resolved", opts, `pending ${JSON.stringify(id)} applied`);
  return { id, path: dest, dryRun: false };
}

/**
 * Apply a staged signal: move it into the inbox on an unswitched machine
 * (with the dual write of its `approved` record), or record `approved`
 * once switched (task 2.10). The same checks and the same resolution row
 * either way.
 */
function applyPendingSignal(
  vault: string,
  id: string,
  opts: PendingLaneApplyOptions,
): PendingLaneApplyResult {
  const dryRun = opts.dryRun === true;
  const target = publishTargetForId(vault, id);
  const dest = ensureInsideVault(join(vault, target), vault);
  const storeOnly = isStoreOnly({ vault });
  let src = "";
  if (storeOnly) {
    if (!PENDING_LANE_ID_RE.test(id)) throw new InvalidPendingIdError(id);
    if (!stagedInStore(id)) throw new PendingSignalNotFoundError(id);
  } else {
    src = pendingLaneFilePath(vault, id, !dryRun);
    if (!existsSync(src)) throw new PendingSignalNotFoundError(id);
    if (existsSync(dest)) throw new PendingApplyConflictError(id, dest);
  }
  if (dryRun) return { id, path: dest, dryRun: true };
  const policy = signalWrites(opts.policy);
  policy.routeSignalState({
    vault,
    id,
    state: "approved",
    ...(storeOnly ? {} : { legacyFrontmatter: () => parseFrontmatter(dest)[0] }),
    legacy: () => {
      assertOutsideCore(vault, src);
      assertOutsideCore(vault, dest);
      const contents = readFileSync(src, "utf8");
      mkdirSync(dirname(dest), { recursive: true });
      // Exclusive create: never clobber an existing target with the same
      // name. This is the real gate - the check above makes the preview
      // honest, it does not replace the atomic one.
      atomicCreateFileSyncExclusive(dest, contents);
      unlinkSync(src);
    },
  });
  recordResolutionRow(vault, id, target, "resolved", opts, `pending ${JSON.stringify(id)} applied`);
  return { id, path: dest, dryRun: false };
}

/** The staged signals of the store's signal fold, as queue entries. */
function storeStagedSignals(
  vault: string,
  unreadable: Array<{ path: string; reason: string }>,
  policy: Pick<PendingSignalReads, "parseStoreSignal">,
): PendingLaneEntry[] {
  const out: PendingLaneEntry[] = [];
  for (const [id, entry] of readStoreEntities()?.signals ?? []) {
    if (entry.state !== "staged") continue;
    const rel = typeof entry.record.body["path"] === "string" ? entry.record.body["path"] : "";
    const path = join(vault, ...rel.split("/"));
    const raw = typeof entry.record.body["raw"] === "string" ? entry.record.body["raw"] : null;
    try {
      out.push({
        lane: REVIEW_LANE.signals,
        id,
        path,
        publishTarget: publishTargetForId(vault, id),
        signal: policy.parseStoreSignal(path, entry.frontmatter, raw, {
          rawShape: signalRawShape(entry.record.body),
        }),
      });
    } catch (err) {
      unreadable.push({ path, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
}

/**
 * Reject a staged entry: render it into `Brain/retired/` with
 * retire-shaped frontmatter (`_status: "retired"`, `retired_at`,
 * `retired_reason`), keeping the original fields for the audit trail and
 * stamping `o2b_pending_lane` with the lane the entry came from - at
 * reject time only; publish never transforms. A missing id is a typed
 * error. `dryRun` runs the same checks and writes nothing, the occupied
 * retire target included: the real run's exclusive create refuses one,
 * so the preview refuses it too rather than forecasting a retire the
 * reject would then reject.
 */
export function rejectPendingLane(
  vault: string,
  id: string,
  reason: string,
  snapshotGate: DestructiveSnapshotGate,
  opts: PendingLaneRejectOptions,
): PendingLaneRejectResult {
  const lane = laneOfId(id);
  requireResolutionWrites(opts, lane, "rejectPendingLane");
  const dryRun = opts.dryRun === true;
  const now = opts.now ?? new Date();
  const storeOnly = lane === REVIEW_LANE.signals && isStoreOnly({ vault });
  // The write guard runs once: inside `pendingLaneFilePath` for a staged
  // page, here for a store-only signal (which has no page). Both are the
  // lane page store's guard, so reject and apply refuse alike.
  if (storeOnly && !dryRun) assertLaneWrite(vault);
  const src = storeOnly ? "" : pendingLaneFilePath(vault, id, !dryRun);
  // A staged note or ingest page is a lane page: a file on an unswitched
  // machine, a lane-entry record once switched. A staged signal on an
  // unswitched machine stays a file (its move is the signal-state legacy
  // side, dual-written as a signal-state record).
  const asLanePage = lane !== REVIEW_LANE.signals;
  if (storeOnly) {
    if (!PENDING_LANE_ID_RE.test(id)) throw new InvalidPendingIdError(id);
    if (!stagedInStore(id)) throw new PendingSignalNotFoundError(id);
  } else if (asLanePage ? !lanePageExists(vault, src) : !existsSync(src)) {
    throw new PendingSignalNotFoundError(id);
  }

  const [meta, body] = readStaged(vault, src, storeOnly, asLanePage);
  const nextMeta: FrontmatterMap = {};
  for (const [k, v] of Object.entries(meta)) {
    if (k === "_status" || k === "retired_at" || k === "retired_reason") continue;
    if (PENDING_LANE_KEYS.includes(k)) continue;
    if (k === "tags") {
      const arr = Array.isArray(v) ? [...v] : [];
      nextMeta["tags"] = arr.map((t) => (t === "brain/signal" ? "brain/retired" : t));
      continue;
    }
    nextMeta[k] = v as never;
  }
  nextMeta["_status"] = "retired";
  nextMeta["retired_at"] = now.toISOString();
  nextMeta["retired_reason"] = reason;
  nextMeta[PENDING_LANE_KEY] = lane;

  const dest = ensureInsideVault(join(brainDirs(vault).retired, `${id}.md`), vault);
  // The same occupancy refusal the real run's exclusive create raises,
  // checked in the preview too. The exclusive create below stays the
  // actual race gate - this makes the preview honest, it does not
  // replace the atomic one.
  if (!storeOnly && (asLanePage ? lanePageExists(vault, dest) : existsSync(dest))) {
    throw new FileAlreadyExistsError(dest);
  }
  if (dryRun) return { id, path: dest, dryRun: true };

  const move = (): void => {
    assertOutsideCore(vault, src);
    writeFrontmatterAtomic(dest, nextMeta, body, {
      overwrite: false,
      vaultForRelativePath: vault,
    });
    unlinkSync(src);
  };
  if (lane === REVIEW_LANE.signals) {
    // A rejected signal is a `signal-state` record (task 2.10): the file
    // move on an unswitched machine plus the dual write, the record only
    // once switched.
    const policy = signalWrites(opts.policy);
    policy.routeSignalState({
      vault,
      id,
      state: "rejected",
      fields: {
        _status: "retired",
        retired_at: now.toISOString(),
        retired_reason: reason,
        [PENDING_LANE_KEY]: lane,
      },
      ...(storeOnly ? {} : { legacyFrontmatter: meta }),
      legacy: move,
    });
  } else {
    // The retire copy is a lane page too: a file and its dual write on an
    // unswitched machine, a lane-entry record once switched, so nothing
    // lands under `Brain/`. The staged entry's tombstone and the retire
    // copy are one store operation in one partition: a crash between two
    // writes would leave the item both staged and retired, and the retry
    // refused on the occupied destination.
    moveLanePage(vault, src, dest, snapshotGate, { frontmatter: nextMeta, body });
  }
  // The door's audit trail, matching the apply's: one row per real
  // reject, naming the publish path the bytes will never reach and the
  // reason the resolver gave.
  recordResolutionRow(
    vault,
    id,
    publishTargetForId(vault, id),
    "rejected",
    opts,
    `pending ${JSON.stringify(id)} rejected: ${reason}`,
    now,
  );
  return { id, path: dest };
}
