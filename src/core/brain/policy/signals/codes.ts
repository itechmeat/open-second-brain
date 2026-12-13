/**
 * The codes the diagnostic signal registry (`registry.ts`) names for
 * states its producers report themselves (a verb, the search index
 * check, the repair lane), spelled once so a producer and its
 * registration cannot drift apart. None is a doctor check's code: a
 * doctor check imports no constant from here, so the exit census
 * (`tests/core/brain/doctor-exit-census.test.ts`) never reads these as
 * doctor codes.
 */

/**
 * The two states of the search index FILE itself, named here so the
 * producer and the registry entry cannot drift into two spellings of one
 * code. They are separate classes because their exits differ: an absent
 * index is built incrementally, a malformed one is only ever replaced.
 */
export const SEARCH_INDEX_MISSING_CODE = "search-index-missing";
export const SEARCH_INDEX_CORRUPT_CODE = "search-index-corrupt";
/**
 * A structural scan that could not complete (a busy or locked file, an
 * I/O error): no verdict on the file, so its exit is the scan again, never
 * the rebuild a corrupt index needs.
 */
export const SEARCH_INDEX_SCAN_INCOMPLETE_CODE = "search-index-scan-incomplete";

/**
 * The two attest-CLI states named here so the verb and the registry
 * entry cannot drift into two spellings of one code, the same
 * one-definition shape the search-index pair above uses. Neither is a
 * doctor check's code: both are stdout forward-pointer states of
 * `o2b brain attest` itself.
 */
export const ATTESTATIONS_ABSENT_CODE = "attestations-absent";
export const ATTESTATION_STORE_DAMAGED_CODE = "attestation-store-damaged";

/**
 * The state the memory-graph repair lane's holdout gate refuses in: at
 * least one edge the lane proposes has a target that resolves to no
 * durable-memory note, or resolves to one that hydrates into no evidence.
 * Named here, where the registry reads it, so the producer in
 * `cli/brain/verbs/repair-lane.ts` and its registry entry cannot drift into
 * two spellings of one code.
 */
export const REPAIR_HOLDOUT_UNRESOLVED_CODE = "repair-holdout-unresolved";

/** Fixer codes (the two auto-repairable classes this release ships). */
export const REPAIR_CODE = Object.freeze({
  walGap: "wal-gap",
  orphanedReference: "orphaned-reference",
} as const);
