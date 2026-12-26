/**
 * The legacy batch writer of the brain store, as an adapter over the
 * store engine (`src/core/store-engine/`): one clock reservation, blobs
 * complete before lines, one write and fsync per shard under its lock,
 * exactly as this file behaved when it held the implementation. The
 * engine handle a descriptor writes through is opened from the
 * descriptor at its first append (or adopted from the legacy open) and
 * kept while the descriptor is unchanged; the per-call clock and the
 * `afterShard` fault hook ride on it through a delegating cell, because
 * appends are synchronous.
 *
 * This file also holds {@link storeWriteAdmission}, the one production
 * admission of the engine's writable open: test isolation, the freeze
 * lookup for the content lane (the audit lane's store writes and the
 * migration `settings` stream exempt), and the recorded store
 * requirements, in that order.
 */

import { basename, dirname } from "node:path";

import { assertKindsAllowed } from "./requirement-gate.ts";
import {
  appendRecords as appendRecordsEngine,
  appendedBeforeFailure as appendedBeforeFailureEngine,
  maxHlc,
  noteObservedClock as noteEngineFloor,
  openStore as openStoreEngine,
  PartitionUnavailableError,
  RecordTooLargeError,
  StoreIdentityError,
  StoreOpenError,
  type AppendResult as EngineAppendResult,
  type Hlc,
  type StoreContext,
  type StoreHandle as EngineStoreHandle,
  type StoreResources,
  type WriteAdmission,
} from "../store-engine/index.ts";
import {
  legacyStoreResources,
  observedClockFloor as legacyObservedClockFloor,
} from "./clock-floor.ts";
import type { StorePartition } from "../store-engine/index.ts";
import { withLocalLock } from "./local-lock.ts";
import { processLockHeld } from "./process-lock.ts";
import { assertStoreTargetNotFrozen } from "./content-write-gates.ts";
import { isAuditLaneStoreWrite, isViewLogStoreWrite } from "./freeze-gate.ts";
import { followRelocation } from "./relocation-target.ts";
import { waitForRelocation } from "./relocation-marker.ts";
import type { StoreHandle } from "./store-handle.ts";

export type { StoreHandle };
import { nativeStorePath } from "./store-paths.ts";
import type { StreamRef } from "../store-engine/index.ts";
import { assertIsolatedTestWrite } from "./test-isolation.ts";
import { newUlid } from "./ulid.ts";

/** The store engine's error classes, re-exported by name so both interfaces share one constructor. */
export { PartitionUnavailableError, RecordTooLargeError };

/** What a writer appends. */
export interface AppendInput extends StreamRef {
  readonly partition: StorePartition;
  readonly kind: string;
  readonly agent: string;
  readonly scope?: string | null;
  readonly topic?: string | null;
  readonly body: Readonly<Record<string, unknown>>;
}

export interface AppendOptions {
  /** Wall clock for the send rule (default: `Date.now`). */
  readonly now?: () => number;
  /**
   * Called after each shard's lines of a batch are written and its lock
   * released: a fault-injection point for the crash tests; writers never
   * set it.
   */
  readonly afterShard?: () => void;
}

export interface AppendResult {
  /** The record with its full body. */
  readonly record: EngineAppendResult["record"];
  /** The shard the line went to. */
  readonly path: string;
  /** The shard path relative to its partition, with `/` separators. */
  readonly rel: string;
  /** Whether the body was spilled into a blob. */
  readonly spilled: boolean;
}

/**
 * The one production admission of a writable engine open: test
 * isolation, the freeze lookup of the content lane, and the recorded
 * requirements. The freeze lookup reads the marker of the store being
 * written, in its own device-local state, without settling it, so it
 * moves no file from inside an append, and still refuses when a marker
 * waits at a source the settling lookup would adopt or restore
 * ({@link assertStoreTargetNotFrozen}). A batch
 * made only of audit-lane store writes ({@link isAuditLaneStoreWrite},
 * the shared list the vault-side audit lane derives from), view records
 * of the `log` stream ({@link isViewLogStoreWrite}) or records of the
 * migration `settings` stream is exempt, as the legacy appender froze
 * none of them; the freeze of the settings writers stays above the door,
 * and the view writer never had one. Returns literal `true` only after
 * every check succeeds; a refusal propagates as it was thrown.
 */
export function storeWriteAdmission(): WriteAdmission {
  return {
    assertWriteAllowed: (target, inputs) => {
      assertIsolatedTestWrite();
      if (!inputs.every((input) => freezeExempt(input.stream, input.kind))) {
        assertStoreTargetNotFrozen(target.deviceStateDir, target.storeId);
      }
      assertKindsAllowed(target.deviceStateDir, inputs);
      return true;
    },
  };
}

/** Whether one store record is written while frozen, as the legacy appender wrote it. */
function freezeExempt(stream: string, kind: string): boolean {
  return (
    stream === "settings" ||
    isAuditLaneStoreWrite(stream, kind) ||
    isViewLogStoreWrite(stream, kind)
  );
}

/** The engine handle one legacy descriptor writes through, with its per-call cells. */
export interface EngineHandleEntry {
  handle: EngineStoreHandle | null;
  fingerprint: string;
  /** The legacy resource object the handle was opened over; renewed resources reopen it. */
  resources: StoreResources | null;
  now: () => number;
  afterShard: (() => void) | undefined;
}

const entries = new WeakMap<object, EngineHandleEntry>();

/** The entry of `descriptor`, created empty on first use. */
export function engineHandleEntry(descriptor: object): EngineHandleEntry {
  let entry = entries.get(descriptor);
  if (entry === undefined) {
    entry = {
      handle: null,
      fingerprint: "",
      resources: null,
      now: () => Date.now(),
      afterShard: undefined,
    };
    entries.set(descriptor, entry);
  }
  return entry;
}

/**
 * The stores state directory a descriptor's device state directory
 * implies. The engine keeps a store's clock, locks and requirements in
 * `<stores state>/<store id>`, so a device state directory of another
 * shape is refused rather than replaced by an ambient one: writing under
 * a directory the descriptor did not name would leave a writer that uses
 * the named one without a shared clock or shard lock.
 */
function storesDirOf(store: StoreHandle): string {
  const deviceStateDir = nativeStorePath(store.deviceStateDir);
  if (basename(deviceStateDir) !== store.storeId) {
    throw new StoreOpenError(
      `the device state directory ${deviceStateDir} is not named for store ` +
        `${store.storeId}; the record was not written`,
    );
  }
  return dirname(deviceStateDir);
}

function fingerprint(store: StoreHandle): string {
  return [
    nativeStorePath(store.root),
    store.storeId,
    store.device,
    nativeStorePath(store.deviceStateDir),
    [...store.partitions].toSorted().join(","),
  ].join("\n");
}

/** Adopt an engine handle opened for `descriptor` (the legacy open). */
export function adoptEngineHandle(descriptor: object, handle: EngineStoreHandle): void {
  const entry = engineHandleEntry(descriptor);
  entry.handle = handle;
  entry.fingerprint = fingerprint(descriptor as StoreHandle);
  entry.resources = legacyStoreResources();
}

/**
 * Open an engine handle for a legacy caller: the one construction of
 * the production writable context (legacy resources, the delegating
 * clock and shard hook of `entry`, the host locks and the one
 * admission). The legacy open and the appender both reach the door
 * through here, so the context is built in exactly one place.
 */
export function openLegacyEngineHandle(args: {
  readonly root: string;
  readonly storesStateDir: string;
  readonly device: string;
  readonly entry: EngineHandleEntry;
}): EngineStoreHandle {
  const { entry } = args;
  const context: StoreContext = {
    root: args.root,
    storesStateDir: args.storesStateDir,
    resources: legacyStoreResources(),
    now: () => entry.now(),
    prefixTrust: "off",
    device: args.device,
    withLock: (target, fn, budgetMs) => withLocalLock(target, fn, budgetMs),
    processLockHeld: (target) => processLockHeld(target),
    awaitProcessLock: (target) => waitForRelocation(dirname(target)),
    processId: process.pid,
    ...storeWriteAdmission(),
    // The machine's own time, where the clock of the store stands ahead of it.
    nextRecordId: (physicalMs) => newUlid(Math.min(physicalMs, entry.now())),
    onShardAppended: () => entry.afterShard?.(),
  };
  return openStoreEngine(context);
}

/** Open the engine handle `entry` delegates its clock and shard hook to. */
function openFor(store: StoreHandle, entry: EngineHandleEntry): EngineStoreHandle {
  return openLegacyEngineHandle({
    root: nativeStorePath(store.root),
    storesStateDir: storesDirOf(store),
    device: store.device,
    entry,
  });
}

/**
 * The adopted or freshly opened engine handle for `store`, reopened
 * when the descriptor changed or when the legacy resources were renewed
 * under it (a renewed resource object closes the handles opened over
 * the old one, so keeping it would refuse every later append).
 */
function engineHandleFor(store: StoreHandle): {
  entry: EngineHandleEntry;
  handle: EngineStoreHandle;
} {
  const entry = engineHandleEntry(store);
  const current = fingerprint(store);
  const resources = legacyStoreResources();
  if (entry.handle !== null && entry.fingerprint === current && entry.resources === resources) {
    return { entry, handle: entry.handle };
  }
  if (entry.handle !== null) {
    try {
      entry.handle.close();
    } catch {
      // A handle being replaced is dropped either way.
    }
    entry.handle = null;
  }
  const handle = openFor(store, entry);
  if (handle.storeId !== store.storeId) {
    // The root holds another store now: the descriptor confers no write to it.
    handle.close();
    throw new StoreIdentityError(
      `the brain store at ${handle.root} is store ${handle.storeId}, not store ` +
        `${store.storeId} this writer opened; the record was not written`,
    );
  }
  entry.handle = handle;
  entry.fingerprint = current;
  entry.resources = resources;
  return { entry, handle };
}

/**
 * Carry the floor the legacy reader raised into the key the engine
 * handle reads: the newer of the floor kept by root and the one kept for
 * the store the root names now (keyed by this process's stores state
 * directory), at the descriptor's root, at the root the handle found the
 * store at, and at the root the store moved to from there, where the
 * engine settles the write. A root whose identity cannot be read at write
 * time keeps the floor of what this process read from it.
 */
function bridgeFloor(store: StoreHandle, handle: EngineStoreHandle): void {
  const own = nativeStorePath(store.root);
  const roots = new Set([own, handle.root]);
  const followed = followRelocation(handle.root, handle.storeId);
  if (followed.kind === "moved") roots.add(nativeStorePath(followed.to));
  let floor: Hlc | null = null;
  const storesDir = storesDirOf(store);
  for (const root of roots) {
    const seen = legacyObservedClockFloor(root, { storesStateDir: storesDir });
    if (seen !== null) floor = floor === null ? seen : maxHlc(floor, seen);
  }
  if (floor === null) return;
  for (const root of roots) {
    noteEngineFloor(
      legacyStoreResources(),
      { root, storesStateDir: storesDir, storeId: handle.storeId },
      floor,
    );
  }
}

/** Append one record to this device's shard of the given stream. */
export function appendRecord(
  store: StoreHandle,
  input: AppendInput,
  options: AppendOptions = {},
): AppendResult {
  return appendRecords(store, [input], options)[0]!;
}

/**
 * Append several records, in order, as one batch through the engine.
 * A batch refused for a partition this machine does not hold writes
 * nothing. A batch that throws after some shards were written throws
 * the error as it is; {@link appendedBeforeFailure} of that error
 * names the records already written.
 */
export function appendRecords(
  store: StoreHandle,
  inputs: ReadonlyArray<AppendInput>,
  options: AppendOptions = {},
): AppendResult[] {
  if (inputs.length === 0) return [];
  // A test runner without the suite's preload never writes a store, and
  // never opens the engine handle (which would refresh format copies).
  assertIsolatedTestWrite();
  // The descriptor's partitions bound the batch, as the legacy writer
  // bound it: a descriptor narrowed to fewer partitions than the store
  // holds writes none of the others.
  for (const input of inputs) {
    if (!store.partitions.has(input.partition)) {
      throw new PartitionUnavailableError(input.partition, nativeStorePath(store.root));
    }
  }
  const { entry, handle } = engineHandleFor(store);
  bridgeFloor(store, handle);
  const previousNow = entry.now;
  const previousAfterShard = entry.afterShard;
  entry.now = options.now ?? (() => Date.now());
  entry.afterShard = options.afterShard;
  try {
    return appendRecordsEngine(handle, inputs);
  } finally {
    entry.now = previousNow;
    entry.afterShard = previousAfterShard;
  }
}

/**
 * The results of the records a failed batch wrote before it threw
 * `err`, by input index (undefined for a record it did not write), or
 * null when it wrote none.
 */
export function appendedBeforeFailure(
  err: unknown,
): ReadonlyArray<AppendResult | undefined> | null {
  return appendedBeforeFailureEngine(err);
}
