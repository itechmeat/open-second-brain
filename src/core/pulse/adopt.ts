/**
 * The owner's adoption of a 2.2.0 group (change pulse-project-names,
 * design D10): `o2b brain pulse adopt <key> <project|q>` binds a 2.2.0
 * group key to a project, or allows its move into "Outside projects",
 * through the adoption record a first write from the key's folder would
 * append (`pulse-adopt`), with human authority. No record kind is new: a
 * second adoption of the key resolves as any does, the first in record
 * order holds, and every reader shows the key's items where the fold
 * places an adopted key's items.
 *
 * Under the board's write lock: read the `pulse` stream whole
 * (`incomplete` otherwise: the target's record or an adoption may be in a
 * shard not read), refuse a key no 2.2.0 record names (`unknown-group`)
 * and a key an adoption binds already (`already-adopted`, naming the
 * target), observe the device clock past every record read, append the
 * record to the store the board was read from, and poke the wake channel.
 */

import { join } from "node:path";

import { observeClock } from "../store/clock-store.ts";
import { assertStoreNativeWrite } from "../store/content-write-gates.ts";
import { parseHlc } from "../store-engine/index.ts";
import { LockBusyError } from "../store-engine/index.ts";
import { withLocalLock } from "../store/local-lock.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { storeWrite } from "../store/store-write.ts";
import {
  PULSE_ADOPT_KIND,
  PULSE_OUTSIDE_ID,
  PULSE_STATE_DIR,
  PULSE_STREAM,
  PULSE_WRITE_LOCK,
} from "./constants.ts";
import { foldPulse, readPulseRecords, type PulseFold } from "./fold.ts";
import { pokePulseWake } from "./wake-signal.ts";

/** Who adopts: the owner, from a terminal. */
export interface PulseAdoptContext {
  readonly configPath?: string;
  /** The name stamped on the record. */
  readonly agent: string;
}

/** What an adoption did; nothing is written unless `adopted`. */
export type PulseAdoptWrite =
  | {
      readonly kind: "adopted";
      readonly key: string;
      /** The canonical id of the target, `outside` for "Outside projects". */
      readonly target: string;
      /** The key's items on the board. */
      readonly items: number;
    }
  /** No 2.2.0 record of the board names the key. */
  | { readonly kind: "unknown-group"; readonly key: string }
  /** An adoption binds the key already: to `target` (a canonical id, or `outside`). */
  | { readonly kind: "already-adopted"; readonly key: string; readonly target: string }
  /** The target names no project of the board. */
  | { readonly kind: "unknown-project"; readonly target: string }
  /** A shard of the board could not be read whole. */
  | { readonly kind: "incomplete"; readonly shards: ReadonlyArray<string> }
  /** Another process holds the board's write lock past the store lock wait. */
  | { readonly kind: "busy" };

/** The items of the board raised under 2.2.0 with `key`, wherever they are shown, archived ones aside. */
export const legacyItemsOf = (fold: PulseFold, key: string): number =>
  [...fold.items.values()].filter((item) => item.legacyKey === key && !item.archived).length;

/**
 * Bind the 2.2.0 group key `key` to the project of canonical id `target`,
 * or to "Outside projects" for `outside` (design D10), as the owner.
 * Throws what a failed append throws.
 */
export function adoptPulseGroup(
  store: StoreHandle,
  key: string,
  target: string,
  ctx: PulseAdoptContext,
): PulseAdoptWrite {
  assertStoreNativeWrite(ctx.configPath !== undefined ? { configPath: ctx.configPath } : {});
  try {
    return withLocalLock(join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_WRITE_LOCK), () =>
      adoptLocked(store, key, target, ctx),
    );
  } catch (err) {
    if (err instanceof LockBusyError) return { kind: "busy" };
    throw err;
  }
}

function adoptLocked(
  store: StoreHandle,
  key: string,
  target: string,
  ctx: PulseAdoptContext,
): PulseAdoptWrite {
  const read = readPulseRecords(store);
  if (read.unreadable.length > 0) return { kind: "incomplete", shards: read.unreadable };
  const fold = foldPulse(read.records, { now: Date.now() });
  if (!fold.legacyKeys.has(key)) return { kind: "unknown-group", key };
  const bound = fold.adoptions.get(key);
  if (bound !== undefined) return { kind: "already-adopted", key, target: bound };
  const outside = target === PULSE_OUTSIDE_ID;
  const project = outside ? PULSE_OUTSIDE_ID : fold.projectIds.get(target);
  if (project === undefined) return { kind: "unknown-project", target };
  // The record orders after every record read, as a board write's do.
  if (fold.newest !== null) {
    observeClock(store.deviceStateDir, store.device, parseHlc(fold.newest.hlc)!);
  }
  storeWrite(
    () => [
      {
        stream: PULSE_STREAM,
        kind: PULSE_ADOPT_KIND,
        agent: ctx.agent,
        scope: null,
        topic: null,
        body: {
          old_key: key,
          ...(outside ? { outside: true } : { project_id: project }),
          authority: "human",
        },
      },
    ],
    {
      store,
      sharedOnly: true,
      ...(ctx.configPath !== undefined ? { configPath: ctx.configPath } : {}),
    },
  );
  pokePulseWake(store.deviceStateDir);
  return { kind: "adopted", key, target: project, items: legacyItemsOf(fold, key) };
}
