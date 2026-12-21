/**
 * Provenance trust ordering for recall (Knowledge Provenance suite).
 *
 * The ordering is a pure fact of the text kernel; this module re-exports
 * it by name so existing callers and tests keep their path.
 */

export { provenanceLevelOf, sortByProvenanceTrust } from "../../text/index.ts";
