/**
 * The storage facts of the `store` block of `second_brain_status` and
 * `o2b status --json` (design D12, task 2.11): where the brain store is
 * (`store-location.ts`) and the device id this machine writes under. The
 * block itself, with the view target, the search index, the migration
 * and the topic planning, is assembled in `../delivery/store-status.ts`
 * for both entries (design Decision 2 of the change
 * `decouple-storage-and-diagnostics`, "Digest and status assembly").
 *
 * Read-only and never throwing for a store or config problem: a value
 * that cannot be resolved carries its reason (`{ error }`), so a broken
 * store degrades the block and never the status call that carries it.
 */

import { ConfigReadError } from "../paths/index.ts";
import { readDeviceId } from "../config.ts";
import {
  configuredStoreRootSource,
  storeLocationFacts,
  type StoreLocationFacts,
} from "./store-location.ts";
import type { StoreRootSource } from "./store-paths.ts";

export interface StoreStatusSource {
  /** The vault whose index and legacy tree are looked at; `null` when there is none to look at. */
  readonly vault: string | null;
  readonly configPath: string | null;
}

/** The storage facts the block is assembled from, or the config problem that stops it. */
export type StoreStatusFacts =
  | { readonly error: string }
  | {
      /** The inputs the location was read from, for the view target. */
      readonly source: StoreRootSource;
      readonly location: StoreLocationFacts;
      readonly deviceId: string | null | { readonly error: string };
    };

function errorOf(err: unknown): { error: string } {
  return { error: err instanceof Error ? err.message : String(err) };
}

function deviceId(configPath: string | null): string | null | { error: string } {
  try {
    return readDeviceId(configPath);
  } catch (err) {
    if (err instanceof ConfigReadError) return errorOf(err);
    throw err;
  }
}

/** Read the storage facts of the `store` block for `source`. */
export function readStoreStatusFacts(source: StoreStatusSource): StoreStatusFacts {
  let root: StoreRootSource;
  let location: StoreLocationFacts;
  try {
    // The vault the rest of the block describes, so the block agrees with itself.
    root = configuredStoreRootSource(source.configPath ?? undefined, source.vault);
    location = storeLocationFacts(root);
  } catch (err) {
    if (err instanceof ConfigReadError) return errorOf(err);
    throw err;
  }
  return { source: root, location, deviceId: deviceId(source.configPath) };
}
