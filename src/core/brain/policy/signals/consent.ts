/**
 * The consent vocabulary of the guarded repair and protection lanes,
 * shared by the repair driver (`core/brain/diagnostics.ts`), the CLI
 * lanes that record a verdict and their receipts.
 */

/**
 * How a repair write was authorised, recorded verbatim in each
 * doctor-repair event body (t_b6bcd984). The CLI passes `yes-flag` for
 * an explicit `--yes` and `interactive-yes` for a confirmed y/N prompt;
 * the MCP tool passes `caller-apply` - `apply: true` is the machine
 * consent, and no new required argument is added to the tool. A dry run
 * writes no event, so it records nothing.
 *
 * `unchanged` (M3) is the no-op verdict: the run had nothing to apply, so
 * no gate ran, nobody was asked and nothing was written. It never reaches
 * an event body - a no-op logs none - and rides only the run-level
 * {@link RepairOutcome.consent}, where the hard-coded absence (or a
 * stale carried verdict) would otherwise report a consent nobody gave.
 */
export type RepairConsent = "yes-flag" | "interactive-yes" | "caller-apply" | "unchanged";

/**
 * The two reserved refusal verdicts (CONSENT_VERDICTS in src/core/brain/policy/trust.ts):
 * an interactive operator answered no (`refused`), and a `--json`/non-TTY
 * run was refused fail-closed for want of `--yes` (`headless-refused`).
 * Under `--json` the guarded CLI lanes emit their refusal as a JSON
 * envelope `{ consent, written: false, error }` carrying one of these, so
 * a headless consumer reads the verdict from the payload stream.
 */
export const REFUSAL_VERDICTS = ["refused", "headless-refused"] as const;

export type RefusalVerdict = (typeof REFUSAL_VERDICTS)[number];

/**
 * Every verdict a guarded CLI lane's receipt may carry: the consent
 * values ({@link RepairConsent}) plus the two refusal spellings. The
 * vocabulary is one set across install, protect, unprotect and doctor so
 * a receipt from any lane reads the same way.
 */
export type LaneConsentVerdict = RepairConsent | RefusalVerdict;
