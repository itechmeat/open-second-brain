/**
 * Read the topics of the configured store (task 3.1): the `topics` stream
 * of every partition this machine holds, folded once (`fold.ts`), each
 * topic and item tagged with whether it is private.
 *
 * Reach (design D3, task 3.17): a caller below local reach (a remote MCP
 * transport, `caller-reach.ts`) is answered from the `shared` partition
 * alone, so a private topic, a private item of a shared topic, and an
 * undo, rename or assignment written to `private` read for it as if they
 * did not exist; it folds exactly what a machine that holds only `shared`
 * folds. Every other caller folds every partition this machine holds.
 *
 * A shard that could not be read, was read only in part, or is gone since
 * this machine read it is named in `unreadable`: its records are unknown,
 * not absent, so a caller that decides something from the fold (the
 * writer's privacy of a topic, the dream's routing) refuses on any. A
 * store that is there and does not open is named there as a whole, by its
 * folder. Nothing is written.
 */

import { recordSessionOf } from "../text/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { valueCarriesPrivateRegion } from "../store/private-region.ts";
import type { StorePartition } from "../store-engine/index.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import { configuredStore, lookAtConfiguredStore } from "../store/read/store-entities.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import { resolveConfiguredStoreRoot } from "../store/store-paths.ts";
import type { StoreInspection } from "../store-engine/index.ts";
import {
  TOPIC_ASSIGN_KIND,
  TOPIC_SPLIT_KIND,
  TOPIC_STREAM,
  TOPIC_UNASSIGN_KIND,
} from "./constants.ts";
import { foldTopics, type TopicFold } from "./fold.ts";

export interface TopicRead {
  readonly fold: TopicFold;
  /**
   * Partition-relative paths (`<partition>/<shard>`) of shards not read in
   * full; the folder of the store when the store itself does not open.
   */
  readonly unreadable: ReadonlyArray<string>;
  /** The partitions the fold read. */
  readonly partitions: ReadonlySet<StorePartition>;
  /** The topic each topic record read names (record id to topic id). */
  readonly recordTopics: ReadonlyMap<string, string>;
  /** Ids of the topic records read from the `private` partition. */
  readonly privateRecords: ReadonlySet<string>;
  /**
   * Ids of the held records a topic record in the `private` partition
   * names (an `assign`, an `unassign`, a split's `records`): a record a
   * topic holds in private, whose next removal or move stays private too,
   * also when the record itself is no longer on this machine.
   */
  readonly privateHeld: ReadonlySet<string>;
  /**
   * The `source` record each model-authority topic record names (a
   * dream-derived item), record id to source id.
   */
  readonly recordSources: ReadonlyMap<string, string>;
  /**
   * The session stamp each topic record read carries, record id to
   * stamp (`agent-context/session-identity.ts`); a record without one is
   * absent.
   */
  readonly recordSessions: ReadonlyMap<string, string>;
  /** The device and agent each topic record read was written by, record id to writer. */
  readonly recordWriters: ReadonlyMap<string, { readonly device: string; readonly agent: string }>;
  /** The store id, `null` without a store. */
  readonly storeId: string | null;
}

const EMPTY: TopicRead = Object.freeze({
  fold: foldTopics([]),
  unreadable: [],
  partitions: new Set<StorePartition>(),
  recordTopics: new Map<string, string>(),
  privateRecords: new Set<string>(),
  privateHeld: new Set<string>(),
  recordSources: new Map<string, string>(),
  recordSessions: new Map<string, string>(),
  recordWriters: new Map<string, { readonly device: string; readonly agent: string }>(),
  storeId: null,
});

/** The partitions a read for the caller of the work running now may fold. */
function readablePartitions(store: StoreInspection): StorePartition[] {
  const held = [...store.partitions];
  return privateWithheld() ? held.filter((p) => p === "shared") : held;
}

/** The held records a topic record names: an assignment's or a removal's record, a split's records. */
function heldIdsOf(record: StoreRecord): string[] {
  const body = record.body;
  if (record.kind === TOPIC_ASSIGN_KIND || record.kind === TOPIC_UNASSIGN_KIND) {
    return typeof body["record"] === "string" ? [body["record"]] : [];
  }
  if (record.kind === TOPIC_SPLIT_KIND && Array.isArray(body["records"])) {
    return body["records"].filter((id): id is string => typeof id === "string");
  }
  return [];
}

/** Fold the topics of `store`, for the caller of the work running now. */
export function readTopicsOf(store: StoreInspection): TopicRead {
  const records: StoreRecord[] = [];
  const privateIds = new Set<string>();
  const privateHeld = new Set<string>();
  const unreadable: string[] = [];
  const partitions = readablePartitions(store);
  for (const partition of partitions) {
    const read = readStreamRecords(store.root, partition, { stream: TOPIC_STREAM });
    for (const record of read.records) {
      // Below local reach a shared record that carries a `<private>` region
      // is withheld, as every reader withholds it.
      if (privateWithheld() && valueCarriesPrivateRegion(record.body)) continue;
      records.push(record);
      if (partition === "private") {
        privateIds.add(record.id);
        for (const id of heldIdsOf(record)) privateHeld.add(id);
      }
    }
    unreadable.push(...read.unreadable.map((rel) => `${partition}/${rel}`));
  }
  const recordTopics = new Map<string, string>();
  const recordSources = new Map<string, string>();
  const recordSessions = new Map<string, string>();
  const recordWriters = new Map<string, { readonly device: string; readonly agent: string }>();
  for (const record of records) {
    recordWriters.set(record.id, { device: record.device, agent: record.agent });
    const session = recordSessionOf(record.body);
    if (session !== undefined) recordSessions.set(record.id, session);
    if (record.topic !== null) recordTopics.set(record.id, record.topic);
    const source = record.body["source"];
    if (record.body["authority"] === "model" && typeof source === "string") {
      recordSources.set(record.id, source);
    }
  }
  return {
    fold: foldTopics(records, { privateIds }),
    unreadable,
    partitions: new Set(partitions),
    recordTopics,
    privateRecords: privateIds,
    privateHeld,
    recordSources,
    recordSessions,
    recordWriters,
    storeId: store.storeId,
  };
}

/**
 * {@link readTopicsOf} for the store the machine config at `configPath`
 * names; empty without one, and unread as a whole when it does not open.
 */
export function readTopics(configPath?: string): TopicRead {
  const store = configuredStore(configPath);
  if (store !== null) return readTopicsOf(store);
  if (lookAtConfiguredStore(configPath) !== "damaged") return EMPTY;
  return { ...EMPTY, unreadable: [resolveConfiguredStoreRoot(configPath).root] };
}
