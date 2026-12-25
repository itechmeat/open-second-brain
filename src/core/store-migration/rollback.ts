/**
 * `o2b brain migrate-store --rollback` (task 2.6, design D11 "Rollback"):
 * take this machine back to the legacy layout, until the legacy tree
 * leaves the vault.
 *
 *  1. Hold the device-local migration gate, so no content writer on this
 *     machine writes while the tree is rebuilt.
 *  2. Import the late legacy writes (design D11a: what a machine on the
 *     old release wrote into this tree since the last transition import),
 *     then restore `Brain/` from the migration snapshot (the copy kept in the
 *     backup when the archive is gone from `.snapshots/`), then every
 *     backed-up surface. The restore loses nothing the import could not
 *     take: an import that did not settle, or that held items back for a
 *     partition this machine does not hold, refuses the rollback; when it
 *     left unparseable items, the tree is first copied aside into the
 *     device-local migration folder and the copy is named in the report.
 *  3. Replay, in fold order, every store record whose identity is absent
 *     from the restored tree, through the legacy exporters
 *     (`exporters.ts`). An imported record is present when the restored
 *     tree holds its item with the same checksum; any other record is
 *     present when a restored item builds a record of the same kind and
 *     body (the multiset match the migration uses for dual-written
 *     copies). Both matches are per vault, as the migration journal's: a
 *     record another vault's import marked, or a dual write stamped with
 *     another vault's marker, is that vault's own occurrence and is
 *     written back beside this vault's. That covers records written after
 *     the switch and remote records that arrived late, from every device.
 *     Kinds with no legacy form stay in the store and are counted in the
 *     report.
 *  4. Record `device-unswitched` for this device (`isDeviceSwitched` then
 *     answers false), clear the sticky store-only marker for this device,
 *     and mark the migration rolled back.
 *
 * The run is journaled per replayed record in the device-local state (a
 * start line before each write, the id after it), so a resumed rollback
 * skips the restore it already did and every record it already replayed.
 *
 * Refused: once the legacy tree left the vault (this machine's removal
 * marker, or any device's `legacy-tree-removed` record for the vault),
 * for a vault the migration backup was not taken of (a vault configured
 * after the switch, imported by the transition, has none: its legacy tree
 * was never changed), and on a device that is not switched unless an unfinished rollback is
 * resumed, so a finished rollback run again never restores the old
 * snapshot over the legacy writes made since. Refused too, with the
 * shards named and the switch kept, while any held store shard cannot be
 * read in full (unreadable, gone since this machine read it, or read only
 * in part): a record in one would never be written back once the switch
 * is cleared. That is checked before anything is touched, and again over
 * the records the replay uses, before the restore.
 *
 * Other processes of the machine write to the store until its switch is
 * cleared, so the store is read a second time after that, under the gate,
 * and what the first read had not seen is written back too. A process that
 * chose the store before the switch was cleared may append even later; a
 * last count names such a record in the report.
 */

import { pathPresent } from "../fs/index.ts";
import {
  appendFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

import {
  BRAIN_RESTORE_STAGING_PREFIX,
  BRAIN_SNAPSHOT_EXCLUDED_ENTRIES,
  BRAIN_SNAPSHOTS_REL,
  SECRET_FOLDERS,
} from "../brain/path-constants.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";
import {
  atomicCopyFileSync,
  atomicWriteFileSync,
  LOCK_SIBLING_SUFFIX,
  lockSiblingOriginal,
  removeTreeSync,
  renameWithRetry,
} from "../fs-atomic.ts";
import { sha256HexOfFile } from "../integrity/index.ts";
import type { OwnerCopies, PreferenceBodies } from "./destinations.ts";
import { requireRollbackOperations, type RollbackOperations } from "./migration-host.ts";
import { snapshotPath } from "../state/machine-state-paths.ts";
import { extractSnapshotToTemp } from "../snapshots/snapshot.ts";
import { readVaultIdentity } from "../brain/vault-identity.ts";
import { withoutReferenceJudging } from "../store/reference-privacy.ts";
import { appendRecord } from "../store/appender.ts";
import { AUTHORITY_FIELD } from "../store-engine/index.ts";
import { LEDGER_ROW_KIND } from "../store/constants.ts";
import { type StoreRecord } from "../store-engine/index.ts";
import { parseHlc } from "../store-engine/index.ts";
import { gcHint } from "../store/gc-hint.ts";
import { clearSwitchMarker, deviceSwitchedHere } from "../store/store-only.ts";
import { unbindVaultFromStore } from "../vault-adapter/vault-binding.ts";
import { partitionDir } from "../store-engine/index.ts";
import type { StoreHandle } from "../store/store-open.ts";
import {
  backupVaultMismatch,
  entriesOf,
  entryAt,
  filesCutShort,
  isGone,
  journalScopeFor,
  knownVaultId,
  prepareCopiesFolder,
  readMigrationBackup,
  refuseLinkedPlaces,
  restoreMigrationBackups,
  sameEntry,
  snapshotCopyIn,
  type MigrationBackup,
} from "./backup.ts";
import { itemRecords, migrationCatalogue, recordDestination } from "./catalogue.ts";
import { contentKey, fileCopyVerdicts, itemKey, itemSum, recordsSignature } from "./convert.ts";
import type { DualWriteRecord } from "../store/dual-write.ts";
import {
  EXPORTED_KINDS,
  exportFoldsKind,
  LANE_KINDS,
  PREFERENCE_KINDS,
  exportRecords,
  type RefusedRecord,
  type BeforeReplace,
  type StartMark,
} from "./exporters.ts";
import {
  dropDeviceFreeze,
  FREEZE_MARKER_REL,
  freezeBackToVault,
  keepLateFreeze,
  openFreezeMarker,
} from "./freeze-carry.ts";
import {
  clearRollbackRecord,
  describeUnseen,
  forEachHeldRecord,
  migrationDir,
  readMigrationState,
  ROLLBACK_JOURNAL_FILE,
  ROLLBACK_RESTORE_FILE,
  ROLLBACK_STATE_FILE,
  unseenHeldShards,
  writeMigrationState,
  type MigrationState,
  type UnseenShards,
} from "./journal.ts";
import {
  copyNamesOtherVault,
  markVault,
  sameJournalVault,
  type JournalScope,
} from "./journal-scope.ts";
import { emptyTally, readFileItem, scanCopyLines, scanLocator } from "./legacy-scan.ts";
import { claims, isTransientLegacyFile } from "./legacy-claims.ts";
import { findSyncLeftovers, SYNC_COPY_RULE } from "./sync-leftovers.ts";
import { MigrationScratch, type SpillMap } from "./spill-map.ts";
import type { LegacyItem } from "./destinations.ts";
import { DEVICE_UNSWITCHED_KIND, MIGRATION_STREAM } from "../store/switch-facts.ts";
import { legacyTreeRemovedRecords } from "./migration-records.ts";
import { migratedMark } from "../store/lane-records.ts";
import { readMigrationGate, recordMigrationGateProgress } from "../migration-gate.ts";
import { holdGateFor, releaseGateAfter } from "./quiesce.ts";
import {
  freeName,
  readRemovalInProgress,
  RemovalJournalError,
  type RemovalInProgress,
} from "./removal.ts";
import { readRemovalMarker, unreadableRemovalMarker } from "../store/removal-marker.ts";
import { sameVaultPath } from "../state/layout.ts";
import {
  GATED_IMPORT_WAIT_MS,
  importLateLegacyWrites,
  type TransitionResult,
} from "./transition.ts";
import { LeftFileNotes } from "./transition-watermark.ts";
import { filesKeptAsEarlier } from "./import-batch.ts";
import type { GatePlace } from "./place.ts";
import { requireMembers } from "../paths/index.ts";

const ROLLBACK_STATE = ROLLBACK_STATE_FILE;
const ROLLBACK_JOURNAL = ROLLBACK_JOURNAL_FILE;
/** The MCP token map of the legacy layout, by its path in the vault: a name of that layout, which no longer changes. */
export const VAULT_TOKENS_REL = `${SECRET_FOLDERS[0]}/mcp-tokens.json`;
/** Where a rollback copies a legacy tree holding items it could not import or took out. */
const ROLLBACK_KEPT_DIR = "rollback-kept";

/**
 * Fault-injection point; the CLI never sets it. It stays because the crash
 * test must kill a rollback between two replayed records (the kill-child
 * test SIGKILLs itself here), which a kill from outside cannot time.
 */
export interface RollbackHooks {
  readonly afterReplayed?: (count: number) => void;
  /** After the checks made before the gate, before the rollback takes it. */
  readonly beforeGate?: () => void;
  /**
   * After the rollback cleared this device's switch, before it unbinds the
   * vault and records the run rolled back: a step that throws here leaves
   * an unfinished rollback on the legacy layout.
   */
  readonly afterSwitchCleared?: () => void;
  /** After the second read of the store was written back, before the last count. */
  readonly afterLastRead?: () => void;
}

export interface RollbackResult {
  readonly device: string;
  readonly restored_files: number;
  readonly restored_backups: number;
  /** Ids of the records written back this run, in fold order. */
  readonly replayed: ReadonlyArray<string>;
  /** Records left in the store because their kind has no legacy form, by kind. */
  readonly no_legacy_form: Readonly<Record<string, number>>;
  /**
   * Ledger rows written after the switch (or arrived late) that stay in the
   * store only, by ledger: the legacy ledgers do not get them back, so the
   * old release does not see them (idempotency receipts, continuity,
   * truth claims). Reported as a warning.
   */
  readonly ledger_rows_kept: Readonly<Record<string, number>>;
  /**
   * Records not written back because a path they name leaves `Brain/` (or
   * a log timestamp is no date, a preference id no slug), with the reason:
   * a synced peer can write any body (`exporters.ts`).
   */
  readonly refused: ReadonlyArray<RefusedRecord>;
  /**
   * Records another process of this machine appended after the rollback read
   * the store for the last time: in the store only. Null when the store
   * could not be read to look for them.
   */
  readonly only_in_store: ReadonlyArray<{ readonly id: string; readonly kind: string }> | null;
  readonly unswitched: string;
  /**
   * The device-config MCP token map the migration copied, set aside
   * because it changed since (null when it was removed or there was none):
   * the per-vault file is the token map again.
   */
  readonly device_tokens_aside: string | null;
  /**
   * Where the legacy tree was copied before the restore because the late
   * import left items it could not read, or because the store holds a later
   * text of a file, or because files an interrupted restore had cut short
   * were taken out, or where a resumed run copied the pages edited since it
   * was stopped (null when there were none): what stood there is in neither
   * the snapshot nor the restored tree. A copy a later run of the same
   * rollback took is beside it, with a number added.
   */
  readonly legacy_tree_kept: string | null;
}

/** A rollback that cannot run, with the reason. */
export class RollbackRefusedError extends Error {
  override readonly name = "RollbackRefusedError";
}

interface RollbackState {
  readonly restored: boolean;
  readonly restored_files: number;
  readonly restored_backups: number;
  /** Where the tree was copied aside, for the report of a resumed rollback. */
  readonly legacy_tree_kept?: string | null;
}

/**
 * The record of a rollback that began here, or null when there is none.
 * One that cannot be read (an earlier release wrote it in place) still says
 * that a rollback began. The tree was restored by then when anything came
 * after the restore: a record written back, or the cleared switch
 * (`switched`). Its counts are lost with it.
 */
function readState(dir: string, switched: () => boolean): RollbackState | null {
  let text: string;
  try {
    text = readFileSync(join(dir, ROLLBACK_STATE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new RollbackRefusedError(
      `the record of the unfinished rollback cannot be read (${(error as Error).message}); ` +
        "an earlier run may have restored the legacy tree already, and this run changed nothing. " +
        "Fix its permissions, never delete it, then roll back again",
    );
  }
  try {
    const state = JSON.parse(text) as RollbackState | null;
    if (typeof state?.restored === "boolean") return state;
  } catch {
    // cut short: judged by what came after it
  }
  const restored = existsSync(join(dir, ROLLBACK_JOURNAL)) || !switched();
  return { restored, restored_files: 0, restored_backups: 0 };
}

/** Atomic: half a state would restore the tree again, over what was replayed. */
function writeState(dir: string, state: RollbackState): void {
  atomicWriteFileSync(join(dir, ROLLBACK_STATE), JSON.stringify(state));
}

/**
 * What a rollback notes before it touches the tree. A restore of this
 * release leaves entries whole or missing, so once the half copies of an
 * earlier release are gone (`cleared`), a page found cut short is an edit.
 */
interface RestoreRecord {
  /** The migration run it rolls back; another run's record says nothing. */
  readonly run_id: string;
  /** The gate of a killed rollback was there when this one began. */
  readonly stopped: boolean;
  readonly cleared: boolean;
  /** Where the tree was copied aside, noted before anything of it is deleted. */
  readonly legacy_tree_kept: string | null;
  /**
   * The freeze markers a run already dealt with, noted before its restore
   * ({@link keepLateFreeze}); absent when no run came that far.
   */
  readonly freezes?: ReadonlyArray<string>;
}

function readRestoreRecord(
  dir: string,
  { run_id: runId, started_at }: MigrationState,
): RestoreRecord | null {
  let text: string;
  try {
    text = readFileSync(join(dir, ROLLBACK_RESTORE_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  let record: RestoreRecord | null = null;
  try {
    record = JSON.parse(text) as RestoreRecord | null;
  } catch {
    // cut short: judged below
  }
  if (typeof record?.run_id === "string") return record.run_id === runId ? record : null;
  // Read as the first note of a stopped rollback: what looks half copied is
  // copied aside again before it is taken out, and its first copy is named. A
  // copy older than the migration is of a rollback of an earlier one.
  const first = existsSync(join(dir, ROLLBACK_KEPT_DIR))
    ? readdirSync(join(dir, ROLLBACK_KEPT_DIR))
        .toSorted()
        .find((name) => name >= keptName(started_at))
    : undefined;
  return {
    run_id: runId,
    stopped: true,
    cleared: false,
    legacy_tree_kept: first === undefined ? null : join(dir, ROLLBACK_KEPT_DIR, first),
  };
}

function writeRestoreRecord(dir: string, record: RestoreRecord): RestoreRecord {
  atomicWriteFileSync(join(dir, ROLLBACK_RESTORE_FILE), `${JSON.stringify(record)}\n`);
  return record;
}

/**
 * What the error of a stopped rollback of `migration` adds: where the tree or
 * its edited pages were copied, since the run may never be resumed. A
 * record that cannot be read never hides why the run stopped.
 */
function keptNote(dir: string, migration: MigrationState, switched: () => boolean): string {
  let kept: string | null;
  try {
    kept =
      readState(dir, switched)?.legacy_tree_kept ??
      readRestoreRecord(dir, migration)?.legacy_tree_kept ??
      null;
  } catch (unread) {
    return `; where the legacy tree was copied cannot be read: ${(unread as Error).message}`;
  }
  return kept === null
    ? ""
    : `; what stood in the legacy tree is kept in ${kept} (a later copy, if one was needed, ` +
        "is beside it with a number added)";
}

/** The journal line a record gets before its write; its id alone follows the write. */
const STARTED_PREFIX = "start ";
/** The tail a start line names for a shard that had no chained row yet. */
const NO_TAIL = "-";
/** A record id (a ULID) at the end of a line. */
const ID_AT_END = /[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
/** A whole start line: the id, and the tail hash an older line lacks. */
const START_LINE = /^start (\S{26})(?: (-|[0-9a-f]{64}))?$/;

/** The records an earlier run wrote back, and those it began without finishing. */
function replayJournal(dir: string): {
  done: Set<string>;
  started: Map<string, StartMark>;
  /** The last line has no newline: a killed run stopped in it. */
  cut: boolean;
} {
  let lines: string[] = [];
  let cut = false;
  try {
    // 2.6.4 and earlier appended to a cut line: what follows it is split off.
    const text = readFileSync(join(dir, ROLLBACK_JOURNAL), "utf8");
    cut = text !== "" && !text.endsWith("\n");
    lines = text.replaceAll(STARTED_PREFIX, `\n${STARTED_PREFIX}`).split("\n").filter(Boolean);
  } catch (error) {
    // None is a fresh run. Any other failure is not: taken for one, every
    // record an earlier run wrote back would be written again.
    const { code, message } = error as NodeJS.ErrnoException;
    if (code !== "ENOENT") {
      throw new RollbackRefusedError(
        `the record of what an earlier run wrote back cannot be read (${join(dir, ROLLBACK_JOURNAL)}: ` +
          `${message}), so nothing more was written. Make it a file you can read, never delete ` +
          "it, then run the rollback again",
      );
    }
  }
  const done = new Set<string>();
  const started = new Map<string, StartMark>();
  for (const line of lines) {
    // `start <id> <tail hash, or - for an empty shard>`; an older line has no tail.
    const start = START_LINE.exec(line);
    const id = start?.[1] ?? ID_AT_END.exec(line)?.[0];
    if (id === undefined) continue; // cut short: a start line precedes its write
    const tail = start?.[2];
    if (start === null) done.add(id);
    else started.set(id, tail === undefined ? {} : { tail: tail === NO_TAIL ? null : tail });
  }
  for (const id of done) started.delete(id);
  return { done, started, cut };
}

/**
 * The snapshot's tree in a temporary folder: from its archive, or, when
 * that is gone, does not extract or is not the one the backup's manifest
 * names by its hash (`sha256`, absent in one of 2.6.4 or earlier), from the
 * copy in the backup, then from the one the migration wrote into the vault.
 * An archive passed over is kept as `<name>.damaged`; when no copy can be
 * used, it goes back where it was, and one a killed run left there is named.
 */
function extractSnapshot(
  vault: string,
  runId: string,
  archiveCopy: string | null,
  sha256: string | undefined,
): ReturnType<typeof extractSnapshotToTemp> {
  const archive = snapshotPath(vault, runId);
  const wayOut =
    `Put a whole copy of it at ${archive} from a backup or another device, then roll back ` +
    "again";
  const verified = (found: string, path: string): void => {
    if (sha256 === undefined || found === sha256) return;
    throw new RollbackRefusedError(
      `the migration snapshot ${path} is not the one the backup's manifest names, and no whole ` +
        `copy of it is left. ${wayOut}`,
    );
  };
  const damaged = `${archive}.damaged`;
  let failure: unknown = new RollbackRefusedError(
    existsSync(damaged)
      ? `the migration snapshot ${runId} could not be extracted and no copy of it is left; the ` +
          `damaged archive is kept as ${damaged}. ${wayOut}`
      : `the migration snapshot ${runId} is gone. ${wayOut}`,
  );
  const present = existsSync(archive);
  if (present) {
    try {
      if (sha256 !== undefined) verified(sha256HexOfFile(archive), archive);
      return extractSnapshotToTemp(vault, runId);
    } catch (error) {
      failure = error;
    }
  }
  const inVault = join(vault, BRAIN_SNAPSHOTS_REL, basename(archive));
  const copies = [archiveCopy, inVault].filter(
    (copy): copy is string => copy !== null && copy !== archive && existsSync(copy),
  );
  if (copies.length === 0) throw failure;
  if (present) renameWithRetry(archive, damaged);
  mkdirSync(join(archive, ".."), { recursive: true });
  for (const copy of copies) {
    try {
      // Before it stands under the snapshot's name, where a sync client may take it.
      if (sha256 !== undefined) verified(sha256HexOfFile(copy), copy);
      verified(atomicCopyFileSync(copy, archive, { mode: 0o600 }), copy);
      return extractSnapshotToTemp(vault, runId);
    } catch (error) {
      failure = error;
    }
  }
  if (present) renameWithRetry(damaged, archive);
  else rmSync(archive, { force: true });
  throw failure;
}

/**
 * Replace `Brain/` (minus the snapshot folders) with the snapshot's tree.
 * The tree is copied into a staging folder of `Brain/` before anything is
 * deleted, and each entry is renamed into place: a restore stopped at any
 * point leaves entries whole or missing, never a half copied file the next
 * run's import would take for an edit.
 */
function restoreBrain(vault: string, brainRoot: string): number {
  const brain = join(vault, BRAIN_ROOT_REL);
  const staging = join(brain, `${BRAIN_RESTORE_STAGING_PREFIX}rollback`);
  removeTreeSync(staging);
  const entries = readdirSync(brainRoot).filter(
    (name) => !BRAIN_SNAPSHOT_EXCLUDED_ENTRIES.includes(name),
  );
  mkdirSync(staging);
  try {
    for (const name of entries) {
      // Verbatim: a relative link would else name the extraction folder, gone soon.
      cpSync(join(brainRoot, name), join(staging, name), {
        recursive: true,
        verbatimSymlinks: true,
      });
    }
  } catch (error) {
    // Nothing of the tree was deleted yet: leave no half copy of it in the vault.
    removeTreeSync(staging, { after: error });
    throw error;
  }
  for (const name of readdirSync(brain)) {
    if (BRAIN_SNAPSHOT_EXCLUDED_ENTRIES.includes(name) || join(brain, name) === staging) continue;
    removeTreeSync(join(brain, name));
  }
  for (const name of entries) renameWithRetry(join(staging, name), join(brain, name));
  removeTreeSync(staging);
  return entries.length;
}

/**
 * Take out the files an earlier release's restore left half copied (it
 * wrote into the live tree, and recorded nothing until it was done), so
 * the late import does not take them for edits; the restore brings them
 * back whole. A page another machine shortened looks the same, so files
 * are touched only when such a restore was stopped here: its gate was still
 * there (a killed one), or no file of the snapshot stands in the tree as it
 * did before the migration (one that threw opened its gate). That restore
 * deleted the whole tree before it copied, so every file was made anew;
 * the change time says so on every platform, a copied modification time
 * does not. Missing files prove nothing: another machine deletes and moves
 * pages in normal use. The tree is copied aside, and the copy noted,
 * before anything is taken out.
 */
function dropHalfRestored(
  vault: string,
  dir: string,
  brainRoot: string,
  migrationStarted: string,
  record: RestoreRecord,
  owner: OwnerCopies,
): RestoreRecord {
  if (record.cleared) return record;
  const brain = join(vault, BRAIN_ROOT_REL);
  const cut = filesCutShort(brain, brainRoot);
  const madeAnew = (): boolean =>
    [...entriesOf(brainRoot)].every((rel) => {
      const here = entryAt(join(brain, rel));
      return (
        here === undefined || here.isDirectory() || here.ctimeMs >= Date.parse(migrationStarted)
      );
    });
  let noted = record;
  if (cut.length > 0 && (record.stopped || madeAnew())) {
    const kept = keepLegacyTree(vault, dir, record.legacy_tree_kept, owner);
    noted = writeRestoreRecord(dir, { ...record, legacy_tree_kept: kept });
    for (const rel of cut) rmSync(join(brain, rel), { force: true, maxRetries: 5, retryDelay: 50 });
  }
  return writeRestoreRecord(dir, { ...noted, cleared: true });
}

/** What the restored tree holds: its items, and how often each record content occurs. */
interface RestoredIdentity {
  /** `<item key>\u0000<checksum>` of every item. */
  readonly items: SpillMap;
  /** Record content key to how many times the tree holds it. */
  readonly contents: SpillMap;
}

/**
 * What the restored tree already holds: item keys with checksums, and
 * record contents. Both have an entry per legacy item, so they move to
 * the scratch's file once they grow.
 */
function restoredIdentity(
  vault: string,
  scratch: MigrationScratch,
  bodies: PreferenceBodies,
): RestoredIdentity {
  // Items are matched by key, checksum and record content alone: no
  // partition is judged, so no reference is resolved.
  return withoutReferenceJudging(() => restoredIdentityOf(vault, scratch, bodies));
}

function restoredIdentityOf(
  vault: string,
  scratch: MigrationScratch,
  bodies: PreferenceBodies,
): RestoredIdentity {
  const itemSet = scratch.map();
  const items = { add: (key: string): void => itemSet.set(key, "") };
  const contents = scratch.map();
  const count = (records: ReadonlyArray<DualWriteRecord>): void => {
    for (const record of records) {
      const key = contentKey(record.kind, record.body);
      contents.set(key, String(Number(contents.get(key) ?? "0") + 1));
    }
  };
  const catalogue = migrationCatalogue(vault);
  const leftovers = findSyncLeftovers(vault, catalogue);
  // The record contents of every original a JSONL copy is a version of,
  // so a copy's row is matched as the pass matched it (`convert.ts`).
  const families = new Map<string, Set<string>>();
  for (const copy of leftovers.copies) {
    if (copy.rule === SYNC_COPY_RULE.rows) families.set(copy.original, new Set());
  }
  for (const entry of catalogue) {
    const destination = recordDestination(entry);
    if (destination === null) continue;
    const tally = emptyTally();
    for (const locator of entry.locators) {
      scanLocator(locator, tally, (item) => {
        items.add(`${itemKey(vault, item)}\u0000${itemSum(item)}`);
        const records = itemRecords(vault, destination, item, bodies);
        count(records);
        families.get(item.path)?.add(recordsSignature(records));
      });
    }
  }
  const fileVerdicts = fileCopyVerdicts(leftovers.copies);
  // A record imported from a sync conflict copy is keyed by the copy
  // (`convert.ts`): the restored copy holds it, so it is not written back
  // into the original. A copy's row the original did not hold also counts
  // as content the tree holds, so a dual-written record the pass matched to
  // it is not written back either; a row the original holds counts once.
  for (const copy of leftovers.copies) {
    const keyed = (item: LegacyItem): void => {
      items.add(`${itemKey(vault, { ...item, path: copy.path })}\u0000${itemSum(item)}`);
    };
    const destination = recordDestination(copy.entry);
    if (copy.rule === SYNC_COPY_RULE.rows) {
      const family = families.get(copy.original)!;
      const mine: string[] = [];
      scanCopyLines(copy.locator, copy.path, copy.original, emptyTally(), (item) => {
        keyed(item);
        if (destination === null) return;
        let records: ReadonlyArray<DualWriteRecord>;
        try {
          records = itemRecords(vault, destination, item, bodies);
        } catch {
          return;
        }
        const signature = recordsSignature(records);
        if (family.has(signature)) return;
        mine.push(signature);
        count(records);
      });
      for (const signature of mine) family.add(signature);
    } else if (copy.rule === SYNC_COPY_RULE.file) {
      try {
        const item = readFileItem(copy.locator, copy.original, copy.path);
        if (item !== null) keyed(item);
      } catch {
        // unreadable as its surface: it was kept, never imported
      }
      // Each occurrence the restored tree holds counts once. A copy whose
      // original is gone, and that the pass took as the record, is that
      // occurrence: its content counts, so a dual-written record the pass
      // matched to it is not written back. A copy beside its original,
      // identical or kept, is no occurrence of its own: the original counts.
      const verdict = fileVerdicts.get(copy.path);
      if (verdict?.kind === "only" && destination !== null) {
        try {
          count(itemRecords(vault, destination, verdict.item, bodies));
        } catch {
          // not the shape its surface writes: it was never imported
        }
      }
    }
  }
  return { items: itemSet, contents };
}

/** What a rollback writes back, read from the store record by record. */
interface ReplayPlan {
  /**
   * Records absent from the restored tree, in fold order, each with the
   * ledger it sits in (`ledgers/<name>/...`, null outside `ledgers`). Read
   * from the scratch, one at a time: there is one per record written
   * after the switch.
   */
  absent(): IterableIterator<{ readonly record: StoreRecord; readonly ledger: string | null }>;
  /**
   * The held records the exporters' folds need: every signal and pinned
   * context record, and the lane entry and preference records of the
   * entries and preferences an absent record names (each fold reads an
   * entry's or a preference's own records only).
   */
  readonly folded: StoreRecord[];
}

/**
 * A key that sorts as `compareRecords` orders records (clock, then
 * device, then id; device ids and ULIDs are ASCII, above the separator),
 * then by `seq`, the record's place in the read: a stable sort, as the
 * one over the whole store was.
 */
function foldOrderKey(record: StoreRecord, seq: number): string {
  const clock = parseHlc(record.hlc)!;
  return (
    `${String(clock.physical).padStart(16, "0")}.${String(clock.counter).padStart(10, "0")}` +
    `\u0001${record.device}\u0001${record.id}\u0001${String(seq).padStart(12, "0")}`
  );
}

/** The entry or preference a lane entry or preference record belongs to, or null. */
function foldEntityOf(record: StoreRecord): string | null {
  if (LANE_KINDS.has(record.kind)) {
    const { lane, entry } = record.body;
    return typeof lane === "string" && typeof entry === "string"
      ? `lane\u0000${lane}/${entry}`
      : null;
  }
  if (PREFERENCE_KINDS.has(record.kind)) {
    const id = record.body["preference"];
    return typeof id === "string" ? `pref\u0000${id}` : null;
  }
  return null;
}

/**
 * Records absent from the restored tree, in fold order. A record is
 * present only as an occurrence of THIS vault (`journal-scope.ts`, the
 * rule the migration journal matches by): a `migrated` mark counts when
 * it names this vault and the tree holds its item with the same checksum;
 * a mark of another vault is that vault's own occurrence of an identical
 * item, and is written back beside this vault's. An unmarked copy that a
 * dual write stamped with another vault's marker is never matched by
 * content either. An unmarked copy that names no vault keeps the content
 * match: it may be this vault's own copy, and writing it back would
 * duplicate the row the restored tree already holds.
 *
 * The store is read once, record by record, once every shard reads in
 * full (see {@link refuseUnseen}). What has one entry per record (the
 * absent records, the unmarked ones waiting for their content match, the
 * lane entry and preference records the folds may need) goes to the
 * scratch in fold order, so the rollback's memory does not grow with the
 * records written after the switch. The unmarked records consume the
 * tree's contents in fold order, as before.
 *
 * `judged` keeps the answer per record id. The first read of a run passes no
 * `written`; a later one passes the ids written back so far, and its plan
 * holds only the records no earlier read judged: the records written back
 * changed the tree, so an earlier answer is never asked again.
 */
function recordsToReplay(
  vault: string,
  scope: JournalScope,
  store: StoreHandle,
  scratch: MigrationScratch,
  judged: SpillMap,
  written: ReadonlySet<string> | null,
  done: string,
  bodies: PreferenceBodies,
): ReplayPlan {
  const { items, contents } = restoredIdentity(vault, scratch, bodies);
  // Reading the restored tree left its garbage (`gc-hint.ts`).
  gcHint();
  const absent = scratch.map();
  const unmarked = scratch.map();
  const entities = scratch.map();
  const folded: StoreRecord[] = [];
  const settle = (key: string, id: string, held: string, inTree: boolean): void => {
    if (written !== null && judged.has(id)) return;
    judged.set(id, inTree ? IN_TREE : ABSENT);
    if (!inTree) absent.set(key, held);
  };
  let seq = 0;
  const unseen = forEachHeldRecord(store, (_partition, record, _pending, shard) => {
    seq += 1;
    const key = foldOrderKey(record, seq);
    if (exportFoldsKind(record.kind)) {
      const entity = foldEntityOf(record);
      if (entity === null) folded.push(record);
      else entities.set(key, JSON.stringify([entity, record]));
    }
    const ledger = shard.stream === "ledgers" ? (shard.rel.split("/")[1] ?? "unknown") : null;
    const held = JSON.stringify([ledger, record]);
    const mark = migratedMark(record);
    if (mark !== null) {
      const own = sameJournalVault(markVault(scope, mark.vault, record), scope.vault);
      settle(key, record.id, held, own && items.has(`${mark.key}\u0000${mark.sum}`));
      return;
    }
    if (copyNamesOtherVault(scope, record)) {
      settle(key, record.id, held, false);
      return;
    }
    unmarked.set(key, held);
  });
  refuseUnseen(unseen, done, deviceSwitchedHere(store, store.device));
  for (const [key, held] of unmarked.sortedEntries()) {
    const [, record] = JSON.parse(held) as [string | null, StoreRecord];
    const content = contentKey(record.kind, record.body);
    const left = Number(contents.get(content) ?? "0");
    // One judged absent is in the tree's contents only once it was written back.
    const takes = judged.get(record.id) !== ABSENT || written?.has(record.id) !== false;
    if (left > 0 && takes) contents.set(content, String(left - 1));
    settle(key, record.id, held, left > 0);
  }
  // The folds need only the entries and preferences an absent record names.
  const named = new Set<string>();
  for (const [, held] of absent.sortedEntries()) {
    const [, record] = JSON.parse(held) as [string | null, StoreRecord];
    const entity = foldEntityOf(record);
    if (entity !== null) named.add(entity);
  }
  for (const [, value] of entities.sortedEntries()) {
    const [entity, record] = JSON.parse(value) as [string, StoreRecord];
    if (named.has(entity)) folded.push(record);
  }
  return {
    *absent() {
      for (const [, held] of absent.sortedEntries()) {
        const [ledger, record] = JSON.parse(held) as [string | null, StoreRecord];
        yield { record, ledger };
      }
    },
    folded,
  };
}

/** What {@link recordsToReplay} judged: the restored tree holds the record, or not. */
const IN_TREE = "+";
const ABSENT = "-";

/** Refuse while a held shard's records cannot all be seen, naming the shards. */
function refuseUnseen(unseen: UnseenShards, done: string, switched = true): void {
  const named = describeUnseen(unseen);
  if (named === null) return;
  throw new RollbackRefusedError(
    `${named}; a record in one would never be written back, so ${done} and this machine ` +
      `${switched ? "stays switched" : "is back on the legacy layout without it"}. Let sync ` +
      "finish, fix their permissions or repair the shard, then run the rollback again",
  );
}

export interface RollbackOptions extends RollbackOperations {
  /** This machine and this process, for the gate, the locks and the scratch files of the rollback. */
  readonly at: GatePlace;
  readonly agent: string;
  readonly hooks?: RollbackHooks;
  /** Entries a per-item map holds in memory before it moves to disk (`MigrationOptions.spillAt`). */
  readonly spillAt?: number;
}

/**
 * Refuse a restore that would lose late legacy writes the import could not
 * take (see the module header); when it left unparseable items, copy the
 * tree aside first. Returns where the tree is kept, `earlier` included.
 */
function guardLateImport(
  vault: string,
  dir: string,
  late: TransitionResult,
  earlier: string | null,
  owner: OwnerCopies,
): string | null {
  if (!late.converged) {
    throw new RollbackRefusedError(
      `the legacy tree kept changing through ${late.passes} import passes; nothing was ` +
        "restored. Run the rollback again once the machines on the old release are quiet",
    );
  }
  if (late.held_back > 0) {
    throw new RollbackRefusedError(
      `${late.held_back} late legacy item(s) belong to a store partition this machine does ` +
        "not hold, and the restore would delete them; nothing was restored. Roll back on a " +
        "machine that holds every partition, or bring the missing partition here first",
    );
  }
  return late.unparseable === 0 ? earlier : keepLegacyTree(vault, dir, earlier, owner);
}

/** The name of a copy made at the instant `at` (ISO): names sort by time. */
const keptName = (at: string): string => at.replace(/[:.]/g, "-");

const keptPath = (dir: string): string =>
  join(dir, ROLLBACK_KEPT_DIR, keptName(new Date().toISOString()));

/**
 * Copy the legacy tree aside into the migration folder, beside the copy this
 * rollback took `earlier`; returns the path the report names, the first one's.
 */
function keepLegacyTree(
  vault: string,
  dir: string,
  earlier: string | null,
  owner: OwnerCopies,
): string {
  const first = earlier ?? keptPath(dir);
  prepareCopiesFolder(join(dir, ROLLBACK_KEPT_DIR), owner);
  cpSync(join(vault, BRAIN_ROOT_REL), freeName(first), { recursive: true, verbatimSymlinks: true });
  return first;
}

/**
 * The files of `Brain/` the restore would replace or delete while no import
 * can carry them: they differ from the snapshot (`snapshotBrain`), and what
 * claims them makes no record of them (an accepted skill, `_brain.yaml`, a
 * sync conflict copy, a link). What a rebuild or a writer in flight makes
 * again is left out.
 */
function changedOutsideImport(vault: string, snapshotBrain: string): string[] {
  const catalogue = migrationCatalogue(vault);
  const locators = catalogue.flatMap((e) => e.locators);
  const carried = catalogue
    .filter((e) => recordDestination(e) !== null || e.mapping.rebuildable === true)
    .flatMap((e) => e.locators);
  const brain = join(vault, BRAIN_ROOT_REL);
  return [...entriesOf(brain)]
    .filter((rel) => {
      const path = join(brain, rel);
      // Never lost by the restore: `keepLateFreeze` read it.
      if (path === join(vault, ...FREEZE_MARKER_REL.split("/"))) return false;
      const name = basename(path);
      const top = rel.split(sep)[0]!;
      if (BRAIN_SNAPSHOT_EXCLUDED_ENTRIES.includes(top)) return false;
      if (top.startsWith(BRAIN_RESTORE_STAGING_PREFIX)) return false;
      const stat = entryAt(path);
      // Gone since the listing (a sync client): nothing is left to keep.
      if (stat === undefined || stat.isDirectory()) return false;
      if (stat.isFile()) {
        if (carried.some((l) => claims(l, path, name))) return false;
        if (isTransientLegacyFile(locators, path, name)) return false;
        const locked = lockSiblingOriginal(name);
        const target = path.slice(0, -LOCK_SIBLING_SUFFIX.length);
        if (locked !== null && locators.some((l) => claims(l, target, locked))) return false;
      }
      try {
        return !sameEntry(path, join(snapshotBrain, rel));
      } catch (error) {
        if (isGone(error, path)) return false;
        throw error;
      }
    })
    .map((rel) => join(brain, rel));
}

/** The parts of `path` below the vault; refuses a path outside it. */
function vaultParts(vault: string, path: string): string[] {
  const rel = relative(vault, path);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`the replaced ${path} is outside the vault`);
  }
  return rel.split(sep);
}

/**
 * Copies a file of the vault to `dir/rollback-kept`, by its path in the
 * vault so that no two files share a copy, and notes the folder the report
 * names (`first` when an earlier copy is named already) before the file is
 * replaced, so that a run stopped here names it too. A file gone before it
 * could be copied leaves nothing to keep.
 */
function keptCopies(
  dir: string,
  first: () => string | null,
  note: (first: string) => void,
  owner: OwnerCopies,
): (path: string, rel: ReadonlyArray<string>) => void {
  let into: string | null = null;
  return (path, rel) => {
    const named = first() ?? keptPath(dir);
    into ??= freeName(named);
    const copy = join(into, ...rel);
    prepareCopiesFolder(join(dir, ROLLBACK_KEPT_DIR), owner);
    mkdirSync(dirname(copy), { recursive: true });
    try {
      cpSync(path, copy, { verbatimSymlinks: true });
    } catch (error) {
      if (isGone(error, path)) return;
      throw error;
    }
    note(named);
  };
}

/**
 * What a resumed rollback does before its replay replaces a page of the
 * tree an earlier run restored: a page that holds neither the bytes of the
 * snapshot nor what the replay writes is an edit made in between, and is
 * copied aside first ({@link keptCopies}). The version of the store is written back.
 * The snapshot is extracted once a page needs it; `close` removes it.
 */
function keepEdited(
  vault: string,
  dir: string,
  restored: RollbackState,
  extract: () => ReturnType<typeof extractSnapshotToTemp>,
  owner: OwnerCopies,
): {
  readonly state: () => RollbackState;
  readonly beforeReplace: BeforeReplace;
  readonly close: () => void;
} {
  let state = restored;
  let snapshot: ReturnType<typeof extractSnapshotToTemp> | null = null;
  const keep = keptCopies(
    dir,
    () => state.legacy_tree_kept ?? null,
    (first) => {
      state = { ...state, legacy_tree_kept: first };
      writeState(dir, state);
    },
    owner,
  );
  const seen = new Set<string>();
  const beforeReplace = (path: string, next: string | null): void => {
    // Replaced again by this run, now or after its second read of the store:
    // what stands there is what the run wrote itself.
    if (seen.has(path)) return;
    seen.add(path);
    if (entryAt(path)?.isFile() !== true) return;
    if (next !== null && readFileSync(path, "utf8") === next) return;
    const rel = vaultParts(vault, path);
    // A page outside Brain has no snapshot entry to compare with.
    if (rel[0] === BRAIN_ROOT_REL) {
      snapshot ??= extract();
      if (sameEntry(path, join(snapshot.brainRoot, ...rel.slice(1)))) return;
    }
    keep(path, rel);
  };
  return { state: () => state, beforeReplace, close: () => snapshot?.cleanup() };
}

/** The removal this machine began, or null; its unreadable journal refuses the rollback. */
function removalBegun(store: StoreHandle): RemovalInProgress | null {
  try {
    return readRemovalInProgress(store);
  } catch (error) {
    if (error instanceof RemovalJournalError) throw new RollbackRefusedError(error.message);
    throw error;
  }
}

/** What a rollback checked before it took the gate, read again once it holds it. */
interface RollbackChecked {
  readonly vaultId: string | null;
  readonly migration: MigrationState;
  readonly backup: MigrationBackup & {
    readonly snapshot: NonNullable<MigrationBackup["snapshot"]>;
  };
}

/**
 * The checks a rollback makes before anything is touched (see
 * {@link rollbackMigration}); each one throws {@link RollbackRefusedError}.
 * They run before the gate is taken and again once it is held: another
 * rollback may have finished in between (the device is no longer
 * switched, the run is rolled back), a removal may have started, or the
 * backup may be another run's.
 */
function rollbackChecks(vault: string, store: StoreHandle, dir: string): RollbackChecked {
  const backup = readMigrationBackup(dir);
  // A restore stopped half way may have taken the marker out with the
  // tree: a backup of this vault still names it.
  const vaultId = knownVaultId(vault, store);
  // Another device's removal counts too: its record may arrive before
  // sync deletes the tree here, and a tree rebuilt now would sync back to
  // every device while no switched device imports from it any more.
  const removedElsewhere = legacyTreeRemovedRecords(store).some(
    (r) => r.body["vault_id"] === vaultId,
  );
  const removing = removalBegun(store);
  if (
    readRemovalMarker(store, vault) !== null ||
    removedElsewhere ||
    (removing !== null && sameVaultPath(removing.vault, vault)) ||
    !pathPresent(vault, join(vault, BRAIN_ROOT_REL))
  ) {
    throw new RollbackRefusedError(
      "the legacy tree has left the vault; a rollback is only possible until then",
    );
  }
  const marker = unreadableRemovalMarker(store, vault);
  if (marker !== null) {
    throw new RollbackRefusedError(
      `the record of a removal of the legacy tree cannot be read (${marker}), so the tree may ` +
        "have left the vault; nothing was restored. If this vault's legacy tree was never " +
        `removed, rename that file to ${basename(marker)}.unreadable (keep it: it may be ` +
        "another vault's), then roll back again",
    );
  }
  const migrationRead = readMigrationState(dir);
  if (migrationRead.kind === "unreadable") {
    throw new RollbackRefusedError(
      `this machine's migration run state cannot be read (${migrationRead.error}); nothing ` +
        "was restored. Fix its permissions or restore it, then roll back again",
    );
  }
  const migration = migrationRead.kind === "state" ? migrationRead.state : null;
  if (migration === null || backup === null || backup.snapshot === null) {
    throw new RollbackRefusedError("this machine holds no migration backup to roll back to");
  }
  // The backup is device-wide but of one vault: a vault configured after
  // the switch was imported by the transition, which never changes its
  // legacy tree and takes no backup of it. Restoring another vault's
  // snapshot into it would replace its tree, so it is refused before
  // anything is touched.
  const mismatch = backupVaultMismatch(backup, vault);
  if (mismatch !== null) {
    throw new RollbackRefusedError(
      `${mismatch}; nothing was restored. A vault whose legacy data the transition imported ` +
        "keeps its legacy tree unchanged and has no backup of its own to roll back to; roll " +
        "back with the vault this machine migrated",
    );
  }
  // Only an unfinished rollback (its state file is still there) runs on a
  // device that is not switched: a finished one, run again, would restore
  // the old snapshot over everything written to the legacy tree since.
  const switched = (): boolean => deviceSwitchedHere(store, store.device);
  if (readState(dir, switched) === null && !switched()) {
    throw new RollbackRefusedError(
      migration.phase === "rolled-back"
        ? "this machine was already rolled back to the legacy layout"
        : "this machine has not switched to the brain store; there is nothing to roll back",
    );
  }
  // Every record of the store is written back or counted, so a shard
  // whose records this machine cannot all see refuses the rollback before
  // anything is touched: the switch would be cleared over a legacy tree
  // that lacks them, and nothing would write them back later.
  // An unfinished rollback may have cleared the switch already.
  if (switched()) refuseUnseen(unseenHeldShards(store), "nothing was restored");
  else refuseUnseen(unseenHeldShards(store), "the rollback is not finished", false);
  return {
    vaultId,
    migration,
    backup: backup as RollbackChecked["backup"],
  };
}

/** Roll this machine back to the legacy layout; see the module header. */
export function rollbackMigration(
  vault: string,
  store: StoreHandle,
  options: RollbackOptions,
): RollbackResult {
  requireRollbackOperations(options);
  requireMembers(
    options.at,
    ["dirs", "pid", "processAlive", "processStartIdentity"],
    "the rollback",
  );
  const dir = migrationDir(store);
  const checked = rollbackChecks(vault, store, dir);
  const gateRun = `rollback-${checked.migration.run_id}`;
  options.hooks?.beforeGate?.();
  // The gate of a rollback of this run that was killed; one that threw opened it.
  const stopped = readMigrationGate(options.at.dirs)?.run_id === gateRun;
  holdGateFor(vault, options.at, gateRun);
  recordMigrationGateProgress(
    gateRun,
    "restoring the legacy tree from the migration snapshot",
    undefined,
    options.at.dirs,
  );
  let failure: { readonly error: unknown } | null = null;
  let finished: Omit<RollbackResult, "only_in_store"> | null = null;
  let lastCount: (() => RollbackResult["only_in_store"]) | null = null;
  let edits: ReturnType<typeof keepEdited> | null = null;
  // The maps with an entry per legacy item (the restored tree's items and
  // contents) move to a temporary file once they grow (`spill-map.ts`).
  const scratch = new MigrationScratch(
    dir,
    options.at,
    options.spillAt !== undefined ? { spillAt: options.spillAt } : {},
  );
  try {
    // Read again under the gate: what the rollback decided on may be
    // another run's by now. A different run state is another run's work.
    const { vaultId, migration, backup } = rollbackChecks(vault, store, dir);
    if (migration.run_id !== checked.migration.run_id) {
      throw new RollbackRefusedError(
        "another run changed this machine's migration while the rollback waited for its " +
          "gate; nothing was restored. Run the rollback again",
      );
    }
    const scope = journalScopeFor(vault, store.device, dir, vaultId);
    const snapshotTree = (): ReturnType<typeof extractSnapshotToTemp> =>
      extractSnapshot(vault, backup.snapshot, snapshotCopyIn(backup), backup.snapshot_sha256);
    let state = readState(dir, () => deviceSwitchedHere(store, store.device));
    const resumed = state?.restored === true;
    // Before the tree is touched, by the restore or by a resumed replay.
    // What lies below Brain/ is replaced whole; a path that climbs out of it does not.
    refuseLinkedPlaces(vault, [
      BRAIN_ROOT_REL,
      ...backup.files
        .map((f) => f.path)
        .filter((p) => !p.startsWith(`${BRAIN_ROOT_REL}/`) || p.split(/[\\/]/).includes("..")),
    ]);
    const journal = replayJournal(dir);
    if (state === null || !state.restored) {
      openFreezeMarker(vault, store.device);
      // Late legacy writes first, as the removal does (design D11a): what a
      // machine on the old release wrote into this tree since the last
      // transition import is in neither the snapshot nor the store yet, so
      // the restore below would wipe it. Imported now, the replay writes it
      // back.
      let noted = writeRestoreRecord(
        dir,
        readRestoreRecord(dir, migration) ?? {
          run_id: migration.run_id,
          stopped,
          cleared: false,
          legacy_tree_kept: null,
        },
      );
      const extracted = snapshotTree();
      try {
        noted = dropHalfRestored(
          vault,
          dir,
          extracted.brainRoot,
          migration.started_at,
          noted,
          options,
        );
        const late = importLateLegacyWrites(vault, options.at, store, options.agent, vaultId, {
          preferenceText: options.preferenceText,
          waitMs: GATED_IMPORT_WAIT_MS,
          ownTree: true,
        });
        // Every held shard reads in full before anything is restored; the
        // records are read once the tree is restored, record by record.
        refuseUnseen(unseenHeldShards(store), "nothing was restored");
        const legacyTreeKept = guardLateImport(vault, dir, late, noted.legacy_tree_kept, options);
        noted = writeRestoreRecord(dir, { ...noted, legacy_tree_kept: legacyTreeKept });
        // What the restore replaces and no import carries, changed since the
        // switch, is copied aside, and the copy noted, first: a file of
        // Brain/ here, a backed-up one outside it below.
        const keep = keptCopies(
          dir,
          () => noted.legacy_tree_kept,
          (first) => {
            noted = writeRestoreRecord(dir, { ...noted, legacy_tree_kept: first });
          },
          options,
        );
        // The whole tree was copied just now when it held unparseable items.
        if (late.unparseable === 0) {
          for (const path of changedOutsideImport(vault, extracted.brainRoot)) {
            if (entryAt(path) !== undefined) keep(path, vaultParts(vault, path));
          }
          // The restore writes what the store holds over the older ones, and the
          // others wait for a text of the store, so no record has theirs. Of a
          // rule only a part can be older, which no record of it tells.
          const notRestored = [
            ...filesKeptAsEarlier(store),
            ...new LeftFileNotes(dir, vault).older(),
            ...(late.waiting_for_store ?? []),
          ];
          for (const rel of new Set(notRestored)) {
            const path = join(vault, rel);
            if (entryAt(path) !== undefined) keep(path, vaultParts(vault, path));
          }
        }
        // Again: the import above may have taken minutes.
        refuseLinkedPlaces(vault, [BRAIN_ROOT_REL]);
        keepLateFreeze(
          vault,
          dir,
          store.device,
          migration.freeze,
          extracted.tmpRoot,
          noted.freezes ?? [],
          (freezes) => (noted = writeRestoreRecord(dir, { ...noted, freezes })),
        );
        const restored_files = restoreBrain(vault, extracted.brainRoot);
        const restored_backups = restoreMigrationBackups(vault, backup, options, (path) => {
          const rel = vaultParts(vault, path);
          if (rel[0] !== BRAIN_ROOT_REL) keep(path, rel);
        });
        state = {
          restored: true,
          restored_files,
          restored_backups,
          legacy_tree_kept: noted.legacy_tree_kept,
        };
        writeState(dir, state);
      } finally {
        extracted.cleanup();
      }
    }

    // The records this run saw. A resumed run needs no list of an earlier
    // one: it reads the whole store again, and the journal names what was
    // written back.
    const judged = scratch.map();
    // A resumed rollback reads them now; the tree it restored waits.
    const plan = recordsToReplay(
      vault,
      scope,
      store,
      scratch,
      judged,
      null,
      "the restored tree waits for a resumed rollback",
      options.preferenceText,
    );
    const replayed: string[] = [];
    // A cut state lost where the tree was copied; the restore record still says it.
    const treeKept =
      state.legacy_tree_kept ?? readRestoreRecord(dir, migration)?.legacy_tree_kept ?? null;
    const kept = keepEdited(
      vault,
      dir,
      { ...state, legacy_tree_kept: treeKept },
      snapshotTree,
      options,
    );
    edits = kept;
    // Read back from the scratch in fold order, one record at a time.
    function* exported(of: ReplayPlan): IterableIterator<StoreRecord> {
      for (const { record } of of.absent()) if (EXPORTED_KINDS.has(record.kind)) yield record;
    }
    let lead = journal.cut ? "\n" : "";
    const journalLine = (line: string): void => {
      appendFileSync(join(dir, ROLLBACK_JOURNAL), `${lead}${line}\n`);
      lead = "";
    };
    const refused: RefusedRecord[] = [];
    // Absent from the restored tree with no exporter: they stay in the store.
    const noLegacy: Record<string, number> = {};
    const ledgerKept: Record<string, number> = {};
    let unswitched = "";
    const writeBack = (of: ReplayPlan): void => {
      const left = exportRecords(
        vault,
        store.device,
        { records: exported(of), all: of.folded },
        {
          done: journal.done,
          started: journal.started,
          ...(resumed ? { beforeReplace: kept.beforeReplace } : {}),
          onStart: (record, tail) => {
            journalLine(`${STARTED_PREFIX}${record.id} ${tail ?? NO_TAIL}`);
          },
          onRecord: (record) => {
            journalLine(record.id);
            replayed.push(record.id);
            options.hooks?.afterReplayed?.(replayed.length);
          },
        },
        options.preferenceText,
      );
      refused.push(...left);
      for (const { record, ledger } of of.absent()) {
        if (EXPORTED_KINDS.has(record.kind) || record.id === unswitched) continue;
        noLegacy[record.kind] = (noLegacy[record.kind] ?? 0) + 1;
        if (record.kind === LEDGER_ROW_KIND) {
          const name = ledger ?? "unknown";
          ledgerKept[name] = (ledgerKept[name] ?? 0) + 1;
        }
      }
    };
    writeBack(plan);

    if (deviceSwitchedHere(store, store.device)) {
      // From the switch back on the vault's marker counts.
      freezeBackToVault(vault, dir, store.device, migration.freeze);
      unswitched = appendRecord(store, {
        partition: "shared",
        stream: MIGRATION_STREAM,
        kind: DEVICE_UNSWITCHED_KIND,
        agent: options.agent,
        body: { [AUTHORITY_FIELD]: "human", device: store.device, run_id: migration.run_id },
      }).record.id;
    }
    // The vault's token map counts again from here on: it says first what the
    // device copy says, so a stop below never brings a revoked token back.
    const vaultTokens = {
      path: join(vault, ...VAULT_TOKENS_REL.split("/")),
      restored: backup.files.find((f) => f.path === VAULT_TOKENS_REL)?.sha256 ?? null,
    };
    options.handBackDeviceTokens(dir, vaultTokens);
    clearSwitchMarker(store.root, store.device, options.at.dirs);
    options.hooks?.afterSwitchCleared?.();
    // Until the switch was cleared, other processes wrote to the store. What
    // the first read did not see is written back now: with the switch cleared
    // and the gate held, no process starts such a write any more.
    const lateRecords = (): ReplayPlan =>
      recordsToReplay(
        vault,
        scope,
        store,
        scratch,
        judged,
        new Set([...journal.done, ...replayed]),
        "the rollback is not finished",
        options.preferenceText,
      );
    const sizes = shardSizes(store);
    let late = false;
    const unseen = forEachHeldRecord(store, (_partition, record) => {
      late ||= record.id !== unswitched && !judged.has(record.id);
    });
    refuseUnseen(unseen, "the rollback is not finished", false);
    if (late) {
      writeBack(lateRecords());
    }
    options.hooks?.afterLastRead?.();
    // A process that chose the store before the switch was cleared may
    // append after that read; it is only named.
    lastCount = () => {
      if (shardSizes(store) === sizes) return [];
      return [...lateRecords().absent()]
        .map(({ record }) => record)
        .filter((record) => record.device === store.device && record.id !== unswitched)
        .map(({ id, kind }) => ({ id, kind }));
    };
    unbindVaultFromStore(store.root, options.at.dirs);
    const tokensAside = options.removeDeviceTokens(dir, vaultTokens);
    dropDeviceFreeze(vault, dir);
    // The files older than the store are in the kept folder, which the report
    // names: a rollback that stopped before here left them for the next run.
    new LeftFileNotes(dir, vault).named();
    writeMigrationState(dir, {
      ...migration,
      phase: "rolled-back",
      updated_at: new Date().toISOString(),
    });
    clearRollbackRecord(dir);
    finished = {
      device: store.device,
      restored_files: state.restored_files,
      restored_backups: state.restored_backups,
      replayed,
      no_legacy_form: noLegacy,
      ledger_rows_kept: ledgerKept,
      refused,
      unswitched,
      device_tokens_aside: tokensAside,
      legacy_tree_kept: kept.state().legacy_tree_kept ?? null,
    };
  } catch (error) {
    failure = { error };
    if (error instanceof Error) {
      error.message += keptNote(dir, checked.migration, () =>
        deviceSwitchedHere(store, store.device),
      );
    }
    throw error;
  } finally {
    edits?.close();
    let counts = false;
    try {
      releaseGateAfter(vault, options.at, gateRun, failure);
      counts = failure === null;
    } finally {
      // The last count below reads the store through the scratch once more.
      if (!counts) scratch.close();
    }
  }
  let only_in_store: RollbackResult["only_in_store"] = null;
  try {
    only_in_store = lastCount!();
  } catch {
    // The rollback is finished; that nobody could look is reported.
  } finally {
    scratch.close();
  }
  return { ...finished!, only_in_store };
}

/** The size of every shard file of the held partitions: equal means nothing was appended. */
function shardSizes(store: StoreHandle): string {
  return [...store.partitions]
    .flatMap((partition) => {
      const root = partitionDir(store.root, partition);
      if (!existsSync(root)) return [];
      return readdirSync(root, { recursive: true })
        .map((rel) => join(root, String(rel)))
        .filter((path) => path.endsWith(".jsonl"))
        .toSorted()
        .map((path) => `${path}:${lstatSync(path, { throwIfNoEntry: false })?.size}`);
    })
    .join("\n");
}
