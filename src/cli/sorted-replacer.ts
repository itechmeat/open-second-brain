/**
 * The `JSON.stringify` replacer that prints an object's members sorted by
 * key, so two runs that built the same object print the same bytes.
 *
 * A module of its own, with no import, because the lightest surfaces load
 * it alone: `o2b version --json` is answered by the thin entry
 * (`src/cli/main.ts`, design o2b-y3bre) without the CLI body, and the
 * replacer used to arrive through `helpers.ts`, which reads the machine
 * config. `helpers.ts` re-exports it, so the commands that import it from
 * there are unchanged.
 */

export function sortedReplacer(_key: string, value: unknown): unknown {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => a.localeCompare(b)));
  }
  return value;
}
