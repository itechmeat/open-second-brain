/**
 * Vault-contained note path resolution (write-time-integrity-
 * governance). One guard shared by every governance surface that
 * reads or writes a caller-supplied vault-relative path (labels,
 * attributes, their CLI/MCP show branches, tier restore): lexical
 * containment first, then symlink canonicalization - a symlink
 * inside the vault pointing outside it must not pass.
 *
 * Beside it, the predicate that answers whether a vault-relative path lies
 * under a declared prefix. It reads no file, and the write binding, the
 * index admission, the note walk, the search index and the snapshot
 * inventory share it.
 */

import { existsSync, realpathSync } from "node:fs";
import { relative, resolve, sep } from "node:path";

export interface ResolveNotePathOptions {
  /** When true (default), a missing file is an error. */
  readonly mustExist?: boolean;
  /**
   * The vault-relative paths the caller may read. An existing note it may
   * not read is refused with the error a missing note gets, so the
   * refusal does not confirm the note exists. Absent, every note may be
   * resolved.
   */
  readonly readable?: (rel: string) => boolean;
}

/**
 * Resolve `relPath` against the vault root, refusing lexical
 * traversal and symlink escapes. Returns the canonical absolute path.
 */
export function resolveNotePath(
  vault: string,
  relPath: string,
  opts: ResolveNotePathOptions = {},
): string {
  const vaultRoot = resolve(vault);
  const path = resolve(vaultRoot, relPath);
  if (path !== vaultRoot && !path.startsWith(vaultRoot + sep)) {
    throw new Error(`note path resolves outside the vault: ${relPath}`);
  }
  if (!existsSync(path)) {
    if (opts.mustExist === false) return path;
    throw new Error(`note does not exist: ${relPath}`);
  }
  if (
    opts.readable !== undefined &&
    !opts.readable(relative(vaultRoot, path).split(sep).join("/"))
  ) {
    throw new Error(`note does not exist: ${relPath}`);
  }
  // Canonicalize both sides: a symlinked vault root is fine, a
  // symlinked NOTE that escapes the canonical root is not.
  const realRoot = realpathSync(vaultRoot);
  const realPath = realpathSync(path);
  if (realPath !== realRoot && !realPath.startsWith(realRoot + sep)) {
    throw new Error(`note path resolves outside the vault via a symlink: ${relPath}`);
  }
  return realPath;
}

/**
 * The ONE separator this grammar knows. Every path it is handed is
 * vault-relative POSIX: the walkers build theirs by joining directory
 * entries with `/`, and `inspectPath` converts the native separator
 * before it hands anything over.
 *
 * A backslash is DELIBERATELY not a separator. On POSIX it is an
 * ordinary filename character, so splitting on it reads structure into
 * a name: a prefix of `Projects` would cover the literal one-segment
 * filename `Projects\evil.md`, which lands at the vault ROOT. Callers
 * that can receive a host path refuse a backslash-bearing one outright
 * (`brain/notes/create-note.ts`, `assertHostPathSeparators`) rather
 * than letting these predicates guess which reading was meant.
 */
const POSIX_SEP = "/";

/**
 * Canonical form of a vault-relative POSIX path: no empty segments (so
 * no leading, trailing or repeated slash) and no `.` segments.
 *
 * Returns the empty string for a path that carries no segments at all
 * (`""`, `.`, `/`, `///`). That is the vault ROOT, not a usable prefix -
 * a declaration that normalises to it would cover the whole vault, and
 * the block parsers refuse it rather than letting a typo widen a
 * boundary.
 *
 * `..` is left alone: it is a segment like any other here. Resolving it
 * would be traversal, and the callers that can receive an untrusted path
 * reject it before this module ever sees it.
 */
export function normalisePathSegments(raw: string): string {
  const segments: string[] = [];
  for (const segment of raw.split(POSIX_SEP)) {
    if (segment === "" || segment === ".") continue;
    segments.push(segment);
  }
  return segments.join(POSIX_SEP);
}

/**
 * Whether `relPath` lies at or under `prefix`, SEGMENT-WISE.
 *
 * Segment-wise is the whole point. A character-prefix test would let a
 * prefix of `Notes` cover `Notes-archive/x.md`, so every declaration
 * would silently reach a folder the operator never named - the same
 * failure whether the prefix is a write binding, an indexed root, a
 * lane boundary or a snapshot exclusion.
 *
 * `prefix` must ALREADY be canonical; only `relPath` is normalised. A
 * prefix that kept its trailing slash therefore covers nothing, which is
 * the honest answer: `Notes/` is a declaration this grammar cannot
 * express, and reading it as `Notes` would be a guess. Every caller
 * normalises its prefixes at the boundary where they are declared.
 *
 * The empty prefix covers the vault root and nothing else, because a
 * normalised target never starts with a separator. That is deliberate:
 * an empty prefix is a declaration that named no folder, and it must not
 * degrade into match-everything.
 */
export function pathCovers(prefix: string, relPath: string): boolean {
  const target = normalisePathSegments(relPath);
  if (target === prefix) return true;
  return target.startsWith(prefix + POSIX_SEP);
}
