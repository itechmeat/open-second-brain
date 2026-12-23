/**
 * The payload references that lie outside the vault folder.
 *
 * A machine that keeps its memory in the brain store writes session rows
 * and lane pages as store records, so the only reference to a payload is
 * often a record, and the device-local state holds the JSON ledgers the
 * vault held before. This module reads both for the payload inventory
 * (`payload-inventory.ts`).
 *
 * The files of every partition held here are read as text, whatever their
 * name: a blob has no extension, and a record a sync tool left in a
 * conflict copy, or one a newer release wrote, still names its payload. A
 * record that was replaced or removed counts too, since the store keeps
 * its history.
 *
 * Reading the bytes does not show what is not there. A body blob that has
 * not arrived, a shard this machine has read before and that is gone now, a
 * tail that does not verify, and a partition whose identity file is lost
 * are asked of the store's own reader, and each is an unread place: the
 * payloads it names are unknown, so none may be called unreferenced.
 */

import { dirname, join } from "node:path";

import { requirePolicyOperations } from "../paths/index.ts";
import { peekStateLayout } from "../state/layout.ts";
import type { StorePartition } from "../store-engine/index.ts";
import { lostHeldPartitions } from "../store/held-ledger.ts";
import { withoutSeenRecording } from "../store/seen-shards.ts";
import { forEachPartitionRecord } from "../store/state-digest.ts";
import { inspectStore } from "../store/store-open.ts";
import { partitionDir } from "../store-engine/index.ts";
import { resolveConfiguredStoreRoot, vaultStoreRoot } from "../store/store-paths.ts";
import {
  bindingFilesSetAside,
  realPathOf,
  vaultBindingPath,
  vaultsBoundToStore,
} from "../vault-adapter/vault-binding.ts";

/** One folder whose files may name payloads. */
export interface ReferenceFolder {
  readonly root: string;
  /** What a referrer or an unread place below `root` is called before its own path. */
  readonly label: string;
  /** The store partition the folder is, or null for the state and another vault. */
  readonly partition: StorePartition | null;
  /** Whether the folder is another vault that uses the store. */
  readonly isVault?: true;
  /** False for a folder this machine may simply not have written yet. */
  readonly mustExist: boolean;
}

/** A place whose references could not be read, named by its label. */
export interface OutsideGap {
  readonly path: string;
  readonly reason: string;
  /** Whether the operator may vouch for it (another vault), not for a part of the store. */
  readonly ignorable?: true;
  /** The store partition it lies in; absent for any other place. */
  readonly partition?: StorePartition;
}

export interface OutsideReferences {
  readonly folders: ReadonlyArray<ReferenceFolder>;
  readonly gaps: ReadonlyArray<OutsideGap>;
}

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The store roots `vault` may use on this machine: the configured one, and the vault's own. */
function storeRoots(vault: string, configPath: string, gaps: OutsideGap[]): string[] {
  const roots = new Set<string>([vaultStoreRoot(vault)]);
  try {
    roots.add(resolveConfiguredStoreRoot(configPath).root);
  } catch (err) {
    gaps.push({ path: "store", reason: `the store root is not usable: ${reasonOf(err)}` });
  }
  return [...roots];
}

/** What the store's reader reports as not read in the partition at `dir`. */
function partitionGaps(partition: StorePartition, dir: string, gaps: OutsideGap[]): void {
  const gap = (rel: string, reason: string): void => {
    gaps.push({ path: `store/${partition}${rel === "" ? "" : `/${rel}`}`, reason, partition });
  };
  try {
    forEachPartitionRecord(
      dir,
      { onUnreadable: (shard) => gap(shard.rel, reasonOf(shard.error)) },
      {
        shard: (totals) => {
          if (totals.heldTailBytes > 0) {
            gap(totals.rel, `its last ${totals.heldTailBytes} byte(s) are not a whole record yet`);
          }
        },
      },
    );
  } catch (err) {
    gap("", reasonOf(err));
  }
}

/**
 * The folders outside `vault` whose files may name one of its payloads,
 * and what is known to be missing from them. Writes nothing.
 */
export function outsideReferences(
  vault: string,
  configPath: string,
  port: { readonly resolveVault: (configPath: string) => string | null },
): OutsideReferences {
  requirePolicyOperations(port, ["resolveVault"], "outsideReferences");
  const { resolveVault } = port;
  return withoutSeenRecording(() => {
    const folders: ReferenceFolder[] = [];
    const gaps: OutsideGap[] = [];
    const seen = new Set<string>();
    for (const root of storeRoots(vault, configPath, gaps)) {
      let held: ReadonlySet<StorePartition> = new Set();
      let at = root;
      try {
        const store = inspectStore(root);
        if (store !== null) {
          held = store.partitions;
          at = store.root;
        }
      } catch (err) {
        gaps.push({ path: "store", reason: `the store could not be opened: ${reasonOf(err)}` });
        continue;
      }
      if (seen.has(at)) continue;
      seen.add(at);
      for (const partition of lostHeldPartitions(at, held)) {
        gaps.push({
          path: `store/${partition}`,
          reason: "the partition is not there any more",
          partition,
        });
      }
      for (const partition of held) {
        const dir = partitionDir(at, partition);
        folders.push({ root: dir, label: `store/${partition}`, partition, mustExist: true });
        partitionGaps(partition, dir, gaps);
      }
    }
    const layout = peekStateLayout(vault, configPath);
    if (layout.kind !== "vault") {
      folders.push({ root: layout.root, label: "state", partition: null, mustExist: false });
    }
    if (layout.kind === "local") {
      if (!folders.some((folder) => folder.partition !== null) && gaps.length === 0) {
        gaps.push({ path: "store", reason: "no partition of the store was found" });
      }
      // The payloads of a switched machine lie in one folder for every
      // vault that uses its store, so the configured vault and every vault
      // bound to the store count, whichever one the caller named.
      const others = new Set<string>();
      const missing = new Set<string>();
      const standIns = new Set<string>();
      const intact = new Set<string>();
      const configured = resolveVault(configPath);
      if (configured !== null) others.add(realPathOf(configured));
      try {
        const root = resolveConfiguredStoreRoot(configPath).root;
        for (const bound of vaultsBoundToStore(root, layout.storeId)) {
          if (bound.gone !== null) {
            gaps.push({ path: bound.vault, reason: bound.gone, ignorable: true });
          }
          // A folder that took the place of the bound one is read as well,
          // but it is not that vault.
          if (bound.there) (bound.gone === null ? intact : standIns).add(realPathOf(bound.vault));
          if (bound.there) others.add(realPathOf(bound.vault));
          else missing.add(realPathOf(bound.vault));
        }
        for (const file of bindingFilesSetAside()) {
          gaps.push({
            path: "vault bindings",
            reason:
              `a damaged list of bound vaults was set aside as ${join(dirname(vaultBindingPath()), file)}, and a vault only it names ` +
              "is not known; delete it once every vault in it is bound again",
            ignorable: true,
          });
        }
      } catch {
        gaps.push({
          path: "vault bindings",
          reason: "the list of the vaults bound to the brain store could not be read",
        });
      }
      for (const other of others) {
        if (other === realPathOf(vault) || missing.has(other)) continue;
        folders.push({
          root: other,
          label: other,
          partition: null,
          ...(standIns.has(other) && !intact.has(other) ? {} : { isVault: true as const }),
          mustExist: true,
        });
      }
    }
    return { folders, gaps };
  });
}
