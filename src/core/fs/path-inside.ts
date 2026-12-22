/**
 * Path containment of two paths, by the rules of one platform and with
 * symlinks resolved as far as they exist. A kernel fact: the store paths,
 * the view target and every check of a folder against a vault or a store
 * ask the same predicate.
 */

import { realpathSync } from "node:fs";
import { isAbsolute, posix, relative, resolve, sep, win32 } from "node:path";

function pathsFor(platform: string): typeof posix {
  return platform === "win32" ? win32 : posix;
}

/**
 * The path with symlinks resolved as far as it exists, when the source
 * describes this host (a Windows source examined on Linux cannot be
 * resolved, and is compared as written).
 */
export function resolveLinks(path: string, platform: string): string {
  if (platform !== process.platform) return path;
  const paths = pathsFor(platform);
  let head = path;
  const tail: string[] = [];
  for (;;) {
    try {
      return paths.join(realpathSync(head), ...tail.toReversed());
    } catch {
      const parent = paths.dirname(head);
      if (parent === head) return path;
      tail.push(paths.basename(head));
      head = parent;
    }
  }
}

/** Platforms whose default filesystems compare names without case (NTFS, APFS, HFS+). */
const CASE_INSENSITIVE_PLATFORMS: ReadonlySet<string> = new Set(["win32", "darwin"]);

/**
 * Whether `child` is `parent` or lies inside it, on `platform`'s path
 * rules. Case is folded where the default filesystem ignores it, so a
 * differently cased spelling of the vault still counts as the vault; on a
 * case-sensitive macOS volume that only errs towards "inside".
 */
export function isPathInside(child: string, parent: string, platform: string): boolean {
  const paths = pathsFor(platform);
  const fold = (p: string): string =>
    CASE_INSENSITIVE_PLATFORMS.has(platform) ? p.toLowerCase() : p;
  const rel = paths.relative(fold(paths.resolve(parent)), fold(paths.resolve(child)));
  // `..` only as a whole segment: `..store` is a child named "..store".
  const escapes = rel === ".." || rel.startsWith(`..${paths.sep}`);
  return rel === "" || (!escapes && !paths.isAbsolute(rel));
}

/**
 * Whether `child` lies inside `parent` as written or once symlinks are
 * resolved on both (macOS `/var` -> `/private/var`, a vault reached through
 * a linked folder). Every "store root inside the vault" check uses it, so
 * the resolver and the doctor cannot disagree.
 */
export function isPathInsideResolved(child: string, parent: string, platform: string): boolean {
  return (
    isPathInside(child, parent, platform) ||
    isPathInside(resolveLinks(child, platform), resolveLinks(parent, platform), platform)
  );
}

/**
 * `dir` relative to `vault` in POSIX form, or `null` when it lies outside
 * it or is not configured. Both are taken by their real paths as far as
 * they exist: a folder that does not exist yet is spelled the way the
 * vault is (a link on the way, `/var` that is really `/private/var`), and
 * a link that leaves the vault is outside it.
 */
export function inVault(vault: string, dir: string | null): string | null {
  if (dir === null) return null;
  const real = (path: string): string => resolveLinks(resolve(path), process.platform);
  const rel = relative(real(vault), real(dir));
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return sep === "/" ? rel : rel.split(sep).join("/");
}

/**
 * The real path of `path` when the file system can name one, else the path
 * as given.
 *
 * Exported because the session ledger's containment judgment
 * (`sessionLogKey` in `src/core/brain/sessions/discover.ts`) must compare
 * a log and a root by what they are on disk, not by their spelling - the
 * same rule the root dedup below applies. A second copy of the
 * try-realpath-else-as-given rule would be a second place for it to drift.
 */
export function realPathOf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * {@link realPathOf} that resolves each path once for the life of the
 * returned function: the lookups of one pass share it, so a key or a log
 * they all ask about costs one `realpath`.
 */
export function realPathResolver(): (path: string) => string {
  const known = new Map<string, string>();
  return (path) => {
    let real = known.get(path);
    if (real === undefined) {
      real = realPathOf(path);
      known.set(path, real);
    }
    return real;
  };
}

/**
 * A lookup among `keys`, paths recorded under whatever spelling, of the
 * key that counts for a log at `path`: the key equal to `path` itself, else
 * the first key whose real path is the path's. A newly found root (a
 * sibling profile folder) can win the spelling of a file an older release
 * recorded under another root's; the old key still counts for it, and
 * nothing is rewritten. The keys' real paths are taken on the
 * first miss only, each key once, through `realOf` (default
 * {@link realPathOf}; a {@link realPathResolver} shared by one pass's
 * lookups); a key that names nothing here resolves to itself, so it
 * matches no file. `undefined` when no key counts.
 */
export function realPathKeyLookup(
  keys: Iterable<string>,
  realOf: (path: string) => string = realPathOf,
): (path: string) => string | undefined {
  const direct = new Set(keys);
  let byReal: Map<string, string> | null = null;
  return (path) => {
    if (direct.has(path)) return path;
    if (direct.size === 0) return undefined;
    if (byReal === null) {
      byReal = new Map();
      for (const key of direct) {
        const real = realOf(key);
        if (!byReal.has(real)) byReal.set(real, key);
      }
    }
    return byReal.get(realOf(path));
  };
}
