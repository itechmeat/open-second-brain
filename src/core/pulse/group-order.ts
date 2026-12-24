/**
 * The rule of the owner's order of the projects on the pulse board
 * (change pulse-project-order, design D2), apart from its writes so that
 * every reader (the snapshot, the Markdown page, the board JSON) takes it
 * without the settings writer: the order in force from the `settings`
 * stream, the one ordering of groups, and the known ids of a write.
 */

import { SETTING_PULSE_PROJECT_ORDER } from "../store/constants.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import { foldSettings, SETTING_RULES, settingValue } from "../store/fold-settings.ts";
import { PULSE_OUTSIDE_ID } from "./constants.ts";
import type { PulseFold } from "./fold.ts";

/** The order in force from the records of the `settings` stream, `null` when none is set. */
export function pulseProjectOrderOf(
  records: ReadonlyArray<StoreRecord>,
): ReadonlyArray<string> | null {
  const value = settingValue(foldSettings(records), SETTING_PULSE_PROJECT_ORDER);
  return SETTING_RULES[SETTING_PULSE_PROJECT_ORDER].valid(value)
    ? (value as ReadonlyArray<string>)
    : null;
}

/** The prefix of the order id of a group 2.2.0 wrote and nobody adopted. */
export const PULSE_OLD_ORDER_PREFIX = "old:";

/**
 * The id a group is named by in the order: a project's canonical id,
 * `outside`, or `old:<key>` for a group 2.2.0 wrote and nobody adopted.
 */
export function pulseGroupOrderId(group: {
  readonly id: string | null;
  readonly kind: string;
  readonly project?: string;
}): string | null {
  if (group.kind === "old") {
    if (group.id !== null && group.id.startsWith(PULSE_OLD_ORDER_PREFIX)) return group.id;
    return group.project === undefined ? null : PULSE_OLD_ORDER_PREFIX + group.project;
  }
  return group.id;
}

/**
 * The groups in the owner's order (design D2): the groups `order` names,
 * in its order, then every other group in the order it had, then the
 * group of "Outside projects" when `order` does not name it. A group is
 * named by {@link pulseGroupOrderId}; an id that names no group is
 * skipped. `order` is an order in force ({@link knownProjectOrder}).
 */
export function orderPulseGroups<
  T extends { readonly id: string | null; readonly kind: string; readonly project?: string },
>(groups: ReadonlyArray<T>, order: ReadonlyArray<string> | null | undefined): T[] {
  const place = new Map<string, number>();
  for (const id of order ?? []) if (!place.has(id)) place.set(id, place.size);
  const placeOf = (g: T): number | undefined => {
    const id = pulseGroupOrderId(g);
    return id === null ? undefined : place.get(id);
  };
  const named = groups
    .filter((g) => placeOf(g) !== undefined)
    .toSorted((a, b) => placeOf(a)! - placeOf(b)!);
  const rest = groups.filter((g) => placeOf(g) === undefined);
  return [
    ...named,
    ...rest.filter((g) => g.kind !== "outside"),
    ...rest.filter((g) => g.kind === "outside"),
  ];
}

/**
 * What a stored id names on `fold`'s board now, as an order id in force:
 * a project's canonical id (an alias resolved), `outside`, `old:<key>`
 * while that 2.2.0 group is not adopted, else the id of what adopted it
 * (or the project of its key); `null` when it names nothing.
 */
function orderTarget(fold: PulseFold, id: string): string | null {
  if (id === PULSE_OUTSIDE_ID) return PULSE_OUTSIDE_ID;
  if (!id.startsWith(PULSE_OLD_ORDER_PREFIX)) return fold.projectIds.get(id) ?? null;
  const key = id.slice(PULSE_OLD_ORDER_PREFIX.length);
  if (!fold.legacyKeys.has(key)) return null;
  return fold.adoptions.get(key) ?? fold.projects.get(key)?.id ?? id;
}

/**
 * `ids` as the order in force on `fold`'s board: each id as what it names
 * now, in the order given, each once; unknown ids dropped. An adopted
 * 2.2.0 group's place passes to the project it joined only when that
 * project has no place of its own, else it is dropped.
 */
export function knownProjectOrder(
  fold: PulseFold,
  ids: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const place = new Map<string, number>();
  const passed: Array<{ readonly target: string; readonly index: number }> = [];
  ids.forEach((id, index) => {
    const target = orderTarget(fold, id);
    if (target === null) return;
    if (id.startsWith(PULSE_OLD_ORDER_PREFIX) && target !== id) passed.push({ target, index });
    else if (!place.has(target)) place.set(target, index);
  });
  for (const { target, index } of passed) if (!place.has(target)) place.set(target, index);
  return [...place].toSorted((a, b) => a[1] - b[1]).map(([id]) => id);
}
