/**
 * Walk the vault, yielding `.md` files that should be indexed.
 *
 * Anchored in docs/plans/2026-05-16-brain-search-design.md §6 edge cases
 * (symlinks, ignore list).
 *
 * v0.10.9: scope decisions are delegated to `src/core/vault-scope` so
 * the search indexer and `scan-inline` share one policy. `parseIgnore`
 * (CSV string ➝ set) was removed in this version;
 * `ResolvedSearchConfig.scopeRules` is already classified at
 * config-resolution time.
 *
 * v1.46.0: the same delegation now carries the positive
 * `vault.include_paths` allowlist. Files are gated with `matchScope`
 * and directories with `mayDescend`, which are different questions - a
 * directory that holds no included file may still be the only route to
 * a declared root.
 */

import { readdirSync, statSync, realpathSync, type Dirent, type Stats } from "node:fs";
import { join, relative, sep } from "node:path";

import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { canonicalNotePath } from "../path-safety.ts";
import { storeOnlyMode } from "../store/store-only.ts";
import type { PolicyScopeGroup } from "../brain/policy/index.ts";
import { requirePolicyOperations } from "../paths/index.ts";
import type { ResolvedSearchConfig } from "./types.ts";

/** The scope decisions a walk takes from its caller (policy group `scope`). */
export type WalkScope = Pick<PolicyScopeGroup, "admitToIndex" | "matchScope" | "mayDescend">;

/** The members of {@link WalkScope} a walk requires before the first folder read. */
export const WALK_SCOPE_MEMBERS: ReadonlyArray<keyof WalkScope> = Object.freeze([
  "admitToIndex",
  "matchScope",
  "mayDescend",
]);

export interface WalkedFile {
  /** Absolute path on disk. */
  readonly absPath: string;
  /** Vault-relative POSIX path. */
  readonly relPath: string;
  readonly stat: Stats;
  /**
   * Wall-clock time (ms) captured before `stat` was taken: the moment the
   * index observed the file. A row proves the bytes it holds only as of
   * then (`indexedSnapshotStale`), never as of a later write of the row.
   */
  readonly observedAtMs: number;
}

/** A path of the walk that exists and could not be looked at. */
export interface UnreadPath {
  /** Vault-relative POSIX path; the empty string is the vault root. */
  readonly relPath: string;
  /** What the system answered. */
  readonly message: string;
}

/** The answers that say a path no longer holds what it held. */
const GONE_CODES: ReadonlySet<unknown> = new Set(["ENOENT", "ENOTDIR", "ELOOP"]);

/**
 * What the failed read `error` says about its path: null when the path is
 * gone (a link that leads only to itself holds nothing either), else the
 * message of the failure, which leaves open whether the path still holds
 * what it held.
 */
export function unreadMessage(error: unknown): string | null {
  if (GONE_CODES.has((error as NodeJS.ErrnoException | null)?.code)) return null;
  return errorText(error);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Whether a walk of `config` would yield a note at a path: the scope rules
 * and the index admission let it in, and it is no page of the archived
 * legacy tree. Decided by the path alone, so it answers for a note that
 * cannot be read now.
 */
export function walkAdmits(
  config: ResolvedSearchConfig,
  scope: WalkScope,
): (relPath: string) => boolean {
  const skipBrainRoot = legacyTreeArchived(config);
  return (relPath) =>
    !(skipBrainRoot && (relPath === BRAIN_ROOT_REL || relPath.startsWith(`${BRAIN_ROOT_REL}/`))) &&
    scope.matchScope(relPath, config.scopeRules).inScope &&
    scope.admitToIndex(relPath).admit;
}

/**
 * Whether the vault's legacy `Brain/` tree is an archive the index leaves
 * out: this machine switched to the brain store its index reads, so the
 * signals, preferences and log there are records of the store, indexed as
 * such, and the tree only waits for `o2b brain migrate-store
 * --remove-legacy` to move it out of the vault. Indexed as notes it
 * answered every migrated item twice and, with the log day pages, made the
 * index twice the size. A vault that never migrated (or a store-only
 * machine that never had a legacy brain) keeps its `Brain/` pages. A
 * machine whose switch cannot be read is taken as not switched.
 */
export function legacyTreeArchived(config: ResolvedSearchConfig): boolean {
  if (config.vault === null || config.brainStore === null || config.brainStore === undefined) {
    return false;
  }
  try {
    return (
      storeOnlyMode({
        vault: config.vault,
        ...(config.configPath !== null ? { configPath: config.configPath } : {}),
      }).reason === "device-switched"
    );
  } catch {
    return false;
  }
}

/**
 * Every `.md` file under `config.vault` (respecting `config.scopeRules`),
 * as a synchronous generator. The caller drives the iteration so the
 * indexer can pipeline reads + writes without buffering the whole tree.
 * The scope decisions are checked by this call, not by the first step of
 * the iteration.
 *
 * `onUnread` is told every path that exists and could not be looked at: a
 * folder that cannot be listed, an entry that cannot be examined. Such a
 * path yields nothing, and without the callback nothing tells it from an
 * empty one. A path that is gone, and one the scope rules leave out, is
 * not told; a root that cannot be listed always is. The caller reads the
 * content of a file, so it finds a file whose content cannot be read by
 * itself ({@link unreadMessage}).
 *
 * `onLinked` is told every folder that is left out because the walk has been
 * in it under another path, and that path: notes may be stored under the one
 * left out, so what could not be read there counts for both.
 *
 * `volume` is what {@link vaultVolume} gave before an earlier walk of the same
 * run: a disk that went away since then is told like one that goes away now.
 */
export function walkVault(
  config: ResolvedSearchConfig,
  scope: WalkScope,
  onUnread?: (path: UnreadPath) => void,
  onLinked?: (relPath: string, walkedAs: string) => void,
  volume?: number | null,
): Generator<WalkedFile> {
  requirePolicyOperations(scope, WALK_SCOPE_MEMBERS, "walkVault");
  return walkedFiles(config, scope, onUnread, onLinked, volume);
}

function* walkedFiles(
  config: ResolvedSearchConfig,
  scope: WalkScope,
  onUnread: ((path: UnreadPath) => void) | undefined,
  onLinked: ((relPath: string, walkedAs: string) => void) | undefined,
  volumeBefore: number | null | undefined,
): Generator<WalkedFile> {
  // No vault (design D14): there are no notes to walk; the index holds the
  // brain store's records only.
  const vault = config.vault;
  if (vault === null) return;
  const vaultReal = (() => {
    try {
      return realpathSync(vault);
    } catch {
      return vault;
    }
  })();
  const volume = volumeBefore === undefined ? volumeOf(vaultReal) : volumeBefore;
  // Track real (canonical) paths of visited directories so a symlink
  // pointing back at an ancestor (or sibling) cannot send the walker
  // into an infinite loop. `isInsideVault` covers escape outside the
  // vault but is not acyclic on its own.
  const seenDirs = new Map<string, string>([[vaultReal, ""]]);
  const rules = config.scopeRules;
  // The legacy tree of a switched machine, by its canonical path: the
  // vault's top-level `Brain/` folder.
  const skipBrainRoot = legacyTreeArchived(config);
  // Its real path too: a link elsewhere in the vault that resolves into
  // the archived tree (a folder or a single page) is the archive as well.
  const brainReal = skipBrainRoot
    ? (() => {
        try {
          return realpathSync(join(vaultReal, BRAIN_ROOT_REL));
        } catch {
          return null;
        }
      })()
    : null;
  const inArchive = (real: string): boolean =>
    brainReal !== null && (real === brainReal || real.startsWith(brainReal + sep));

  // Whether the index takes what lies at the real place `real`: inside the
  // vault, outside the archive, and in no folder that is held back or never
  // indexed. A link is judged by this, not by its own name.
  const admitsPlace = (real: string): boolean =>
    (real === vaultReal || real.startsWith(vaultReal + sep)) &&
    !inArchive(real) &&
    scope.admitToIndex(canonicalNotePath(relative(vaultReal, real))).admit;

  const tellUnread = (relPath: string, error: unknown): void => {
    const message = onUnread === undefined ? null : unreadMessage(error);
    if (message !== null) onUnread?.({ relPath, message });
  };
  const mayHoldNotes = (relPath: string): boolean =>
    scope.mayDescend(relPath, rules) &&
    !(skipBrainRoot && relPath === BRAIN_ROOT_REL) &&
    scope.admitToIndex(relPath).admit;
  const isNoteInScope = (name: string, relPath: string): boolean =>
    name.toLowerCase().endsWith(".md") &&
    scope.matchScope(relPath, rules).inScope &&
    scope.admitToIndex(relPath).admit;

  /** Whether the folder itself could be listed is the value it returns. */
  function* walk(dir: string, dirRel: string): Generator<WalkedFile, boolean> {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true, encoding: "utf8" }) as Dirent[];
    } catch (e) {
      // A root that is gone in the middle of a run (an unmounted disk) is no
      // proof that its notes were deleted.
      if (dirRel === "") onUnread?.({ relPath: "", message: errorText(e) });
      else tellUnread(dirRel, e);
      return false;
    }
    // Sort by name so two identical vaults produce the same traversal
    // order across filesystems and platforms — important for the
    // deterministic-indexing contract and for stable Syncthing peers.
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const absPath = join(dir, entry.name);
      const relPathRaw = relative(vaultReal, absPath);
      if (relPathRaw === "" || relPathRaw.startsWith("..")) continue;
      // Canonical note identity (POSIX + NFC). `absPath` stays in the
      // on-disk form for I/O (APFS lookup is normalisation-insensitive),
      // but the vault-relative key that identifies the note - matched
      // against the stored index path and against ignore rules - must be
      // one value across a macOS (NFD) / Linux (NFC) Syncthing peer set.
      const relPath = canonicalNotePath(relPathRaw);

      const isLinkHint = entry.isSymbolicLink();

      let stat: Stats;
      const observedAtMs = Date.now();
      try {
        stat = statSync(absPath);
      } catch (e) {
        // What the entry is comes from the listing. A link, or an entry the
        // file system gives no type for, may be a folder or a note.
        if (
          (!entry.isFile() && mayHoldNotes(relPath)) ||
          (!entry.isDirectory() && isNoteInScope(entry.name, relPath))
        ) {
          tellUnread(relPath, e);
        }
        continue;
      }

      if (stat.isDirectory()) {
        // Descent, not membership: an allowlist root may live below a
        // directory that holds no included file of its own. The
        // index-admission predicate (seam 2) skips descending into an
        // excluded lane directory (e.g. the exact-state lane) entirely.
        if (!mayHoldNotes(relPath)) continue;
        let dirReal: string;
        try {
          dirReal = realpathSync(absPath);
        } catch (e) {
          tellUnread(relPath, e);
          continue;
        }
        if (!admitsPlace(dirReal)) continue;
        const walkedAs = seenDirs.get(dirReal);
        if (walkedAs !== undefined) {
          onLinked?.(relPath, walkedAs);
          continue;
        }
        seenDirs.set(dirReal, relPath);
        // Notes may be stored under another path to this folder, which has
        // to be told as well.
        if (!(yield* walk(absPath, relPath))) seenDirs.delete(dirReal);
        continue;
      }

      if (!stat.isFile()) continue;
      // File-level rule too: a `path/to/file.md` entry in
      // `vault.ignore_paths` excludes that exact file, and a declared
      // `vault.include_paths` admits only what it names.
      // Index-admission predicate (seam 2): the exact-state lane and any
      // other lane-owned artifact never enters the index. Defaults to
      // admit, so all existing non-lane content is yielded unchanged.
      if (!isNoteInScope(entry.name, relPath)) continue;
      if (isLinkHint) {
        let fileReal: string;
        try {
          fileReal = realpathSync(absPath);
        } catch (e) {
          tellUnread(relPath, e);
          continue;
        }
        if (!admitsPlace(fileReal)) continue;
      }

      yield { absPath, relPath, stat, observedAtMs };
    }
    return true;
  }

  if (!(yield* walk(vaultReal, "")) || onUnread === undefined) return;
  // A disk that went away during the walk made every entry after that look
  // deleted. Its root is gone as well then, cannot be listed, or is the empty
  // folder the disk was mounted at, which lies on another volume.
  try {
    readdirSync(vaultReal);
    if (volumeOf(vaultReal) !== volume) {
      onUnread({ relPath: "", message: "the disk of the vault went away during the walk" });
    }
  } catch (e) {
    onUnread({ relPath: "", message: errorText(e) });
  }
}

/** The volume the vault lies on, for the walks of a run that takes several. */
export function vaultVolume(config: ResolvedSearchConfig): number | null {
  return config.vault === null ? null : volumeOf(config.vault);
}

/** The number of the volume `dir` lies on; null when the system does not tell. */
function volumeOf(dir: string): number | null {
  try {
    return statSync(dir).dev;
  } catch {
    return null;
  }
}
