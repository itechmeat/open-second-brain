/**
 * Resource objects (design Decision 3): the volatile facts that outlive one
 * handle and are shared by the handles and path reads a composition
 * relates. One object holds the receive floors of the stores it saw and
 * the verified-prefix memory with its counters. Nothing of it lives at
 * module scope: two objects never see each other's facts, and closing one
 * drops what it held.
 *
 * Floors are keyed by the resolved root, the actual store id and the
 * stores state directory, so two copies of one store under different
 * roots, or one root read with two state bases, never share a floor.
 * Reads only raise a floor; the next clock reservation applies the drift
 * rule and persists the result.
 */

import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { publishText } from "./atomic.ts";
import { StoreClosedError } from "./errors.ts";
import { maxHlc, type Hlc } from "./hlc.ts";
import { isUlid } from "./ids.ts";
import { assertPaths } from "./location.ts";
import { parseEntries, serialise, type PrefixEntry } from "./prefix-format.ts";
import type { AppendStamp, StoreLocation, StoreResources, VerifiedPrefixStats } from "./types.ts";

/** One loaded persistent memory file and the keys this object changed since its last flush. */
export interface PrefixMemory {
  readonly path: string;
  readonly entries: Map<string, PrefixEntry>;
  readonly touched: Set<string>;
}

/** Counters of the verified-prefix memory, mutable inside the engine. */
export interface MutableStats {
  trustedLines: number;
  verifiedLines: number;
  prefixHashes: number;
  remembered: number;
}

/** One append under a shard lock: the file before it and after it. */
export interface OwnAppend {
  readonly before: AppendStamp;
  readonly after: AppendStamp;
}

/** One seen-shard tracking change not yet written to its ledger. */
export interface SeenChange {
  readonly partition: string;
  readonly fresh: ReadonlyArray<string>;
  readonly expected: ReadonlyArray<string>;
}

/** What a resource object holds while it is open. */
export interface ResourceState {
  readonly floors: Map<string, Hlc>;
  /** Persistent memories, by memory file. */
  readonly persistent: Map<string, PrefixMemory>;
  /** The store whose floor key was computed last: a scan asks for one store record after record. */
  lastFloor: (FloorStore & { readonly key: string }) | null;
  /** Memories of `once` trust, by store key; never read from or written to disk. */
  readonly once: Map<string, Map<string, PrefixEntry>>;
  readonly stats: MutableStats;
  /** Lines checked by persistent reads since this object last flushed. */
  checkedSinceWrite: number;
  /** Appends this resource object recorded, by resolved shard path. */
  readonly ownAppends: Map<string, OwnAppend[]>;
  /** Appends recorded so far, to whatever file. */
  ownCount: number;
  /** Clock entries whose directory entry this object made durable, by clock file. */
  readonly durableClocks: Map<string, Hlc>;
  /** Seen-shard changes not yet written, by ledger file. */
  readonly seenPending: Map<string, SeenChange[]>;
  /** Ledger files whose lock was found busy, with the time the back-off ends. */
  readonly seenBusyUntil: Map<string, number>;
}

/** A store a floor belongs to: its location and its actual id. */
export type FloorStore = StoreLocation & { readonly storeId: string };

class Resources {
  #state: ResourceState | null = {
    floors: new Map(),
    lastFloor: null,
    persistent: new Map(),
    once: new Map(),
    stats: { trustedLines: 0, verifiedLines: 0, prefixHashes: 0, remembered: 0 },
    checkedSinceWrite: 0,
    ownAppends: new Map(),
    ownCount: 0,
    durableClocks: new Map(),
    seenPending: new Map(),
    seenBusyUntil: new Map(),
  };

  close(): void {
    this.#state = null;
  }

  static stateOf(value: unknown): ResourceState {
    if (typeof value !== "object" || value === null || !(#state in value)) {
      throw new TypeError("not a resource object made by createStoreResources()");
    }
    const state = (value as Resources).#state;
    if (state === null) throw new StoreClosedError("store resource object");
    return state;
  }
}

/** Create a fresh resource object with an independent lifetime. */
export function createStoreResources(): StoreResources {
  return new Resources() as unknown as StoreResources;
}

/** The open state of `resources`; throws when it is not one or is closed. */
export function resourceState(resources: unknown): ResourceState {
  return Resources.stateOf(resources);
}

function floorKey(store: FloorStore): string {
  assertPaths([
    { name: "store.root", value: store.root },
    { name: "store.storesStateDir", value: store.storesStateDir },
  ]);
  if (!isUlid(store.storeId)) throw new TypeError(`store.storeId "${store.storeId}" is not a ULID`);
  return `${resolve(store.root)}\n${store.storeId}\n${resolve(store.storesStateDir)}`;
}

/** {@link floorKey} of `store`, its paths checked and resolved only when it is not the last one asked for. */
function rememberedFloorKey(state: ResourceState, store: FloorStore): string {
  const { root, storesStateDir, storeId } = store;
  const last = state.lastFloor;
  if (
    last !== null &&
    last.root === root &&
    last.storesStateDir === storesStateDir &&
    last.storeId === storeId
  ) {
    return last.key;
  }
  const key = floorKey(store);
  state.lastFloor = { root, storesStateDir, storeId, key };
  return key;
}

function assertClock(clock: unknown): asserts clock is Hlc {
  const c = clock as Hlc | null;
  if (
    typeof c !== "object" ||
    c === null ||
    !Number.isSafeInteger(c.physical) ||
    !Number.isSafeInteger(c.counter) ||
    c.physical < 0 ||
    c.counter < 0
  ) {
    throw new TypeError("clock is not a hybrid logical clock stamp");
  }
}

/**
 * Raise the receive floor `state` holds for `store` to at least `clock`.
 * The floor keeps a frozen copy, never the caller's object, so a caller
 * that changes its stamp later cannot lower it, and the floor handed out
 * cannot be changed.
 */
export function raiseFloor(state: ResourceState, key: string, clock: Hlc): void {
  const known = state.floors.get(key);
  const copy = Object.freeze({ physical: clock.physical, counter: clock.counter });
  state.floors.set(key, known === undefined ? copy : maxHlc(known, copy));
}

/** The floor key of `store`, checked. */
export function storeFloorKey(store: FloorStore): string {
  return floorKey(store);
}

/** Raise the volatile receive floor that `resources` holds for `store`. */
export function noteObservedClock(
  resources: StoreResources,
  store: StoreLocation & { readonly storeId: string },
  clock: Hlc,
): void {
  const state = resourceState(resources);
  const key = rememberedFloorKey(state, store);
  assertClock(clock);
  raiseFloor(state, key, clock);
}

/** The volatile receive floor `resources` holds for `store`, or `null`. */
export function observedClockFloor(
  resources: StoreResources,
  store: StoreLocation & { readonly storeId: string },
): Hlc | null {
  const state = resourceState(resources);
  return state.floors.get(floorKey(store)) ?? null;
}

/** The counters of the verified-prefix memory `resources` holds. */
export function verifiedPrefixStats(resources: StoreResources): VerifiedPrefixStats {
  return { ...resourceState(resources).stats };
}

function readEntries(file: string): Map<string, PrefixEntry> {
  try {
    return parseEntries(readFileSync(file, "utf8"));
  } catch {
    return new Map();
  }
}

/** The persistent memory of `file` in `state`, loaded on first use. */
export function persistentMemory(state: ResourceState, file: string): PrefixMemory {
  let memory = state.persistent.get(file);
  if (memory === undefined) {
    memory = { path: file, entries: readEntries(file), touched: new Set() };
    state.persistent.set(file, memory);
  }
  return memory;
}

/**
 * Write what `state` learned: its changed entries over what each file
 * holds now, by atomic rename. Never throws; a write that fails only
 * costs a later full read.
 */
export function flushState(state: ResourceState): void {
  state.checkedSinceWrite = 0;
  for (const memory of state.persistent.values()) {
    if (memory.touched.size === 0) continue;
    try {
      const merged = readEntries(memory.path);
      for (const key of memory.touched) {
        const mine = memory.entries.get(key);
        if (mine === undefined) merged.delete(key);
        else merged.set(key, mine);
      }
      mkdirSync(dirname(memory.path), { recursive: true });
      publishText(memory.path, serialise(merged));
      memory.touched.clear();
    } catch {
      // Best effort: a memory that cannot be written is rebuilt by a later read.
    }
  }
}

/** Appends kept per shard; a chain through an older one is not found, so a reader then hashes. */
const OWN_APPENDS_MAX = 64;

function sameStamp(a: AppendStamp, b: AppendStamp): boolean {
  return a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

/** Note one engine append in `state`: the file's stamp before it and after it. */
export function noteOwnAppend(
  state: ResourceState,
  path: string,
  before: AppendStamp,
  after: AppendStamp,
): void {
  state.ownCount += 1;
  const key = resolve(path);
  const list = state.ownAppends.get(key) ?? [];
  list.push({ before, after });
  if (list.length > OWN_APPENDS_MAX) list.shift();
  state.ownAppends.set(key, list);
}

/**
 * Whether appends `resources` recorded alone took `path` from stamp
 * `from` to stamp `to`; `from` null: from an empty file (a shard this
 * resource object created). No operation records evidence from outside.
 */
export function appendedByThisProcess(
  resources: StoreResources,
  path: string,
  from: AppendStamp | null,
  to: AppendStamp,
): boolean {
  const state = resourceState(resources);
  const list = state.ownAppends.get(resolve(path));
  if (list === undefined) return false;
  let at = list.findIndex((a) => (from === null ? a.before.size === 0 : sameStamp(a.before, from)));
  if (at === -1) return false;
  for (; at < list.length; at++) {
    const append = list[at]!;
    if (sameStamp(append.after, to)) return true;
    const next = list[at + 1];
    if (next === undefined || !sameStamp(next.before, append.after)) return false;
  }
  return false;
}

/** How many appends `resources` has recorded so far, to whatever file. */
export function ownAppendCount(resources: StoreResources): number {
  return resourceState(resources).ownCount;
}

/** Write the eligible dirty persistent entries of `resources` now. */
export function flushVerifiedPrefixes(resources: StoreResources): void {
  flushState(resourceState(resources));
}
