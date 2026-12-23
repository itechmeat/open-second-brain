/**
 * The legacy descriptor of an opened store, as one device sees it. It
 * lives apart from the legacy open so that readers of the descriptor
 * (the switch facts, the newest records, the state digest) need no edge
 * to the open itself.
 */

import type { StorePartition } from "./constants.ts";

/**
 * A store to read: an opened one, whose reads keep their device-local facts
 * in the state folders it was opened with, or an inspected one, which names
 * no such folders.
 */
export type ReadableStore = Pick<StoreHandle, "root" | "partitions"> &
  Partial<Pick<StoreHandle, "storeId" | "deviceStateDir">>;

/** An opened store, as one device sees it. */
export interface StoreHandle {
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
