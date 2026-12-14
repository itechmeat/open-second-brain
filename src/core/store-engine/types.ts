/**
 * The public shapes of the engine's lifetime and services (design
 * Decisions 2 and 3). Only the handles and `StoreResources` carry private
 * nominal brands; the brands exist for the type checker only, and the
 * engine authenticates the live instance at run time.
 */

import type { StorePartition } from "./layout.ts";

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
