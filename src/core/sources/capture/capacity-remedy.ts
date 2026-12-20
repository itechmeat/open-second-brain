/**
 * The decision vocabulary of the capacity gate and the remedy a capacity
 * skip names, shared by the gate, the maintenance lanes and the inbox
 * drain. Constants; no I/O.
 */

/** The closed decision vocabulary. */
export const CAPACITY_GATE_DECISION = Object.freeze({
  run: "run",
  skip: "skip",
} as const);

export type CapacityGateDecisionKind =
  (typeof CAPACITY_GATE_DECISION)[keyof typeof CAPACITY_GATE_DECISION];

/**
 * What an operator does about a lane the capacity gate skipped. The
 * reclamation verbs are the remedy, then a re-run; raising the cap is
 * the operator's own decision and names the file only they should edit.
 *
 * The remedy also names pruning the recovery points, because both
 * reclamation verbs archive all of `Brain/` into `Brain/.snapshots/`
 * before they free anything - a compressed copy of the vault lands in a
 * COUNTED surface first - and a remedy that can grow the vault while it
 * shrinks the ledger is not one an operator can follow blind at 96
 * percent.
 */
export const MAINTENANCE_CAPACITY_REMEDY =
  "free space by running receipt compaction or retiring near-duplicate copies, " +
  "then prune the recovery points both write into Brain/.snapshots " +
  "(snapshots.retention_count bounds them), or raise storage.cap_bytes in " +
  "Brain/_brain.yaml, then re-run";
