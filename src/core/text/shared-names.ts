/**
 * Names that more than one module spells and that must stay the same in
 * each of them: the form of a schema token and of its compound key, the
 * key of a store setting, and the commands that a refusal and a finding
 * both tell the operator to run.
 */

/** The normal form of a schema vocabulary token. */
export function normalizeSchemaToken(raw: string): string {
  return raw.normalize("NFC").trim().toLowerCase();
}

/**
 * The two halves of a compound `type.field` key (the `attributes` and
 * `frontmatter_tiers` entries), split at its first `.`, or `null` when
 * either half would be empty. `rawKey` is the trimmed text before the
 * entry's `=`; the halves are not normalised. The pack parser and the
 * store's per-entry fold of those lists both split here, so they agree on
 * which entries name one key.
 */
export function splitCompoundSchemaKey(rawKey: string): readonly [string, string] | null {
  const dot = rawKey.indexOf(".");
  if (dot <= 0 || dot === rawKey.length - 1) return null;
  return [rawKey.slice(0, dot), rawKey.slice(dot + 1)];
}

/**
 * The store setting key a shared field of the brain settings becomes. The
 * settings table of the policy module and the schema pack store of claims
 * both spell the key through this one function.
 */
export function brainSettingKey(block: string, field?: string): string {
  return field === undefined ? `brain.${block}` : `brain.${block}.${field}`;
}

/**
 * The command that resolves a quote-variant collision of two entity
 * records. The doctor registration of the policy module and the refusal of
 * the entity registry of claims both name it from here.
 */
export const ENTITY_QUOTE_VARIANT_COLLISION_COMMAND = "o2b brain entity archive <name>";

/**
 * The operator exit both write-side trust refusals name: the permissions
 * `show` loop, because the fix for a refusal is editing the policy, which
 * is the operator's act.
 */
export const WRITE_REFUSAL_NEXT_COMMAND = "o2b brain permissions show";
