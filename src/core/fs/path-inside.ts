/**
 * Path containment of two paths, by the rules of one platform and with
 * symlinks resolved as far as they exist. A kernel fact: the store paths,
 * the view target and every check of a folder against a vault or a store
 * ask the same predicate.
 */

import { readlinkSync, realpathSync, statSync } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  posix,
  relative,
  resolve,
  sep,
  win32,
} from "node:path";

import { CORE_FOLDERS } from "./vault-layout.ts";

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

/**
 * One path segment folded the way a case-insensitive filesystem reads it
 * (macOS APFS/HFS+ by default, NTFS): case-folded, with the trailing dots
 * and spaces Windows drops from a name removed. A wall that compares
 * segments must compare the folded forms, or `brain/`, `BRAIN/`, and
 * `Brain./` walk past a check that only knew `Brain/` while the
 * filesystem opens the same directory. Folding is conservative on a
 * case-sensitive filesystem - a user folder that differs from a Brain
 * directory only by case is refused too - which is the right side of the
 * trade for a machinery wall.
 */
export function foldSegment(segment: string): string {
  // Not from inside a run: a long one would be scanned once from each of its characters.
  // Over the capitals: two small letters may share one, and such a file system reads them as one.
  return segment
    .replace(/(?<![. ])[. ]+$/u, "")
    .toUpperCase()
    .toLowerCase();
}

/**
 * Whether a vault-relative path, with either separator, is a folder of the
 * fixed core or lies in one, in any case and with trailing dots or spaces:
 * where the file system ignores them, `.SSH` is another spelling of the same
 * folder.
 */
export function inCoreFolder(rel: string): boolean {
  return rel.split(/[\\/]/).some((segment) => CORE_FOLDERS.includes(foldSegment(segment)));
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
  return relativeInside(child, parent, platform) !== null;
}

/**
 * `child` relative to `parent` where {@link isPathInside} holds, else `null`:
 * empty for `parent` itself, and in folded case where the platform ignores
 * it, so it answers for names and is not a path to open.
 */
export function relativeInside(child: string, parent: string, platform: string): string | null {
  const paths = pathsFor(platform);
  const fold = (p: string): string =>
    CASE_INSENSITIVE_PLATFORMS.has(platform) ? p.toLowerCase() : p;
  const rel = paths.relative(fold(paths.resolve(parent)), fold(paths.resolve(child)));
  // `..` only as a whole segment: `..store` is a child named "..store".
  const escapes = rel === ".." || rel.startsWith(`..${paths.sep}`);
  return escapes || paths.isAbsolute(rel) ? null : rel;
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

/** How many links that lead nowhere {@link landingPath} follows: a chain that turns on itself ends. */
const MAX_DANGLING_HOPS = 40;

/**
 * The real path of `path`, or of its deepest existing ancestor with the
 * missing tail appended. A link whose target is not there yet is followed
 * to that target, since a plain write through it creates the target. It
 * never throws: what cannot be resolved stays as written.
 */
export function landingPath(path: string): string {
  let head = resolve(path);
  const tail: string[] = [];
  let hops = 0;
  for (;;) {
    try {
      return join(realpathSync(head), ...tail.toReversed());
    } catch {
      const parent = dirname(head);
      const target = hops < MAX_DANGLING_HOPS ? linkTargetOf(head) : null;
      if (target !== null) {
        hops += 1;
        head = target;
        continue;
      }
      if (parent === head) return resolve(path);
      tail.push(basename(head));
      head = parent;
    }
  }
}

/**
 * The absolute path the link at `path` names, or `null` when `path` is no
 * link. A link inside the target is followed before a `..` after it, as the
 * operating system does.
 */
export function linkTargetOf(path: string): string | null {
  try {
    const target = readlinkSync(path);
    const { root } = parse(target);
    let at = resolve(realpathSync(dirname(path)), root);
    for (const part of target.slice(root.length).split(sep === "/" ? "/" : /[\\/]/)) {
      at = part === ".." ? dirname(realPathOf(at)) : join(at, part);
    }
    return at;
  } catch {
    return null;
  }
}

function posixOf(path: string): string {
  return sep === "/" ? path : path.split(sep).join("/");
}

/** Whether `a` and `b` are one directory of the file system, however each is spelled. */
function sameDirectory(a: string, b: string): boolean {
  try {
    const left = statSync(a, { bigint: true });
    const right = statSync(b, { bigint: true });
    return left.ino !== 0n && left.ino === right.ino && left.dev === right.dev;
  } catch {
    return false; // one of them is not there
  }
}

/**
 * `dir` relative to `vault` in POSIX form, or `null` when it lies outside
 * it or is not configured.
 * Neither folder has to exist: a folder that is not there yet is
 * spelled the way its vault is (a link on the way, `/var` that is really
 * `/private/var`), or the containment test would miss it.
 * A folder whose path does not start with the vault's text is looked up by
 * the identity of the folders above it: a file system that ignores case or
 * composition opens the vault under another spelling too.
 */
export function inVault(vault: string, dir: string | null): string | null {
  if (dir === null) return null;
  const root = landingPath(vault);
  const real = landingPath(dir);
  const rel = relative(root, real);
  if (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) return posixOf(rel);
  for (let at = real; dirname(at) !== at; at = dirname(at)) {
    if (sameDirectory(at, root)) return posixOf(relative(at, real));
  }
  return null;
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
