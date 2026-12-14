/**
 * The owner's order of the projects on the pulse board (change
 * pulse-project-order, design D1, D2 and D4).
 *
 * The order is the shared setting `pulse.project_order`: a list of project
 * ids, `outside` for "Outside projects", set by the owner only (from the
 * web page, `o2b brain pulse order`, or `o2b brain settings set`). Every
 * reader of the board shows the groups the order names first, in its
 * order, then every other group as it came, then "Outside projects" when
 * the order does not name it; {@link orderPulseGroups} is that one rule.
 *
 * A write keeps only the ids that name a project of the board now (an
 * alias id counts as its project's canonical id), drops repeats, and goes
 * through the settings path with human authority; then it pokes the watch
 * service's wake channel, so an open page follows at once.
 */

import {
  setBrainSetting,
  unsetBrainSetting,
  type BrainSettingsWriteContext,
} from "../brain/policy/settings-write.ts";
import { realpathSync } from "node:fs";

import { SETTING_PULSE_PROJECT_ORDER } from "../store/constants.ts";
import { protectionStore } from "../store/read/protection-store.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { foldPulse, readPulseRecords } from "./fold.ts";
import { knownProjectOrder } from "./group-order.ts";
import { pokePulseWake } from "./web-wake.ts";

export {
  knownProjectOrder,
  orderPulseGroups,
  pulseGroupOrderId,
  pulseProjectOrderOf,
} from "./group-order.ts";

/** Who writes the order: the owner, through the settings path. */
export interface PulseOrderContext {
  readonly vault: string | null;
  readonly configPath?: string;
  /** The name stamped on the settings record. */
  readonly agent: string;
  /** Forget the dream day check's cached look; forwarded to the settings write. Required. */
  readonly forgetDreamOwnerCheck: () => void;
}

/** What a write of the order did. */
export type PulseOrderWrite =
  | { readonly kind: "saved"; readonly order: ReadonlyArray<string> }
  /** No id named a project of the board now: nothing was written. */
  | { readonly kind: "empty" }
  | { readonly kind: "cleared" }
  /** A shard of the board could not be read whole: nothing was written (finding 2). */
  | { readonly kind: "incomplete"; readonly shards: ReadonlyArray<string> }
  /** The settings path names another store than the one given: nothing was written. */
  | { readonly kind: "other-store" };

/** The same folder, by its real path when it can be read. */
function sameFolder(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
}

/**
 * Whether the settings path writes to `store`: the store its
 * configuration names now has the same identity and root (a service's
 * configuration may have moved to another store since it started). The
 * write after it goes to `store` itself ({@link pulseOwnerSettingsContext}),
 * so a switch of the configuration after this check sends nothing to the
 * other store.
 */
export function settingsWriteTo(
  store: StoreHandle,
  ctx: { readonly configPath?: string },
): boolean {
  try {
    const target = protectionStore(ctx.configPath, { needShared: true });
    return (
      target !== null && target.storeId === store.storeId && sameFolder(target.root, store.root)
    );
  } catch {
    return false;
  }
}

/**
 * The settings context of an owner's write of the pulse board's settings
 * to `store`, the store the caller read the board from and checked with
 * {@link settingsWriteTo}: human authority, the settings read from and
 * written to that store, never one the configuration names later.
 */
export const pulseOwnerSettingsContext = (
  store: StoreHandle,
  ctx: PulseOrderContext,
): BrainSettingsWriteContext => ({
  vault: ctx.vault,
  ...(ctx.configPath !== undefined ? { configPath: ctx.configPath } : {}),
  authority: "human",
  agent: ctx.agent,
  forgetDreamOwnerCheck: ctx.forgetDreamOwnerCheck,
  store,
});

/**
 * Replace the order with the known ids of `ids` (design D3 step 9, D4).
 * Throws the settings writer's error when the record cannot be written.
 */
export function writePulseProjectOrder(
  store: StoreHandle,
  ids: ReadonlyArray<string>,
  ctx: PulseOrderContext,
): PulseOrderWrite {
  // A partial view of the board cannot tell a project it does not see from
  // one that is gone: nothing is filtered from it, and nothing is written.
  const read = readPulseRecords(store);
  if (read.unreadable.length > 0) return { kind: "incomplete", shards: [...read.unreadable] };
  const fold = foldPulse(read.records, { now: Date.now() });
  const order = knownProjectOrder(fold, ids);
  if (order.length === 0) return { kind: "empty" };
  if (!settingsWriteTo(store, ctx)) return { kind: "other-store" };
  setBrainSetting(pulseOwnerSettingsContext(store, ctx), SETTING_PULSE_PROJECT_ORDER, [...order]);
  pokePulseWake(store.deviceStateDir);
  return { kind: "saved", order };
}

/** Remove the order: the projects return to their order of first appearance. */
export function clearPulseProjectOrder(
  store: StoreHandle,
  ctx: PulseOrderContext,
): PulseOrderWrite {
  if (!settingsWriteTo(store, ctx)) return { kind: "other-store" };
  unsetBrainSetting(pulseOwnerSettingsContext(store, ctx), SETTING_PULSE_PROJECT_ORDER);
  pokePulseWake(store.deviceStateDir);
  return { kind: "cleared" };
}
