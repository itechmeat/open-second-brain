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
 */

import { AUTHORITY_FIELD, DEVICE_RETIRE_KIND, type StorePartition } from "../store-engine/index.ts";
import { returnedAfterRetirement } from "./device-retirement.ts";
import { compareRecords, type StoreRecord } from "../store-engine/index.ts";
import { VAULT_ID_FIELD } from "./constants.ts";
import { newestRecordOfEachDevice, type NewestRecords } from "./newest-records.ts";
import { readStreamRecords } from "./read/stream-read.ts";
import type { CutEntry } from "./digest-streams.ts";
import type { ReadableStore } from "./store-handle.ts";
import { stateDirsOf, type StateDirs } from "./store-paths.ts";
import { isPathInsideResolved } from "../fs/index.ts";

export const MIGRATION_COHORT_KIND = "migration-cohort";
/** The first machine to migrate finished; its cut names what it wrote. */
export const MIGRATION_DONE_KIND = "migration-done";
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

/** The human switch records a device wrote about itself, around one of its records. */
export interface AroundRecord {
  /** The latest before the record, in fold order. */
  readonly last: StoreRecord | undefined;
  /** The first after it. */
  readonly next: StoreRecord | undefined;
}

/** The switch records of every device, read once, by a record of the device. */
export function switchesAround(store: ReadableStore): (record: StoreRecord) => AroundRecord {
  const marks = new Map<string, StoreRecord[]>();
  for (const record of sharedSettings(store)) {
    if (record.kind !== DEVICE_SWITCHED_KIND && record.kind !== DEVICE_UNSWITCHED_KIND) continue;
    if (record.body["device"] !== record.device || !isHuman(record)) continue;
    marks.set(record.device, [...(marks.get(record.device) ?? []), record]);
  }
  for (const list of marks.values()) list.sort(compareRecords);
  return (record) => {
    const own = marks.get(record.device) ?? [];
    const next = own.find((mark) => compareRecords(mark, record) >= 0);
    return { last: own.findLast((mark) => compareRecords(mark, record) < 0), next };
  };
}

/**
 * Whether the machine of `record` certainly kept its pages in files when it
 * wrote it. The machine `device` knows all of its own switch records; of
 * another one the switch record may still be on its way, so only a switch
 * that followed the record proves it.
 */
export function wroteBesideFiles(
  record: StoreRecord,
  { last, next }: AroundRecord,
  device: string | null,
): boolean {
  if (last?.kind === DEVICE_SWITCHED_KIND) return false;
  return record.device === device || next?.kind === DEVICE_SWITCHED_KIND;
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

/** The ids of the vaults the migrations in `settings` were of: what a cohort or a completion names. */
export function migratedVaultIds(settings: Iterable<StoreRecord>): Set<string> {
  const out = new Set<string>();
  for (const r of settings) {
    if (r.kind !== MIGRATION_COHORT_KIND && r.kind !== MIGRATION_DONE_KIND) continue;
    const id = r.body[VAULT_ID_FIELD];
    if (isHuman(r) && typeof id === "string") out.add(id);
  }
  return out;
}

/** Whether `store` lies in `vault`, and so serves that vault alone. */
export function storeLiesIn(store: Pick<ReadableStore, "root">, vault: string): boolean {
  return isPathInsideResolved(store.root, vault, process.platform);
}

/**
 * The id `store` tells of `vault`, which has no identity marker here, or
 * null when it tells none. A store that lies in the vault serves that vault
 * alone, so the one id its migrations name is this vault's. A store outside
 * may serve another vault, and two ids leave open which one this is.
 *
 * The store's part of the one rule for a vault's id: its marker, then what
 * this machine recorded of it (`store-migration/backup.ts` `knownVaultId`),
 * then this.
 */
export function recordedVaultId(
  store: ReadableStore,
  vault: string,
  settings?: Iterable<StoreRecord>,
): string | null {
  if (!storeLiesIn(store, vault)) return null;
  const ids = migratedVaultIds(settings ?? sharedSettings(store));
  const [only] = ids;
  return ids.size === 1 ? only! : null;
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
