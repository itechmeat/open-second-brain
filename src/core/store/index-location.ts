/**
 * Whether the search index is store-aware, and where it then lives
 * (design D5, task 1.8).
 *
 * A store is "in use" when the resolved store root (environment, machine
 * config, then the per-user default; see `store-paths.ts`) holds at
 * least one partition carrying the store identity file. Nothing here
 * creates a store or writes into one: the probe only reads `store.json`.
 *
 * When a store is in use the index lives in the store's device-local state
 * directory, one file per vault:
 * `<device state>/index/<vault key>/brain.sqlite`. With no vault at all
 * (design D14 item 14) the index is keyed by the store id instead:
 * `<device state>/index/<store id>/brain.sqlite`; a vault key is 16 hex
 * characters and a store id a 26-character ULID, so the two never meet. When no store is in use
 * (every install before migration) the legacy vault location stays, and an
 * explicit `search_db_path` / `OPEN_SECOND_BRAIN_SEARCH_DB` override wins
 * in both cases.
 *
 * This file is the only resolver of the index path: a caller that needs the
 * path asks it and never joins the parts itself. The name components come
 * from `brain/path-constants.ts`, because the snapshot family names the same
 * file, and a second copy of the literal is how an archiver and an indexer
 * end up disagreeing about which file is the store.
 */

import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { DERIVED_STORE_DIR, DERIVED_STORE_FILE } from "../brain/path-constants.ts";
import { sha256Hex } from "../integrity/index.ts";
import { atomicWriteFileSync } from "../fs-atomic.ts";
import {
  discoverConfigAt,
  resolveDefaultConfigPath,
  type PlatformDirsEnv,
} from "../paths/index.ts";
import { STORE_PARTITIONS, type StorePartition } from "../store-engine/index.ts";
import { lostHeldPartitions } from "./held-ledger.ts";
import { readStoreId } from "./store-open.ts";
import { isUlid } from "../store-engine/index.ts";
import {
  deviceStateDirFor,
  resolveStoreRoot,
  storesStateDir,
  StoreRootInsideVaultError,
} from "./store-paths.ts";
import { partitionDir } from "../store-engine/index.ts";
import { envOrConfig } from "../validate.ts";

/**
 * Subdirectory of a store's device-local state directory that holds one
 * index per vault: `<device state>/index/<vault key>/brain.sqlite`. The
 * vault key keeps two vaults on one machine from sharing (and sweeping)
 * one index.
 */
export const STORE_INDEX_DIR = "index";

/**
 * File in a store's {@link STORE_INDEX_DIR} naming the store root the
 * store was last read at on this machine. A probe that answers `unknown`
 * keeps only an index whose store was last seen at the root it probed, so
 * a retired or moved store's index is never picked up.
 */
export const STORE_INDEX_ROOT_FILE = "store-root";

/** Hex characters of the vault path hash that name a vault's index directory. */
export const STORE_INDEX_VAULT_KEY_LENGTH = 16;

/** A store the index reads, as this machine holds it. */
export interface IndexedStore {
  readonly root: string;
  readonly storeId: string;
  /** Device-local state directory of the store (never synced). */
  readonly deviceStateDir: string;
  /** Partitions this machine holds, in {@link STORE_PARTITIONS} order. */
  readonly partitions: ReadonlyArray<StorePartition>;
}

/**
 * What a read-only look at a store root found: the store, no store (no
 * partition holds an identity file), or `unknown` when it could not tell
 * (an identity file is unreadable, the partitions disagree about the
 * store id, or a partition this machine has held lost its identity file:
 * a broken store is not indexed; the store's own open refuses it
 * by name).
 */
export type StoreProbe =
  | { readonly kind: "store"; readonly store: IndexedStore }
  | { readonly kind: "absent" }
  /** `root`: the store root probed, `null` when it could not be resolved. */
  | { readonly kind: "unknown"; readonly root: string | null };

/** Read-only probe of the store at `root`; see {@link StoreProbe}. */
export function probeStoreRoot(root: string, dirs: PlatformDirsEnv): StoreProbe {
  const held: StorePartition[] = [];
  const ids = new Set<string>();
  for (const partition of STORE_PARTITIONS) {
    let id: string | null;
    try {
      id = readStoreId(partitionDir(root, partition));
    } catch {
      return { kind: "unknown", root };
    }
    if (id === null) continue;
    held.push(partition);
    ids.add(id);
  }
  // A partition this machine has held that lost its identity file: the
  // store's own open refuses it by name (`held-ledger.ts`).
  if (lostHeldPartitions(root, new Set(held)).length > 0) return { kind: "unknown", root };
  if (held.length === 0) return { kind: "absent" };
  if (ids.size !== 1) return { kind: "unknown", root };
  const storeId = [...ids][0]!;
  return {
    kind: "store",
    store: { root, storeId, deviceStateDir: deviceStateDirFor(storeId, dirs), partitions: held },
  };
}

/** The held store at `root`, or `null` when there is none or it cannot be read. */
export function probeIndexedStore(root: string, dirs: PlatformDirsEnv): IndexedStore | null {
  const probe = probeStoreRoot(root, dirs);
  return probe.kind === "store" ? probe.store : null;
}

export interface ResolveIndexedStoreOptions {
  /** The vault indexed, or `null` for a machine with no vault. */
  readonly vault: string | null;
  /** Parsed machine config (`key: value`); empty when no file was read. */
  readonly config: Readonly<Record<string, string>>;
  /** Path of the machine config file; relative `store_root` values anchor to its directory. */
  readonly configPath?: string | null;
  /** The platform directories, from host or entry code. */
  readonly dirs: PlatformDirsEnv;
}

/**
 * Which store the index of `vault` reads. A store root configured inside
 * the vault is not in use (`absent`): the store's own resolver refuses it
 * by name wherever a store is opened, and the index must not fail every
 * search over it. A root that cannot be resolved at all is `unknown`.
 */
export function resolveIndexedStoreProbe(opts: ResolveIndexedStoreOptions): StoreProbe {
  const { dirs } = opts;
  let root: string;
  try {
    root = resolveStoreRoot({
      ...dirs,
      config: opts.config,
      configPath: opts.configPath ?? resolveDefaultConfigPath(dirs),
      vault: opts.vault,
    }).root;
  } catch (err) {
    return err instanceof StoreRootInsideVaultError
      ? { kind: "absent" }
      : { kind: "unknown", root: null };
  }
  return probeStoreRoot(root, dirs);
}

/** The store the index of `vault` reads, or `null` when none is in use or it cannot be read. */
export function resolveIndexedStore(opts: ResolveIndexedStoreOptions): IndexedStore | null {
  const probe = resolveIndexedStoreProbe(opts);
  return probe.kind === "store" ? probe.store : null;
}

/**
 * The directory name of a vault's index under a store: a short hash of the
 * vault's real path. The real path follows symlinks and, on macOS and
 * Windows, answers the on-disk spelling of each segment (drive letter
 * included), so one vault reached through a link or a different casing
 * keeps one index. A vault that does not exist yet hashes its resolved path.
 */
export function vaultIndexKey(vault: string): string {
  let real: string;
  try {
    real = realpathSync.native(vault);
  } catch {
    real = resolve(vault);
  }
  return sha256Hex(real).slice(0, STORE_INDEX_VAULT_KEY_LENGTH);
}

/**
 * The directory name of an index under a store: the vault's key, or the
 * store id when there is no vault.
 */
export function indexKeyFor(storeId: string, vault: string | null): string {
  return vault === null ? storeId : vaultIndexKey(vault);
}

/** The index file of `vault` (`null`: no vault) inside `store`'s device-local state. */
export function storeIndexPath(store: IndexedStore, vault: string | null): string {
  return join(
    store.deviceStateDir,
    STORE_INDEX_DIR,
    indexKeyFor(store.storeId, vault),
    DERIVED_STORE_FILE,
  );
}

/** The store root `deviceStateDir`'s store was last read at, or `null`. */
function rememberedRoot(deviceStateDir: string): string | null {
  try {
    return readFileSync(join(deviceStateDir, STORE_INDEX_DIR, STORE_INDEX_ROOT_FILE), "utf8");
  } catch {
    return null;
  }
}

/**
 * Note on this machine that `store` was read at its root, for
 * {@link lastStoreIndexPath}. Best effort: a failure only means a later
 * `unknown` probe uses the legacy location instead.
 */
export function rememberStoreRoot(store: IndexedStore): void {
  if (rememberedRoot(store.deviceStateDir) === store.root) return;
  try {
    const dir = join(store.deviceStateDir, STORE_INDEX_DIR);
    mkdirSync(dir, { recursive: true });
    atomicWriteFileSync(join(dir, STORE_INDEX_ROOT_FILE), store.root);
  } catch {
    // the next resolve tries again
  }
}

/**
 * The index of `vault` this machine last wrote under a store last read at
 * `root`, or `null` when it holds none: for a probe that answered
 * `unknown`. A store.json a sync tool is rewriting, or two partitions that
 * briefly disagree, tell nothing about where the index lives, and falling
 * back to the vault's legacy location would read and write a different
 * database (a stale one, or an empty one rebuilt in full) until the store
 * reads again. The store id is what names the index directory, so every
 * store directory of this machine whose store was last read at `root`
 * ({@link rememberStoreRoot}) is looked in, and the most recently written
 * index wins. A store retired or moved away from `root` is never picked.
 */
export function lastStoreIndexPath(
  vault: string | null,
  root: string | null,
  dirs: PlatformDirsEnv,
): string | null {
  if (root === null) return null;
  let ids: string[];
  try {
    ids = readdirSync(storesStateDir(dirs)).filter((name) => isUlid(name));
  } catch {
    return null;
  }
  let best: { readonly path: string; readonly mtimeMs: number } | null = null;
  for (const id of ids) {
    const stateDir = deviceStateDirFor(id, dirs);
    if (rememberedRoot(stateDir) !== root) continue;
    const path = join(stateDir, STORE_INDEX_DIR, indexKeyFor(id, vault), DERIVED_STORE_FILE);
    let mtimeMs: number;
    try {
      const stat = statSync(path);
      if (!stat.isFile()) continue;
      mtimeMs = stat.mtimeMs;
    } catch {
      continue;
    }
    if (best === null || mtimeMs > best.mtimeMs) best = { path, mtimeMs };
  }
  return best?.path ?? null;
}

/** Environment variable that overrides the store location. */
export const SEARCH_DB_ENV = "OPEN_SECOND_BRAIN_SEARCH_DB";

/** Machine-config key that overrides the store location. */
export const SEARCH_DB_CONFIG_KEY = "search_db_path";

/**
 * No vault, no store and no override: there is nowhere an index can live
 * (design D14 item 14). The remedy names both ways out.
 */
export class NoIndexLocationError extends Error {
  constructor() {
    super(
      "the search index has no location: no vault is configured and no brain store is in use; " +
        "run `o2b store init` to create the store, or configure a vault",
    );
    this.name = "NoIndexLocationError";
  }
}

export function resolveIndexPath(
  vault: string | null,
  override: string | null,
  store: IndexedStore | null = null,
): string {
  if (override !== null) {
    const trimmed = override.trim();
    if (trimmed !== "") return trimmed;
  }
  if (store !== null) return storeIndexPath(store, vault);
  if (vault === null) throw new NoIndexLocationError();
  return join(vault, DERIVED_STORE_DIR, DERIVED_STORE_FILE);
}

/**
 * {@link resolveIndexPath} for a store probe. A probe that could not tell
 * whether a store is in use keeps the store index this machine last wrote
 * for the vault under a store last read at the same root
 * (`lastStoreIndexPath`; a `store` probe records that root), so a passing failure to read
 * store.json neither reads a stale legacy index nor rebuilds an empty one;
 * the legacy location is used only when no such index exists. An explicit
 * override wins as always.
 */
export function resolveIndexPathForProbe(
  vault: string | null,
  override: string | null,
  probe: StoreProbe,
  dirs: PlatformDirsEnv,
): string {
  const overridden = override !== null && override.trim() !== "";
  if (probe.kind === "store") rememberStoreRoot(probe.store);
  if (probe.kind === "unknown" && !overridden) {
    const last = lastStoreIndexPath(vault, probe.root, dirs);
    if (last !== null) return last;
  }
  return resolveIndexPath(vault, override, probe.kind === "store" ? probe.store : null);
}

/**
 * The store location a caller holding no resolved search config should
 * use: the default, unless the environment in `dirs` or the machine config
 * moves it.
 *
 * It exists because {@link resolveIndexPath} answers only the default when
 * handed `null`, and a caller that does not know about the override reads
 * that as the truth. The snapshot family did: on a vault carrying a
 * `search_db_path` override it would have archived, or refused to find, a
 * file the search layer never reads - and if a stale database happened to
 * sit at the default location it would have archived that and reported
 * success. The pack stamp shipped the same bug against the same key.
 *
 * The config read is the discovering form, so a vault that was never
 * registered resolves to the default rather than throwing. An
 * unconfigured store is a real state, and refusing it by name belongs to
 * the caller that tries to use it, not here.
 */
export function resolveConfiguredIndexPath(
  vault: string | null,
  dirs: PlatformDirsEnv,
  configPath?: string,
): string {
  const path = configPath ?? resolveDefaultConfigPath(dirs);
  const config = discoverConfigAt(path).data;
  return resolveIndexPathForProbe(
    vault,
    envOrConfig(dirs.env, config, SEARCH_DB_ENV, SEARCH_DB_CONFIG_KEY),
    resolveIndexedStoreProbe({ vault, config, configPath: path, dirs }),
    dirs,
  );
}
