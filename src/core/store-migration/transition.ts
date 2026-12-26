/**
 * The transition (task 2.4, design D11a): until the legacy tree leaves the
 * vault, machines still on an old release keep writing into it and file
 * sync delivers those files to machines that switched. A switched machine
 * imports them line by line through the same journal the migration uses:
 * an item already in the store (by key and checksum, from any device) is
 * skipped, a new or grown one is imported once. It never writes into the
 * legacy tree and holds no migration gate.
 *
 * The report names the devices still on the legacy layout: the migration
 * cohort and the devices seen in legacy shard names (in any pass), minus
 * every device that switched or was retired.
 *
 * One import runs at a time on a machine: the session-start and dream
 * hooks, `migrate-store`, the removal and the rollback all call it, and
 * two concurrent imports would both find an item missing and both append
 * it. A device-local lock in the migration folder serialises them. An
 * import is one synchronous run that can take minutes on a large vault, so
 * the lock is held for as long as its holder's process runs, and a holder
 * whose process is gone (a session killed during the import) is taken over
 * at once (`store/process-lock.ts`), its scratch file removed with it. A
 * hook waits the short shared budget for a live holder; the removal and
 * the rollback, which hold the migration gate and need the import, wait
 * {@link GATED_IMPORT_WAIT_MS}.
 */

import { requirePreferenceBodies, type PreferenceBodies } from "./destinations.ts";
import { dirname, join } from "node:path";

import { mkdirSync } from "node:fs";

import { resolveLockWaitBudgetMs } from "../brain/sync-lockfile.ts";
import { acquireProcessLock } from "../store/process-lock.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { convertPass, dualWritePool, type ConvertHooks } from "./convert.ts";
import { closeRunRecords, loadJournalAndUnmarked, migrationDir } from "./journal.ts";
import { MigrationScratch, SCRATCH_DIR, sweepDeadScratch } from "./spill-map.ts";
import { gcHint } from "../store/gc-hint.ts";
import { loggedMigrationRuns } from "./auto-probe.ts";
import { journalScopeFor, knownVaultId, markerWait, readMigrationBackup } from "./backup.ts";
import {
  firstMachineWait,
  MigrationWaitingError,
  mustWait,
  type CutWait,
} from "./migration-records.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { sameVaultPath } from "../state/layout.ts";
import type { JournalScope } from "./journal-scope.ts";
import { loadIncrementalReads, saveIncrementalReads } from "./incremental-reads.ts";
import { legacyDevices } from "../store/switch-facts.ts";
import { settleEarly, type MissingText } from "./import-batch.ts";
import { LeftFileNotes, legacyFileStamps, recordImportWatermark } from "./transition-watermark.ts";
import type { ImportPlace } from "./place.ts";
import { requireMembers } from "../paths/index.ts";

/** The most passes one transition import takes. */
const TRANSITION_MAX_PASSES = 20;

/** How long a run holding the migration gate waits for an import in progress. */
export const GATED_IMPORT_WAIT_MS = 10 * 60 * 1000;

export interface TransitionImportOptions {
  readonly hooks?: ConvertHooks;
  /** Longest wait for another import on this machine (the shared lock budget by default). */
  readonly waitMs?: number;
  /**
   * The vault whose items these are, when the tree read is not the vault
   * itself (the removal's import from its device-local archive). The
   * journal keys every import by that vault (`journal-scope.ts`).
   */
  readonly identityOf?: string;
  /**
   * Record the legacy-file watermark of the automatic import from the
   * stamps taken before the final pass (`transition-watermark.ts`): the
   * automatic import and the transition that binds a vault do; an import
   * from an archive, or under a rollback, does not.
   */
  readonly recordWatermark?: boolean;
  /**
   * A person reads the result: the older files it names are not named again.
   * Any other import keeps them for the next result a person reads, and for
   * the doctor.
   */
  readonly named?: true;
  /**
   * The caller knows that this machine may import the tree, and asks for no
   * {@link lateImportWait}: a rollback, of the vault its backup names.
   */
  readonly ownTree?: boolean;
  /** For the preference pages it imports. */
  readonly preferenceText: PreferenceBodies;
  /** Entries a per-item map holds in memory before it moves to disk (`MigrationOptions.spillAt`). */
  readonly spillAt?: number;
}

export interface TransitionResult {
  readonly imported: number;
  readonly passes: number;
  /**
   * Whether the last pass imported nothing: false when the pass limit was
   * reached while the legacy tree still changed, so something may be left.
   */
  readonly converged: boolean;
  readonly unparseable: number;
  /** Of `unparseable`, the items of a partition this machine does not hold (retried later). */
  readonly held_back: number;
  /**
   * The files whose page has a later text in the store, or was removed
   * there: imported as an earlier version, which wins over neither. Among
   * them the rules of which the store holds a later state, which stays
   * beside the words of the file. By vault-relative path; absent when there
   * are none.
   */
  readonly older_than_store?: ReadonlyArray<string>;
  /**
   * The files that are open and were imported as private, because the store
   * holds their page as private. By vault-relative path; absent when there
   * are none.
   */
  readonly kept_private?: ReadonlyArray<string>;
  /**
   * The files left for a later import, because the store has a record whose
   * text has not arrived and may be a later one of the same page. By
   * vault-relative path; absent when there are none.
   */
  readonly waiting_for_store?: ReadonlyArray<string>;
  /** The lines of the store those files wait for; with `waiting_for_store` only. */
  readonly missing_texts?: ReadonlyArray<MissingText>;
  /** Devices still writing the legacy layout. */
  readonly legacy_devices: ReadonlyArray<string>;
}

/**
 * What the import of late legacy writes of `vault` waits for, or null: the
 * same two questions a migration asks before it writes, for a switched
 * machine whose tree came or came back after the switch. Which vault is
 * this, and, where this machine did not migrate it itself, is everything
 * the other machines imported of it here. An import without the answers
 * records items a second time.
 */
export function lateImportWait(vault: string, store: StoreHandle): CutWait | null {
  // Only the tree travels between machines: what else a vault holds of the
  // legacy layout is this device's alone, and no other machine imported it.
  if (!Object.keys(legacyFileStamps(vault)).some((rel) => rel.startsWith(`${BRAIN_ROOT_REL}/`))) {
    return null;
  }
  const marker = markerWait(vault, store);
  if (marker !== null && marker.markerKnown !== true) return marker;
  // Its own migration of this vault waited for the first machine already.
  const own = readMigrationBackup(migrationDir(store))?.vault ?? null;
  const id = knownVaultId(vault, store);
  if (own !== null && (sameVaultPath(own.path, vault) || (id !== null && own.vault_id === id))) {
    return null;
  }
  // The log of the tree tells of a migration whose records are still on their way.
  const wait = firstMachineWait(store, loggedMigrationRuns(vault));
  return mustWait(wait) ? wait : null;
}

/**
 * Import late legacy writes into the store of a switched machine. Throws
 * {@link MigrationWaitingError} while {@link lateImportWait} names a wait.
 */
export function importLateLegacyWrites(
  vault: string,
  at: ImportPlace,
  store: StoreHandle,
  agent: string,
  given: string | null,
  options: TransitionImportOptions,
): TransitionResult {
  // Before the lock, and past every catch that counts an item it cannot read.
  requirePreferenceBodies(options?.preferenceText, "the import of late legacy writes");
  requireMembers(at, ["dirs", "pid", "processAlive"], "the import of late legacy writes");
  const dir = migrationDir(store);
  const release = acquireTransitionImportLock(dir, at, options.waitMs);
  try {
    closeRunRecords(dir);
    // `given` is the vault's id as the caller read it, before the removal
    // moved the marker into its archive with the rest of the tree.
    const source = options.identityOf ?? vault;
    if (options.identityOf === undefined && options.ownTree !== true) {
      const wait = lateImportWait(vault, store);
      if (wait !== null) throw new MigrationWaitingError(wait, store.storeId);
    }
    const vaultId = given ?? knownVaultId(source, store);
    const scope = journalScopeFor(source, store.device, dir, vaultId);
    // The journal and the items a pass saw have an entry per legacy item:
    // they move to a temporary file in the migration folder once they grow
    // (`spill-map.ts`), so one late write costs no memory per item.
    const scratch = new MigrationScratch(
      dir,
      at,
      options.spillAt !== undefined ? { spillAt: options.spillAt } : {},
    );
    try {
      return importUnderLock(vault, at, store, agent, vaultId, dir, scope, options, scratch);
    } finally {
      scratch.close();
    }
  } finally {
    release();
  }
}

/** The lock target that serialises transition imports on this machine. */
const TRANSITION_LOCK = "transition-import";

/**
 * Take the transition import lock of the migration folder `dir`, waiting
 * up to `waitMs` (the shared lock budget by default) for a live holder.
 * A holder whose process is gone is taken over at once, and the scratch
 * files of processes that are gone are removed first: a killed import's
 * file can be hundreds of megabytes.
 */
export function acquireTransitionImportLock(
  dir: string,
  at: ImportPlace,
  waitMs?: number,
): () => void {
  const lockTarget = join(dir, TRANSITION_LOCK);
  mkdirSync(dirname(lockTarget), { recursive: true });
  const release = acquireProcessLock(lockTarget, {
    budgetMs: waitMs ?? resolveLockWaitBudgetMs(at.dirs.env),
    label: "transition import lock",
    remedy: "another import of late legacy writes is running on this machine; retry once it ends",
  });
  sweepDeadScratch(join(dir, SCRATCH_DIR), at);
  return release;
}

function importUnderLock(
  vault: string,
  at: ImportPlace,
  store: StoreHandle,
  agent: string,
  vaultId: string | null,
  dir: string,
  scope: JournalScope,
  options: TransitionImportOptions,
  scratch: MigrationScratch,
): TransitionResult {
  const hooks = options.hooks;
  // One pass over the store, shard by shard, for the journal and the
  // dual-written copies: the import never holds the store's records.
  const { journal, unmarked } = loadJournalAndUnmarked(dir, store, scope, scratch);
  // What earlier imports of this vault read (`incremental-reads.ts`): an
  // import from the removal's archive reads everything.
  const incremental =
    options.identityOf === undefined ? loadIncrementalReads(dir, vault) : undefined;
  const ctx = {
    vault,
    store,
    vaultId,
    agent,
    dir,
    journal,
    scope,
    pool: dualWritePool(store, journal, scope, unmarked),
    preferenceText: options.preferenceText,
    scratch,
    left: new LeftFileNotes(dir, options.identityOf ?? vault, vault),
    ...(hooks !== undefined ? { hooks } : {}),
    ...(incremental !== undefined ? { incremental } : {}),
  };
  let imported = 0;
  let passes = 0;
  let unparseable = 0;
  let heldBack = 0;
  let waits: ReadonlyArray<string> = [];
  let missing: ReadonlyArray<MissingText> = [];
  let converged = false;
  // Every pass's devices: a shard renamed or removed between passes, or a
  // stop at the cap, must not drop a device from the removal gate.
  const seen = new Set<string>();
  // The stamps taken before the latest pass: what that pass read, at the
  // latest, so the watermark never claims content no pass imported.
  let stamps: Record<string, string> = {};
  for (passes = 1; passes <= TRANSITION_MAX_PASSES; passes++) {
    if (options.recordWatermark === true) stamps = legacyFileStamps(vault);
    // Each pass reads the whole legacy tree: its garbage goes before the next.
    gcHint();
    const pass = convertPass(ctx);
    imported += pass.imported;
    unparseable = pass.problems.length;
    heldBack = pass.heldBack;
    waits = pass.waits;
    missing = pass.missing;
    for (const device of pass.devices) seen.add(device);
    if (pass.imported === 0) {
      converged = true;
      break;
    }
  }
  // Only a converged import says what it read is in the store.
  if (incremental !== undefined && converged) saveIncrementalReads(dir, vault, incremental);
  const legacy = legacyDevices(store, [...seen]);
  const early = settleEarly(store, ctx.left);
  if (options.recordWatermark === true) {
    recordImportWatermark(store, vault, {
      stamps,
      devices: legacy,
      converged,
      heldBack,
      waits: [...waits, ...early],
    });
  }
  ctx.left.setWaiting(waits);
  const left = ctx.left.report();
  if (options.named === true) ctx.left.named();
  return {
    imported,
    passes: Math.min(passes, TRANSITION_MAX_PASSES),
    converged,
    unparseable,
    held_back: heldBack,
    ...left,
    ...(waits.length > 0 ? { waiting_for_store: waits.toSorted(), missing_texts: missing } : {}),
    legacy_devices: legacy,
  };
}
