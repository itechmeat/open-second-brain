/**
 * The store setting key a shared field of the brain settings becomes. The
 * settings table of the policy module and the schema pack store of claims
 * both spell the key through this one function.
 */

/** The setting key a shared field becomes. */
export function brainSettingKey(block: string, field?: string): string {
  return field === undefined ? `brain.${block}` : `brain.${block}.${field}`;
}
