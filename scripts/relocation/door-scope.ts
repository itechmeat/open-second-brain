/** The path filters `--from` and `--within` of the `doors` command. */

/** A filter path without a leading `./` or a trailing `/`; the repository root is the empty path. */
export function normalizeFilterPath(path: string): string {
  let out = path;
  while (out.startsWith("./")) out = out.slice(2);
  while (out.length > 1 && out.endsWith("/")) out = out.slice(0, -1);
  return out === "." ? "" : out;
}

/** Whether an importer lies below one of the given paths; without a path every importer does. */
export function withinMatches(importer: string, within: ReadonlyArray<string>): boolean {
  if (within.length === 0) return true;
  return within.some(
    (prefix) => prefix === "" || importer === prefix || importer.startsWith(`${prefix}/`),
  );
}
