/**
 * The store records that tell every machine where the migration of the
 * legacy layout stands (design D11, D11a, D14 item 1), all in the
 * `settings` stream of `shared` with `authority` `human` (the user ran the
 * migration):
 *
 *  - `migration-cohort` `{ authority, vault_id, devices }`: every device id
 *    found in the legacy tree at preflight, with no age limit. The legacy
 *    tree leaves the vault only once each of them has switched or retired,
 *    by a human or by silence (`cohort-status.ts`).
 *  - `migration-done` `{ authority, vault_id, device, cuts, imported }`: the
 *    first machine finished; `cuts` holds, per partition it holds, the
 *    digest cut (`state-digest.ts`) of the store right after the import.
 *  - `device-switched` `{ authority, vault_id, device, cuts? }`: this
 *    device moved to the store. A device holding its own record is
 *    store-only (D14). A later machine's record carries `cuts`, the digest
 *    cut of its own shards right before the switch.
 *
 * Every record the migration imports carries `migrated: { key, sum }` in
 * its body: the legacy item it came from (vault-relative path, and the
 * line for an append-only file) and the checksum of that item's content.
 * It is what makes a resumed migration skip what it already imported.
 *
 * The recorded switch and device facts (the cohort, switch and unswitch
 * kinds, which devices switched and which stay on the legacy layout) are
 * storage's (`../store/switch-facts.ts`), and so is the reading of the
 * `migrated` mark; this module consumes the same interpretation and takes
 * those names from there.
 */

import { statSync } from "node:fs";

import { AUTHORITY_FIELD, STORE_PARTITIONS, type StorePartition } from "../store-engine/index.ts";
import { BRAIN_ROOT_REL, STORE_VAULT_DIR } from "../fs/index.ts";
import { SETTING_SILENT_DEVICE_DAYS } from "../store/constants.ts";
import { latestRetirements } from "../store-engine/index.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { parseHlc } from "../store-engine/index.ts";
import { compareRecords, type StoreRecord } from "../store-engine/index.ts";
import { forEachPartitionRecord, type CutEntry } from "../store/state-digest.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { newestRecordOfEachDevice, type NewestRecords } from "../store/newest-records.ts";
import { partitionDir } from "../store-engine/index.ts";
import { stateDirsOf } from "../store/store-paths.ts";
import {
  LEGACY_DEVICE_FIELD,
  migratedMark,
  parseJournalVault,
  type JournalVault,
  type MigratedMark,
} from "../store/lane-records.ts";
import {
  DEVICE_SWITCHED_KIND,
  DEVICE_UNSWITCHED_KIND,
  MIGRATION_COHORT_KIND,
  MIGRATION_DONE_KIND,
  MIGRATION_STREAM,
  deviceSwitchedBody,
  isDeviceSwitched,
  isHuman,
  legacyDevices,
  returnedRetiredDeviceIds,
  sharedSettings,
  switchedDevices,
  type PartitionCut,
} from "../store/switch-facts.ts";

export {
  DEVICE_SWITCHED_KIND,
  DEVICE_UNSWITCHED_KIND,
  LEGACY_DEVICE_FIELD,
  MIGRATION_COHORT_KIND,
  MIGRATION_DONE_KIND,
  MIGRATION_STREAM,
  deviceSwitchedBody,
  isDeviceSwitched,
  legacyDevices,
  migratedMark,
  parseJournalVault,
  switchedDevices,
};
export type { JournalVault, MigratedMark, PartitionCut };

/** The legacy tree left the vault into a device-local archive (task 2.5). */
export const LEGACY_TREE_REMOVED_KIND = "legacy-tree-removed";

/** The record kinds of the migration, for the format document. */
export const MIGRATION_RECORD_KINDS = Object.freeze([
  MIGRATION_COHORT_KIND,
  MIGRATION_DONE_KIND,
  DEVICE_SWITCHED_KIND,
  DEVICE_UNSWITCHED_KIND,
  LEGACY_TREE_REMOVED_KIND,
] as const);

import type { HeldStore } from "./place.ts";

export { MIGRATED_FIELD } from "../store/constants.ts";

/** The `settings` shards of `shared` whose records this machine cannot all see. */
export interface UnseenSettingsShards {
  /**
   * Shards it cannot read at all (an I/O error, something that is no file
   * where a shard should be) or read before and cannot find now, as
   * `shared/<rel>`.
   */
  readonly unreadable: ReadonlyArray<string>;
  /**
   * Shards it read only in part (a record whose blob has not arrived, a
   * bad line in the middle, a newer format), as `shared/<rel>`.
   */
  readonly partial: ReadonlyArray<string>;
}

/**
 * The `settings` shards of `shared` that may hide a record. A record in
 * one (a cohort, a peer's switch) is invisible to every reader above, so
 * a decision that would lose data when such a record is missed (the
 * removal of the legacy tree) refuses while any is listed.
 */
export function unseenSettingsShards(store: HeldStore): UnseenSettingsShards {
  if (!store.partitions.has("shared")) return { unreadable: [], partial: [] };
  const unreadable: string[] = [];
  const partial: string[] = [];
  // Record by record, keeping none: only what cannot be read is named.
  forEachPartitionRecord(
    partitionDir(store.root, "shared"),
    {
      dirs: stateDirsOf(store),
      onUnreadable: ({ rel, incomplete }) => {
        if (rel.split("/")[0] !== MIGRATION_STREAM) return;
        (incomplete === true ? partial : unreadable).push(`shared/${rel}`);
      },
    },
    {},
  );
  return { unreadable: unreadable.toSorted(), partial: partial.toSorted() };
}

/** The human switch records a device wrote about itself, around one of its records. */
interface AroundRecord {
  /** The latest before the record, in fold order. */
  readonly last: StoreRecord | undefined;
  /** The first after it. */
  readonly next: StoreRecord | undefined;
}

/** The switch records of every device, read once, by a record of the device. */
function switchesAround(store: HeldStore): (record: StoreRecord) => AroundRecord {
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
 * A predicate over records: whether the device that wrote one was switched
 * to the store when it wrote it (its latest own human `device-switched` or
 * `device-unswitched` before the record, in fold order, is a switch). A
 * record written while switched is native to the store, never a
 * dual-written copy of a legacy item.
 */
export function writtenWhileSwitched(store: HeldStore): (record: StoreRecord) => boolean {
  const around = switchesAround(store);
  return (record) => around(record).last?.kind === DEVICE_SWITCHED_KIND;
}

/** Where the records of a store were written, as far as its switch records tell. */
export interface WrittenWhere {
  /**
   * The store alone holds what the record says: it was not imported, its
   * machine was switched when it wrote it, and no machine has rolled back
   * since: a rollback writes the store into the files again, and from there
   * on the files say what the pages hold.
   */
  readonly storeAlone: (record: StoreRecord) => boolean;
  /**
   * The machine of the record certainly kept its pages in files when it
   * wrote it. A machine knows all of its own switch records; of another
   * one the switch record may still be on its way, so only a switch that
   * followed the record proves it.
   */
  readonly besideFiles: (record: StoreRecord) => boolean;
}

/** {@link WrittenWhere} for `store`, its switch records read once. */
export function writtenWhere(store: HeldStore & { readonly device: string }): WrittenWhere {
  const around = switchesAround(store);
  const back = sharedSettings(store)
    .filter((r) => r.kind === DEVICE_UNSWITCHED_KIND && isHuman(r))
    .toSorted(compareRecords)
    .at(-1);
  return {
    storeAlone: (record) =>
      migratedMark(record) === null &&
      around(record).last?.kind === DEVICE_SWITCHED_KIND &&
      (back === undefined || compareRecords(record, back) > 0),
    besideFiles: (record) => {
      const { last, next } = around(record);
      if (last?.kind === DEVICE_SWITCHED_KIND) return false;
      return record.device === store.device || next?.kind === DEVICE_SWITCHED_KIND;
    },
  };
}

/**
 * Each device's newest own switch record this store holds (a human
 * `device-switched`, or the `device-unswitched` of a rollback, written by
 * the device about itself), in fold order. Whether it answers a migration
 * mark found in the legacy log is a question of age (`cohort-in-flight.ts`):
 * a record older than the mark is of an earlier migration of the device.
 */
export function newestSwitchRecords(store: HeldStore): Map<string, StoreRecord> {
  const out = new Map<string, StoreRecord>();
  for (const record of sharedSettings(store)) {
    if (record.kind !== DEVICE_SWITCHED_KIND && record.kind !== DEVICE_UNSWITCHED_KIND) continue;
    if (record.body["device"] !== record.device || !isHuman(record)) continue;
    const seen = out.get(record.device);
    if (seen === undefined || compareRecords(record, seen) > 0) out.set(record.device, record);
  }
  return out;
}

/** The `legacy-tree-removed` records this machine holds. */
export function legacyTreeRemovedRecords(store: StoreHandle): StoreRecord[] {
  return sharedSettings(store).filter((r) => r.kind === LEGACY_TREE_REMOVED_KIND && isHuman(r));
}

/**
 * Whether this run is to record the migration cohort. A `later` machine
 * leaves it to the first one. Any other run records its own, once, also
 * where the store holds the cohort of a device that rolled back or was
 * retired: {@link unfinishedMigrations} orders two runs by it. Not a run
 * that an earlier release stopped after it had imported: its cohort would
 * be newer than what it wrote, and say that it began later than it did.
 */
export function cohortRecordDue(store: StoreHandle, later: boolean): boolean {
  const settings = sharedSettings(store).filter(isHuman);
  const cohorts = settings.filter((r) => r.kind === MIGRATION_COHORT_KIND);
  if (cohorts.length === 0) return true;
  if (later) return false;
  const undone = new Map<string, StoreRecord>();
  for (const r of settings) if (r.kind === DEVICE_UNSWITCHED_KIND) keepBy(undone, r, 1);
  const last = undone.get(store.device);
  const ofThisRun = (r: StoreRecord): boolean =>
    r.device === store.device && (last === undefined || compareRecords(r, last) > 0);
  if (cohorts.some(ofThisRun)) return false;
  let imported = false;
  for (const partition of store.partitions) {
    forEachPartitionRecord(
      partitionDir(store.root, partition),
      { dirs: stateDirsOf(store), onUnreadable: () => {} },
      {
        record: (_shard, r) => {
          imported ||= ofThisRun(r) && migratedMark(r) !== null;
        },
      },
    );
  }
  return !imported;
}

/** Every device a human `migration-cohort` record names. */
export function cohortDevices(store: HeldStore): string[] {
  return [...cohortFirstSeen(store).keys()].toSorted();
}

/**
 * The clock (physical ms) of the earliest human `migration-cohort` record
 * naming each device: the stand-in evidence of a device that left no dated
 * trace (change stale-device-retirement, design D2).
 */
export function cohortFirstSeen(store: HeldStore): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of sharedSettings(store)) {
    if (r.kind !== MIGRATION_COHORT_KIND || !isHuman(r)) continue;
    const physical = parseHlc(r.hlc)?.physical;
    const listed = r.body["devices"];
    if (physical === undefined || !Array.isArray(listed)) continue;
    for (const d of listed) {
      if (typeof d !== "string") continue;
      const seen = out.get(d);
      if (seen === undefined || physical < seen) out.set(d, physical);
    }
  }
  return out;
}

/** The shared silence threshold in days (`migration.silent_device_days`; 0 is off). */
export function silenceThresholdDays(store: HeldStore): number {
  return settingValue(foldSettings(sharedSettings(store)), SETTING_SILENT_DEVICE_DAYS) as number;
}

/** The devices `records` show as switched, read from this machine's store. */
export function switchedDeviceIds(store: HeldStore): Set<string> {
  return switchedDevices(sharedSettings(store));
}

/** The `migration-done` records this machine holds, in file order. */
export function migrationDoneRecords(store: StoreHandle): StoreRecord[] {
  return sharedSettings(store).filter((r) => r.kind === MIGRATION_DONE_KIND && isHuman(r));
}

/**
 * The `migration-done` records still standing: one a later
 * `device-unswitched` of the same device follows (a run that was rolled
 * back) no longer counts as that device's completion, so its cut is never
 * reused by a new run of the device.
 */
export function standingDoneRecords(store: StoreHandle): StoreRecord[] {
  const settings = sharedSettings(store);
  const unswitched = settings.filter((r) => r.kind === DEVICE_UNSWITCHED_KIND && isHuman(r));
  return settings.filter(
    (r) =>
      r.kind === MIGRATION_DONE_KIND &&
      isHuman(r) &&
      !unswitched.some((u) => u.device === r.device && compareRecords(u, r) > 0),
  );
}

/** Bodies of the migration records, built in one place. */
export function cohortBody(vaultId: string | null, devices: ReadonlyArray<string>) {
  return { [AUTHORITY_FIELD]: "human", vault_id: vaultId, devices: [...devices] };
}

export function migrationDoneBody(input: {
  readonly vaultId: string | null;
  readonly device: string;
  readonly cuts: Partial<Record<StorePartition, PartitionCut>>;
  readonly imported: number;
}) {
  return {
    [AUTHORITY_FIELD]: "human",
    vault_id: input.vaultId,
    device: input.device,
    cuts: input.cuts,
    imported: input.imported,
  };
}

/**
 * Whether the device's current migration left no evidence of what it
 * wrote: no switch record of its own with a cut, and no `migration-done`
 * of its own (whose cut covers its import). Only evidence of the current
 * migration counts: a rollback (`device-unswitched`) ends the one before,
 * and its completion and cuts say nothing of what the switch after it
 * wrote. A first migration never rolled back keeps all of its evidence.
 */
function lacksCutEvidence(settings: ReadonlyArray<StoreRecord>, device: string): boolean {
  const own = (r: StoreRecord): boolean =>
    r.device === device && r.body["device"] === device && isHuman(r);
  const rollback = settings
    .filter((r) => r.kind === DEVICE_UNSWITCHED_KIND && own(r))
    .reduce<StoreRecord | null>(
      (latest, r) => (latest === null || compareRecords(r, latest) > 0 ? r : latest),
      null,
    );
  const current = (r: StoreRecord): boolean =>
    own(r) && (rollback === null || compareRecords(r, rollback) > 0);
  const cut = settings.some(
    (r) => r.kind === DEVICE_SWITCHED_KIND && current(r) && r.body["cuts"] !== undefined,
  );
  const done = settings.some((r) => r.kind === MIGRATION_DONE_KIND && current(r));
  return !cut && !done;
}

/**
 * The devices that switched as a later machine without saying which of
 * their records their migration wrote ({@link lacksCutEvidence}), among
 * those still waited on ({@link deviceStillWaitedOn}). A release before
 * 2.0.1 wrote such switch records; such a device records its cut at its
 * first start on 2.0.1 or later ({@link deviceSwitchedBody},
 * `recordOwnSwitchCut`, which asks {@link ownSwitchLacksCut}).
 */
export function devicesSwitchedWithoutCut(
  store: HeldStore,
  waitedOn: (device: string) => boolean = deviceStillWaitedOn(store),
): Set<string> {
  const settings = sharedSettings(store);
  const out = new Set<string>();
  for (const device of switchedDevices(settings)) {
    if (lacksCutEvidence(settings, device) && waitedOn(device)) out.add(device);
  }
  return out;
}

/**
 * Whether `store.device` itself switched without a cut of what its
 * migration wrote. A retirement does not change the answer: the device
 * that asks is running, and the record it writes brings it back
 * (`device-retirement.ts`), so the other machines wait for its cut again.
 */
export function ownSwitchLacksCut(store: StoreHandle): boolean {
  const settings = sharedSettings(store);
  return switchedDevices(settings).has(store.device) && lacksCutEvidence(settings, store.device);
}

/**
 * The one answer to "is this device still waited on" for everything that
 * holds the legacy tree for another device's records (the wait for its
 * switch record, the wait for the shards its cut names, and the wait for
 * the cut itself, `cohort-in-flight.ts`): every device is, except one a
 * human retired for good, a `device-retire` record and no record of the
 * device after it (the one "retired, then wrote again" rule,
 * `device-retirement.ts`; a device whose last record cannot be told counts
 * as returned). What a device gone for good wrote arrives or never will,
 * and waiting for it changes nothing; one that writes again is back and
 * waited on. Reads each device's newest record only when there is a
 * retirement to judge.
 */
export function deviceStillWaitedOn(
  store: HeldStore,
  read?: NewestRecords,
): (device: string) => boolean {
  const settings = sharedSettings(store);
  const retired = latestRetirements(settings);
  if (retired.size === 0) return () => true;
  const returned = returnedRetiredDeviceIds(settings, read ?? newestRecordOfEachDevice(store));
  return (device) => !retired.has(device) || returned.has(device);
}

/** The latest human `device-switched` record `store.device` wrote about itself, or null. */
export function latestOwnSwitch(store: StoreHandle): StoreRecord | null {
  let latest: StoreRecord | null = null;
  for (const r of sharedSettings(store)) {
    if (r.kind !== DEVICE_SWITCHED_KIND || !isHuman(r)) continue;
    if (r.device !== store.device || r.body["device"] !== store.device) continue;
    if (latest === null || compareRecords(r, latest) > 0) latest = r;
  }
  return latest;
}

/** The human `device-switched` records, each about its own device, that carry a cut. */
export function switchRecordsWithCuts(store: StoreHandle): StoreRecord[] {
  return sharedSettings(store).filter(
    (r) =>
      r.kind === DEVICE_SWITCHED_KIND &&
      isHuman(r) &&
      r.body["device"] === r.device &&
      r.body["cuts"] !== undefined,
  );
}

/*
 * What a machine waits for before it imports: the cuts of the migrations on
 * record, and the completion of a migration another device began.
 */

export interface CutWait {
  /** `<partition>/<shard>` entries the local store does not hold yet. */
  readonly missing: ReadonlyArray<string>;
  /** Partitions a completion record names that this machine does not hold. */
  readonly skipped: ReadonlyArray<StorePartition>;
  /** Devices whose `migration-done` this machine waited on. */
  readonly firstMachines: ReadonlyArray<string>;
  /**
   * Whether the wait is for the vault's identity marker: this vault has
   * none yet, and another device's migration named the vault it migrated
   * by one. If it is the same vault, sync delivers that marker; minting a
   * second one now would import the whole vault again (`journal-scope.ts`).
   */
  readonly marker?: boolean;
  /**
   * Whether the wait is for the completion of a migration: `firstMachines`
   * began to migrate into this store, and no record here says they finished
   * ({@link unfinishedMigrations}).
   */
  readonly unfinished?: boolean;
  /**
   * Set with `unfinished` when the store holds no record of `firstMachines`
   * at all: only the vault's synced log names their migration, which may
   * have gone into a store this machine never receives.
   */
  readonly onlyLogged?: boolean;
  /**
   * Set with `unfinished` when nothing names a migration of `firstMachines`:
   * their log ends here in a cut line that may be the one that does.
   */
  readonly cutLine?: boolean;
  /**
   * Set with `marker` when only the marks of imported records name the
   * vault, and no migration is on record.
   */
  readonly fromMarks?: boolean;
  /** Set with `marker` when the vault's id is known all the same: `o2b brain init` writes the marker again. */
  readonly markerKnown?: boolean;
  /** Set with `marker` when the vault has no `Brain/`: `o2b init --vault` connects this machine. */
  readonly noTree?: boolean;
  /** Set with `marker` when the marker left its vault with the legacy tree: sync does not bring it. */
  readonly markerLeft?: boolean;
  /**
   * The files of the vault that may be older than a text of the store that
   * has not arrived here. What the migration could import before it met them
   * is in the store.
   */
  readonly files?: ReadonlyArray<string>;
  /** Per device whose record's cut is not held in full, how many of its entries are missing. */
  readonly missingByDevice?: ReadonlyMap<string, number>;
}

function isCutEntry(value: unknown): value is CutEntry {
  if (value === null || typeof value !== "object") return false;
  const { shard, count, last } = value as Record<string, unknown>;
  return (
    typeof shard === "string" &&
    typeof last === "string" &&
    typeof count === "number" &&
    Number.isInteger(count) &&
    count >= 0
  );
}

/**
 * The per-partition cuts of a synced `migration-done` body, or null when
 * any part of it is not the shape this release writes (another device or
 * release wrote it, so nothing about it is trusted).
 */
function cutsOf(value: unknown): Array<[StorePartition, ReadonlyArray<CutEntry>]> | null {
  if (value === undefined) return [];
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const out: Array<[StorePartition, ReadonlyArray<CutEntry>]> = [];
  for (const [partition, cut] of Object.entries(value as Record<string, unknown>)) {
    if (!(STORE_PARTITIONS as ReadonlyArray<string>).includes(partition)) return null;
    const entries = (cut as { cut?: unknown } | null)?.cut;
    if (!Array.isArray(entries) || !entries.every(isCutEntry)) return null;
    out.push([partition as StorePartition, entries]);
  }
  return out;
}

/**
 * What the store still lacks of every `migration-done` cut it holds. An
 * entry is satisfied when the local shard holds at least the cut's record
 * count and the cut's last record id (shards only grow). A line this machine
 * quarantined counts as held, whichever record it was: a person gave it up,
 * and no wait brings it back. A partition this machine does not hold is
 * skipped and named. A cut whose shape this release cannot read is waited on
 * and named, never skipped.
 */
export function cutWait(store: StoreHandle, cache: CutShardCache = new Map()): CutWait {
  return recordsCutWait(store, migrationDoneRecords(store), cache, true);
}

/**
 * What the store still lacks of every migration cut it holds, in one read:
 * the first machine's `migration-done` cut, and the cut each later
 * machine's `device-switched` record carries (that device's own shards
 * right before its switch). `missingByDevice` names whose records have not
 * arrived; `firstMachines` names every device whose cut was judged.
 */
export function migrationCutWait(store: StoreHandle): CutWait {
  return recordsCutWait(
    store,
    [...migrationDoneRecords(store), ...switchRecordsWithCuts(store)],
    new Map(),
    false,
  );
}

/** What the store still lacks of the cuts `records` carry in their `cuts` body field. */
function recordsCutWait(
  store: StoreHandle,
  records: ReadonlyArray<StoreRecord>,
  cache: CutShardCache,
  quarantinedIsHeld: boolean,
): CutWait {
  const missing: string[] = [];
  const skipped = new Set<StorePartition>();
  const firstMachines = new Set<string>();
  const byDevice = new Map<string, number>();
  const miss = (entry: string, device: string): void => {
    missing.push(entry);
    byDevice.set(device, (byDevice.get(device) ?? 0) + 1);
  };
  // Every cut first: a shard is then read for its count and for only the
  // ids some cut ends on, never for every id it holds.
  const cuts: Array<[StorePartition, ReadonlyArray<CutEntry>, string]> = [];
  for (const done of records) {
    firstMachines.add(done.device);
    const parsed = cutsOf(done.body["cuts"]);
    if (parsed === null) {
      // A cut this release cannot read is waited on, never skipped: the
      // marks it stands for may not have arrived, and importing now would
      // import them twice. The entry names the record to look at.
      miss(`${done.kind} ${done.id} of ${done.device} (unreadable cut)`, done.device);
      continue;
    }
    for (const [partition, cut] of parsed) {
      if (!store.partitions.has(partition)) {
        skipped.add(partition);
        continue;
      }
      cuts.push([partition, cut, done.device]);
    }
  }
  const wanted = new Map<StorePartition, Set<string>>();
  for (const [partition, cut] of cuts) {
    const ids = wanted.get(partition) ?? new Set<string>();
    for (const entry of cut) ids.add(entry.last);
    wanted.set(partition, ids);
  }
  const local = new Map<StorePartition, Map<string, HeldShard>>();
  const shardsOf = (partition: StorePartition) => {
    let shards = local.get(partition);
    if (shards === undefined) {
      const want = wanted.get(partition) ?? new Set<string>();
      const wantKey = [...want].toSorted().join(",");
      const held = new Map<string, HeldShard>();
      // Record by record, keeping only each shard's count and the wanted
      // ids it holds; a shard whose file is unchanged since the last poll,
      // read for the same ids, is not read again.
      const known = cache.get(partition) ?? new Map<string, CachedCutShard>();
      const next = new Map<string, CachedCutShard>();
      // The stamp is taken before the shard is read: a shard that grows
      // while it is read carries a newer stamp and is read again.
      const stamps = new Map<string, string | null>();
      const reading = new Map<string, { count: number; ids: Set<string> }>();
      forEachPartitionRecord(
        partitionDir(store.root, partition),
        {
          dirs: stateDirsOf(store),
          onUnreadable: () => {},
          reuse: ({ rel, path }) => {
            const stamp = fileStampOf(path);
            stamps.set(rel, stamp);
            const hit = known.get(rel);
            if (stamp === null || hit === undefined || hit.stamp !== stamp) return false;
            if (hit.wanted !== wantKey) return false;
            next.set(rel, hit);
            held.set(rel, hit);
            return true;
          },
        },
        {
          record: (shard, record) => {
            let entry = reading.get(shard.rel);
            if (entry === undefined) {
              entry = { count: 0, ids: new Set<string>() };
              reading.set(shard.rel, entry);
            }
            entry.count += 1;
            if (want.has(record.id)) entry.ids.add(record.id);
          },
          shard: (totals) => {
            const read = reading.get(totals.rel) ?? { count: 0, ids: new Set<string>() };
            reading.delete(totals.rel);
            const entry = {
              stamp: stamps.get(totals.rel) ?? null,
              wanted: wantKey,
              count: read.count,
              ids: read.ids,
              quarantined: totals.quarantined,
            };
            if (entry.stamp !== null) next.set(totals.rel, entry);
            held.set(totals.rel, entry);
          },
        },
      );
      cache.set(partition, next);
      shards = held;
      local.set(partition, shards);
    }
    return shards;
  };
  for (const [partition, cut, device] of cuts) {
    const shards = shardsOf(partition);
    for (const entry of cut) {
      const held = shards.get(entry.shard);
      const givenUp = quarantinedIsHeld ? (held?.quarantined ?? 0) : 0;
      if (
        held === undefined ||
        held.count + givenUp < entry.count ||
        (givenUp === 0 && !held.ids.has(entry.last))
      ) {
        miss(`${partition}/${entry.shard}`, device);
      }
    }
  }
  return {
    missing: [...new Set(missing)].toSorted(),
    skipped: [...skipped].toSorted(),
    firstMachines: [...firstMachines].toSorted(),
    missingByDevice: byDevice,
  };
}

/** What a read of one shard found for the cuts. */
interface HeldShard {
  readonly count: number;
  /** The ids looked for that the shard holds. */
  readonly ids: Set<string>;
  /** Damaged lines this machine quarantined; no part of `count`. */
  readonly quarantined: number;
}

/** What a poll of {@link cutWait} knew of one shard, by the file's stamp. */
interface CachedCutShard extends HeldShard {
  readonly stamp: string | null;
  /** The ids the read looked for, sorted and joined: another set reads the shard again. */
  readonly wanted: string;
}

/** Per partition, per shard: what the last poll read. */
export type CutShardCache = Map<StorePartition, Map<string, CachedCutShard>>;

/** `size:mtimeMs:ctimeMs:ino` of a file, or null when it cannot be read. */
function fileStampOf(path: string): string | null {
  try {
    const stat = statSync(path);
    return `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}`;
  } catch {
    return null;
  }
}

/** How far a run is known to have come, in the order in which runs go on. */
export const RUN_STAGE = Object.freeze({
  /** It may have imported: records of it are here, or the log says that its import began. */
  importing: 0,
  /** Its release never wrote when an import began, or that line may be on its way: open. */
  unsaid: 1,
  /** It took its snapshot, and the log would say so if it had begun to import. */
  prepared: 2,
} as const);

export type RunStage = (typeof RUN_STAGE)[keyof typeof RUN_STAGE];

/** What the synced log says of the migrations of one device, a line at a time. */
export interface LoggedRun {
  readonly device: string;
  /** Set for this device when it has no run on record: it was set up again, or its state is lost. */
  readonly noRunHere?: boolean;
  /**
   * Set when a line cut at the end of the log is all there is: it may be the
   * one that says that the device took its snapshot, or any other.
   */
  readonly cutLine?: boolean;
  readonly lines: ReadonlyArray<{
    /** Epoch ms, or null when the line carries no readable time. */
    readonly at: number | null;
    readonly stage: RunStage;
  }>;
}

/** Where the run of a device stands and when it began. */
interface RunStart {
  readonly device: string;
  readonly stage: RunStage;
  /** Milliseconds: of its first record, or of the oldest line that puts it at that stage. */
  readonly at: number;
}

/**
 * Whether run `a` goes on and `b` waits for it, the same on every machine
 * that holds the log and the records of both. A run that may have imported
 * goes before one that has not, whenever they began: only its machine knows
 * what it wrote, and an import beside it would write that twice. Within a
 * stage the older one goes, then the lower device id. Of two runs whose
 * stage is unsaid neither goes on, since either may have finished.
 */
function goesFirst(a: RunStart, b: RunStart): boolean {
  if (a.stage !== b.stage) return a.stage < b.stage;
  if (a.stage === RUN_STAGE.unsaid) return false;
  return a.at !== b.at ? a.at < b.at : a.device < b.device;
}

/**
 * The other devices that began to migrate into this store without a record
 * here that says they finished, sorted. Their import marks, the cohort they
 * recorded or their lines in the synced log (`runs`) are here, and their
 * `migration-done` is not: it is still on its way, or their run stopped
 * half way. A machine that imported now would take itself for the first one
 * and import again whatever has not arrived.
 *
 * Not among them, once their records say so:
 *
 *  - a device that rolled its migration back since;
 *  - a device that had switched before it imported anything: it never
 *    migrated, and imported only late lines (`transition.ts`);
 *  - a device that switched as a later machine, once any completion is
 *    here: that completion's cut is what is waited for;
 *  - a device a person retired for good ({@link deviceStillWaitedOn});
 *  - a device whose run goes after this machine's own, still to be resumed
 *    ({@link goesFirst}): one of two that were stopped goes on, so they do
 *    not wait for each other for ever. So `runs` names this device too, and
 *    all its lines count, whichever attempt wrote them and whatever its
 *    clock said then: the other machine sees them all as well. Only a device
 *    that lost its run and its records goes ahead of no other import.
 */
export function unfinishedMigrations(
  store: StoreHandle,
  runs: ReadonlyArray<LoggedRun> = [],
): string[] {
  // A completion that stands makes this a later machine: the cuts decide.
  if (standingDoneRecords(store).length > 0) return [];
  const settings = sharedSettings(store);
  const completed = settings.some((r) => r.kind === MIGRATION_DONE_KIND && isHuman(r));
  const rolledBack = new Map<string, StoreRecord>();
  for (const r of settings) {
    if (r.kind === DEVICE_UNSWITCHED_KIND && isHuman(r)) keepBy(rolledBack, r, 1);
  }
  const current = (r: StoreRecord): boolean => {
    const undone = rolledBack.get(r.device);
    return undone === undefined || compareRecords(r, undone) > 0;
  };
  const switched = new Map<string, StoreRecord>();
  const cohorts = new Map<string, StoreRecord>();
  const imported = new Map<string, StoreRecord>();
  for (const r of settings) {
    if (!isHuman(r) || !current(r)) continue;
    if (r.kind === DEVICE_SWITCHED_KIND) keepBy(switched, r, -1);
    if (r.kind === MIGRATION_COHORT_KIND) keepBy(cohorts, r, -1);
  }
  for (const partition of store.partitions) {
    forEachPartitionRecord(
      partitionDir(store.root, partition),
      { dirs: stateDirsOf(store), onUnreadable: () => {} },
      {
        record: (_shard, r) => {
          if (migratedMark(r) !== null && current(r)) keepBy(imported, r, -1);
        },
      },
    );
  }
  const logged = new Map<string, RunStart>();
  for (const { device, lines } of runs) {
    // What a switched device did is told by its records.
    if (switched.has(device)) continue;
    const undone = rolledBack.get(device);
    const undoneAt = undone === undefined ? undefined : (parseHlc(undone.hlc)?.physical ?? 0);
    for (const { at, stage } of lines) {
      if (undoneAt !== undefined && (at === null || undoneAt >= at)) continue;
      const seen = logged.get(device);
      if (seen !== undefined && seen.stage < stage) continue;
      const same = seen?.stage === stage ? seen.at : Number.POSITIVE_INFINITY;
      // A line whose time cannot be read comes before every other.
      const oldest = Math.min(same, at ?? Number.NEGATIVE_INFINITY);
      logged.set(device, { device, stage, at: oldest });
    }
  }
  /** The oldest record of the run of `device`: its cohort, or what an earlier release imported. */
  const firstRecordOf = (device: string): StoreRecord | undefined =>
    cohorts.get(device) ?? imported.get(device);
  /** Where the run of `device` stands, or null when nothing here tells of one. */
  const startOf = (device: string): RunStart | null => {
    const record = firstRecordOf(device);
    // A record tells the time finer than the log, whose lines tell whole seconds.
    if (record === undefined) return logged.get(device) ?? null;
    return { device, stage: RUN_STAGE.importing, at: parseHlc(record.hlc)?.physical ?? 0 };
  };
  const own = switched.has(store.device) ? null : startOf(store.device);
  // Its log lines are all this device has left here: what it imported may
  // still be on its way back, so they put it ahead of no other import.
  const ownRunLost =
    firstRecordOf(store.device) === undefined &&
    runs.some(({ device, noRunHere }) => device === store.device && noRunHere === true);
  const out = new Set<string>();
  for (const device of new Set([...cohorts.keys(), ...imported.keys(), ...logged.keys()])) {
    const start = startOf(device);
    if (start === null) continue;
    const since = switched.get(device);
    const record = firstRecordOf(device);
    if (since !== undefined && record !== undefined) {
      if (completed || compareRecords(since, record) < 0) continue;
    }
    const mayPass = !ownRunLost || start.stage !== RUN_STAGE.importing;
    if (own !== null && mayPass && goesFirst(own, start)) continue;
    out.add(device);
  }
  out.delete(store.device);
  if (out.size === 0) return [];
  const waitedOn = deviceStillWaitedOn(store);
  return [...out].filter(waitedOn).toSorted();
}

/**
 * What a machine that has not migrated this vault waits for before it may
 * import: the rest of a completed migration's records, or the completion of
 * a migration another device began.
 */
export function firstMachineWait(
  store: StoreHandle,
  runs: ReadonlyArray<LoggedRun> = [],
  cache: CutShardCache = new Map(),
): CutWait {
  const cut = cutWait(store, cache);
  if (cut.missing.length > 0) return cut;
  // What is known to have begun decides first. A cut line may be of no
  // migration at all, so it puts this machine ahead of no other either.
  const unfinished = unfinishedMigrations(
    store,
    runs.filter((run) => run.cutLine !== true),
  );
  if (unfinished.length === 0) {
    if (!runs.some((run) => run.cutLine === true)) return cut;
    const cutLogs = unfinishedMigrations(store, runs);
    if (cutLogs.length === 0) return cut;
    return { ...cut, firstMachines: cutLogs, unfinished: true, cutLine: true };
  }
  const { newest, uncertain } = newestRecordOfEachDevice(store);
  const onlyLogged = !unfinished.some((device) => newest.has(device) || uncertain.has(device));
  return {
    ...cut,
    firstMachines: unfinished,
    unfinished: true,
    ...(onlyLogged ? { onlyLogged } : {}),
  };
}

/** Whether `wait` still names something to wait for. */
export function mustWait(wait: CutWait): boolean {
  return wait.missing.length > 0 || wait.unfinished === true || wait.marker === true;
}

/** Where a machine keeps the copy of the marker its migration made, below its state folder. */
const markerCopyOf = (storeId: string): string =>
  `stores/${storeId}/migration/backup/files/${BRAIN_ROOT_REL}/vault-id.json`;

/** What `wait` waits for, as one sentence. */
export function describeWait(wait: CutWait): string {
  const from = wait.firstMachines.join(", ") || "another device";
  if (wait.files !== undefined) {
    // Without their names or number: this sentence is also read where a private one may not be.
    return (
      "files of the vault wait, because a record of the brain store has not arrived in full and " +
      "may be a later one of them."
    );
  }
  if (wait.cutLine === true) {
    return (
      `waiting for the rest of the log of ${from}: it ends here in a line that is not whole, ` +
      "which may be the one that says that a migration of the vault into a brain store began there."
    );
  }
  if (wait.onlyLogged === true) {
    return (
      `waiting for the records of ${from}: the log of this vault says that it began to migrate ` +
      "the vault into a brain store, and the store here holds no record of it."
    );
  }
  if (wait.unfinished === true) {
    return (
      `waiting for the end of the migration ${from} began: what it imported is on record, and ` +
      "nothing here says that it finished."
    );
  }
  if (wait.marker === true) {
    return `this vault has no identity marker here, and the first migration (${from}) gave it one.`;
  }
  return (
    `waiting for the brain store files of the first migration (${from}) to arrive by sync: ` +
    `${wait.missing.length} shard(s) are missing or short (${wait.missing.slice(0, 5).join(", ")}` +
    `${wait.missing.length > 5 ? ", ..." : ""}).`
  );
}

/**
 * What to do about `wait` when what it waits for does not come by itself,
 * as whole sentences: the one text of the command, the refusals and the
 * notices.
 */
export function waitAdvice(wait: CutWait, storeId: string): string {
  const from = wait.firstMachines.join(", ") || "the other device";
  if (wait.files !== undefined) {
    return (
      "Let sync finish, then run the migration again. A last line that stays cut off holds " +
      "nothing up any more one hour after its file last changed on this machine; a record whose " +
      "text is missing holds the files up until the text is here, and the next run names its file."
    );
  }
  if (wait.cutLine === true) {
    return (
      "If sync is still bringing the log, run the migration again once it is here. If the line " +
      `stays as it is, ${from} was stopped while it wrote it: run \`o2b brain migrate-store\` ` +
      "there if it began to migrate, and `o2b brain note` with any text if it did not. After " +
      "either its log no longer ends there. Let sync bring the log, then run the migration " +
      "again. If that device will never sync again, run " +
      "`o2b store device retire <device-id> --force` here, then run the migration again. Retire " +
      "no other: what it imported and has not arrived is imported again here, and is in the " +
      "store twice if it arrives after all."
    );
  }
  if (wait.onlyLogged === true) {
    return (
      "If sync is still bringing the store's files, run the migration again once they are here. " +
      `If ${from} keeps its store outside the vault, sync never brings it: move it into the vault ` +
      "there with `o2b store move-into-vault`, let sync bring it, and set `store_root` on this " +
      `machine to the folder ${STORE_VAULT_DIR} of the vault. If the migration stopped half way on ` +
      `${from}, finish it there first. If it waits there for this machine in turn, run ` +
      "`o2b store device retire <device-id> --force` on one of the two machines only, migrate " +
      "that one, and let the other wait until sync has brought the store: with the command run " +
      "on both, everything would be in the store twice. If this machine is to keep a store of " +
      `its own, without the records of ${from}, run that command here. Then run the migration ` +
      "again."
    );
  }
  if (wait.unfinished === true) {
    return (
      "If sync is still bringing the store's files, run the migration again once they are here. " +
      `If the migration stopped half way on ${from}, finish it there first. If that device ` +
      "will never sync again, run `o2b store device retire <device-id>`, then run the migration " +
      "again. Retire no other: what it imported and has not arrived is imported again here, and " +
      "is in the store twice if it arrives after all."
    );
  }
  if (wait.marker !== true) {
    return (
      "Run the migration again once they arrive. Nothing is lost while it waits: a machine that " +
      "has not migrated yet keeps working on its files."
    );
  }
  if (wait.noTree === true) {
    return (
      `This vault has no ${BRAIN_ROOT_REL}/ folder: if its brain is already in the store, connect ` +
      "this machine with `o2b init --vault` instead."
    );
  }
  if (wait.markerKnown === true) {
    return wait.markerLeft === true
      ? "The marker left that vault with its legacy tree, so sync does not bring it, but the " +
          "store tells which vault this is: run `o2b brain migrate-store`."
      : `Run the migration again once sync delivers it. If the ${BRAIN_ROOT_REL}/ folder was ` +
          "deleted on that device, sync brings nothing: run `o2b brain init`, which writes the " +
          "marker again with the id the store records, then run the migration again.";
  }
  return (
    (wait.markerLeft === true
      ? "The marker left that vault with its legacy tree, so sync does not bring it. "
      : "Run the migration again once sync delivers it. If it does not come, copy it by hand. ") +
    `If this is the same vault, copy vault-id.json into its ${BRAIN_ROOT_REL}/ folder, from the ` +
    `${BRAIN_ROOT_REL}/ folder of ${from} or from the copy its migration keeps in the state ` +
    `folder of Open Second Brain there (${markerCopyOf(storeId)}). If this is another vault, ` +
    "give it its own marker with `o2b brain init`. Then run the migration again."
  );
}

/** A machine that may not import yet; nothing was imported, unless its wait names `files`. */
export class MigrationWaitingError extends Error {
  override readonly name = "MigrationWaitingError";
  constructor(
    readonly wait: CutWait,
    storeId: string,
  ) {
    super(`${describeWait(wait)} ${waitAdvice(wait, storeId)}`);
  }
}

/** Keep `record` for its device when it is the newest (`side` 1) or the oldest (`side` -1) seen. */
function keepBy(into: Map<string, StoreRecord>, record: StoreRecord, side: 1 | -1): void {
  const seen = into.get(record.device);
  if (seen === undefined || compareRecords(record, seen) * side > 0)
    into.set(record.device, record);
}
