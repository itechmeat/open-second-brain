/**
 * The id for a vault's missing identity marker, as `o2b brain init` writes
 * it beside a brain store. A second id for a vault the store already holds
 * would make every migrated item look like another vault's, and the next
 * migration would import the whole tree again.
 */
import { join } from "node:path";

import { firstLegacyLogLines } from "../brain/log-jsonl.ts";
import { readVaultIdentity } from "../brain/vault-identity.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { canonicalJson, sha256Hex } from "../integrity/index.ts";
import { partitionDir } from "../store-engine/index.ts";
import { deviceStateDirFor } from "../store/store-paths.ts";
import { inspectStore } from "../store/store-inspect.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { STORE_ROOT_ENV } from "../store/constants.ts";
import { DIGEST_STREAM, forEachPartitionRecord } from "../store/state-digest.ts";
import { refuseArrivingShards } from "../store/store-only.ts";
import { storeLiesIn } from "../store/switch-facts.ts";
import { sameVaultPath } from "../state/layout.ts";
import { migratedMark } from "../store/lane-records.ts";
import { knownVaultId, migratedElsewhere, readMigrationBackup, storeVaultIds } from "./backup.ts";
import { describeUnseen, migrationDir, type UnseenShards } from "./journal.ts";
import { type CutWait, describeWait, firstMachineWait, mustWait } from "./migration-records.ts";
import type { RunPlace } from "./place.ts";

/** No id can be given to the marker; nothing was created. */
export class MarkerIdRefusedError extends Error {
  override readonly name = "MarkerIdRefusedError";
}

/**
 * The first line of each legacy log shard of the vault as a migrated item:
 * its key, and the checksum it has there. Not the oldest one alone: it may
 * be private, and imported where this machine does not look.
 */
function firstLogItems(vault: string): ReadonlyMap<string, string> {
  const items = new Map<string, string>();
  for (const { name, line } of firstLegacyLogLines(vault)) {
    try {
      const sum = sha256Hex(canonicalJson(JSON.parse(line)));
      items.set(`${BRAIN_ROOT_REL}/log/${name}#1`, sum);
    } catch {
      // a torn line is no item
    }
  }
  return items;
}

/**
 * The vault ids under which the store holds records made from `items`, and
 * the shards that could not be read in full and may hold more. A line this
 * machine quarantined is not one of them: a person gave it up on the
 * doctor's word, and it would refuse every other vault for good.
 */
function idsHolding(
  store: StoreHandle,
  at: RunPlace,
  items: ReadonlyMap<string, string>,
): { readonly ids: Set<string>; readonly unseen: UnseenShards } {
  const ids = new Set<string>();
  const unreadable: string[] = [];
  const partial: string[] = [];
  for (const partition of store.partitions) {
    forEachPartitionRecord(
      partitionDir(store.root, partition),
      {
        dirs: at.dirs,
        onUnreadable: ({ rel, incomplete }) => {
          if (rel.split("/")[0] === DIGEST_STREAM) return;
          (incomplete === true ? partial : unreadable).push(`${partition}/${rel}`);
        },
      },
      {
        record: (_shard, record) => {
          const mark = migratedMark(record);
          const id = mark?.vault?.vault_id;
          if (typeof id !== "string") return;
          if (items.get(mark!.key) === mark!.sum) ids.add(id);
        },
      },
    );
  }
  return { ids, unseen: { unreadable, partial } };
}

/** What to do about `wait` when the vault is not the one it concerns. */
function ifAnotherVault(wait: CutWait): string {
  if (wait.unfinished !== true) {
    return (
      "If it is another vault, try again once sync has finished. If those files will never come, " +
      `run \`o2b brain init\` once with ${STORE_ROOT_ENV} set to an empty folder, which gives the ` +
      "vault an id of its own. Never do that for the same vault: it would be imported twice. The " +
      "migration of the other vault into this store still waits for those files"
    );
  }
  return (
    `If it is another vault, finish the migration on ${wait.firstMachines.join(", ")} first, or, ` +
    "for a device that will never sync again, run `o2b store device retire <device-id>`, then " +
    "try again"
  );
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
 * another one, so there the first lines of the vault's log shards tell: one
 * imported under some id says that this vault has one. A store that is not here in full,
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
    if (inspection === null) {
      refuseArrivingShards(root, new Set());
      return null;
    }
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
    refuseArrivingShards(store.root, store.partitions);
    const elsewhere = migratedElsewhere(own, vault);
    const found = idsHolding(store, at, firstLogItems(vault));
    const holding = [...found.ids].filter((id) => id !== elsewhere);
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
          `vault, ${copy}. ${ifAnotherVault(wait)}`,
      );
    }
    const unseen = describeUnseen(found.unseen);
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
