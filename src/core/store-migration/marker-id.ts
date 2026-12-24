/**
 * The id for a vault's missing identity marker, as `o2b brain init` writes
 * it beside a brain store. A second id for a vault the store already holds
 * would make every migrated item look like another vault's, and the next
 * migration would import the whole tree again.
 */
import { join } from "node:path";

import { oldestLegacyLogLine } from "../brain/log-jsonl.ts";
import { readVaultIdentity } from "../brain/vault-identity.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { canonicalJson, sha256Hex } from "../integrity/index.ts";
import { partitionDir } from "../store-engine/index.ts";
import { deviceStateDirFor } from "../store/store-paths.ts";
import { inspectStore } from "../store/store-inspect.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { forEachPartitionRecord } from "../store/state-digest.ts";
import { storeLiesIn } from "../store/switch-facts.ts";
import { sameVaultPath } from "../state/layout.ts";
import { migratedMark } from "../store/lane-records.ts";
import { knownVaultId, migratedElsewhere, readMigrationBackup, storeVaultIds } from "./backup.ts";
import { describeUnseen, migrationDir, unseenHeldShards } from "./journal.ts";
import { describeWait, firstMachineWait, mustWait } from "./migration-records.ts";
import type { RunPlace } from "./place.ts";

/** No id can be given to the marker; nothing was created. */
export class MarkerIdRefusedError extends Error {
  override readonly name = "MarkerIdRefusedError";
}

/** The key and the checksum the vault's oldest legacy log line has as a migrated item, or null. */
function oldestLogItem(vault: string): { readonly key: string; readonly sum: string } | null {
  const oldest = oldestLegacyLogLine(vault);
  if (oldest === null) return null;
  try {
    return {
      key: `${BRAIN_ROOT_REL}/log/${oldest.name}#1`,
      sum: sha256Hex(canonicalJson(JSON.parse(oldest.line))),
    };
  } catch {
    return null; // a torn line is no item
  }
}

/** The vault ids under which the store holds records made from `item`. */
function idsHolding(
  store: StoreHandle,
  at: RunPlace,
  item: { readonly key: string; readonly sum: string },
): Set<string> {
  const out = new Set<string>();
  for (const partition of store.partitions) {
    forEachPartitionRecord(
      partitionDir(store.root, partition),
      { dirs: at.dirs, onUnreadable: () => {} },
      {
        record: (_shard, record) => {
          const mark = migratedMark(record);
          const id = mark?.vault?.vault_id;
          if (typeof id !== "string") return;
          if (mark!.key === item.key && mark!.sum === item.sum) out.add(id);
        },
      },
    );
  }
  return out;
}

/** The id a missing marker takes, and where it comes from. */
export interface MissingMarkerId {
  readonly id: string;
  /** Where the id is recorded, as a report names it. */
  readonly from: string;
}

/**
 * The id the missing marker of `vault` must carry, or null when a new one is
 * right: no store, or a store that holds nothing of this vault. The id is
 * the one {@link knownVaultId} tells. Throws, with what to do, when the
 * store holds this vault's records and the id is not known, or when that
 * cannot be told yet.
 *
 * A store lying in the vault holds that vault. A store outside it may serve
 * another one, so there the vault's oldest log line tells: imported under
 * some id, it says that this vault has one. A store that is not here in full,
 * or cannot be read in full, may hold what names this vault, so no new id is
 * given beside it.
 */
export function idForMissingMarker(vault: string, at: RunPlace): MissingMarkerId | null {
  if (readVaultIdentity(vault) !== null) return null;
  // The store of the vault asked about, which need not be the configured one.
  const { root } = at.storeLocation(vault);
  const refuse = (why: string, cause?: unknown): never => {
    throw new MarkerIdRefusedError(
      `${vault} has no identity marker, and ${why}; nothing was created`,
      cause === undefined ? undefined : { cause },
    );
  };
  const copy =
    `copy vault-id.json into ${join(vault, BRAIN_ROOT_REL)} from a machine or a backup that ` +
    "has it, then try again";
  try {
    const inspection = inspectStore(root, at.dirs);
    if (inspection === null) return null;
    const store: StoreHandle = {
      ...inspection,
      device: at.recordedDevice() ?? "",
      deviceStateDir: deviceStateDirFor(inspection.storeId, at.dirs),
    };
    const own = readMigrationBackup(migrationDir(store))?.vault ?? null;
    const known = knownVaultId(vault, store);
    if (known !== null) {
      const from =
        own?.vault_id === known && sameVaultPath(own.path, vault)
          ? "the backup of this machine's migration"
          : `the brain store at ${root}`;
      return { id: known, from };
    }
    if (storeLiesIn(store, vault)) {
      const { size } = storeVaultIds(store).ids;
      if (size > 0) {
        return refuse(
          `the brain store in it records migrations of ${size} vaults, so it does not tell ` +
            `which one this is: ${copy}`,
        );
      }
    }
    const item = oldestLogItem(vault);
    const elsewhere = migratedElsewhere(own, vault);
    const holding =
      item === null ? [] : [...idsHolding(store, at, item)].filter((id) => id !== elsewhere);
    if (holding.length > 0) {
      return refuse(
        `the brain store at ${root} already holds this vault's log under the marker it had ` +
          `(vault id ${holding.join(", ")}): ${copy}`,
      );
    }
    const wait = firstMachineWait(store);
    if (mustWait(wait)) {
      return refuse(
        `the brain store at ${root} is not here in full, so it cannot be told yet whether it ` +
          `holds this vault: ${describeWait(wait).replace(/\.$/, "")}. If this is the same ` +
          `vault, ${copy}`,
      );
    }
    const unseen = describeUnseen(unseenHeldShards(store));
    if (unseen !== null) {
      return refuse(
        `it cannot be told whether the brain store at ${root} holds this vault: ${unseen}. ` +
          "Run `o2b brain doctor` to see what is wrong with the store",
      );
    }
    return null;
  } catch (error) {
    if (error instanceof MarkerIdRefusedError) throw error;
    return refuse(
      `the brain store at ${root}, which may tell its id, cannot be read ` +
        `(${error instanceof Error ? error.message : String(error)}). Run \`o2b brain doctor\` ` +
        "to see what is wrong with the store",
      error,
    );
  }
}
