/**
 * Open an existing brain store, and describe it as a {@link StoreHandle}
 * the appender and reader work through.
 *
 * A partition is held on this machine when its folder carries the store
 * identity file (`store.json`, `{ "store_id": <ulid>, "format": 1 }`).
 * Opening never creates a store or a partition: a store is created only by
 * `o2b store init` (`store-init.ts`). A root that holds no partition is
 * refused with {@link NoStoreError}, so a writer on a second machine whose
 * sync has not delivered the store yet cannot mint a store id of its own.
 * The format document of the root and of every held partition is
 * refreshed (never downgraded).
 *
 * Partitions of two different stores under one root are refused by name.
 * In a vault's reserved store folder, a store root or partition folder that
 * is a link (or a junction) is refused with {@link LinkedVaultStoreFolderError}
 * (`safe-fs.ts`, {@link vaultStoreFolders}).
 *
 * The held partitions are sticky per machine (`held-ledger.ts`): the
 * writing open records them, and a partition this machine has held whose
 * identity file is now missing makes both opens refuse with
 * {@link HeldPartitionLostError}, so a protection reader fails closed
 * instead of reading a shared-only store.
 */

import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { processDirsEnv, type PlatformDirsEnv } from "../platform-dirs.ts";
import { isUsableLocalDeviceId } from "../config.ts";
import { STORE_IDENTITY_FILE, STORE_PARTITIONS, type StorePartition } from "./constants.ts";
import { writeFormatDoc } from "./format-doc.ts";
import { lostHeldPartitions, recordHeldPartitions } from "./held-ledger.ts";
import { followRelocation, relocationOf } from "./relocation-target.ts";
import { firstLinkedFolder, vaultStoreFolders } from "./safe-fs.ts";
import { deviceStateDirFor, nativeStorePath, partitionDir, storesStateDir } from "./store-paths.ts";
import { isUlid } from "./ulid.ts";
import {
  HeldPartitionLostError,
  inspectStore as inspectEngineStore,
  LinkedVaultStoreFolderError,
  NoStoreError,
  RelocatedStoreUnavailableError,
  StoreIdentityError,
  StoreOpenError,
  type StoreInspection,
} from "../store-engine/index.ts";

/** The store engine's error classes, re-exported by name so both interfaces share one constructor. */
export {
  HeldPartitionLostError,
  LinkedVaultStoreFolderError,
  NoStoreError,
  RelocatedStoreUnavailableError,
  StoreIdentityError,
  StoreOpenError,
};
export type { StoreInspection };

/** An opened store, as one device sees it. */
export interface StoreHandle {
  /** The store root. */
  readonly root: string;
  /** The store id shared by every partition. */
  readonly storeId: string;
  /** This device's id; it names every shard this device writes. */
  readonly device: string;
  /** Device-local state directory: locks, the persisted clock. Never synced. */
  readonly deviceStateDir: string;
  /** Partitions this machine holds. */
  readonly partitions: ReadonlySet<StorePartition>;
}

export interface OpenStoreOptions {
  readonly root: string;
  readonly device: string;
  /** Platform source for the device-local directory (default: this process). */
  readonly dirs?: PlatformDirsEnv;
}

/** The store id in a partition's identity file; `null` when the partition is not held. */
export function readStoreId(dir: string): string | null {
  let text: string;
  try {
    text = readFileSync(join(dir, STORE_IDENTITY_FILE), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  let parsed: { store_id?: unknown };
  try {
    parsed = JSON.parse(text) as { store_id?: unknown };
  } catch {
    throw new StoreIdentityError(`${join(dir, STORE_IDENTITY_FILE)} is not valid JSON`);
  }
  if (!isUlid(parsed.store_id)) {
    throw new StoreIdentityError(`${join(dir, STORE_IDENTITY_FILE)} carries no valid store_id`);
  }
  return parsed.store_id;
}

/**
 * The partitions under `root` that carry an identity file, and the one
 * store id they share. Throws {@link StoreOpenError} when they belong to
 * different stores, and {@link LinkedVaultStoreFolderError} when `root` is a
 * vault's reserved store folder and it or a partition folder is a link.
 * The one rule of which partitions count as held, for the read-only open,
 * the writing open and `store init`.
 */
export function heldPartitions(root: string): {
  held: Set<StorePartition>;
  storeId: string | null;
} {
  const linked = firstLinkedFolder(
    vaultStoreFolders(
      root,
      STORE_PARTITIONS.map((partition) => partitionDir(root, partition)),
    ),
  );
  if (linked !== null) throw new LinkedVaultStoreFolderError(linked);
  // A root that exists but is not a directory holds no store and never
  // will. Said here, because the partition reads below cannot: POSIX
  // answers them with ENOTDIR, but Windows answers ENOENT, which would
  // read as "no store yet, run init".
  if (statSync(root, { throwIfNoEntry: false })?.isDirectory() === false) {
    throw new StoreOpenError(
      `the brain store root ${root} is not a directory; move the file away or point ` +
        "the store root at a directory",
    );
  }
  const ids = new Map<StorePartition, string>();
  for (const partition of STORE_PARTITIONS) {
    const id = readStoreId(partitionDir(root, partition));
    if (id !== null) ids.set(partition, id);
  }
  if (new Set(ids.values()).size > 1) {
    throw new StoreOpenError(
      `the partitions under ${root} belong to different stores (${[...ids]
        .map(([p, id]) => `${p}: ${id}`)
        .join(", ")}); keep one store per root`,
    );
  }
  const first = ids.values().next();
  return { held: new Set(ids.keys()), storeId: first.done === true ? null : first.value };
}

/**
 * {@link heldPartitions}, refused with {@link HeldPartitionLostError} when a
 * partition this machine has held no longer shows its identity file. The
 * open's rule, and the move's (`store-relocation.ts`): a store missing a
 * partition it held is neither opened nor moved.
 */
export function heldPartitionsChecked(root: string): ReturnType<typeof heldPartitions> {
  const found = heldPartitions(root);
  const lost = lostHeldPartitions(root, found.held);
  if (lost.length > 0) throw new HeldPartitionLostError(root, lost);
  return found;
}

/**
 * Look at the store at `root` without creating or refreshing anything:
 * `null` when no partition holds an identity file. Throws
 * {@link StoreOpenError} when the partitions belong to different stores,
 * or a partition this machine has held lost its identity file. For
 * read-only callers (doctor); writers use {@link openStore}. The store
 * engine inspects, with this process's stores state directory.
 */
export function inspectStore(root: string): StoreInspection | null {
  return inspectEngineStore({
    root: nativeStorePath(root),
    storesStateDir: nativeStorePath(storesStateDir(processDirsEnv())),
  });
}

/** The root a redirect left and the store it expects to find where it goes. */
interface Redirect {
  readonly from: string;
  readonly storeId: string;
}

/**
 * At the end of a redirect, the store found must be the one the old root's
 * marker moved there: what was checked before the redirect may have been
 * replaced by a sync since. The identity read here is the one the open
 * goes on with, so no replacement passes between a check and its use.
 */
function expectRedirected(root: string, found: string | null, redirect: Redirect | null): void {
  if (redirect === null || found === redirect.storeId) return;
  throw new RelocatedStoreUnavailableError(redirect.from, {
    kind: "unavailable",
    to: root,
    found: found === null ? "no brain store" : `another brain store (${found})`,
  });
}

/**
 * The root the store `storeId` at `root` was relocated to, or null when it
 * was not. Throws {@link RelocatedStoreUnavailableError} when that root does
 * not hold the store now, or the marker cannot be read: the frozen old root
 * is never the store again.
 */
function movedTo(root: string, storeId: string, redirect: Redirect | null): string | null {
  if (redirect === null) {
    // The first hop goes by the rule a write through an older handle goes
    // by (`followRelocation`), so an open and a write agree; the root it
    // leads to is checked again where it is opened, below.
    const followed = followRelocation(root, storeId);
    if (followed.kind === "refused") {
      throw new RelocatedStoreUnavailableError(followed.root, followed.state);
    }
    return followed.kind === "moved" && followed.to !== root ? followed.to : null;
  }
  const state = relocationOf(root, storeId);
  if (state.kind === "unavailable" || state.kind === "unreadable") {
    throw new RelocatedStoreUnavailableError(root, state);
  }
  if (state.kind !== "moved" || state.to === root) return null;
  // One move is followed, never a second: a relocation writes its marker
  // into the root it leaves, and the root it moves to carries none of
  // this store. A destination that names a move of the store again (two
  // restored roots whose markers point at each other, or a chain) is
  // refused rather than followed until the stack runs out.
  throw new RelocatedStoreUnavailableError(redirect.from, {
    kind: "unavailable",
    to: root,
    found: `a copy of the store whose own relocation marker points on to ${state.to}`,
  });
}

/** Open the store at `options.root`; throws {@link NoStoreError} when it holds none. */
export function openStore(options: OpenStoreOptions): StoreHandle {
  if (!isUsableLocalDeviceId(options.device)) {
    throw new StoreOpenError(
      `the brain store needs a device id, got "${options.device}"; set device_id in the machine ` +
        `config or O2B_DEVICE_ID to lowercase letters, digits and hyphens`,
    );
  }
  return openAt(options, null);
}

function openAt(options: OpenStoreOptions, redirect: Redirect | null): StoreHandle {
  const { held, storeId } = heldPartitionsChecked(options.root);
  expectRedirected(options.root, storeId, redirect);
  if (storeId === null) throw new NoStoreError(options.root);
  const moved = movedTo(options.root, storeId, redirect);
  if (moved !== null) return openAt({ ...options, root: moved }, { from: options.root, storeId });
  recordHeldPartitions(options.root, held, options.dirs);
  // The root copy is refreshed like every partition copy (it travels with
  // the vault when the root is the vault's reserved folder; a refresh never
  // downgrades it, so two machines agree on it).
  writeFormatDoc(options.root);
  for (const partition of held) writeFormatDoc(partitionDir(options.root, partition));
  return {
    root: options.root,
    storeId,
    device: options.device,
    deviceStateDir: deviceStateDirFor(storeId, options.dirs ?? processDirsEnv()),
    partitions: held,
  };
}
