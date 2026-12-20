/**
 * Provenance trust ordering for recall (Knowledge Provenance suite).
 *
 * The ordering is a pure fact of the claims truth, an earlier module the
 * rules may import; this module re-exports it by name so existing callers
 * and tests keep their path.
 */

export { provenanceLevelOf, sortByProvenanceTrust } from "../../claims/truth/trust-order.ts";
