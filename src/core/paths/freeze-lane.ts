/**
 * The freeze write lane: which half of the write surface a caller
 * belongs to.
 *
 * A leaf of the paths module. The path builders in `core/brain/paths.ts`
 * type their lane parameter from here, reached through the paths door.
 * The durable freeze record and its marker names stay with the storage
 * freeze gate (`store/freeze-gate.ts`), which declares its own; this
 * module holds only the lane split, so the builders need no storage
 * import for the type.
 */

/**
 * Which half of the write surface a caller belongs to.
 *
 * `content` is everything the freeze exists to hold: notes, preferences,
 * signals, state, snapshots - every byte an agent or a pass produces.
 * `audit` is the record of what happened, which has to keep working while
 * the vault is frozen or the freeze erases its own evidence.
 */
export const WRITE_LANE = Object.freeze({
  content: "content",
  audit: "audit",
} as const);

export type WriteLane = (typeof WRITE_LANE)[keyof typeof WRITE_LANE];
