/**
 * The recorded switch and device facts of the brain store (design
 * Decision 2 of the change `decouple-storage-and-diagnostics`): which
 * devices switched to the store, which are still on the legacy layout,
 * and the body of a switch record. Storage owns reading them; the
 * migration (`../store-migration/migration-records.ts`) consumes the
 * same interpretation and takes these names from here. All of them are
 * records of the `settings` stream of `shared` with `authority` `human`:
 *
 *  - `migration-cohort` `{ authority, vault_id, devices }`: every device id
 *    found in the legacy tree at preflight.
 *  - `device-switched` `{ authority, vault_id, device, cuts? }`: this
 *    device moved to the store. A device holding its own record is
 *    store-only (D14).
 *  - `device-unswitched`: a rollback took the device back to the legacy
 *    layout.
 *
 * Beside them stands the `migrated` mark of an imported record: which legacy
 * item it came from, read by the migration and by the origin of a topic
 * candidate.
 */

import {
  AUTHORITY_FIELD,
  DEVICE_RETIRE_KIND,
  MIGRATED_FIELD,
  type StorePartition,
} from "./constants.ts";
import { isRecordRelPath } from "../record-path.ts";
import { returnedAfterRetirement } from "./device-retirement.ts";
import { compareRecords, type StoreRecord } from "./envelope.ts";
import { newestRecordOfEachDevice, type NewestRecords } from "./newest-records.ts";
import { readStreamRecords } from "./read/stream-read.ts";
import type { CutEntry } from "./digest-streams.ts";
import type { ReadableStore } from "./store-handle.ts";
import { stateDirsOf, type StateDirs } from "./store-paths.ts";

export const MIGRATION_COHORT_KIND = "migration-cohort";
export const DEVICE_SWITCHED_KIND = "device-switched";
/** A rollback took the device back to the legacy layout (task 2.6). */
export const DEVICE_UNSWITCHED_KIND = "device-unswitched";

/** The stream the migration records go to. */
export const MIGRATION_STREAM = "settings";

/** The cut of one partition, as `migration-done` carries it. */
export interface PartitionCut {
  readonly cut: ReadonlyArray<CutEntry>;
  readonly cut_hash: string;
}

/**
 * Every record of the `settings` stream of `shared`, as this machine holds
 * it. Only that stream is read: the store-only predicate asks this on
 * every write of a machine that is not (yet) switched, and reading the
 * whole partition to keep one stream made every write cost as much as the
 * whole store (every continuity row verified, per call).
 */
export function sharedSettings(
  store: ReadableStore,
  dirs: StateDirs | undefined = stateDirsOf(store),
): StoreRecord[] {
  if (!store.partitions.has("shared")) return [];
  return [
    ...readStreamRecords(store.root, "shared", { stream: MIGRATION_STREAM }, { dirs }).records,
  ];
}

/**
 * The retired devices this machine sees writing again after their latest
 * human retirement, over every held partition (the doctor's
 * `store-device-retired-returned` reads the same rule,
 * `store/device-retirement.ts`).
 */
export function returnedRetiredDeviceIds(
  settings: ReadonlyArray<StoreRecord>,
  read: NewestRecords,
): Set<string> {
  // The rule reads each device's last record and the retirements: the
  // retirements are records of the shared settings, and each device's last
  // record is the one a fold of every record finds (`newest-records.ts`).
  // A device whose last record this machine cannot tell (a shard it could
  // not read) counts as returned: it stays in the cohort and holds the
  // legacy tree in place, never "retired" on a read that may be short.
  const retirements = settings.filter((r) => r.kind === DEVICE_RETIRE_KIND);
  const returned = new Set(
    returnedAfterRetirement([...retirements, ...read.newest.values()]).map((r) => r.device),
  );
  // Only a human retirement takes a device out of the cohort, so only one
  // is held in it by a read that may be short.
  for (const r of retirements) {
    if (!isHuman(r)) continue;
    const device = r.body["device"];
    if (typeof device === "string" && read.uncertain.has(device)) returned.add(device);
  }
  return returned;
}

export function isHuman(record: StoreRecord): boolean {
  return record.body[AUTHORITY_FIELD] === "human";
}

/**
 * The devices `records` show as switched to the store: for each device,
 * the latest of its own human `device-switched` and `device-unswitched`
 * records (written by the device, about itself) is a switch. A rollback
 * writes `device-unswitched` after the switch it undoes. Pure, so a
 * caller that already read the records answers for every device at once.
 */
export function switchedDevices(records: Iterable<StoreRecord>): Set<string> {
  const latest = new Map<string, StoreRecord>();
  for (const record of records) {
    if (record.kind !== DEVICE_SWITCHED_KIND && record.kind !== DEVICE_UNSWITCHED_KIND) continue;
    if (record.body["device"] !== record.device || !isHuman(record)) continue;
    const seen = latest.get(record.device);
    if (seen === undefined || compareRecords(record, seen) > 0) latest.set(record.device, record);
  }
  const out = new Set<string>();
  for (const [device, record] of latest) if (record.kind === DEVICE_SWITCHED_KIND) out.add(device);
  return out;
}

/**
 * Whether `deviceId` has switched to the store: the store holds its own
 * `device-switched` record, not undone by a later `device-unswitched`.
 * The store-only write path reads this.
 */
export function isDeviceSwitched(
  store: ReadableStore,
  deviceId: string,
  dirs?: StateDirs,
): boolean {
  return switchedDevices(sharedSettings(store, dirs)).has(deviceId);
}

/**
 * The devices still on the legacy layout (design D11a): every device of
 * the migration cohort, and every device id `seen` in legacy shard names,
 * minus the devices that recorded `device-switched` and the devices a
 * human retired (`device-retire`).
 */
export function legacyDevices(
  store: ReadableStore,
  seen: ReadonlyArray<string>,
  read: NewestRecords = newestRecordOfEachDevice(store),
): string[] {
  const records = sharedSettings(store);
  const devices = new Set(seen);
  for (const r of records) {
    if (r.kind !== MIGRATION_COHORT_KIND || !isHuman(r)) continue;
    const listed = r.body["devices"];
    if (Array.isArray(listed)) for (const d of listed) if (typeof d === "string") devices.add(d);
  }
  // A retired device leaves the cohort, unless it wrote again after its
  // latest retirement: then it is back, and holds the gate until it
  // switches or is retired again.
  const returned = returnedRetiredDeviceIds(records, read);
  for (const r of records) {
    if (!isHuman(r)) continue;
    const device = r.body["device"];
    if (typeof device !== "string") continue;
    if (r.kind === DEVICE_RETIRE_KIND && !returned.has(device)) devices.delete(device);
  }
  for (const device of returned) devices.add(device);
  // A device that switched and was rolled back is on the legacy layout again.
  const switched = switchedDevices(records);
  for (const device of devices) if (switched.has(device)) devices.delete(device);
  return [...devices].toSorted();
}

/**
 * A later machine passes `cuts`: the digest cut of its own shards, taken
 * right before its switch record, so a machine that removes the legacy
 * tree can tell that the records its migration wrote have arrived, not
 * only the switch record (`cohort-in-flight.ts`). The first machine's
 * `migration-done` cut covers its import; a first machine whose run was
 * resumed after that record passes its own cut too, for what it imported
 * since. A device that switched on a release that wrote no cut records
 * one more switch with its cut at its next start (`recordOwnSwitchCut`).
 */
export function deviceSwitchedBody(
  vaultId: string | null,
  device: string,
  cuts?: Partial<Record<StorePartition, PartitionCut>>,
) {
  return {
    [AUTHORITY_FIELD]: "human",
    vault_id: vaultId,
    device,
    ...(cuts !== undefined ? { cuts } : {}),
  };
}

/** The body field naming the device whose legacy shard an item came from. */
export const LEGACY_DEVICE_FIELD = "legacy_device";

/** A vault as the journal and a `migrated` mark record it (`../store-migration/journal-scope.ts`). */
export interface JournalVault {
  readonly vault_id: string | null;
  readonly path_sum: string;
}

/** A journal identity read from untrusted JSON, or null. */
export function parseJournalVault(value: unknown): JournalVault | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const { vault_id, path_sum } = value as Record<string, unknown>;
  if (typeof path_sum !== "string") return null;
  return { vault_id: typeof vault_id === "string" ? vault_id : null, path_sum };
}

/**
 * The `migrated` field of an imported record: the item key, its content
 * checksum, and which of the item's records this is (`part` of `parts`),
 * so an item whose records were only partly written is completed.
 */
export interface MigratedMark {
  readonly key: string;
  readonly sum: string;
  readonly part: number;
  readonly parts: number;
  /** The vault the item came from (`../store-migration/journal-scope.ts`); null in a mark written before it was recorded. */
  readonly vault: JournalVault | null;
}

/**
 * The legacy item an imported record came from, or null. A key that is no
 * record path (`record-path.ts`: `..`, absolute, backslashes and the rest)
 * is no mark: the rollback writes an imported record back at its key, and
 * a synced peer can write any key.
 */
export function migratedMark(record: StoreRecord): MigratedMark | null {
  const mark = record.body[MIGRATED_FIELD];
  if (mark === null || typeof mark !== "object" || Array.isArray(mark)) return null;
  const { key, sum, part, parts, vault } = mark as Record<string, unknown>;
  if (!isRecordRelPath(key) || typeof sum !== "string") return null;
  const count = Number.isInteger(parts) && (parts as number) > 0 ? (parts as number) : 1;
  const index = Number.isInteger(part) && (part as number) >= 0 ? (part as number) : 0;
  return {
    key,
    sum,
    part: Math.min(index, count - 1),
    parts: count,
    vault: parseJournalVault(vault),
  };
}
