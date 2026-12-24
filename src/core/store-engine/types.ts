/**
 * The public shapes of the engine's lifetime and services (design
 * Decisions 2 and 3). Only the handles and `StoreResources` carry private
 * nominal brands; the brands exist for the type checker only, and the
 * engine authenticates the live instance at run time.
 */

import type { RecordBody, StoreRecord } from "./envelope.ts";
import type { StorePartition, StreamRef } from "./layout.ts";

declare const resourceBrand: unique symbol;
declare const handleBrand: unique symbol;

/** Where a store lies and where this machine keeps its device-local state. */
export interface StoreLocation {
  readonly root: string;
  readonly storesStateDir: string;
}

/** What an inspection or an open finds: the store at a root and the partitions held. */
export interface StoreInspection {
  readonly root: string;
  readonly storeId: string;
  readonly partitions: ReadonlySet<StorePartition>;
}

/**
 * An opened store, as one device sees it: a plain object that names the
 * store and proves nothing. A live handle is a {@link StoreHandle}.
 */
export interface StoreDescriptor {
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

/**
 * The volatile facts shared across handles: receive floors and the
 * verified-prefix memory. Reached only through the resource operations
 * of the door; `close()` drops them.
 */
export interface StoreResources {
  readonly [resourceBrand]: true;
  close(): void;
}

/** A live store opened without a device and without write admission. */
export interface ReadOnlyStoreHandle extends StoreInspection {
  readonly [handleBrand]: true;
  readonly mode: "read-only";
  readonly deviceStateDir: string;
  close(): void;
}

/** A live store opened for writing as one device. */
export interface StoreHandle extends StoreInspection {
  readonly [handleBrand]: true;
  readonly mode: "read-write";
  readonly device: string;
  readonly deviceStateDir: string;
  close(): void;
}

/** How a read may trust prefixes this machine verified before. */
export type PrefixTrustMode = "off" | "once" | "persistent";

/** The services every read needs. All durations are milliseconds. */
export interface StoreReadServices {
  readonly resources: StoreResources;
  readonly now: () => number;
  readonly prefixTrust: PrefixTrustMode;
  readonly recordSeen?: boolean;
  readonly onGcHint?: () => void;
}

/** The context of a read-only open: a location and the read services, no device. */
export interface ReadOnlyStoreContext extends StoreLocation, StoreReadServices {
  readonly device?: never;
  readonly recordSeen?: false;
}

/** The trust a path read may place in a resource object's verified-prefix memory. */
export interface ShardFileTrust {
  readonly resources: StoreResources;
  readonly prefixTrust: PrefixTrustMode;
}

/** Options of a handle read of one shard. */
export interface ReadShardOptions {
  /** Byte offset to start from (default 0); must be the start of a line. */
  readonly offset?: number;
  /**
   * A byte limit: nothing at or after it is read, as if the shard ended
   * there. A line that ends exactly at the limit is read.
   */
  readonly until?: number;
}

/** Options of a path read of one shard file. */
export interface ShardFileOptions extends ReadShardOptions {
  /** The shard's partition directory: blob bodies, quarantine marks and the link guard. */
  readonly partitionRoot?: string;
  /** The stores state directory: quarantine marks and persistent prefix trust. */
  readonly storesStateDir?: string;
  readonly trust?: ShardFileTrust;
  readonly passOver?: PassOverLine;
}

/**
 * Whether a scan passes over a line without parsing it: asked only for a
 * line of a prefix the scan trusts, with the device its shard belongs to
 * (`null` for a path of no shard). A line passed over is not handed on
 * and not counted, so the caller answers `true` only for a record it would
 * drop unseen, one line, body inline, and takes its clock itself.
 */
export type PassOverLine = (text: string, shardDevice: string | null) => boolean;

/** Options of an initialisation: the partitions to hold and where a new store id comes from. */
export interface InitStoreOptions {
  /** Partitions this machine holds (default: all of them). */
  readonly partitions?: readonly StorePartition[];
  /**
   * The id a new store takes when none is held yet. Validated before any
   * disk access; a held id always prevails over it.
   */
  readonly storeId?: string;
  /**
   * Draws a fresh candidate id when `storeId` is absent; called once, before
   * any disk access. Required in every case, and refused by name when it is
   * no function.
   */
  readonly newStoreId: () => string;
}

/** What an initialisation did. */
export interface InitStoreResult {
  /** `created`: a new store id; `completed`: missing partitions added to a held store. */
  readonly status: "created" | "completed";
  readonly root: string;
  readonly storeId: string;
  /** Partitions whose identity file this run wrote. */
  readonly created: ReadonlyArray<StorePartition>;
  /** Partitions held after this run. */
  readonly partitions: ReadonlyArray<StorePartition>;
}

/** The host-side locking the engine runs under, bound by composition. All durations are milliseconds. */
export interface StoreLockServices {
  readonly withLock: <T>(target: string, fn: () => T, budgetMs?: number) => T;
  readonly processLockHeld: (target: string) => boolean;
  readonly awaitProcessLock: (target: string) => void;
  readonly processId: number;
}

/** The mandatory admission of a batch: true only after every storage check succeeds. */
export interface WriteAdmission {
  readonly assertWriteAllowed: (
    target: StoreInspection & Pick<StoreHandle, "device" | "deviceStateDir">,
    inputs: readonly AppendInput[],
  ) => true;
}

/** The context of a writable open: a location, the read and lock services, admission and this device. */
export interface StoreContext
  extends StoreLocation, StoreReadServices, StoreLockServices, WriteAdmission {
  readonly device: string;
  readonly nextRecordId: (physicalMs: number) => string;
  /**
   * Called after the lines of one shard of a batch are durable and before
   * the next shard is reserved; it receives the partition-relative key
   * and its return is never read. A throw ends the batch like any other
   * failure after publication.
   */
  readonly onShardAppended?: (rel: string) => void;
}

/** What a writer appends. */
export interface AppendInput extends StreamRef {
  readonly partition: StorePartition;
  readonly kind: string;
  readonly agent: string;
  readonly scope?: string | null;
  readonly topic?: string | null;
  readonly body: RecordBody;
}

/** What one append wrote. */
export interface AppendResult {
  /** The record with its full body. */
  readonly record: StoreRecord;
  /** The shard the line went to. */
  readonly path: string;
  /** The shard path relative to its partition, with `/` separators. */
  readonly rel: string;
  /** Whether the body was spilled into a blob. */
  readonly spilled: boolean;
}

/** A shard file's stamp: what an append saw before it and left after it. */
export interface AppendStamp {
  readonly size: number;
  /** Modification and change times in nanoseconds, from `bigint` stats. */
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
}

/** Options of a stream read; there are no kept tails at the door. */
export interface StreamReadOptions {
  /** Read only the shards this device wrote. */
  readonly device?: string;
  /** Read only shards whose month (`YYYY-MM`) passes this test. */
  readonly month?: (month: string) => boolean;
  /**
   * The records the caller needs, judged by envelope as each is read: the
   * rest are never held (pending ones still count for the gap). Absent,
   * every record.
   */
  readonly keep?: (record: StoreRecord) => boolean;
  /**
   * A cooperative deadline, called before each shard and at each record
   * boundary. What it throws stops the read and reaches the caller as it is.
   */
  readonly checkpoint?: () => void;
  /**
   * A boundary: a byte limit per shard, keyed by the shard's
   * partition-relative path. A shard the map does not name is not read.
   */
  readonly until?: ReadonlyMap<string, number>;
  /**
   * Called once with the partition-relative paths of the shards the read
   * listed, in its order, before it scans any. Not called when the stream
   * cannot be listed.
   */
  readonly onListing?: (rels: ReadonlyArray<string>) => void;
}

/** What one stream read found. */
export interface StreamRead {
  /** Verified records with a known body, shard by shard in rel order. */
  readonly records: ReadonlyArray<StoreRecord>;
  /**
   * Partition-relative paths of shards that could not be read, that were
   * read only in part, or that this machine read before and that are gone.
   */
  readonly unreadable: ReadonlyArray<string>;
  /** Whether a record was left out because its body is still a pending blob. */
  readonly skippedPending: boolean;
  /** Blob names of the records left out as pending, in shard order without duplicates. */
  readonly pendingBlobs: ReadonlyArray<string>;
  /** How many kept records were left out as pending, by envelope kind. */
  readonly pendingKinds: ReadonlyMap<string, number>;
}

/** Counters of the verified-prefix memory a resource object holds. */
export interface VerifiedPrefixStats {
  /** Lines whose envelope check was skipped. */
  readonly trustedLines: number;
  /** Lines checked in a trusting read. */
  readonly verifiedLines: number;
  /** Blocks of a remembered prefix whose hash was compared with the bytes read. */
  readonly prefixHashes: number;
  /** Entries remembered. */
  readonly remembered: number;
}
