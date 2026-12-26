/**
 * Where this machine's state lives (design D14 items 6, 9 and 13, task
 * 2.10): the one decision every module that keeps machine state asks,
 * switched or not.
 *
 * Machine state is everything this tool keeps for one machine rather than
 * for the brain: the `<vault>/.open-second-brain/` tree (secrets, keys,
 * checkpoints, lockfiles, leases, hook state, ingest manifests), the
 * internal state under `Brain/` (`.state/`, `.artifacts/`, `.payloads/`,
 * `.snapshots/`, graph JSON, watermarks, search tuning and provider
 * registries) and the freeze marker. Each module names its location as a
 * vault-relative path, the same path it used before the store, and this
 * module maps it:
 *
 *  - **Unswitched** (a legacy machine): `<vault>/<path>`, exactly today's
 *    location.
 *  - **Switched** (the machine holds its own `device-switched` record,
 *    `store/store-only.ts`) or **no vault**: `<local>/<path>`, where
 *    `<local>` is `<device state>/migration/local`, the folder the
 *    migration copies every device-local surface into at switch time
 *    (`store-migration/local-state.ts`). `<device state>` is the directory
 *    `o2b store path` reports: the store's own state directory, or the
 *    directory of all stores while no store exists yet.
 *  - **A vault with no `Brain/` tree** (store-only by the same predicate
 *    the writers follow, `isStoreOnly`, so nothing is ever written into
 *    it): `<device state>/fresh/<vault key>/<path>`, one folder per vault,
 *    so two such vaults on one machine never share state. The key is a
 *    digest of the resolved vault path.
 *
 * State follows the machine forward and is never orphaned: once the store
 * exists, a fresh vault's files kept in the folder of all stores move into
 * the store's own, and so does the no-vault `<local>` kept there before;
 * once the machine is switched, a fresh vault's files move into `<local>`.
 * Each move (`state-moves.ts`) publishes a file only when its copy is
 * complete, removes each source file once the destination holds it, and
 * leaves anything it could not move for the next process. Two fresh vaults
 * of one machine share the switched folder once it switches; a file both
 * kept with different bytes is never dropped: the first vault's copy stays
 * live and the other is kept aside under `adopt-conflicts/<vault key>/`.
 * What an older release kept in such a vault's own `.open-second-brain/`
 * is copied once into the relocated root; the vault is only read.
 *
 * Backup-class surfaces (secrets, signing keys, checkpoints, lockfiles,
 * dead letters; D14 item 6) are copied by the migration to its verified
 * backup (`backup/files/<path>`) and, at switch time, to `local/`, their
 * live home. As a fallback, the first time a switched machine resolves its
 * state every backed-up file that has no live copy yet is restored there, once:
 * a marker in the migration folder records it, so a file deleted later is
 * not brought back.
 */

import { landingPath, pathPresent } from "../fs/index.ts";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { DERIVED_STORE_DIR } from "../brain/path-constants.ts";

import { assertOutsideCore, ensureInsideVault, pathIsInside } from "../path-safety.ts";
import { switchMarkerStamp } from "../store/store-only.ts";
import { configuredStoreStamp, resolveConfiguredStoreRoot } from "../store/store-paths.ts";
import {
  configuredStoreId,
  deviceStateDir,
  forgetStateLayoutCache,
  FRESH_STATE_DIR,
  freshVaultRel,
  locationOf,
  MIGRATION_BACKUP_DIR,
  MIGRATION_BACKUP_FILES_DIR,
  MIGRATION_LOCAL_DIR,
  MIGRATION_STATE_DIR,
  migrationLocalRoot,
  peekStateLayout,
  stateLayout,
  storeIdentityStands,
  vaultKey,
  type MachineStateLocation,
  type StateLayout,
  type StoreIdentity,
} from "./layout.ts";
import {
  ADOPT_CONFLICTS_DIR,
  adoptFolder,
  filesBelow,
  restoreFile,
  seedFolderOnce,
} from "./state-moves.ts";

/** Marker in the migration folder: the backup-class files were restored into `local/`. */
const BACKUP_RESTORED_MARKER = "local-restored.json";

/** Moves (source and target folder) this process has already settled. */
const ADOPTED = new Set<string>();
const moveKey = (from: string, to: string): string => `${from}\u0000${to}`;

/**
 * Move `from` into `to` once per process (`state-moves.ts` `adoptFolder`):
 * a source that does not exist yet is asked again next time, so a folder
 * another process creates later still moves.
 */
function adoptOnce(from: string, to: string): void {
  const key = moveKey(from, to);
  if (from === to || ADOPTED.has(key) || !existsSync(from)) return;
  if (adoptFolder(from, to)) ADOPTED.add(key);
}

/** Folder (in the device-local state) of the markers of vaults already seeded. */
const SEEDED_MARKER_DIR = join(DERIVED_STORE_DIR, "seeded-from-vault");

/**
 * The machine state an older release kept in a vault that has no `Brain/`
 * tree (`<vault>/.open-second-brain/`: a bootstrap receipt, secrets, token
 * maps) is copied once into the relocated root, so it is still found once
 * the state lives outside the vault. The vault is only read; a marker in
 * the root records the copy, so a file deleted later is not brought back.
 */
function seedFromVaultOnce(vault: string, root: string): void {
  seedFolderOnce(
    join(vault, DERIVED_STORE_DIR),
    join(root, DERIVED_STORE_DIR),
    seedMarker(vault, root),
  );
}

/** The marker of the seed of `vault` into `root`. */
function seedMarker(vault: string, root: string): string {
  return join(root, SEEDED_MARKER_DIR, `${vaultKey(vault)}.json`);
}

/** The folder of the migration's backup-class copies beside the local root `local`. */
function backupFilesOf(local: string): string {
  return join(dirname(local), MIGRATION_BACKUP_DIR, MIGRATION_BACKUP_FILES_DIR);
}

/** Local roots whose backup restore this process has already settled. */
const RESTORED = new Set<string>();

/**
 * Restore the migration's backup-class copies into `local` once (see the
 * module docblock). Never throws: a restore that fails is retried by the
 * next process, and the writer then starts from an empty surface.
 */
function restoreBackupOnce(local: string): void {
  if (RESTORED.has(local)) return;
  const migration = dirname(local);
  const marker = join(migration, BACKUP_RESTORED_MARKER);
  if (existsSync(marker)) {
    RESTORED.add(local);
    return;
  }
  const files = backupFilesOf(local);
  if (!existsSync(files)) {
    RESTORED.add(local);
    return;
  }
  try {
    const restored: string[] = [];
    for (const file of filesBelow(files)) {
      const rel = relative(files, file);
      if (restoreFile(file, local, rel)) restored.push(rel.split(sep).join("/"));
    }
    writeFileSync(marker, `${JSON.stringify({ restored }, null, 2)}\n`);
    RESTORED.add(local);
  } catch {
    // Retried by the next process; see above.
  }
}

/**
 * Where the machine state of `vault` lives on this machine, settled: the
 * folders that held it before are adopted, an older release's state is
 * seeded and the backup-class files are restored (see the module
 * docblock). `vault` is the vault the caller works on, or `null` for
 * none. A reader that must write nothing asks `layout.ts`
 * `peekMachineStateLocation` instead.
 */
export function machineStateLocation(
  vault: string | null,
  configPath?: string,
): MachineStateLocation {
  return settled(stateLayout(vault, configPath));
}

function settled(layout: StateLayout): MachineStateLocation {
  for (const step of settleSteps(layout)) {
    if (step.kind === "adopt") adoptOnce(step.from, step.to);
    else if (step.kind === "seed") seedFromVaultOnce(step.vault, step.root);
    else restoreBackupOnce(step.local);
  }
  return locationOf(layout);
}

/** A location with what it was found under ({@link rememberedStateLocation}). */
interface RememberedLocation {
  readonly location: MachineStateLocation;
  readonly foundUnder: string;
  readonly store: StoreIdentity;
  /** Found because the vault holds no `Brain/`, so that is looked at again. */
  readonly fresh: boolean;
}
const REMEMBERED = new Map<string, RememberedLocation>();

/**
 * {@link machineStateLocation} of `vault` for a check made before every
 * write: a device-local location is kept while the switch marker, the
 * machine config, the configured vault and the store's identity file are
 * what it was found under, which costs three stats (four for a fresh
 * vault) and the lookup of the configured vault. Another process
 * may create a store, put another one in its place, switch the machine or
 * roll it back while this one runs, so nothing is kept before a store
 * exists or for an unswitched machine, nor while a move into the location
 * is still to be made: one that failed is tried again by the next call.
 */
export function rememberedStateLocation(vault: string): MachineStateLocation {
  // Taken before the lookup: a change during it makes the next call look again.
  const foundUnder = `${switchMarkerStamp()}\u0000${configuredStoreStamp()}`;
  const kept = REMEMBERED.get(vault);
  if (
    kept?.foundUnder === foundUnder &&
    storeIdentityStands(kept.store) &&
    !(kept.fresh && existsSync(join(vault, BRAIN_ROOT_REL)))
  ) {
    return kept.location;
  }
  const layout = stateLayout(vault, undefined);
  const location = settled(layout);
  const unsettled = pendingSourcesOf(layout, migrationLocalRoot(null)).sources.length > 0;
  if (layout.kind !== "vault" && layout.identity !== undefined && !unsettled) {
    const { identity: store, kind } = layout;
    REMEMBERED.set(vault, { location, foundUnder, store, fresh: kind === "fresh" });
  } else REMEMBERED.delete(vault);
  return location;
}

/** One move of the settling lookup, in the order it makes them. */
type SettleStep =
  | { readonly kind: "adopt"; readonly from: string; readonly to: string }
  | { readonly kind: "seed"; readonly vault: string; readonly root: string }
  | { readonly kind: "restore"; readonly local: string };

/**
 * The moves that settle `layout`, in order: the one list both the
 * settling lookup ({@link machineStateLocation}) and the read-only
 * {@link pendingStateSources} follow, so what a reader sees as pending
 * is exactly what the settling lookup would move. `allStoresLocal` is the
 * device-local state kept in the folder of all stores, adopted into a
 * store's own state once that store exists.
 */
function settleSteps(
  layout: StateLayout,
  allStoresLocal: string = migrationLocalRoot(null),
): SettleStep[] {
  const steps: SettleStep[] = [];
  if (layout.kind === "fresh") {
    const { root, storeId, vault: bare } = layout;
    if (storeId !== null) {
      steps.push({
        kind: "adopt",
        from: join(deviceStateDir(null), freshVaultRel(bare)),
        to: root,
      });
    }
    steps.push({ kind: "seed", vault: bare, root });
  } else if (layout.kind === "local") {
    const { root, storeId } = layout;
    // State kept in the folder of all stores before this store existed.
    if (storeId !== null) steps.push({ kind: "adopt", from: allStoresLocal, to: root });
    if (layout.vault !== null) {
      const switched = layout.vault;
      // A vault that was fresh before this machine was switched.
      steps.push({
        kind: "adopt",
        from: join(deviceStateDir(null), freshVaultRel(switched)),
        to: root,
      });
      if (storeId !== null) {
        steps.push({
          kind: "adopt",
          from: join(deviceStateDir(storeId), freshVaultRel(switched)),
          to: root,
        });
      }
      // A switched vault with no legacy tree: the migration copied nothing.
      if (!pathPresent(switched, join(switched, BRAIN_ROOT_REL))) {
        steps.push({ kind: "seed", vault: switched, root });
      }
    }
    steps.push({ kind: "restore", local: root });
  }
  return steps;
}

/** A folder the settling lookup would move files from: what is below `from` lands below `to`. */
export interface PendingStateSource {
  readonly from: string;
  readonly to: string;
}

/**
 * Where the machine state of `vault` lives, without settling it, and the
 * folders the settling lookup would still move files from into that
 * location right now: a pending adoption, a seed not yet made, a backup
 * restore not yet done. Nothing is moved, created or recorded. For a
 * check that must see what settling would bring in (a freeze marker
 * still only in a pending copy) from a place where no file may move.
 */
export function pendingStateSources(
  vault: string | null,
  configPath?: string,
): {
  readonly location: MachineStateLocation;
  readonly sources: ReadonlyArray<PendingStateSource>;
} {
  return pendingSourcesOf(peekStateLayout(vault, configPath), migrationLocalRoot(null));
}

/**
 * {@link pendingStateSources} of the device-local state of the store whose
 * device state directory is `storeStateDir`, with no vault and no lookup
 * of the configured store: for a check bound to the store an append
 * writes, whichever store the configuration names. The folder of all
 * stores is the parent of `storeStateDir`.
 */
export function pendingStoreStateSources(
  storeStateDir: string,
  storeId: string,
): {
  readonly location: MachineStateLocation;
  readonly sources: ReadonlyArray<PendingStateSource>;
} {
  const local = (base: string): string => join(base, MIGRATION_STATE_DIR, MIGRATION_LOCAL_DIR);
  return pendingSourcesOf(
    { kind: "local", root: local(storeStateDir), storeId, vault: null },
    local(dirname(storeStateDir)),
  );
}

/** The pending sources of `layout` (see {@link pendingStateSources}). */
function pendingSourcesOf(
  layout: StateLayout,
  allStoresLocal: string,
): {
  readonly location: MachineStateLocation;
  readonly sources: ReadonlyArray<PendingStateSource>;
} {
  const sources: PendingStateSource[] = [];
  for (const step of settleSteps(layout, allStoresLocal)) {
    if (step.kind === "adopt") {
      const settledMove = ADOPTED.has(moveKey(step.from, step.to));
      if (step.from !== step.to && !settledMove && existsSync(step.from)) {
        sources.push({ from: step.from, to: step.to });
      }
    } else if (step.kind === "seed") {
      const from = join(step.vault, DERIVED_STORE_DIR);
      if (!existsSync(seedMarker(step.vault, step.root)) && existsSync(from)) {
        sources.push({ from, to: join(step.root, DERIVED_STORE_DIR) });
      }
    } else if (!RESTORED.has(step.local)) {
      const files = backupFilesOf(step.local);
      if (!existsSync(join(dirname(step.local), BACKUP_RESTORED_MARKER)) && existsSync(files)) {
        sources.push({ from: files, to: step.local });
      }
    }
  }
  return { location: locationOf(layout), sources };
}

/** Whether the machine state of `vault` lives in the device-local state. */
export function isMachineStateRelocated(vault: string | null, configPath?: string): boolean {
  return machineStateLocation(vault, configPath).relocated;
}

/** The directory the vault-relative state paths of `vault` are joined to. */
export function machineStateRoot(vault: string | null, configPath?: string): string {
  return machineStateLocation(vault, configPath).root;
}

/**
 * The location of one piece of machine state, named by its vault-relative
 * path segments. Contained in its root: a segment that climbs out throws
 * `VaultEscapeError`, as the vault builders do, and a place in a version
 * control or key folder throws `CoreFolderError`. It resolves the root
 * against the default machine config; a caller holding another one (a
 * `--config`, a test's config) resolves the root with
 * `machineStateRoot(vault, configPath)` and joins below it with
 * {@link machineStatePathIn}, so the root and the path come from one
 * config.
 */
export function machineStatePath(vault: string | null, ...segments: string[]): string {
  return machineStatePathIn(machineStateRoot(vault), ...segments);
}

/**
 * {@link machineStatePath} below a root already resolved by
 * {@link machineStateRoot}: for a caller that names several paths of one
 * operation, so they all sit under the same root and the location is
 * resolved once.
 */
export function machineStatePathIn(root: string, ...segments: string[]): string {
  const path = ensureInsideVault(join(root, ...segments), root);
  assertOutsideCore(root, path);
  return path;
}

/** The configured store root, or `null` where the configuration of it is refused. */
function storeRootOrNull(): string | null {
  try {
    return resolveConfiguredStoreRoot().root;
  } catch {
    return null;
  }
}

/**
 * The file `name` in the state folder of all stores, for a record of this
 * machine about `vault` that must not travel with it; `null` where that
 * folder lies inside the vault or the configured brain store, by its real
 * path. Without a store root it is judged by the vault alone, so what it
 * says may only be taken back: {@link machineRecordPath} is for the rest.
 */
export function machineRecordToClear(vault: string, name: string): string | null {
  const dir = deviceStateDir(null);
  const store = storeRootOrNull();
  const travelling = (store === null ? [vault] : [vault, store]).map(landingPath);
  return travelling.some((root) => pathIsInside(landingPath(dir), root)) ? null : join(dir, name);
}

/**
 * The same file for a record that counts; `null` too where the store cannot
 * be resolved, since then nothing says where the folder must not lie.
 */
export function machineRecordPath(vault: string, name: string): string | null {
  return storeRootOrNull() === null ? null : machineRecordToClear(vault, name);
}

/** What names the folder `path` in a record of this machine: a digest of its real path. */
export function machineRecordKey(path: string): string {
  const real = landingPath(path);
  return vaultKey(process.platform === "win32" ? real.toLowerCase() : real);
}

/**
 * Whether the files of `<state>/.open-second-brain/<folder>` can only have
 * been written by this machine: the state lies outside the vault, the vault
 * holds no such folder, no state was ever seeded from a vault, and no
 * migration brought any. A seed counts whatever its marker lists: an earlier
 * version could take the folder over after it, and left no mark of that.
 * Nothing is recorded: what cannot be told is `false`. The
 * takeover of one folder is its owner's to mark. Read-only.
 */
export function stateFolderBeganHere(vault: string, folder: string): boolean {
  const layout = peekStateLayout(vault);
  if (layout.kind === "vault" || pathIsInside(landingPath(layout.root), landingPath(vault))) {
    return false;
  }
  if (pathPresent(vault, join(vault, DERIVED_STORE_DIR, folder))) return false;
  try {
    if (layout.kind === "local") {
      const besides = namesIn(dirname(layout.root)).filter((name) => name !== MIGRATION_LOCAL_DIR);
      if (besides.length > 0) return false;
    }
    return namesIn(join(layout.root, SEEDED_MARKER_DIR)).length === 0;
  } catch {
    // A folder that cannot be read says nothing.
    return false;
  }
}

/** The names in `dir`; none when there is no such folder, and any other fault is thrown. */
function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Files a switch kept aside in one `adopt-conflicts/` folder, and the live folder they met. */
export interface AdoptConflictFolder {
  /** The `adopt-conflicts/` folder. */
  readonly folder: string;
  /** The live folder whose copies won. */
  readonly live: string;
  /** Files kept aside below `folder`. */
  readonly files: number;
}

/**
 * Every `adopt-conflicts/` folder of this machine that holds files (see
 * {@link adoptOnce}), for the doctor. Read-only.
 */
export function adoptConflictFolders(configPath?: string): AdoptConflictFolder[] {
  const ids = [...new Set([configuredStoreId(configPath), null])];
  const out: AdoptConflictFolder[] = [];
  for (const id of ids) {
    const base = deviceStateDir(id);
    const places = [
      {
        parent: join(base, MIGRATION_STATE_DIR),
        live: join(base, MIGRATION_STATE_DIR, MIGRATION_LOCAL_DIR),
      },
      { parent: join(base, FRESH_STATE_DIR), live: join(base, FRESH_STATE_DIR) },
    ];
    for (const { parent, live } of places) {
      const folder = join(parent, ADOPT_CONFLICTS_DIR);
      if (live !== parent) {
        const files = filesBelow(folder).length;
        if (files > 0) out.push({ folder, live, files });
        continue;
      }
      // A fresh vault's copies are kept per vault key
      // (`adopt-conflicts/<key>/`), each beside the live `fresh/<key>/`
      // whose copy won, so the doctor names the folder to compare with.
      for (const key of subfolders(folder)) {
        const files = filesBelow(join(folder, key)).length;
        if (files > 0) out.push({ folder: join(folder, key), live: join(live, key), files });
      }
    }
  }
  return out;
}

/** The names of the folders directly below `dir`; none when it cannot be listed. */
function subfolders(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted();
  } catch {
    return [];
  }
}

/** Forget what this process cached. For tests that recreate stores and state dirs. */
export function forgetMachineStateCache(): void {
  forgetStateLayoutCache();
  REMEMBERED.clear();
  RESTORED.clear();
  ADOPTED.clear();
}
