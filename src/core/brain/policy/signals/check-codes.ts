/**
 * The codes of the doctor checks that the diagnostic signal registry
 * (`registry.ts`) registers by constant, defined below both sides: the
 * check that spells the code on its finding and the registry entry that
 * gives it a next command read the one definition here, and the registry
 * never imports a check.
 *
 * Every constant here is a code a doctor check emits. The exit census
 * (`tests/core/brain/doctor-exit-census.test.ts`) follows a check's import
 * of a `*_CODE` constant to this file and reads each `*_CODE` declaration
 * as a doctor code, so a code no check emits does not belong here; a code
 * only a verb or the registry itself names lives in `codes.ts`.
 */

/** The one code every finding of the attestation check carries. */
export const ATTESTATION_CHECK_CODE = "attestation-stale-or-diverged";

/** A recent receipt re-verifies with changed content. */
export const RECEIPT_CONTENT_DRIFT_CODE = "receipt-content-drift";

/** Derived brain state git is already carrying. */
export const GIT_TRACKED_DERIVED_STATE_CODE = "git-tracked-derived-state";

/** A bad line in the middle of a held shard. */
export const STORE_SHARD_CORRUPT_LINE_CODE = "store-shard-corrupt-line";

/**
 * The code of a quote-variant collision in the entity registry, which
 * `doctor/entity-checks.ts` spells on the finding for a collision the fold
 * created, and the structural command that resolves it. The entity
 * registry's own refusals (`entities/canonical.ts`) name the command from
 * {@link ENTITY_QUOTE_VARIANT_COLLISION_COMMAND}, the same constant the
 * registration is built from, so the two cannot drift.
 */
export const ENTITY_QUOTE_VARIANT_COLLISION_CODE = "entity-quote-variant-collision";
export const ENTITY_QUOTE_VARIANT_COLLISION_COMMAND = "o2b brain entity archive <name>";
