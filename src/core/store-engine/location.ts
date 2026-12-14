/**
 * The lexical check of every path the door is handed (design Decision 3):
 * a store root, a stores state directory, a partition directory or a
 * shard file. It runs before any callback, disk access, resolution or
 * working-directory lookup, so no answer of the engine ever depends on
 * the directory the process happens to run in.
 *
 * A path is accepted when it is absolute and normalised in the native
 * form: no `.` or `..` component, no repeated separator. On Windows it is
 * a fully qualified drive path (`C:\...`) or a UNC path with a server and
 * a share (`\\server\share\...`); a drive-relative path (`C:foo`), a
 * path from the current drive's root (`\foo`) and an incomplete UNC path
 * are refused even where an absolute-path predicate accepts them. The
 * components are checked before any normalisation, under both Windows
 * separators.
 */

import { posix, win32 } from "node:path";

/** A path the engine is handed, and the name it goes by in a refusal. */
export interface PathField {
  readonly name: string;
  readonly value: unknown;
}

/** Why `value` is no acceptable path on `platform`, or `null` when it is one. */
export function pathProblem(value: unknown, platform: NodeJS.Platform): string | null {
  if (typeof value !== "string" || value === "") return "is not a nonempty string";
  if (value.includes("\0")) return "holds a NUL character";
  const windows = platform === "win32";
  const components = windows ? value.split(/[\\/]/) : value.split("/");
  if (components.includes("..")) return "has a raw .. component";
  if (components.includes(".")) return "has a . component";
  if (windows) {
    if (/^[A-Za-z]:(?![\\/])/.test(value)) return "is relative to a drive's working directory";
    const unc = /^[\\/]{2}/.test(value);
    if (unc) {
      if (!/^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/.test(value)) return "is an incomplete UNC path";
    } else if (!/^[A-Za-z]:[\\/]/.test(value)) {
      return "is not a fully qualified path";
    }
    if (win32.normalize(value) !== value) return "is not in normalised native form";
    return null;
  }
  if (!value.startsWith("/")) return "is not absolute";
  // `posix.normalize` keeps one trailing separator and collapses repeated ones.
  if (posix.normalize(value) !== value) return "is not in normalised native form";
  return null;
}

/** Throws a `TypeError` naming the first field whose path is not acceptable. */
export function assertPaths(fields: ReadonlyArray<PathField>): void {
  for (const field of fields) {
    const problem = pathProblem(field.value, process.platform);
    if (problem !== null) {
      throw new TypeError(`${field.name} ${problem}; the store needs an absolute normalised path`);
    }
  }
}
