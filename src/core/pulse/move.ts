/**
 * The owner's move of one pulse item to another project (change
 * pulse-notices, design D10.1): `o2b brain pulse move <token> <project>`
 * appends one `pulse-move` record with human authority under the board's
 * write lock, refreshes the snapshot, and pokes the watch service's wake
 * channel.
 */

import { join } from "node:path";

import { observeClock } from "../store/clock-store.ts";
import { assertStoreNativeWrite } from "../store/content-write-gates.ts";
import { parseHlc } from "../store-engine/index.ts";
import { LockBusyError } from "../store-engine/index.ts";
import { withLocalLock } from "../store/local-lock.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { storeWrite } from "../store/store-write.ts";
import { PULSE_MOVE_KIND, PULSE_STATE_DIR, PULSE_STREAM, PULSE_WRITE_LOCK } from "./constants.ts";
import { foldPulse, readPulseRecords } from "./fold.ts";
import { planMove, type MovePlan, type MoveTarget } from "./move-plan.ts";
import { refreshPulse } from "./snapshot.ts";
import { pokePulseWake } from "./wake-signal.ts";
import { requirePulseViewOperations, type PulseViewOperations } from "./view-operations.ts";

/** Who moves: the owner, from a terminal. */
export interface PulseMoveContext {
  readonly configPath?: string;
  /** The name stamped on the record. */
  readonly agent: string;
  /** The view operations the board refresh renders and refreshes the page through. */
  readonly view: PulseViewOperations;
}

/** What a move did; nothing is written unless `kind === "moved"`. */
export type PulseMoveWrite =
  | {
      readonly kind: "moved";
      readonly item: string;
      readonly previousToken: string;
      readonly token: string;
      readonly target: MoveTarget;
      readonly boardError?: string;
    }
  | Exclude<MovePlan, { readonly kind: "move" }>
  | { readonly kind: "incomplete"; readonly shards: ReadonlyArray<string> }
  | { readonly kind: "busy" };

/**
 * Move the item named by `rawToken` to the project named by `rawTarget`
 * with human authority. Throws what a failed append throws.
 */
export function movePulseItem(
  store: StoreHandle,
  rawToken: string,
  rawTarget: string,
  ctx: PulseMoveContext,
): PulseMoveWrite {
  requirePulseViewOperations(ctx.view, "movePulseItem");
  assertStoreNativeWrite(ctx.configPath !== undefined ? { configPath: ctx.configPath } : {});
  let locked: PulseMoveWrite;
  try {
    locked = withLocalLock(join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_WRITE_LOCK), () =>
      moveLocked(store, rawToken, rawTarget, ctx),
    );
  } catch (err) {
    if (err instanceof LockBusyError) return { kind: "busy" };
    throw err;
  }
  if (locked.kind !== "moved") return locked;
  let boardError: string | undefined;
  try {
    refreshPulse(store, {
      now: Date.now,
      view: ctx.view,
      ...(ctx.configPath !== undefined ? { configPath: ctx.configPath } : {}),
    });
  } catch (err) {
    boardError =
      "the move is recorded, but the board could not be rebuilt after it " +
      `(${err instanceof Error ? err.message : String(err)}); run \`o2b brain doctor\``;
  }
  pokePulseWake(store.deviceStateDir);
  return boardError === undefined ? locked : { ...locked, boardError };
}

function moveLocked(
  store: StoreHandle,
  rawToken: string,
  rawTarget: string,
  ctx: PulseMoveContext,
): PulseMoveWrite {
  const read = readPulseRecords(store);
  if (read.unreadable.length > 0) return { kind: "incomplete", shards: read.unreadable };
  const fold = foldPulse(read.records, { now: Date.now() });
  const plan = planMove(fold, rawToken, rawTarget);
  if (plan.kind !== "move") return plan;
  if (fold.newest !== null) {
    observeClock(store.deviceStateDir, store.device, parseHlc(fold.newest.hlc)!);
  }
  storeWrite(
    () => [
      {
        stream: PULSE_STREAM,
        kind: PULSE_MOVE_KIND,
        agent: ctx.agent,
        scope: null,
        topic: null,
        body: plan.record.body,
      },
    ],
    {
      store,
      sharedOnly: true,
      ...(ctx.configPath !== undefined ? { configPath: ctx.configPath } : {}),
    },
  );
  return {
    kind: "moved",
    item: plan.item,
    previousToken: plan.previousToken,
    token: plan.token,
    target: plan.target,
  };
}
