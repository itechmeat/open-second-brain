/**
 * The protection target names and their guard.
 *
 * This leaf has no imports: the protection commands check `--target`
 * through the door before they resolve a vault, and opening no handle for
 * a refusal that a handle could only reach after the vault resolution
 * would reorder that refusal.
 */

export const PROTECT_TARGETS = ["claudecode", "codex"] as const;

export type ProtectTarget = (typeof PROTECT_TARGETS)[number];

export function isProtectTarget(value: string | undefined): value is ProtectTarget {
  return typeof value === "string" && (PROTECT_TARGETS as readonly string[]).includes(value);
}
