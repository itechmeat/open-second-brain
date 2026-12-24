/**
 * The backups a migration takes before it imports anything (design D11
 * step 3), in the migration's device-local folder, never synced:
 *
 *  - a snapshot of `Brain/` through the existing snapshot path (the gate
 *    that keeps retention, `snapshot-gate.ts`), with a copy of the archive
 *    kept here so retention can never prune the migration's recovery point;
 *  - an explicit copy of every surface the map sends to `backup` (secrets,
 *    keys, attestations, checkpoints, lockfiles, settings), which the
 *    snapshot path excludes or does not reach, with a manifest of hashes.
 *
 * Each backup is verified by a test restore: the copy is restored into a
 * scratch folder and every file is compared, by hash, with the manifest
 * and with the original. Any failure throws {@link MigrationBackupError}
 * before the migration moves anything.
 *
 * {@link archiveUnparseable} keeps every item the migration could not read
 * (path, line, reason and the raw bytes) in the same folder, so nothing
 * the store does not take is lost.
 */

import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  type Stats,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { atomicCopyFileSync, atomicWriteFileSync } from "../fs-atomic.ts";
import { compareFiles } from "../fs/index.ts";
import { sha256HexOfFile } from "../integrity/index.ts";
import { linkBelow, pathIsInside, realpathInsideVault } from "../path-safety.ts";

import { MissingOperationError } from "../paths/index.ts";
import { requireOwnerCopies, type OwnerCopies } from "./destinations.ts";
import { WRITE_LANE } from "../store/freeze-gate.ts";
import { asMigrationGateHolder } from "../migration-gate.ts";
import { sleepSync } from "../fs-atomic.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { secretFolderOf } from "../brain/path-constants.ts";
import { takeSnapshot } from "../snapshots/snapshot-gate.ts";
import { BRAIN_SNAPSHOT_REASON } from "../brain/types.ts";
import { readVaultIdentity, vaultIdFromSeed } from "../brain/vault-identity.ts";
import { legacyLogSeed } from "../brain/log-jsonl.ts";
import type { CatalogueEntry } from "./catalogue.ts";
import { journalScope, sameVault, type JournalScope } from "./journal-scope.ts";
import { DESTINATION_KIND } from "./destinations.ts";
import { MIGRATION_SYNC_COPIES_DIR, MIGRATION_SYNC_COPIES_LIST } from "./device-state-layout.ts";
import {
  MIGRATION_BACKUP_DIR as BACKUP_DIR,
  MIGRATION_BACKUP_FILES_DIR as FILES_DIR,
} from "../state/layout.ts";
import { migrationDir, rawLines, RUN_RECORD_MODE, UNPARSEABLE_FILE } from "./journal.ts";
import { legacyTreeRemovedRecords, type CutWait } from "./migration-records.ts";
import { migratedVaultIds, sharedSettings, storeLiesIn } from "../store/switch-facts.ts";
import { migratedMark } from "../store/lane-records.ts";
import { forEachPartitionRecord } from "../store/state-digest.ts";
import { stateDirsOf } from "../store/store-paths.ts";
import { partitionDir, type StoreRecord } from "../store-engine/index.ts";
import { sameVaultPath } from "../state/layout.ts";
import type { StoreHandle } from "../store/store-open.ts";
import type { SyncCopyKept } from "./sync-leftovers.ts";

/** A backup that could not be taken or did not verify. */
export class MigrationBackupError extends Error {
  override readonly name = "MigrationBackupError";
}

export interface BackupManifestRow {
  /** Vault-relative, `/`-separated. */
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

/**
 * The vault a backup was taken of: its identity marker's id (null when it
 * had none) and its real path. A rollback restores a backup only into the
 * same vault ({@link backupVaultMismatch}).
 */
export interface BackupVault {
  readonly vault_id: string | null;
  readonly path: string;
}

export interface MigrationBackup {
  readonly dir: string;
  /** The snapshot run id, or null when the vault holds no `Brain/` tree. */
  readonly snapshot: string | null;
  /** The hash of the kept copy of the snapshot's archive; absent in a manifest of 2.6.4 or earlier. */
  readonly snapshot_sha256?: string;
  readonly files: ReadonlyArray<BackupManifestRow>;
  /** The vault the backup is of; null in a manifest that does not say. */
  readonly vault: BackupVault | null;
}

const SNAPSHOT_DIR = "snapshot";
const VERIFY_DIR = ".verify";
const MANIFEST_FILE = "manifest.json";
const SNAPSHOT_ATTEMPTS = 3;

/** Pause before a retry, growing with each attempt, so a sync client can finish its write. */
const RETRY_PAUSE_MS = 250;

function pauseBeforeRetry(attempt: number): void {
  if (attempt > 0) sleepSync(RETRY_PAUSE_MS * attempt);
}

function realPathOf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * The ids of the vaults the migrations into `store` were of, each with the
 * devices that name it: what a cohort or a completion says, and only where
 * the settings say nothing (they have not arrived), what the marks of the
 * imported records say. `fromMarks` tells the two apart.
 */
export function storeVaultIds(
  store: StoreHandle,
  settings: ReadonlyArray<StoreRecord> = sharedSettings(store),
): { readonly ids: ReadonlyMap<string, ReadonlySet<string>>; readonly fromMarks: boolean } {
  const ids = new Map<string, Set<string>>();
  const add = (id: string, device: string): void => {
    const devices = ids.get(id) ?? new Set<string>();
    ids.set(id, devices.add(device));
  };
  for (const r of settings) for (const id of migratedVaultIds([r])) add(id, r.device);
  if (ids.size > 0) return { ids, fromMarks: false };
  for (const partition of store.partitions) {
    forEachPartitionRecord(
      partitionDir(store.root, partition),
      { dirs: stateDirsOf(store), onUnreadable: () => {} },
      {
        record: (_shard, record) => {
          const id = migratedMark(record)?.vault?.vault_id;
          if (typeof id === "string") add(id, record.device);
        },
      },
    );
  }
  return { ids, fromMarks: ids.size > 0 };
}

/**
 * The id of `vault`, by the one rule every import, record and check of the
 * migration and `o2b brain init` ask: its identity marker; without one, the
 * id this machine's migration backup recorded of the vault at this path;
 * without that, the one id a store lying in the vault names
 * ({@link storeVaultIds}), wherever the vault lay before; or the id the
 * vault's own legacy log leads to (`log-jsonl.ts`), when the store names it.
 * Null when none of them knows, and when two ids leave it open. The marker
 * leaves with the legacy tree, and a tree that comes back without it is
 * still the same vault.
 */
export function knownVaultId(vault: string, store: StoreHandle): string | null {
  const marked = readVaultIdentity(vault)?.vault_id;
  if (marked !== undefined) return marked;
  const own = readMigrationBackup(migrationDir(store))?.vault ?? null;
  if (own !== null && own.vault_id !== null && sameVaultPath(own.path, vault)) return own.vault_id;
  const { ids } = storeVaultIds(store);
  if (ids.size === 0) return null;
  const [only] = ids.keys();
  if (ids.size === 1 && storeLiesIn(store, vault)) return only!;
  const seed = legacyLogSeed(vault);
  const seeded = seed === null ? null : vaultIdFromSeed(seed);
  return seeded !== null && seeded !== migratedElsewhere(own, vault) && ids.has(seeded)
    ? seeded
    : null;
}

/**
 * The id of the vault `own` names, when this machine migrated it and still
 * has it at another path than `vault`: then `vault` is another one, however
 * alike the two are.
 */
export function migratedElsewhere(own: BackupVault | null, vault: string): string | null {
  return own !== null && !sameVaultPath(own.path, vault) && existsSync(own.path)
    ? own.vault_id
    : null;
}

/**
 * The wait for the identity marker of `vault`, or null when it has one, when
 * this machine recorded its id, or when no migration on record names a
 * vault that could be this one. Without the marker nothing tells a later
 * machine which imported items are this vault's, and a second marker would
 * import the whole tree again (`journal-scope.ts`).
 *
 * `markerKnown` says that {@link knownVaultId} tells the id all the same,
 * `markerLeft` that every vault named has lost its tree and the marker with
 * it.
 */
export function markerWait(vault: string, store: StoreHandle): CutWait | null {
  if (readVaultIdentity(vault) !== null) return null;
  const own = readMigrationBackup(migrationDir(store))?.vault ?? null;
  if (own !== null && own.vault_id !== null && sameVaultPath(own.path, vault)) return null;
  const elsewhere = migratedElsewhere(own, vault);
  const named = storeVaultIds(store);
  const ids = [...named.ids.keys()].filter((id) => id !== elsewhere);
  if (ids.length === 0) return null;
  const devices = new Set(ids.flatMap((id) => [...named.ids.get(id)!]));
  const removed = new Set(legacyTreeRemovedRecords(store).map((r) => r.body["vault_id"]));
  return {
    missing: [],
    skipped: [],
    firstMachines: [...devices].toSorted(),
    marker: true,
    ...(named.fromMarks ? { fromMarks: true } : {}),
    ...(ids.every((id) => removed.has(id)) ? { markerLeft: true } : {}),
    ...(knownVaultId(vault, store) !== null ? { markerKnown: true } : {}),
  };
}

/** The identity of `vault` as a backup records it. */
export function backupVaultOf(vault: string): BackupVault {
  return { vault_id: readVaultIdentity(vault)?.vault_id ?? null, path: realPathOf(vault) };
}

/**
 * The journal scope of a run that imports `vault` on `device`, with the
 * migration folder `dir`, whose backup names the vault this machine
 * migrated first (`journal-scope.ts`). `vaultId`, when given, is the
 * vault's marker id as the caller read it.
 */
export function journalScopeFor(
  vault: string,
  device: string,
  dir: string,
  vaultId?: string | null,
): JournalScope {
  const here = backupVaultOf(vault);
  return journalScope(
    vaultId === undefined ? here : { ...here, vault_id: vaultId },
    readMigrationBackup(dir)?.vault ?? null,
    device,
  );
}

/**
 * Why `backup` is not a backup of `vault`, or null when it is. The
 * identity marker decides when both sides carry one (a vault moved to
 * another path is the same vault); otherwise the real paths do. A
 * manifest that names no vault is refused: what it would restore cannot
 * be told apart from another vault's tree.
 */
export function backupVaultMismatch(backup: MigrationBackup, vault: string): string | null {
  const own = backup.vault;
  if (own === null) return "the backup does not name the vault it was taken of";
  return sameVault(own, backupVaultOf(vault))
    ? null
    : "the backup on this machine was taken of another vault";
}

/** Every regular file at or below `path`; links and special files are skipped. */
function filesBelow(path: string): string[] {
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return [];
  }
  if (stat.isFile()) return [path];
  if (!stat.isDirectory()) return [];
  return readdirSync(path)
    .toSorted()
    .flatMap((name) => filesBelow(join(path, name)));
}

function rel(vault: string, path: string): string {
  return relative(vault, path).split(sep).join("/");
}

function copyInto(source: string, target: string): void {
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
}

/** The files of every surface the map sends to `backup`. */
function backupFiles(catalogue: ReadonlyArray<CatalogueEntry>): string[] {
  const out = new Set<string>();
  for (const entry of catalogue) {
    if (entry.mapping.destination.to !== DESTINATION_KIND.backup) continue;
    for (const locator of entry.locators) {
      if (locator.shape !== "tree") continue;
      for (const file of filesBelow(locator.path)) out.add(file);
    }
  }
  return [...out].toSorted();
}

function verifyRestore(
  root: string,
  rows: ReadonlyArray<BackupManifestRow>,
  owner: OwnerCopies,
): void {
  const scratch = join(root, VERIFY_DIR);
  rmSync(scratch, { recursive: true, force: true });
  try {
    for (const row of rows) {
      const parts = row.path.split("/");
      const restored = join(scratch, ...parts);
      owner.copyOwnerOnly(join(root, FILES_DIR, ...parts), restored, root, owner.protectToOwner);
      // Against the manifest only: the copy was checked against the source
      // when it was taken, and a synced source may have changed since.
      if (sha256HexOfFile(restored) !== row.sha256) {
        throw new MigrationBackupError(`the backup of ${row.path} did not restore intact`);
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

function asBackupError(error: unknown): MigrationBackupError {
  if (error instanceof MissingOperationError) throw error;
  if (error instanceof MigrationBackupError) return error;
  return new MigrationBackupError(
    `the migration backup failed: ${error instanceof Error ? error.message : String(error)}`,
  );
}

/**
 * Snapshot `Brain/` and keep a verified copy of the archive in
 * `migrationDir`. Taken after the legacy writers are frozen, as the holder
 * of the migration gate (`asMigrationGateHolder`: the snapshot and its log
 * line are the run's own writes, every other writer stays refused), on the
 * audit lane a freeze lets through, so the archive is of a tree at rest.
 * Returns the snapshot run id, or null when the vault holds no `Brain/`.
 */
export function takeMigrationSnapshot(
  vault: string,
  configPath: string,
  migrationDir: string,
  owner: OwnerCopies,
): string | null {
  requireOwnerCopies(owner);
  if (filesBelow(join(vault, BRAIN_ROOT_REL)).length === 0) return null;
  let failure: unknown = null;
  // The Brain log and other machines' synced files stay writable under the
  // gate, so an archive can meet a file being written; a few attempts ride
  // that out.
  for (let attempt = 0; attempt < SNAPSHOT_ATTEMPTS; attempt++) {
    pauseBeforeRetry(attempt);
    try {
      const taken = asMigrationGateHolder(vault, () =>
        takeSnapshot(vault, BRAIN_SNAPSHOT_REASON.storeMigration, {
          lane: WRITE_LANE.audit,
          configPath,
        }),
      );
      const root = join(migrationDir, BACKUP_DIR);
      const copy = join(root, SNAPSHOT_DIR, basename(taken.path));
      owner.ensureOwnerOnlyRoot(root, owner.protectToOwner);
      owner.copyOwnerOnly(taken.path, copy, root, owner.protectToOwner);
      if (sha256HexOfFile(copy) !== sha256HexOfFile(taken.path)) {
        throw new MigrationBackupError(`the copy of snapshot ${taken.runId} does not match it`);
      }
      return taken.runId;
    } catch (error) {
      if (error instanceof MissingOperationError) throw error;
      failure = error;
    }
  }
  throw asBackupError(failure);
}

/**
 * Copy one backup file and describe the copy: the source is hashed right
 * before the copy and the copy right after, and a mismatch (another
 * machine's synced file changing under the copy) is retried a few times,
 * as the snapshot is. The manifest row describes the bytes actually kept.
 */
function copyVerified(
  file: string,
  target: string,
  root: string,
  path: string,
  owner: OwnerCopies,
): BackupManifestRow {
  for (let attempt = 0; attempt < SNAPSHOT_ATTEMPTS; attempt++) {
    pauseBeforeRetry(attempt);
    const before = sha256HexOfFile(file);
    owner.copyOwnerOnly(file, target, root, owner.protectToOwner);
    const copied = sha256HexOfFile(target);
    if (copied === before) return { path, sha256: copied, bytes: lstatSync(target).size };
  }
  throw new MigrationBackupError(`${path} kept changing while it was backed up`);
}

/** In-process hooks of the backup step, so a test can corrupt a copy between writes. */
export interface MigrationBackupHooks {
  /** After the manifest is written, before the test restore reads the copies. */
  readonly afterManifest?: () => void;
}

/**
 * Copy and verify every backup-class surface of `vault` into
 * `migrationDir`. Throws {@link MigrationBackupError} on any failure;
 * nothing is imported then.
 */
export function takeMigrationBackups(
  vault: string,
  catalogue: ReadonlyArray<CatalogueEntry>,
  migrationDir: string,
  snapshot: string | null,
  owner: OwnerCopies,
  hooks: MigrationBackupHooks = {},
): MigrationBackup {
  requireOwnerCopies(owner);
  const root = join(migrationDir, BACKUP_DIR);
  try {
    // Secrets and signing keys: owner-only whatever mode the source had.
    owner.ensureOwnerOnlyRoot(root, owner.protectToOwner);
    mkdirSync(join(root, FILES_DIR), { recursive: true, mode: 0o700 });
    const rows: BackupManifestRow[] = [];
    for (const file of backupFiles(catalogue)) {
      const path = rel(vault, file);
      rows.push(copyVerified(file, join(root, FILES_DIR, ...path.split("/")), root, path, owner));
    }
    const of = backupVaultOf(vault);
    const archive = snapshotCopyIn({ dir: root, snapshot });
    const taken = {
      snapshot,
      ...(archive === null ? {} : { snapshot_sha256: sha256HexOfFile(archive) }),
      files: rows,
      vault: of,
    };
    // Flushed and renamed: the run state that says "backed up" is, too, and
    // must never outlive the manifest it speaks of.
    atomicWriteFileSync(join(root, MANIFEST_FILE), `${JSON.stringify(taken, null, 2)}\n`);
    hooks.afterManifest?.();
    verifyRestore(root, rows, owner);
    dropEarlierSnapshotCopies(root, snapshot);
    return { dir: root, ...taken };
  } catch (error) {
    throw asBackupError(error);
  }
}

/**
 * Remove the copies of earlier runs' snapshots from the backup folder,
 * once the manifest names `snapshot`: a run that failed after its backups
 * is not resumed, so each retry takes a backup of its own, and without
 * this every retry would leave one more full copy of `Brain/` in the
 * device-local state. The snapshots in the vault's `Brain/.snapshots/`
 * keep their own retention. Best effort: a copy that cannot be removed now
 * is removed by the next backup.
 */
function dropEarlierSnapshotCopies(root: string, snapshot: string | null): void {
  const dir = join(root, SNAPSHOT_DIR);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (snapshot !== null && name.startsWith(snapshot)) continue;
    try {
      rmSync(join(dir, name), { recursive: true, force: true });
    } catch {
      // the next backup tries again
    }
  }
}

/** One item the migration could not read. */
export interface UnparseableItem {
  readonly surface: string;
  /** Absolute path. */
  readonly path: string;
  readonly line: number | null;
  readonly reason: string;
}

/**
 * Keep every unparseable item in the backup folder with its path, line,
 * reason and raw bytes (base64), replacing the previous archive.
 */
export function archiveUnparseable(
  vault: string,
  migrationDir: string,
  items: ReadonlyArray<UnparseableItem>,
): string {
  const path = join(migrationDir, BACKUP_DIR, UNPARSEABLE_FILE);
  mkdirSync(dirname(path), { recursive: true });
  // Each file is read once, and a line is cut from its raw bytes, so the
  // archive keeps a torn or non-UTF-8 line exactly as it was.
  const files = new Map<string, { whole: Buffer; lines: Buffer[] } | null>();
  const fileOf = (file: string) => {
    if (!files.has(file)) {
      try {
        const whole = readFileSync(file);
        files.set(file, { whole, lines: rawLines(whole) });
      } catch {
        files.set(file, null); // gone since the scan: the reason still says what was there
      }
    }
    return files.get(file)!;
  };
  const rows = items.map((item) => {
    const file = fileOf(item.path);
    let bytes: Buffer = Buffer.alloc(0);
    if (file !== null) {
      bytes = item.line === null ? file.whole : (file.lines[item.line - 1] ?? bytes);
    }
    return JSON.stringify({
      surface: item.surface,
      path: rel(vault, item.path),
      line: item.line,
      reason: item.reason,
      bytes_base64: bytes.toString("base64"),
    });
  });
  atomicWriteFileSync(path, rows.length === 0 ? "" : `${rows.join("\n")}\n`, {
    mode: RUN_RECORD_MODE,
  });
  return path;
}

/** Whether a parsed manifest holds what every release writes; `vault` may be missing. */
function isManifest(parsed: unknown): parsed is {
  readonly snapshot: string | null;
  readonly snapshot_sha256?: unknown;
  readonly files: BackupManifestRow[];
  readonly vault?: { readonly vault_id?: unknown; readonly path?: unknown } | null;
} {
  const { snapshot, files } = (parsed ?? {}) as { snapshot?: unknown; files?: unknown };
  return (
    (snapshot === null || typeof snapshot === "string") &&
    Array.isArray(files) &&
    files.every(
      (row: Partial<BackupManifestRow> | null) =>
        typeof row?.path === "string" && typeof row.sha256 === "string",
    )
  );
}

/**
 * Whether `backup` can still be rolled back to: it names `vault`, and the
 * copy of its snapshot and every file it lists are there and intact. A
 * manifest that holds no hash of the snapshot cannot show that, so it is not.
 */
export function backupUsable(backup: MigrationBackup, vault: string): boolean {
  const archive = snapshotCopyIn(backup);
  if (backupVaultMismatch(backup, vault) !== null || archive === null) return false;
  try {
    if (sha256HexOfFile(archive) !== backup.snapshot_sha256) return false;
    return backup.files.every(
      (row) => sha256HexOfFile(join(backup.dir, FILES_DIR, ...row.path.split("/"))) === row.sha256,
    );
  } catch {
    return false;
  }
}

/**
 * What a migration's backup holds, as its manifest says; null without a
 * backup, or with a manifest that is none.
 */
export function readMigrationBackup(migrationDir: string): MigrationBackup | null {
  const root = join(migrationDir, BACKUP_DIR);
  try {
    const parsed = JSON.parse(readFileSync(join(root, MANIFEST_FILE), "utf8")) as unknown;
    if (!isManifest(parsed)) return null;
    const of = parsed.vault;
    return {
      dir: root,
      snapshot: parsed.snapshot,
      ...(typeof parsed.snapshot_sha256 === "string"
        ? { snapshot_sha256: parsed.snapshot_sha256 }
        : {}),
      files: parsed.files,
      vault:
        of !== null && of !== undefined && typeof of.path === "string"
          ? { vault_id: typeof of.vault_id === "string" ? of.vault_id : null, path: of.path }
          : null,
    };
  } catch {
    return null;
  }
}

/** The copy of the migration snapshot's archive kept in the backup, or null. */
export function snapshotCopyIn(backup: Pick<MigrationBackup, "dir" | "snapshot">): string | null {
  if (backup.snapshot === null) return null;
  const dir = join(backup.dir, SNAPSHOT_DIR);
  try {
    const name = readdirSync(dir).find((n) => n.startsWith(backup.snapshot!));
    return name === undefined ? null : join(dir, name);
  } catch {
    return null;
  }
}

/**
 * Refuse a place in the vault that leads out of it, by a link in the tree
 * or a manifest that names it: secrets and signing keys go there. `done` says
 * in the refusal what was put back until then.
 */
export function refuseLinkedPlaces(
  vault: string,
  places: ReadonlyArray<string>,
  done = "no backed-up file was put back",
): void {
  for (const place of places) {
    const target = join(vault, ...place.split("/"));
    if (!pathIsInside(target, vault)) {
      throw new MigrationBackupError(
        `the backup manifest names ${place}, a path outside the vault, which no migration ` +
          `writes, so ${done}; put the manifest back as the migration wrote it, then roll back again`,
      );
    }
    if (linkBelow(target, vault) || !realpathInsideVault(target, vault)) {
      throw new MigrationBackupError(
        `the vault place of ${place} leads out of the vault by a link, so ${done}; ` +
          "replace the link with a plain folder or file, then roll back again",
      );
    }
  }
}

/**
 * Put every backed-up file back at its vault path, verified by hash before
 * it replaces anything; a linked place refuses before the first file, one that
 * became a link since before its own file, and a stop leaves each file whole, as the restored tree holds it. The secret
 * folders are restricted to their owner before a secret lands; any other
 * file keeps the mode it has, since the backup is readable by its owner only.
 * `beforeReplace` is called with each file that differs from its backup.
 */
export function restoreMigrationBackups(
  vault: string,
  backup: MigrationBackup,
  owner: OwnerCopies,
  beforeReplace?: (path: string) => void,
): number {
  requireOwnerCopies(owner);
  refuseLinkedPlaces(
    vault,
    backup.files.map((row) => row.path),
  );
  const secrets = new Set(backup.files.map((row) => secretFolderOf(row.path)));
  for (const folder of secrets) {
    if (folder !== null)
      owner.ensureOwnerOnlyRoot(join(vault, ...folder.split("/")), owner.protectToOwner);
  }
  for (const row of backup.files) {
    const parts = row.path.split("/");
    const target = join(vault, ...parts);
    const source = join(backup.dir, FILES_DIR, ...parts);
    if (sha256HexOfFile(source) !== row.sha256) {
      throw new MigrationBackupError(`the backup of ${row.path} does not match its manifest`);
    }
    const secret = secretFolderOf(row.path) !== null;
    const present = lstatSync(target, { throwIfNoEntry: false })?.isFile() === true;
    if (present && beforeReplace !== undefined && sha256HexOfFile(target) !== row.sha256) {
      beforeReplace(target);
    }
    // Again: hashing and copying aside may have taken minutes since the first look.
    refuseLinkedPlaces(vault, [row.path], "it was not put back");
    // The file may have come or gone in that time too: its mode is that of now.
    const now = lstatSync(target, { throwIfNoEntry: false });
    if (secret) mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    atomicCopyFileSync(source, target, {
      mode: now?.isFile() === true && !secret ? now.mode & 0o777 : 0o600,
      exactMode: true,
    });
  }
  return backup.files.length;
}

/** The kept sync conflict copies of a migration, as its backup lists them. */
export interface SyncCopiesArchive {
  /** The folder the copies are kept in, by their vault-relative paths. */
  readonly dir: string;
  readonly copies: ReadonlyArray<SyncCopyKept & { readonly sha256: string }>;
}

/**
 * Keep every sync conflict copy the migration did not import in the
 * backup folder (`backup/sync-conflict-copies/<vault-relative path>`),
 * each copy verified against its source, and list them with their
 * originals and why they were kept (`backup/sync-conflict-copies.json`),
 * replacing an earlier list. A copy gone since the pass read it is left
 * out. Returns the archive, or null when nothing was kept or every copy
 * was gone.
 */
export function archiveSyncCopies(
  vault: string,
  migrationDir: string,
  kept: ReadonlyArray<SyncCopyKept>,
): SyncCopiesArchive | null {
  const root = join(migrationDir, BACKUP_DIR);
  const dir = join(root, MIGRATION_SYNC_COPIES_DIR);
  const list = join(root, MIGRATION_SYNC_COPIES_LIST);
  if (kept.length === 0) {
    rmSync(list, { force: true });
    return null;
  }
  const copies: Array<SyncCopyKept & { readonly sha256: string }> = [];
  for (const copy of kept) {
    const source = join(vault, ...copy.path.split("/"));
    const target = join(dir, ...copy.path.split("/"));
    try {
      copyInto(source, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw new MigrationBackupError(
        `the sync conflict copy ${copy.path} could not be kept: ${String(error)}`,
      );
    }
    const sha256 = sha256HexOfFile(target);
    let sourceSum: string;
    try {
      sourceSum = sha256HexOfFile(source);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      // Sync removed it after the copy: left out, and its copy with it.
      rmSync(target, { force: true });
      continue;
    }
    if (sha256 !== sourceSum) {
      throw new MigrationBackupError(`the kept sync conflict copy ${copy.path} does not match it`);
    }
    copies.push({ ...copy, sha256 });
  }
  if (copies.length === 0) {
    // Every copy was gone before it could be kept: no list, no archive.
    rmSync(list, { force: true });
    return null;
  }
  mkdirSync(root, { recursive: true });
  atomicWriteFileSync(list, `${JSON.stringify({ dir, copies }, null, 2)}\n`);
  return { dir, copies };
}

/** Where a migration lists the sync conflict copies it kept. */
export function syncCopiesListPath(migrationDir: string): string {
  return join(migrationDir, BACKUP_DIR, MIGRATION_SYNC_COPIES_LIST);
}

/** The kept sync conflict copies a migration listed, or null when none. */
export function readSyncCopiesArchive(migrationDir: string): SyncCopiesArchive | null {
  try {
    const parsed = JSON.parse(
      readFileSync(syncCopiesListPath(migrationDir), "utf8"),
    ) as SyncCopiesArchive;
    if (typeof parsed.dir !== "string" || !Array.isArray(parsed.copies)) return null;
    return parsed.copies.length === 0 ? null : parsed;
  } catch {
    return null;
  }
}

/** Make the folder of copies `dir`, open to its owner alone as every copy on this machine. */
export function prepareCopiesFolder(dir: string, owner: OwnerCopies): void {
  owner.ensureOwnerOnlyRoot(dir, owner.protectToOwner);
}

/**
 * Every entry of the tree at `root`, itself first, a folder before what it
 * holds. An entry gone since its folder was listed (a sync client) is named
 * and holds nothing.
 */
export function* entriesOf(root: string, rel = ""): IterableIterator<string> {
  yield rel;
  const path = join(root, rel);
  let names: string[];
  try {
    if (!lstatSync(path).isDirectory()) return;
    names = readdirSync(path).toSorted();
  } catch (error) {
    if (rel !== "" && isGone(error, path)) return;
    throw error;
  }
  for (const name of names) yield* entriesOf(root, join(rel, name));
}

/** Whether `error` was met because nothing stands at `path` any more. */
export function isGone(error: unknown, path: string): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT" && entryAt(path) === undefined;
}

/** What stands at `path`, or undefined: nothing, or a file where a folder of the path would be. */
export function entryAt(path: string): Stats | undefined {
  try {
    return lstatSync(path, { throwIfNoEntry: false });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOTDIR") return undefined;
    throw error;
  }
}

/** Whether `a` and `b` hold the same: two folders, two equal links or files of equal bytes. */
export function sameEntry(a: string, b: string): boolean {
  const [one, two] = [lstatSync(a), entryAt(b)];
  if (two === undefined) return false;
  if (one.isDirectory()) return two.isDirectory();
  if (one.isSymbolicLink()) return two.isSymbolicLink() && readlinkSync(a) === readlinkSync(b);
  if (!one.isFile() || !two.isFile() || one.size !== two.size) return false;
  return compareFiles(a, b) === "same";
}

/** Whether every entry of the tree at `a` is in the tree at `b` as it is in `a`. */
export function treeWithin(a: string, b: string): boolean {
  for (const rel of entriesOf(a)) if (!sameEntry(join(a, rel), join(b, rel))) return false;
  return true;
}

/**
 * The files of the tree at `root` that are their namesake in `whole` cut
 * short, or of its length with a tail never written: what a copy into the
 * live tree leaves when it stops in the middle of a file. A file `skip`
 * names is not read.
 */
export function filesCutShort(
  root: string,
  whole: string,
  skip: (rel: string) => boolean = () => false,
): string[] {
  const cut: string[] = [];
  for (const rel of entriesOf(root)) {
    const [found, full] = [join(root, rel), join(whole, rel)];
    const [one, two] = [entryAt(found), entryAt(full)];
    if (one?.isFile() !== true || two?.isFile() !== true) continue;
    if (one.size > two.size || skip(rel)) continue;
    try {
      if (compareFiles(found, full) === "cut") cut.push(rel);
    } catch (error) {
      if (!isGone(error, found)) throw error;
    }
  }
  return cut;
}
