/**
 * Removing the legacy tree from the vault (task 2.5, design D11a): once
 * every device of the migration cohort has switched to the store or been
 * retired, the legacy tree leaves the vault. It is moved, never deleted,
 * into a dated archive in this machine's device-local state, together
 * with the device-local originals the migration copied but left in place
 * (the derived store folder beside `Brain/`).
 *
 *  - The gate is the cohort. A device that has been offline for a while
 *    keeps the tree in place, because removing it would leave that device
 *    writing into a tree no store imports any more, until its last
 *    evidence of life is older than the shared `migration.silent_device_days`
 *    (change stale-device-retirement, `cohort-status.ts`): then it is
 *    retired by silence, is not pending, and the result and the record
 *    name it with its last evidence. With the setting at 0 the cohort has
 *    no age limit.
 *  - `--force` removes the tree anyway and names the devices that will
 *    stop reaching the store.
 *  - A `settings` shard of `shared` that cannot be read refuses the
 *    removal; one read only in part (a pending blob, a bad line in the
 *    middle) refuses it unless `--force`: either may hide a cohort record.
 *  - Any other held shard (but `digests`) follows the same rule: the
 *    journal may count an item as imported whose record sits in it, and
 *    the tree would be that record's only readable copy.
 *  - The transition import runs first, so late legacy writes reach the
 *    store before the files move.
 *  - A `legacy-tree-removed` record in `shared`, and a device-local marker,
 *    let the doctor report a legacy directory that comes back.
 *
 * A move falls back to copy, verify and remove when the archive is on
 * another filesystem (`moveAcross`), and rides out a transient
 * Windows sharing refusal.
 *
 * The removal holds this machine's migration gate, so no content writer
 * here writes into the tree while it moves. After the moves it imports
 * once more from the archive itself, so a file sync delivered between the
 * first import and the moves still reaches the store. A first import that
 * did not converge (the tree kept changing past the pass limit) stops the
 * removal before anything moves.
 *
 * Nothing is removed while an item is held back for a store partition
 * this machine does not hold (a private page on a machine with only
 * `shared`), the rule that keeps a vault unbound in the transition. Not
 * even `--force` overrides it: once the tree has left the vault a
 * rollback is refused, so the archive in this machine's device-local
 * state would be the item's only copy. An item the import from the
 * archive holds back puts the moved roots back into the vault.
 *
 * A removal is journaled in device-local state (`removal.json`, naming its
 * archive) before the first root moves and cleared once its record and
 * marker are written, so a removal interrupted part way is finished by the
 * next run into the same archive, and a rollback refuses until then.
 */

import { pathPresent } from "../fs/index.ts";
import { errorMessage } from "../strings.ts";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import {
  atomicWriteFileSync,
  removeTreeSync,
  renameWithRetry,
  unlinkWithRetry,
} from "../fs-atomic.ts";
import { readVaultIdentity } from "../brain/vault-identity.ts";
import { appendRecord } from "../store/appender.ts";
import { compareRecords } from "../store-engine/index.ts";
import { AUTHORITY_FIELD, STORE_PARTITIONS, type StorePartition } from "../store-engine/index.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { legacyRootNames, migrationCatalogue } from "./catalogue.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { DERIVED_STORE_DIR, SECRET_FOLDERS, secretFolderOf } from "../brain/path-constants.ts";
import { treeBytes } from "./sizes.ts";
import { describeUnseen, migrationDir, unseenHeldShards } from "./journal.ts";
import { claims } from "./legacy-claims.ts";
import { recordMigrationGateProgress } from "../migration-gate.ts";
import { holdGateFor, releaseGateAfter } from "./quiesce.ts";
import {
  entriesOf,
  entryAt,
  filesCutShort,
  knownVaultId,
  prepareCopiesFolder,
  readMigrationBackup,
  sameEntry,
  treeWithin,
} from "./backup.ts";
import { type OwnerCopies } from "./destinations.ts";
import { requireRemovalOperations, type RemovalOperations } from "./migration-host.ts";
import { writeRemovalMarker } from "../store/removal-marker.ts";
import { sameVaultPath } from "../state/layout.ts";
import { isDeviceSwitched, legacyDevices, MIGRATION_STREAM } from "../store/switch-facts.ts";
import {
  unseenSettingsShards,
  LEGACY_TREE_REMOVED_KIND,
  legacyTreeRemovedRecords,
} from "./migration-records.ts";
import type { ConvertHooks } from "./convert.ts";
import { requireProceduralReader, retireAdoptedLaneEntries } from "./retire-adopted.ts";
import {
  cohortStatus,
  legacyEvidenceInput,
  type CohortStatus,
  type DeviceEvidenceDate,
} from "./cohort-status.ts";
import { GATED_IMPORT_WAIT_MS, importLateLegacyWrites } from "./transition.ts";
import { cohortRecordsInFlight } from "./cohort-in-flight.ts";
import type { GatePlace, MigrationPlace } from "./place.ts";
import { MissingOperationError, requireMembers } from "../paths/index.ts";

/** Whether `dir` holds no file at any depth: only folders, every one empty of files. */
function holdsNoFile(dir: string, ignored: (path: string) => boolean = () => false): boolean {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (ignored(path)) continue;
    if (!lstatSync(path).isDirectory() || !holdsNoFile(path, ignored)) return false;
  }
  return true;
}

/** Whether `path` is a folder that holds no file; not a link to one, nor one that cannot be read. */
function isEmptyRoot(path: string): boolean {
  try {
    return lstatSync(path).isDirectory() && holdsNoFile(path);
  } catch {
    return false;
  }
}

/** Remove the empty folder `dir` bottom-up; `rmdir` refuses a folder a file appeared in. */
function removeEmptyFolders(dir: string): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (lstatSync(path).isDirectory()) removeEmptyFolders(path);
  }
  rmdirSync(dir);
}

/**
 * Remove each legacy root (`Brain/`, `.open-second-brain/`) that holds no
 * file: what is left when sync deleted the files another machine's removal
 * took, and what sync would otherwise carry to every machine again. A root
 * that holds a file, or cannot be read, stays. Returns the roots removed.
 */
export function removeEmptyLegacyRoots(vault: string): string[] {
  const removed: string[] = [];
  for (const top of [BRAIN_ROOT_REL, DERIVED_STORE_DIR]) {
    const path = join(vault, top);
    try {
      if (!isEmptyRoot(path)) continue;
      removeEmptyFolders(path);
      removed.push(top);
    } catch {
      // absent, unreadable, or a file appeared: the root stays
    }
  }
  return removed;
}

/** Where archives of removed legacy trees go, inside the device-local state. */
export const LEGACY_ARCHIVE_DIR = "legacy-archive";

/**
 * What the removal found about the cohort (change stale-device-retirement):
 * the devices that switched and, apart from them, the devices retired by
 * silence with their last evidence, the threshold and the reference time.
 */
export interface SilenceReport {
  readonly switched: ReadonlyArray<string>;
  /** Cohort devices retired by hand (a human `device-retire` record). */
  readonly retired: ReadonlyArray<string>;
  readonly retired_by_silence: ReadonlyArray<DeviceEvidenceDate>;
  readonly silence_threshold_days: number;
  /** The reference the ages were measured against (ISO), or null. */
  readonly as_of: string | null;
}

export type RemovalResult =
  | {
      readonly removed: false;
      readonly reason: "not-switched";
      /** Devices still on the legacy layout. */
      readonly pending: ReadonlyArray<string>;
    }
  | ({
      /**
       * Nothing of the legacy tree is in the vault: neither `Brain/` nor this
       * machine's leftover `.open-second-brain/`. The cohort is reported as
       * the branch whose tree had already left reports it.
       */
      readonly removed: false;
      readonly reason: "no-legacy-tree";
      /** Devices still on the legacy layout. */
      readonly pending: ReadonlyArray<string>;
    } & SilenceReport)
  | ({
      readonly removed: false;
      readonly reason: "cohort-pending";
      /** Devices still on the legacy layout, not retired by silence. */
      readonly pending: ReadonlyArray<string>;
      /** The same devices with their last evidence. */
      readonly pending_evidence: ReadonlyArray<DeviceEvidenceDate>;
    } & SilenceReport)
  | {
      readonly removed: false;
      readonly reason: "held-back";
      /** Devices still on the legacy layout. */
      readonly pending: ReadonlyArray<string>;
      /** Legacy items the store cannot take on this machine. */
      readonly held_back: number;
      /** As in a finished removal: the tree went back, the replaced versions stay there. */
      readonly replaced?: string;
      /** The store partitions this machine does not hold. */
      readonly missing: ReadonlyArray<StorePartition>;
    }
  | ({
      readonly removed: true;
      readonly archive: string;
      /**
       * Where versions of files the move replaced in the archive are kept,
       * when it replaced any: the store may not hold what only they say.
       */
      readonly replaced?: string;
      readonly moved: ReadonlyArray<string>;
      /**
       * Vault-relative files left out of the archive and deleted, because a
       * rebuild recreates them: the index, caches, generated pages.
       */
      readonly skipped: ReadonlyArray<string>;
      /** The same files with their sizes, largest first. */
      readonly skipped_sizes: ReadonlyArray<RemovedRebuildable>;
      /** Their total size in bytes. */
      readonly skipped_bytes: number;
      readonly forced: boolean;
      /**
       * The legacy `Brain/` tree had already left the vault: only this
       * machine's device-local files sync never carried were left, and moved.
       */
      readonly tree_already_left: boolean;
      /** Devices still on the legacy layout that a forced removal leaves behind. */
      readonly stopped: ReadonlyArray<string>;
      readonly imported: number;
      /** As the import of late writes names them (`TransitionResult`); they are in the archive now. */
      readonly older_than_store?: ReadonlyArray<string>;
      readonly kept_private?: ReadonlyArray<string>;
      /** Files a forced removal archived although a text of the store they wait for is missing. */
      readonly waiting_for_store?: ReadonlyArray<string>;
    } & SilenceReport);

/**
 * Take out of the archive every file a rebuildable mapping reads (the
 * search index and its journal files, caches, generated pages): the index
 * or a rebuild recreates them, so the archive keeps only what cannot be
 * recreated. Returns their vault-relative paths.
 */
function dropRebuildable(
  vault: string,
  archive: string,
  catalogue: ReturnType<typeof migrationCatalogue>,
): RemovedRebuildable[] {
  const locators = catalogue
    .filter((e) => e.mapping.rebuildable === true)
    .flatMap((e) => e.locators);
  const skipped: RemovedRebuildable[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).toSorted()) {
      const path = join(dir, name);
      const rel = relative(archive, path).split(sep).join("/");
      const asInVault = join(vault, ...rel.split("/"));
      const stat = lstatSync(path);
      const claimed = locators.some((l) => claims(l, asInVault, name));
      if (claimed) {
        const bytes = treeBytes(path);
        removeTreeSync(path);
        skipped.push({ path: rel, bytes });
      } else if (stat.isDirectory()) {
        walk(path);
      }
    }
  };
  walk(archive);
  return skipped;
}

/** A rebuildable file or folder the removal deleted instead of archiving, with its size. */
export interface RemovedRebuildable {
  readonly path: string;
  readonly bytes: number;
}

/** `path`, or the first of `path.2`, `path.3`, ... that is free. */
export function freeName(path: string): string {
  let name = path;
  for (let n = 2; lstatSync(name, { throwIfNoEntry: false }) !== undefined; n++) {
    name = `${path}.${n}`;
  }
  return name;
}

/**
 * Move the tree at `from` to `to` on another file system so that a stop at
 * any point loses nothing and the next run finishes the move, whatever it
 * finds. Every entry is copied before any is deleted, each file under a
 * staging name and renamed into place once its bytes match; an entry of
 * the source is deleted only when the target holds the same. Run again,
 * the move copies what the target lacks and deletes what it holds: it
 * needs no record of how far the stopped one came, and never deletes the
 * target.
 *
 * `staging` is a free path on the file system of `to`. An entry `to` holds
 * otherwise than `from` is an earlier version, or half a copy an earlier
 * release left: it goes to the same path below the folder beside `archive`
 * ({@link replacedBeside}), never away.
 *
 * A folder of secrets is restricted to its owner before a file is copied
 * into it, and its files are staged inside it: on Windows a file takes its
 * access from the folder it is made in and keeps it through a rename.
 */
function moveAcross(
  from: string,
  to: string,
  archive: string,
  staging: string,
  owner: OwnerCopies,
): void {
  const replaced = join(replacedBeside(archive), basename(to));
  for (const rel of entriesOf(from)) {
    const [source, target] = [join(from, rel), join(to, rel)];
    const inVault = [basename(to), ...rel.split(sep)].join("/");
    const secrets = SECRET_FOLDERS.includes(inVault) && lstatSync(source).isDirectory();
    if (sameEntry(source, target)) {
      if (secrets) prepareCopiesFolder(target, owner);
      continue;
    }
    if (lstatSync(target, { throwIfNoEntry: false }) !== undefined) {
      const aside = freeName(join(replaced, rel));
      // The replaced version may be a secret whose folder is its owner's alone.
      mkdirSync(dirname(aside), { recursive: true, mode: 0o700 });
      renameWithRetry(target, aside);
    }
    const stat = lstatSync(source);
    if (stat.isDirectory()) {
      if (secrets) prepareCopiesFolder(target, owner);
      else mkdirSync(target, { recursive: true, mode: stat.mode | 0o700 });
      continue;
    }
    const folder = secretFolderOf(inVault);
    const staged = folder === null ? staging : secretStaging(dirname(to), folder, archive);
    // Never through a link that stands there; a folder of that name refuses.
    rmSync(staged, { force: true });
    cpSync(source, staged, { preserveTimestamps: true, verbatimSymlinks: true });
    if (!sameEntry(source, staged)) {
      rmSync(staged, { force: true });
      throw new Error(`the copy of ${source} does not match it; nothing was removed`);
    }
    renameWithRetry(staged, target);
  }
  removeMoved(from, to);
}

/**
 * Delete each entry of `from` that `to` holds in the same form, children
 * before the folder that holds them: a file sync adds to a folder while it
 * is being emptied makes `rmdir` refuse that folder, and the next run
 * moves that file. Walks one folder at a time, so memory follows the depth
 * of the tree, not the number of its entries.
 */
function removeMoved(from: string, to: string, rel = ""): void {
  const source = join(from, rel);
  if (lstatSync(source).isDirectory()) {
    for (const name of readdirSync(source).toSorted()) removeMoved(from, to, join(rel, name));
    unlinkWithRetry(source, { unlink: (path) => rmdirSync(path) });
    return;
  }
  // Compared again before each attempt: sync may replace the file while Windows holds it.
  unlinkWithRetry(source, {}, () => {
    if (sameEntry(source, join(to, rel))) return;
    throw new Error(`${source} changed while it was moved; run the removal again`);
  });
}

/** Where the versions a move of `archive` replaces are kept: beside it. */
const replacedBeside = (archive: string): string => `${archive}.replaced`;

/**
 * That folder when it holds a file, else undefined. An index or a cache the
 * move replaced is dropped first: it is as rebuildable as in the archive.
 */
function replacedKept(
  vault: string,
  archive: string,
  catalogue: ReturnType<typeof migrationCatalogue>,
): string | undefined {
  const replaced = replacedBeside(archive);
  if (lstatSync(replaced, { throwIfNoEntry: false })?.isDirectory() !== true) return undefined;
  try {
    dropRebuildable(vault, replaced, catalogue);
  } catch {
    // Only tidying: the folder is named with the index still in it.
    return replaced;
  }
  return !holdsNoFile(replaced) ? replaced : undefined;
}

/**
 * That folder of the removal of `vault` this machine did not finish, for a
 * removal refused before it goes on. It only reads: an index or a cache in
 * the folder is passed over, not dropped, since the gate may not be held.
 */
export function replacedByUnfinishedRemoval(vault: string, store: StoreHandle): string | undefined {
  try {
    const resumed = readRemovalInProgress(store);
    if (resumed === null || !sameVaultPath(resumed.vault, vault)) return undefined;
    const replaced = replacedBeside(resumed.archive);
    if (lstatSync(replaced, { throwIfNoEntry: false })?.isDirectory() !== true) return undefined;
    const rebuilt = migrationCatalogue(vault)
      .filter((e) => e.mapping.rebuildable === true)
      .flatMap((e) => e.locators);
    const rebuildable = (path: string): boolean =>
      rebuilt.some((l) => claims(l, join(vault, relative(replaced, path)), basename(path)));
    try {
      return holdsNoFile(replaced, rebuildable) ? undefined : replaced;
    } catch {
      // It cannot be listed, so nothing shows it is empty: it is named.
      return replaced;
    }
  } catch {
    // Only naming the folder: it never hides why the removal stopped.
    return undefined;
  }
}

/** The clause that names the folder of versions a move replaced, or empty when none. */
function replacedFolderClause(replaced: string | undefined): string {
  return replaced === undefined ? "" : `; the versions the move replaced are kept in ${replaced}`;
}

/**
 * A removal that stopped with the tree in the vault or partly moved, and the
 * folder of the versions a move replaced.
 */
export class RemovalStoppedError extends Error {
  override readonly name = "RemovalStoppedError";
  private readonly reason: string;

  constructor(
    /** The message without the folder, for a report that names it itself. */
    summary: string,
    readonly replaced: string | undefined,
    cause?: unknown,
    /** The files that wait for a text of the store: never in the message, which others read too. */
    readonly waiting: ReadonlyArray<string> = [],
  ) {
    super(summary + replacedFolderClause(replaced), cause === undefined ? undefined : { cause });
    this.reason = summary;
  }

  /** The message with any note added after construction, without the folder clause. */
  get summary(): string {
    const full = this.reason + replacedFolderClause(this.replaced);
    if (this.message.startsWith(full)) return this.reason + this.message.slice(full.length);
    return this.message;
  }
}

/**
 * Move the root `from` to `to`, one of them in `archive`; across file
 * systems, copy, verify and remove (`moveAcross`). So too when `to` is
 * there: what a stopped move left is completed, never deleted, and a
 * rename onto it would fail on every run.
 */
function moveTree(
  from: string,
  to: string,
  archive: string,
  staging: string,
  owner: OwnerCopies,
): void {
  if (lstatSync(to, { throwIfNoEntry: false }) !== undefined) {
    moveAcross(from, to, archive, staging, owner);
    return;
  }
  try {
    renameWithRetry(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    moveAcross(from, to, archive, staging, owner);
  }
}

/** Where a file put back into the vault from `archive` on another file system is copied first. */
const putBackStaging = (vault: string, archive: string): string =>
  join(vault, `.open-second-brain-put-back.${basename(archive)}.tmp`);

/**
 * The same for a secret, inside its own folder: there it takes the folder's
 * restriction. Both names carry the archive's own, which the removal journal
 * records: a resumed run deletes only the half copies of its own removal.
 */
export const secretStagingName = (archive: string): string =>
  `.being-moved.${basename(archive)}.tmp`;
const secretStaging = (root: string, folder: string, archive: string): string =>
  join(root, ...folder.split("/"), secretStagingName(archive));

/** Where a file moved into `archive` from another file system is copied first. */
const archiveStaging = (archive: string): string => `${archive}.partial`;

/**
 * Refuse a resumed removal while the vault holds a file that is its
 * archived version cut short: an earlier release that stopped while it put
 * the tree back leaves half a file, and an edit that shortened the page
 * looks the same. Imported, half a file would become the page.
 */
function refuseCutShort(
  vault: string,
  archive: string,
  roots: ReadonlyArray<string>,
  catalogue: ReturnType<typeof migrationCatalogue>,
): void {
  // The index and the caches start again empty: a rebuild recreates them.
  const rebuilt = catalogue
    .filter((e) => e.mapping.rebuildable === true)
    .flatMap((e) => e.locators);
  const cut = roots
    .filter((top) => existsSync(join(archive, top)))
    .flatMap((top) =>
      filesCutShort(join(vault, top), join(archive, top), (rel) =>
        rebuilt.some((l) => claims(l, join(vault, top, rel), basename(rel))),
      ).map((rel) => join(top, rel)),
    );
  if (cut.length === 0) return;
  throw new Error(
    `an interrupted removal left ${cut.slice(0, 5).join(", ")} (${cut.length} file(s)) shorter ` +
      `in the vault than in ${archive}: half a copy, or an edit made since; nothing was moved. ` +
      "Copy the archived file over the one in the vault, or delete the archived one to keep the " +
      "edit, then run the removal again",
  );
}

const REMOVAL_JOURNAL = "removal.json";

/** The folder name of the archive of a removal begun at `at`. */
const archiveName = (at: string): string => at.replace(/[:.]/g, "-");

/**
 * Refuse a resumed removal when a root it began to move is neither in the
 * vault nor in the archive: the archive was deleted or moved, or its drive is
 * not there. Going on would record a removal whose archive holds nothing.
 */
function refuseLostRoots(vault: string, store: StoreHandle, resumed: RemovalInProgress): void {
  const began = resumed.roots ?? (resumed.tree_already_left === true ? [] : [BRAIN_ROOT_REL]);
  const missing = began.filter(
    // Not `existsSync`: a relative link dangles in the archive and is there.
    (top) =>
      !pathPresent(vault, join(vault, top)) && entryAt(join(resumed.archive, top)) === undefined,
  );
  if (missing.length === 0) return;
  // Taken out by another machine's removal, which holds an archive of its own.
  const vaultId = knownVaultId(vault, store);
  if (removedByAnotherMachine(store, vaultId)) return;
  throw new Error(
    `an interrupted removal moved ${missing.join(", ")} into ${resumed.archive}, and it is no ` +
      "longer there; nothing was moved. Put the archive back in its place (connect its drive or " +
      "restore the folder), then run the removal again. If it is gone for good, copy " +
      `${missing.join(", ")} into the vault from another copy, or rename ` +
      `${join(migrationDir(store), REMOVAL_JOURNAL)} to ${REMOVAL_JOURNAL}.lost to go on without it`,
  );
}

/** The refusal for items held back for a partition this machine lacks. */
function heldBackRefusal(
  store: StoreHandle,
  heldBack: number,
  pending: ReadonlyArray<string>,
  replaced?: string,
): RemovalResult {
  return {
    removed: false,
    reason: "held-back",
    pending,
    held_back: heldBack,
    ...(replaced === undefined ? {} : { replaced }),
    missing: STORE_PARTITIONS.filter((p) => !store.partitions.has(p)),
  };
}

/**
 * Undo the moves of a removal that may not finish: every root in the
 * archive goes back into the vault, and the removal journal is cleared.
 * A root the vault holds again (sync recreated it) cannot go back; then
 * the journal stays, so the archive is named and a rollback still refuses.
 * An emptied archive that cannot be removed is told to `archiveStays`, for a
 * caller with a refusal of its own: the tree is back all the same.
 */
function putBack(
  vault: string,
  archive: string,
  journal: string,
  catalogue: ReturnType<typeof migrationCatalogue>,
  owner: OwnerCopies,
  archiveStays?: (error: unknown) => void,
): void {
  const blocked: string[] = [];
  const staging = putBackStaging(vault, archive);
  for (const top of readdirSync(archive).toSorted()) {
    const [from, to] = [join(archive, top), join(vault, top)];
    // With the root there, an earlier put back across file systems stopped
    // here when one side still holds all of the other: finishing it
    // overwrites nothing.
    if (!pathPresent(vault, to) || treeWithin(to, from) || treeWithin(from, to)) {
      moveTree(from, to, archive, staging, owner);
    } else blocked.push(top);
  }
  if (blocked.length > 0) {
    throw new RemovalStoppedError(
      `the legacy tree could not be put back from ${archive}: the vault holds ` +
        `${blocked.join(", ")} again; move them back by hand, then run the removal again`,
      replacedKept(vault, archive, catalogue),
    );
  }
  rmSync(journal, { force: true });
  try {
    removeTreeSync(archive);
  } catch (error) {
    if (archiveStays === undefined) throw error;
    archiveStays(error);
  }
}

/** Prefix of the migration gate run id a removal holds. */
export const REMOVAL_RUN_PREFIX = "remove-legacy-";

/** A removal that moved part of the tree and has not recorded itself yet. */
export interface RemovalInProgress {
  readonly vault: string;
  readonly at: string;
  readonly archive: string;
  /**
   * The tree had already left the vault when the removal began: it moves
   * only this machine's leftover files. Kept so a retry records the same
   * cleanup, never a removal that moved the tree (absent in a journal of
   * an older release, read as false).
   */
  readonly tree_already_left?: boolean;
  /**
   * The legacy roots it began to move that held a file (absent in a journal of
   * an older release): an empty one may be tidied away with nothing lost.
   */
  readonly roots?: ReadonlyArray<string>;
}

/** A removal journal that is there and cannot be read: a removal began, and only it knew where. */
export class RemovalJournalError extends Error {
  override readonly name = "RemovalJournalError";
}

/**
 * The removal of a legacy tree this machine began and did not finish, or
 * null. Throws {@link RemovalJournalError} when its journal cannot be read:
 * taken for "none", a second removal would leave the first one's archive
 * unimported and unnamed.
 */
export function readRemovalInProgress(store: StoreHandle): RemovalInProgress | null {
  const path = join(migrationDir(store), REMOVAL_JOURNAL);
  let parsed: Partial<RemovalInProgress> | null = null;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<RemovalInProgress> | null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
  }
  if (
    typeof parsed?.vault === "string" &&
    typeof parsed.at === "string" &&
    typeof parsed.archive === "string" &&
    // Every release names the archive so; moves and deletions follow this path.
    basename(parsed.archive) === archiveName(parsed.at) &&
    basename(dirname(parsed.archive)) === LEGACY_ARCHIVE_DIR
  ) {
    return {
      vault: parsed.vault,
      at: parsed.at,
      archive: parsed.archive,
      tree_already_left: parsed.tree_already_left === true,
      ...(Array.isArray(parsed.roots) ? { roots: parsed.roots } : {}),
    };
  }
  throw new RemovalJournalError(
    `the record of an unfinished removal of the legacy tree cannot be read (${path}); nothing ` +
      `was moved. Look at the newest folder in ${join(store.deviceStateDir, LEGACY_ARCHIVE_DIR)}: ` +
      "if it holds files the vault lacks, move them back into the vault. Then rename the record " +
      `to ${REMOVAL_JOURNAL}.unreadable (it may be another vault's) and run the command again`,
  );
}

/**
 * Name the folder of versions a stopped removal displaced, when it left one.
 * Without an `archive` the removal was refused before it went on: the folder
 * is the one an earlier run left.
 */
function withReplacedFolder(
  vault: string,
  store: StoreHandle,
  archive: string | undefined,
  error: unknown,
): unknown {
  if (error instanceof RemovalStoppedError) return error;
  // A missing operation leaves by its own name: the folder is added to its message.
  const missing = error instanceof MissingOperationError;
  let replaced: string | undefined;
  try {
    replaced =
      archive === undefined
        ? replacedByUnfinishedRemoval(vault, store)
        : replacedKept(vault, archive, migrationCatalogue(vault));
  } catch {
    // Only naming the folder: it never hides why the removal stopped.
    return error;
  }
  if (replaced === undefined) return error;
  if (missing) {
    error.message += replacedFolderClause(replaced);
    return error;
  }
  return new RemovalStoppedError(errorMessage(error), replaced, error);
}

export interface RemovalOptions extends RemovalOperations {
  readonly force?: boolean;
  /** This machine and this process, for the gate, the locks and the scratch files of the removal. */
  readonly at: GatePlace & Pick<MigrationPlace, "stateRoot">;
  readonly agent: string;
  readonly now?: Date;
  /** Convert hooks of the final import from the archive (crash and race tests). */
  readonly archiveImportHooks?: ConvertHooks;
  /** After the checks made before the gate, before the removal takes it (race tests). */
  readonly beforeGate?: () => void;
}

/**
 * The checks a removal makes before it takes the gate, made again once it
 * holds it (a rollback may have unswitched this device in between, or a
 * shard stopped reading): a refusal to answer, null to go on, or a throw.
 */
function removalChecks(store: StoreHandle, options: RemovalOptions): RemovalResult | null {
  if (!isDeviceSwitched(store, store.device)) {
    return { removed: false, reason: "not-switched", pending: [] };
  }
  // The cohort and the peers' switches are read from the `settings`
  // shards; one that cannot be read, or is read only in part, could hide a
  // device still on the legacy layout, and the gate would open over it.
  const unseen = unseenSettingsShards(store);
  if (unseen.unreadable.length > 0) {
    throw new Error(
      `${unseen.unreadable.length} settings shard(s) of the brain store cannot be read ` +
        `(${unseen.unreadable.slice(0, 5).join(", ")}); nothing was moved. Let sync finish or fix ` +
        "their permissions, then run the removal again",
    );
  }
  // A bad line in the middle of a shard may never read again, so `--force`
  // goes past it, as it goes past a cohort device still on the legacy layout.
  if (unseen.partial.length > 0 && options.force !== true) {
    throw new Error(
      `${unseen.partial.length} settings shard(s) of the brain store cannot be read in full ` +
        `(${unseen.partial.slice(0, 5).join(", ")}): a record in one may name a device still ` +
        "on the legacy layout; nothing was moved. Let sync deliver the missing blobs and run " +
        "the removal again, or remove the tree anyway with --force",
    );
  }
  // Every other held shard: the journal can count an item as imported
  // whose record sits in a shard this machine cannot see, and the tree
  // would be its only readable copy. A shard that cannot be read at all,
  // or is gone since this machine read it, refuses even with `--force`; one
  // read only in part (a bad line may never read again) refuses without it.
  const data = unseenHeldShards(store);
  if (data.unreadable.length > 0) {
    throw new Error(
      `${describeUnseen({ unreadable: data.unreadable, partial: [] })}: a record the legacy ` +
        "tree is the only other copy of may be in one; nothing was moved. Let sync finish or " +
        "fix their permissions, then run the removal again",
    );
  }
  if (data.partial.length > 0 && options.force !== true) {
    throw new Error(
      `${describeUnseen({ unreadable: [], partial: data.partial })}: a record the legacy tree ` +
        "is the only other copy of may be in one; nothing was moved. Let sync deliver the " +
        "missing blobs and run the removal again, or remove the tree anyway with --force",
    );
  }
  return null;
}

/**
 * Refuse while another device switched and its records have not arrived
 * here (`cohort-in-flight.ts`): the tree is then the only place both
 * machines' records meet. `--force` goes past it, as past any cohort device.
 */
function refuseRecordsInFlight(vault: string, store: StoreHandle, options: RemovalOptions): void {
  if (options.force === true) return;
  const inFlight = cohortRecordsInFlight(vault, store, store.device);
  if (inFlight.reasons.length === 0) return;
  throw new Error(
    `${inFlight.reasons.join("; ")}; nothing was moved. The legacy tree stays until those ` +
      "records arrive (check that the other machine runs Open Second Brain 2.0.1 or later, is " +
      "online, and that the sync tool carries the vault's hidden .open-second-brain-store/ " +
      "folder), or remove it anyway with --force",
  );
}

/** Remove the legacy tree of `vault` into the device-local archive, when the cohort allows. */
export function removeLegacyTree(
  vault: string,
  store: StoreHandle,
  options: RemovalOptions,
): RemovalResult {
  requireRemovalOperations(options);
  requireMembers(
    options.at,
    ["dirs", "pid", "processAlive", "processStartIdentity", "stateRoot"],
    "the removal of the legacy tree",
  );
  const runId = `${REMOVAL_RUN_PREFIX}${(options.now ?? new Date()).toISOString()}`;
  try {
    const refused = removalChecks(store, options);
    if (refused !== null) return refused;
    refuseRecordsInFlight(vault, store, options);
    // An interrupted migration or rollback's gate keeps its writers stopped
    // until that run resumes; only an earlier removal's gate is taken over.
    // The gate is held before the journal and the tree are read: a second
    // removal on this machine is refused while the first runs, and one that
    // comes after it sees what the first left, never a stale list of roots.
    options.beforeGate?.();
    holdGateFor(vault, options.at, runId, {
      takeOver: (held) => held.startsWith(REMOVAL_RUN_PREFIX),
    });
  } catch (error) {
    throw withReplacedFolder(vault, store, undefined, error);
  }
  recordMigrationGateProgress(
    runId,
    "moving the legacy tree out of the vault into its archive",
    undefined,
    options.at.dirs,
  );
  let failure: { readonly error: unknown } | null = null;
  const progress: { archive?: string } = {};
  try {
    // What the removal decided on before it held the gate, read again.
    const changed = removalChecks(store, options);
    if (changed !== null) return changed;
    refuseRecordsInFlight(vault, store, options);
    const catalogue = migrationCatalogue(vault);
    // Not `existsSync`: a root that cannot be examined is not one that left.
    const roots = legacyRootNames(vault, catalogue).filter((top) =>
      pathPresent(vault, join(vault, top)),
    );
    const resumed = readRemovalInProgress(store);
    // One removal journal per machine: another vault's unfinished removal
    // would lose its journal (and its resumable archive) to this one.
    if (resumed !== null && !sameVaultPath(resumed.vault, vault)) {
      throw new Error(
        `an interrupted removal of the legacy tree of ${resumed.vault} is unfinished on this ` +
          "machine; nothing was moved. Finish that removal first",
      );
    }
    if (roots.length === 0 && resumed === null) {
      return {
        removed: false,
        reason: "no-legacy-tree",
        pending: [],
        ...cohortWithoutTree(vault, store, options),
      };
    }
    return removeUnderGate(vault, store, options, { catalogue, roots, resumed, progress });
  } catch (error) {
    const stopped = withReplacedFolder(vault, store, progress.archive, error);
    // The gate release below adds its note to the error that is thrown.
    failure = { error: stopped };
    throw stopped;
  } finally {
    releaseGateAfter(vault, options.at, runId, failure);
  }
}

/** Why the tree stays while files of it wait; `state` says what became of the tree. */
function waitingRefusal(state: string): string {
  return (
    `files of the legacy tree wait for a text of the brain store that has not arrived; ${state}. ` +
    "Let sync finish and run the removal again, or remove the tree anyway with --force"
  );
}

function removeUnderGate(
  vault: string,
  store: StoreHandle,
  options: RemovalOptions,
  plan: {
    readonly catalogue: ReturnType<typeof migrationCatalogue>;
    readonly roots: ReadonlyArray<string>;
    readonly resumed: RemovalInProgress | null;
    readonly progress: { archive?: string };
  },
): RemovalResult {
  const { catalogue, roots, resumed, progress } = plan;
  requireProceduralReader(vault, options.readProceduralState);
  if (resumed !== null) {
    refuseLostRoots(vault, store, resumed);
    refuseCutShort(vault, resumed.archive, roots, catalogue);
    // Half a copy of a file, when the stopped run was in the middle of one.
    const secrets = [vault, resumed.archive].flatMap((root) =>
      SECRET_FOLDERS.map((folder) => secretStaging(root, folder, resumed.archive)),
    );
    for (const staging of [
      putBackStaging(vault, resumed.archive),
      archiveStaging(resumed.archive),
      ...secrets,
    ]) {
      rmSync(staging, { force: true });
    }
  }
  const vaultId = knownVaultId(vault, store);
  const transition = importLateLegacyWrites(vault, options.at, store, options.agent, vaultId, {
    preferenceText: options.preferenceText,
    waitMs: GATED_IMPORT_WAIT_MS,
  });
  // Devices retired by silence are not pending (`cohort-status.ts`); the
  // evidence is read from the tree before it moves.
  const cohort = cohortStatus(store, {
    legacy: transition.legacy_devices,
    ...legacyEvidenceInput(vault),
    now: options.now ?? new Date(),
  });
  const pending = cohort.pending.map((d) => d.device);
  const forced = options.force === true;
  // The tree already left the vault (another machine removed it and sync
  // brought the deletion here): what is left are this machine's own files
  // the sync never carried (the index, caches). No cohort device writes
  // into them, so the cohort keeps nothing in place.
  // A resumed removal is what it was when it began, as its journal says.
  // So is a tree another machine's removal already took out, while sync
  // still deletes this machine's copy: what is left here (a silent
  // device's files gone, others not yet) says nothing of the cohort; a
  // device's own life is in the records it wrote, which the removal that
  // judged the cohort read.
  const treeLeft =
    resumed === null
      ? !roots.includes(BRAIN_ROOT_REL) || removedByAnotherMachine(store, vaultId)
      : resumed.tree_already_left === true;
  // With the tree gone this machine reads no legacy evidence, so it cannot
  // judge silence itself: the devices retired by silence are the ones the
  // removal that took the tree out recorded, as in both branches the
  // operator reads the same cohort.
  const silence = treeLeft
    ? silenceOfEarlierRemoval(store, vaultId, silenceReport(cohort))
    : silenceReport(cohort);
  // The cohort devices a forced removal leaves without a tree: none when it had left already.
  const stopped = treeLeft ? [] : pending;
  // A resumed removal already moved part of the tree: it finishes.
  if (resumed === null && pending.length > 0 && !forced && !treeLeft) {
    return {
      removed: false,
      reason: "cohort-pending",
      pending,
      pending_evidence: cohort.pending,
      ...silence,
    };
  }
  // A resumed removal has moved a part of the tree in an earlier run.
  const left = resumed === null ? "nothing was moved" : "nothing more was moved";
  if (!transition.converged) {
    throw new Error(
      `the legacy tree kept changing through ${transition.passes} import passes; ${left}. ` +
        "Run the removal again once the machines on the old release are quiet",
    );
  }
  const waiting = transition.waiting_for_store ?? [];
  if (waiting.length > 0 && !forced) {
    const replaced = resumed === null ? undefined : replacedKept(vault, resumed.archive, catalogue);
    throw new RemovalStoppedError(waitingRefusal(left), replaced, undefined, waiting);
  }
  // No check refuses a resumed removal from here on: the folder of versions
  // an earlier run displaced is named without its rebuildable files.
  if (resumed !== null) progress.archive = resumed.archive;
  const journal = join(migrationDir(store), REMOVAL_JOURNAL);
  // Held back: the item is in no store this machine writes, and the tree
  // would be its only copy. A resumed removal puts back what it moved.
  if (transition.held_back > 0) {
    if (resumed !== null) putBack(vault, resumed.archive, journal, catalogue, options);
    return heldBackRefusal(
      store,
      transition.held_back,
      pending,
      resumed === null ? undefined : replacedKept(vault, resumed.archive, catalogue),
    );
  }

  const at = resumed?.at ?? (options.now ?? new Date()).toISOString();
  const archive =
    resumed?.archive ?? join(store.deviceStateDir, LEGACY_ARCHIVE_DIR, archiveName(at));
  progress.archive = archive;
  mkdirSync(archive, { recursive: true });
  let entry = resumed;
  if (entry === null) {
    mkdirSync(migrationDir(store), { recursive: true });
    entry = {
      vault: resolve(vault),
      at,
      archive,
      tree_already_left: treeLeft,
      roots: roots.filter((top) => !isEmptyRoot(join(vault, top))),
    };
    atomicWriteFileSync(journal, `${JSON.stringify(entry)}\n`);
  }
  for (const top of roots) {
    // One that took a file since the journal was written is no longer an empty one;
    // one that is gone since was never moved.
    if (
      entry.roots?.includes(top) === false &&
      pathPresent(vault, join(vault, top)) &&
      !isEmptyRoot(join(vault, top))
    ) {
      entry = { ...entry, roots: [...entry.roots, top] };
      atomicWriteFileSync(journal, `${JSON.stringify(entry)}\n`);
    }
    moveTree(join(vault, top), join(archive, top), archive, archiveStaging(archive), options);
  }
  // Every root in the archive, a resumed run's earlier moves included.
  const moved = readdirSync(archive).toSorted();
  // What sync delivered between the import above and the moves is in the
  // archive now; the journal skips everything already imported.
  const final = importLateLegacyWrites(archive, options.at, store, options.agent, vaultId, {
    preferenceText: options.preferenceText,
    waitMs: GATED_IMPORT_WAIT_MS,
    // The archive holds the vault's items: they are journaled as the vault's.
    identityOf: vault,
    ...(options.archiveImportHooks !== undefined ? { hooks: options.archiveImportHooks } : {}),
  });
  if (final.held_back > 0) {
    putBack(vault, archive, journal, catalogue, options);
    return heldBackRefusal(
      store,
      final.held_back,
      pending,
      replacedKept(vault, archive, catalogue),
    );
  }
  /** Refuse once the tree is back; what became of the archive is told with the reason. */
  const stopAndPutBack = (reason: string, files?: ReadonlyArray<string>): never => {
    let archiveLeft: unknown;
    putBack(vault, archive, journal, catalogue, options, (error) => {
      archiveLeft = error;
    });
    throw new RemovalStoppedError(
      reason + (archiveLeft === undefined ? "" : `\n${errorMessage(archiveLeft)}`),
      replacedKept(vault, archive, catalogue),
      archiveLeft,
      files,
    );
  };
  // A legacy writer that opened a file before the move keeps appending to
  // it in the archive (POSIX moves an open file with its handle). Recording
  // the removal now would leave what it wrote after the last pass only in
  // this machine's archive: the tree goes back, and the next run retries.
  if (!final.converged) {
    stopAndPutBack(
      `the moved legacy tree kept changing through ${final.passes} import passes; it was put ` +
        "back. Run the removal again once the machines on the old release are quiet",
    );
  }
  // A line of the store can have arrived without its text while the tree moved.
  const waitingNow = final.waiting_for_store ?? [];
  if (waitingNow.length > 0 && !forced) {
    stopAndPutBack(waitingRefusal("the tree was put back"), waitingNow);
  }
  const skipped = dropRebuildable(vault, archive, catalogue);
  const replaced = replacedKept(vault, archive, catalogue);
  appendRecord(store, {
    partition: "shared",
    stream: MIGRATION_STREAM,
    kind: LEGACY_TREE_REMOVED_KIND,
    agent: options.agent,
    body: {
      [AUTHORITY_FIELD]: "human",
      vault_id: vaultId,
      device: store.device,
      forced,
      stopped: [...stopped],
      // Why the tree left while these cohort devices had not switched.
      retired_by_silence: silence.retired_by_silence.map((d) => ({ ...d })),
      silence_threshold_days: silence.silence_threshold_days,
      as_of: silence.as_of,
      // A cleanup of this machine's leftovers moved no tree: its silence
      // verdict is the one it read, never the one later cleanups take.
      tree_already_left: treeLeft,
    },
  });
  writeRemovalMarker(store, {
    vault: resolve(vault),
    at,
    archive,
    forced,
    stopped,
    retired_by_silence: silence.retired_by_silence,
  });
  rmSync(journal, { force: true });
  // No rollback can run from here on: the records of files that are
  // machine state now are retired (`retire-adopted.ts`). Best effort: a
  // record left live is only read by a machine without its own copy yet.
  try {
    retireAdoptedLaneEntries(store, vault, options.at, options.agent, options.readProceduralState);
  } catch (error) {
    if (error instanceof MissingOperationError) throw error;
    // see above
  }
  return {
    removed: true,
    archive,
    ...(replaced === undefined ? {} : { replaced }),
    moved,
    skipped: skipped.map((s) => s.path),
    skipped_sizes: skipped.toSorted((x, y) => y.bytes - x.bytes || x.path.localeCompare(y.path)),
    skipped_bytes: skipped.reduce((sum, s) => sum + s.bytes, 0),
    forced,
    stopped,
    tree_already_left: treeLeft,
    imported: transition.imported + final.imported,
    // The second import names what the first one, and a stopped run, noted as well.
    ...(final.older_than_store === undefined ? {} : { older_than_store: final.older_than_store }),
    ...(final.kept_private === undefined ? {} : { kept_private: final.kept_private }),
    ...(waitingNow.length === 0 ? {} : { waiting_for_store: waitingNow }),
    ...silence,
  };
}

/**
 * The silence verdict of the removal that moved this vault's tree out
 * (the latest `legacy-tree-removed` record of the vault that is not a
 * cleanup of leftovers, by record order), over `own`: its devices
 * retired by silence, their threshold and its date, those devices
 * dropped from the hand-retired list. `own` as it is when no such record
 * of this vault names one.
 */
function silenceOfEarlierRemoval(
  store: StoreHandle,
  vaultId: string | null,
  own: SilenceReport,
): SilenceReport {
  if (vaultId === null) return own;
  const earlier = legacyTreeRemovedRecords(store)
    .filter((r) => r.body["vault_id"] === vaultId && r.body["tree_already_left"] !== true)
    .toSorted(compareRecords)
    .at(-1);
  const listed = earlier?.body["retired_by_silence"];
  if (!Array.isArray(listed)) return own;
  const days = earlier!.body["silence_threshold_days"];
  const asOf = earlier!.body["as_of"];
  // An empty list the removal recorded is its verdict too (it retired no
  // one by silence, the tree left on switches and hand retirements): a
  // device silent today is not why the tree left.
  if (listed.length === 0) {
    return {
      ...own,
      retired_by_silence: [],
      silence_threshold_days: typeof days === "number" ? days : own.silence_threshold_days,
      as_of: typeof asOf === "string" ? asOf : own.as_of,
    };
  }
  const silent: DeviceEvidenceDate[] = [];
  for (const entry of listed) {
    const device = (entry as { device?: unknown } | null)?.device;
    const last = (entry as { last_evidence?: unknown } | null)?.last_evidence;
    if (typeof device !== "string") continue;
    silent.push({ device, last_evidence: typeof last === "string" ? last : null });
  }
  if (silent.length === 0) return own;
  const names = new Set(silent.map((d) => d.device));
  return {
    ...own,
    switched: own.switched.filter((d) => !names.has(d)),
    retired: own.retired.filter((d) => !names.has(d)),
    retired_by_silence: silent,
    silence_threshold_days: typeof days === "number" ? days : own.silence_threshold_days,
    as_of: typeof asOf === "string" ? asOf : own.as_of,
  };
}

/** Whether another machine's removal (not a cleanup of leftovers) took the tree of vault `vaultId` out. */
function removedByAnotherMachine(store: StoreHandle, vaultId: string | null): boolean {
  if (vaultId === null) return false;
  return legacyTreeRemovedRecords(store).some(
    (r) =>
      r.body["vault_id"] === vaultId &&
      r.body["tree_already_left"] !== true &&
      r.device !== store.device,
  );
}

/**
 * The cohort of a vault with nothing of the legacy tree left in it, as the
 * removal reads it once the tree has left: no legacy evidence to judge
 * silence by, so the devices retired by silence are the ones the removal
 * that took the tree out recorded.
 */
function cohortWithoutTree(
  vault: string,
  store: StoreHandle,
  options: RemovalOptions,
): SilenceReport {
  const vaultId = knownVaultId(vault, store);
  // The devices still on the legacy layout as the store records them, as
  // the import of the tree-already-left branch reports them: a device a
  // forced removal left behind is still pending, never "retired by hand".
  const cohort = cohortStatus(store, {
    legacy: legacyDevices(store, []),
    legacyEvidence: new Map(),
    now: options.now ?? new Date(),
  });
  return silenceOfEarlierRemoval(store, vaultId, silenceReport(cohort));
}

function silenceReport(cohort: CohortStatus): SilenceReport {
  return {
    switched: cohort.switched,
    retired: cohort.retired,
    retired_by_silence: cohort.retired_by_silence,
    silence_threshold_days: cohort.threshold_days,
    as_of: cohort.as_of,
  };
}
