/**
 * Resolution of one specifier to a target identity, exactly as written.
 *
 * No extension is added and no index file is looked up. Paths are
 * compared by exact string, so a name that differs only by letter case
 * never resolves, also where the file system ignores letter case.
 */

import { dirname, join } from "node:path/posix";

import { isSourcePath, SOURCE_PREFIX } from "./units.ts";

/** A target identity, or the error that kept a relative specifier from resolving. */
export type Resolution =
  | { readonly to: string; readonly external: boolean }
  | { readonly error: "unresolved" | "outside-repository" };

const CURRENT = ".";
const PARENT = "..";
const CURRENT_PREFIX = "./";
const PARENT_PREFIX = "../";

/** Whether a specifier is relative: `.`, `..`, or one that starts with `./` or `../`. */
export function isRelativeSpecifier(specifier: string): boolean {
  return (
    specifier === CURRENT ||
    specifier === PARENT ||
    specifier.startsWith(CURRENT_PREFIX) ||
    specifier.startsWith(PARENT_PREFIX)
  );
}

/**
 * Resolve `specifier` written in the file `from`. `sourceFiles` holds
 * the paths of the parsed source files; `exists` answers whether a
 * repository-relative path names an existing regular file. The first
 * matching item of the seven decides.
 */
export function resolveSpecifier(
  from: string,
  specifier: string,
  sourceFiles: ReadonlySet<string>,
  exists: (path: string) => boolean,
): Resolution {
  if (!isRelativeSpecifier(specifier)) return { to: specifier, external: true };
  const resolved = join(dirname(from), specifier);
  if (resolved === PARENT || resolved.startsWith(PARENT_PREFIX)) {
    return { error: "outside-repository" };
  }
  if (sourceFiles.has(resolved)) return { to: resolved, external: false };
  if (resolved.startsWith(SOURCE_PREFIX) && isSourcePath(resolved)) return { error: "unresolved" };
  if (exists(resolved)) return { to: `${CURRENT_PREFIX}${resolved}`, external: true };
  return { error: "unresolved" };
}
