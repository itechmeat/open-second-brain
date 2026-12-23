/**
 * The record representation of a preference the brain store folds: the
 * derived fields a page spells with a `_` prefix, and the fields of a
 * page under the names the fold uses. Storage owns it (design Decision 2
 * of the change `decouple-storage-and-diagnostics`): the storage reader
 * of preferences, the preference writer and the migration's import read
 * one representation, so storage never imports the preference feature
 * for it.
 */

/**
 * Group C — derived fields that get a `_` prefix in the on-disk
 * shape (dream-rewritten state, see §24). Parser accepts both
 * `name` and `_name`; writer always emits `_name`. Listed once so
 * both `parsePreference`, `parseRetired`, and the migration helper
 * share the same list — a follow-up adding a derived field updates
 * exactly this constant.
 */
export const DERIVED_FIELDS: ReadonlyArray<string> = Object.freeze([
  "status",
  "confirmed_at",
  "last_evidence_at",
  "applied_count",
  "violated_count",
  "confidence",
  "confidence_value",
  "evidenced_by",
  "contradicted_by",
  "lifecycle",
  "revision",
  "content_hash",
]);

/**
 * Rename `_`-prefixed Group C keys (`_status`, `_applied_count`, ...)
 * to their canonical un-prefixed form so every downstream
 * `meta[name]` call site keeps working. Returns a shallow copy of
 * `meta`; original is untouched. Exported because the backlink
 * index and other raw-frontmatter consumers need the same rule.
 */
export function normalizeDerivedKeys(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...meta };
  for (const name of DERIVED_FIELDS) {
    if (name in out && out[name] !== undefined) {
      throw new Error(
        `frontmatter field '${name}' must use the '_'-prefixed shape ('_${name}'); ` +
          "un-prefixed Group C keys are no longer accepted",
      );
    }
    const prefixed = `_${name}`;
    if (prefixed in out && out[prefixed] !== undefined) {
      out[name] = out[prefixed];
      delete out[prefixed];
    }
  }
  return out;
}

/**
 * The fold field that carries a preference page's body (FORMAT.md,
 * "Preferences"): the Markdown below the frontmatter, as the writer wrote
 * it, when it holds prose the fields do not render (an imported memory's
 * text, a human's notes under the page's headings, a writer's "How to
 * apply" guidance). The page view renders it as the body. It is no
 * frontmatter key: a page rebuilt from the fold carries it below the
 * frontmatter.
 */
export const PREFERENCE_TEXT_FIELD = "text";

/**
 * A preference's frontmatter under the field names the brain store folds
 * (dual writes, task 1.11): derived keys lose their on-disk `_` prefix and
 * the textual `"null"` sentinel becomes `null`, so the store holds what
 * the file means rather than how it is spelled.
 */
export function storeFieldsOf(meta: Record<string, unknown>): Record<string, unknown> {
  const out = normalizeDerivedKeys(meta);
  for (const name of DERIVED_FIELDS) if (out[name] === "null") out[name] = null;
  return out;
}
