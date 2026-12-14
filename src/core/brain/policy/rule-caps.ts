/**
 * The character caps of the standing and scoped operator rules: the
 * defaults, floors and ceilings the `active:` block resolves against.
 *
 * A leaf of the policy module, below both readers: `standing-rules.ts`
 * and `scoped-rules.ts` govern files by these caps and take them from
 * here (re-exporting them, so every importer keeps its path), and the
 * `active:` block parser resolves a vault's own caps against the same
 * numbers.
 */

/** Default character cap of the standing-rules file. */
export const STANDING_RULES_MAX_CHARS_DEFAULT = 4000;
/** Floor below which a configured standing-rules cap is refused. */
export const STANDING_RULES_MAX_CHARS_MIN = 200;
/** Ceiling above which a configured standing-rules cap is refused. */
export const STANDING_RULES_MAX_CHARS_MAX = 100_000;

/** Default character cap of the scoped-rules files. */
export const SCOPED_RULES_MAX_CHARS_DEFAULT = 2000;
/** Floor below which a configured scoped-rules cap is refused. */
export const SCOPED_RULES_MAX_CHARS_MIN = 200;
/** Ceiling above which a configured scoped-rules cap is refused. */
export const SCOPED_RULES_MAX_CHARS_MAX = STANDING_RULES_MAX_CHARS_MAX;
