/**
 * Field groups and their heads (change task-board, design D3.5).
 *
 * A card's fields fall into groups: lifecycle (column, close, reopen,
 * defer, expiry), title, due, waiting (`waiting_for`, `waiting_on`),
 * topic, parent and project. A group's heads are its applied records that
 * no later applied record of the same group names in `seen`. Two heads
 * with different outcomes are a conflict (`fold.ts`). Claims, notes,
 * evidence, proposals and acknowledgements are additive: they belong to
 * no group and never conflict. An undo names the lifecycle its writer read,
 * also where it takes back one of these: the fold counts it among the heads
 * only when it changed the lifecycle.
 */

import type { RecordBody } from "../store-engine/index.ts";
import {
  BOARD_FIELD_GROUPS,
  BOARD_UNDO_KIND,
  CARD_CLOSE_KIND,
  CARD_CREATE_KIND,
  CARD_DEFER_KIND,
  CARD_EDIT_KIND,
  CARD_EXPIRE_KIND,
  CARD_MOVE_KIND,
  CARD_REOPEN_KIND,
  GROUP_DUE,
  GROUP_LIFECYCLE,
  GROUP_PARENT,
  GROUP_PROJECT,
  GROUP_TITLE,
  GROUP_TOPIC,
  GROUP_WAITING,
  type FieldGroup,
} from "./constants.ts";

/** The field groups, in a fixed order (design D3.5). */
export const FIELD_GROUPS: ReadonlyArray<FieldGroup> = BOARD_FIELD_GROUPS;

/** The kinds that change the lifecycle group. */
const LIFECYCLE_KINDS: ReadonlySet<string> = new Set([
  CARD_CREATE_KIND,
  CARD_MOVE_KIND,
  CARD_CLOSE_KIND,
  CARD_REOPEN_KIND,
  CARD_DEFER_KIND,
  CARD_EXPIRE_KIND,
]);

/** The fields of an edit and the group each belongs to. */
const EDIT_GROUPS: ReadonlyArray<readonly [string, FieldGroup]> = Object.freeze([
  ["title", GROUP_TITLE],
  ["due", GROUP_DUE],
  ["waiting_for", GROUP_WAITING],
  ["waiting_on", GROUP_WAITING],
  ["topic", GROUP_TOPIC],
  ["parent", GROUP_PARENT],
  ["project", GROUP_PROJECT],
]);

/**
 * The groups a record changes, from its kind and body alone. A create is
 * the first head of the lifecycle only: the other fields it sets have no
 * head until an edit changes them. An undo belongs to the groups its
 * `seen` names: whether it changed the lifecycle, only the fold knows.
 */
export function groupOfRecord(kind: string, body: RecordBody): FieldGroup[] {
  if (LIFECYCLE_KINDS.has(kind)) return [GROUP_LIFECYCLE];
  if (kind === CARD_EDIT_KIND) {
    const groups: FieldGroup[] = [];
    for (const [field, group] of EDIT_GROUPS) {
      if (body[field] !== undefined && !groups.includes(group)) groups.push(group);
    }
    return groups;
  }
  if (kind === BOARD_UNDO_KIND) {
    const seen = body["seen"];
    if (typeof seen !== "object" || seen === null) return [];
    return FIELD_GROUPS.filter((group) => Object.hasOwn(seen, group));
  }
  return [];
}

/** The record ids `body.seen` names for `group`. */
export function seenOf(body: RecordBody, group: FieldGroup): ReadonlyArray<string> | null {
  const seen = body["seen"];
  if (typeof seen !== "object" || seen === null) return null;
  const heads = (seen as Record<string, unknown>)[group];
  return Array.isArray(heads) ? heads.filter((id): id is string => typeof id === "string") : null;
}

/** A record as the heads rule reads it. */
export interface HeadsRecord {
  readonly id: string;
  readonly kind: string;
  readonly body: RecordBody;
}

/**
 * The heads of `group` among applied `records` given in fold order: the
 * records of the group that no later record of the group names in its
 * `seen`, in fold order. A record `changes` denies is no head, and what it
 * names counts as named only by a later record that names it.
 */
export function groupHeads(
  records: ReadonlyArray<HeadsRecord>,
  group: FieldGroup,
  changes: (record: HeadsRecord) => boolean = () => true,
): string[] {
  const inGroup = records.filter((record) =>
    groupOfRecord(record.kind, record.body).includes(group),
  );
  // From the last record back, the ids a later record names (review of WP18, finding 7).
  const namedLater = new Set<string>();
  const heads: string[] = [];
  for (let index = inGroup.length - 1; index >= 0; index--) {
    const record = inGroup[index]!;
    const isNamed = namedLater.has(record.id);
    const isChange = changes(record);
    if (isChange && !isNamed) heads.push(record.id);
    if (!isChange && !isNamed) continue;
    for (const id of seenOf(record.body, group) ?? []) namedLater.add(id);
  }
  return heads.toReversed();
}
