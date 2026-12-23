/**
 * The legacy descriptor of an opened store, as one device sees it. It
 * lives apart from the legacy open so that readers of the descriptor
 * (the switch facts, the newest records, the state digest) need no edge
 * to the open itself.
 */

import type { StoreDescriptor } from "../store-engine/index.ts";

/**
 * A store to read: an opened one, whose reads keep their device-local facts
 * in the state folders it was opened with, or an inspected one, which names
 * no such folders.
 */
export type ReadableStore = Pick<StoreHandle, "root" | "partitions"> &
  Partial<Pick<StoreHandle, "storeId" | "deviceStateDir">>;

/** An opened store, as one device sees it: the descriptor of the store engine under its older name. */
export type StoreHandle = StoreDescriptor;
