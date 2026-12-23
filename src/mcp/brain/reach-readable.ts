import { OWNER_SCOPE_DELIVERY_POLICY } from "../owner-scope-refusal.ts";
import { defaultConfigPath } from "../../core/config.ts";
/**
 * May the caller of one request read a vault page at this path?
 *
 * A tool that reads a page's bytes on the caller's behalf and answers
 * something derived from them - whether a span occurs in it, which
 * capture scope it backs - must answer at the caller's reach, or the
 * derived answer discloses what the page itself would not. This module
 * binds the per-path rules to one request:
 *
 *   - visibility: `isPathReadableAtReach` at the reach the transport
 *     minted (`contextReach`, fail closed when none was minted);
 *   - ownership: `isPathOwnerVisible` under the server-resolved identity,
 *     only when `integrity.owner_scope_delivery` is `fail` (the same gate
 *     `gatedOwnerScopeView` reads);
 *   - partition: below local reach, a lane page the store holds in its
 *     `private` partition is withheld, whatever its frontmatter says
 *     (`laneEntryInPrivate`, the answer the reference view already
 *     gives): private-partition lane entries are withheld below local
 *     reach.
 *
 * On a machine whose lane pages live in the store, a `Brain/` path that
 * names a lane entry is judged by its record; a `Brain/` path that names
 * no lane entry is judged by the vault rules (with no vault, the store
 * record rules), as any path outside `Brain/` is, and any other failure
 * of the lane read withholds the page. The request's config path selects
 * the store, as it does for the server.
 *
 * The predicate is a plain vault-relative path test rather than an
 * `ArtifactRefView`, because the reference view reads a path without a
 * `.md` extension as a Brain artifact id, and a source path may name any
 * vault file.
 */

import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";

import { isOwnerVisible, pageOwner } from "../../core/graph/agent-scope.ts";
import { remoteDenyVisibilityTokens } from "../../core/graph/privacy-markers.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../core/graph/transport-reach.ts";
import { isRemotelyReadable } from "../../core/graph/visibility.ts";
import {
  laneEntryInPrivate,
  lanePagesInStore,
  laneVaultRoot,
  readLanePage,
  type LanePage,
} from "../../core/store/lane-pages.ts";
import { BRAIN_ROOT_REL } from "../../core/brain/path-constants.ts";
import type { ArtifactRefView } from "../../core/brain/artifact-ref-view.ts";
import {
  laneRefMatch,
  resolveArtifactRef,
  storeLaneEntryAt,
} from "../../core/brain/artifact-ref-resolve.ts";
import { lanePlaceOf } from "../../core/store/lane-paths.ts";
import { landingPath, pathIsInside, posixRel } from "../../core/path-safety.ts";
import { ANCHORED_WIKILINK_RE, stripWikilinkDecoration } from "../../core/brain/wikilink.ts";
import { memorySource, storeMemoryRel } from "../../core/store/read/memory-ids.ts";
import { resolveOwnerScopeDelivery } from "../../core/rules/preferences-collect.ts";
import {
  isPathOwnerVisible,
  isPathReadableAtReach,
  type FrontmatterCache,
} from "../../core/sources/provenance/reach-read.ts";
import { contextReach, type ServerContext, contextVault } from "../tool-contract.ts";

/** A vault-relative path test bound to one request's reach and owner. */
export type ReadablePredicate = (rel: string) => boolean;

/** Every path readable: the answer for a local reach with the ownership gate off. */
const READ_EVERYTHING: ReadablePredicate = () => true;

/**
 * The predicate for one request. Local reach with the ownership gate off
 * answers `true` without touching the filesystem.
 */
export function readableAtContextReach(ctx: ServerContext): ReadablePredicate {
  return readableAtContextReachOrUndefined(ctx) ?? READ_EVERYTHING;
}

/**
 * {@link readableAtContextReachOrUndefined} asked with the record itself,
 * by the absolute path it carries, for a reader that filters records
 * before it resolves or counts them. `vault` is the root those paths sit under.
 */
export function pageKeepAtContextReach(
  ctx: ServerContext,
  vault: string,
): ((page: { readonly path: string }) => boolean) | undefined {
  const readable = readableAtContextReachOrUndefined(ctx);
  if (readable === undefined) return undefined;
  return (page) => readable(posixRel(relative(vault, page.path)));
}

/**
 * Whether a recorded reference names nothing at all: no store record and
 * no file, neither as it is spelled nor at the page its spelling resolves
 * to (a bare id, a wikilink, a path without `.md`). The reach rules refuse
 * a path that is gone, because a page that cannot be read may be reserved;
 * a recorded source whose note is gone reserves nothing. A reference whose
 * record or file cannot be asked about is not gone.
 */
export function namesNoPage(vault: string, ref: string): boolean {
  try {
    if (memorySource(vault) === "none") return false;
    if (laneRefMatch(vault, ref).kind !== "none" || !pathIsGone(vault, ref)) return false;
    const named = resolveArtifactRef(vault, ref);
    return named === null || pathIsGone(vault, named);
  } catch {
    return false;
  }
}

/**
 * May the reader see what a recorded source names? A file at the path the
 * source spells is judged as that path: read as a reference, a name that
 * holds `#` or `|` would be cut there. Any other spelling (an id, a link, a
 * path without `.md`) is judged by `refs`, and a source that names no page
 * any more reserves nothing.
 */
export function recordedRefShown(
  vault: string,
  readable: ReadablePredicate,
  refs: Pick<ArtifactRefView, "visible">,
): (ref: string) => boolean {
  const judged = new Map<string, boolean>();
  const placeOf = vaultPlaces(vault);
  const judge = (spelled: string): boolean => {
    const ref = placeOf(spelled);
    // A path outside the vault names no page of it. One that cannot be
    // examined may name any page, so only a reader of everything sees it.
    if (ref === null) return true;
    if (ref === undefined) return readable(spelled);
    return readable(ref) || namesNoPage(vault, ref) || (noFileAt(vault, ref) && refs.visible(ref));
  };
  const shown = (spelled: string): boolean => {
    let answer = judged.get(spelled);
    if (answer === undefined) {
      answer = judge(spelled);
      judged.set(spelled, answer);
    }
    return answer;
  };
  return (ref) => shown(ref) && notePathsOf(ref).every(shown);
}

/** What a reference names, without the brackets, the label and the anchor of a link. */
export function bareReference(ref: string): string {
  const link = ANCHORED_WIKILINK_RE.exec(ref.trim());
  return stripWikilinkDecoration(link === null ? ref : link[1]!);
}

/**
 * The note files a reference may stand for beside what it resolves to: a bare
 * name is taken for an id, which a note at the root of the vault has none of,
 * and the path in a link is judged as the same path without its brackets.
 */
function notePathsOf(ref: string): string[] {
  const bare = bareReference(ref);
  return [...new Set([ref, bare])]
    .filter((name) => name !== "" && !name.startsWith("[["))
    .map((name) => (name.endsWith(".md") ? name : `${name}.md`));
}

/**
 * How the vault spells what `ref` names ({@link vaultPlaces}), or `null` when
 * that is outside the vault or cannot be told.
 */
export function vaultSpelling(vault: string, ref: string): string | null {
  return vaultPlaces(vault)(ref) ?? null;
}

/** A `.` or `..` segment anywhere in a path. */
const DOT_SEGMENT_RE = /(?:^|[\\/])\.\.?(?:[\\/]|$)/u;

/**
 * The one place in the vault a path names, whichever way it is spelled:
 * absolute, with `.` or `..` segments, or through another name of the vault or
 * of a folder in it. The answer is `null` for a path outside the vault, such
 * as a file of a repository, and `undefined` for one that cannot be examined.
 *
 * A link inside the vault does not leave it: the page is judged where it is
 * spelled, as the vault walk sees it. Only a link into `Brain/` is followed,
 * since the rules there go by the path. A wikilink stays as it is.
 */
function vaultPlaces(vault: string): (ref: string) => string | null | undefined {
  const root = resolve(vault);
  let real: { readonly root: string; readonly brain: string } | undefined;
  return (ref) => {
    if (ref === "" || ref.trimStart().startsWith("[[")) return ref;
    const path = resolve(root, ref);
    let spelled: string | null = null;
    if (pathIsInside(path, root)) {
      spelled = isAbsolute(ref) || DOT_SEGMENT_RE.test(ref) ? relativeTo(root, path) : ref;
      if (posixRel(spelled).startsWith(`${BRAIN_ROOT_REL}/`)) return spelled;
    }
    try {
      real ??= { root: canonicalPath(root), brain: canonicalPath(join(root, BRAIN_ROOT_REL)) };
      const landed = canonicalPath(path);
      if (pathIsInside(landed, real.brain)) {
        return posix.join(BRAIN_ROOT_REL, relativeTo(real.brain, landed));
      }
      return spelled ?? aliasedPlace(path, landed, real.root);
    } catch {
      return spelled ?? undefined;
    }
  };
}

/**
 * The place in the vault of a path spelled outside it: the first folder on the
 * way that lands in the vault, and the rest as it is spelled. `null` when none
 * does. Throws when one of them cannot be examined.
 */
function aliasedPlace(path: string, landed: string, realRoot: string): string | null {
  // No link on the way, so no folder on it lands elsewhere.
  if (landed === path) return pathIsInside(path, realRoot) ? relativeTo(realRoot, path) : null;
  const heads = [path];
  while (dirname(heads[0]!) !== heads[0]) heads.unshift(dirname(heads[0]!));
  for (const head of heads) {
    const real = canonicalPath(head);
    if (pathIsInside(real, realRoot)) {
      return relativeTo(realRoot, join(real, relative(head, path)));
    }
  }
  return null;
}

function relativeTo(root: string, path: string): string {
  return posixRel(relative(root, path)) || ".";
}

/**
 * The path `path` lands on, spelled as the disk spells it, with the part that
 * does not exist appended: two spellings of one folder compare as one. Throws
 * when a part of it cannot be examined, which is not the same as absent.
 */
function canonicalPath(path: string): string {
  const real = realHead(path);
  // A link that leads nowhere counts as absent above, and is followed here.
  return real.whole ? real.path : realHead(landingPath(path)).path;
}

/** The real path of the deepest part of `path` that exists, with the rest appended. */
function realHead(path: string): { readonly path: string; readonly whole: boolean } {
  const missing: string[] = [];
  for (let head = path; ; head = dirname(head)) {
    try {
      const real = realpathSync.native(head);
      return { path: join(real, ...missing.toReversed()), whole: missing.length === 0 };
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
      // The root of a drive that is not there is its own parent.
      if (dirname(head) === head) return { path, whole: true };
      missing.push(basename(head));
    }
  }
}

/**
 * Whether the path `rel` inside the vault holds no file: it is gone or it is a
 * folder. No for a path that cannot be asked about.
 */
function noFileAt(vault: string, rel: string): boolean {
  try {
    const entry = lstatSync(resolve(vault, rel), { throwIfNoEntry: false });
    return entry?.isDirectory() === true || pathIsGone(vault, rel);
  } catch {
    return false;
  }
}

/**
 * Whether the path `rel` inside the vault holds no file and, where memory
 * lives in the store, no preference or signal record.
 */
function pathIsGone(vault: string, rel: string): boolean {
  const path = resolve(vault, rel);
  return (
    pathIsInside(path, resolve(vault)) &&
    lstatSync(path, { throwIfNoEntry: false }) === undefined &&
    storeMemoryRel(vault, posix.basename(posixRel(rel), ".md")) !== posixRel(rel)
  );
}

/**
 * The predicate for one request, or `undefined` when it would withhold
 * nothing (local reach with the ownership gate off), so a reader that
 * skips work for an absent filter can be handed no filter at all.
 */
export function readableAtContextReachOrUndefined(
  ctx: ServerContext,
): ReadablePredicate | undefined {
  const reach = contextReach(ctx);
  const vault = contextVault(ctx);
  // A server with no vault is store-only: its record-lane pages are store
  // records, measured by the same frontmatter rules below; local reach
  // with the gate off withholds nothing.
  if (vault === null) return vaultlessReadable(ctx, reach);
  const scope = resolveOwnerScopeDelivery(
    vault,
    ctx.agentName,
    defaultConfigPath(),
    OWNER_SCOPE_DELIVERY_POLICY,
  ).enforcedScope;
  if (reach === TRANSPORT_REACH.local && scope === null) return undefined;
  const root = resolve(ctx.vault);
  const cache: FrontmatterCache = new Map();
  const inVault: ReadablePredicate = (rel) =>
    // A path that leaves the vault names no page the caller could be
    // shown, and is answered before anything is read.
    pathIsInside(resolve(root, rel), root) &&
    isPathReadableAtReach(ctx.vault, rel, reach, cache) &&
    (scope === null || isPathOwnerVisible(ctx.vault, rel, scope, cache));
  const configPath = ctx.configPath ?? undefined;
  if (!lanePagesInStore(vault, configPath)) return inVault;
  // A store-only machine: a record-lane page under `Brain/` is a store
  // record, measured from its fields; any other path (a memory page, a
  // vault note, a `Brain/` file no lane keeps) is judged by the vault
  // rules. Containment is answered first, so a traversing path reads
  // nothing.
  const lanes = storeLaneReadable(reach, scope, vault, configPath);
  return (rel) => {
    const path = resolve(root, rel);
    if (!pathIsInside(path, root)) return false;
    const page = lanePageAt(root, vault, path, configPath);
    if (page === undefined) return false;
    if (page !== null) return lanes(page);
    // Below local reach the caller's fold shows no `private` entry: a
    // file at a lane path (a frozen predecessor) answers only for an
    // entry the fold of every partition definitively does not hold.
    if (reach !== TRANSPORT_REACH.local && withheldLanePath(root, vault, path, configPath)) {
      return false;
    }
    return inVault(rel);
  };
}

/**
 * Whether the lane path `path` (already inside `root`) names an entry the
 * fold of every partition holds in `private`, removed by a record held in
 * `private`, or may hold there (that fold may miss a record, or the
 * question failed): false for a path that names no lane entry.
 */
function withheldLanePath(
  root: string,
  laneRoot: string,
  path: string,
  configPath: string | undefined,
): boolean {
  if (!underBrain(root, path)) return false;
  const rel = relative(root, path).split(sep).join("/");
  if (lanePlaceOf(rel.slice(BRAIN_ROOT_REL.length + 1)) === null) return false;
  return storeLaneEntryAt(laneRoot, rel, configPath)?.private === true;
}

/**
 * The lane page at `path` (already inside `root`): `null` when the path
 * is outside `Brain/`, names no lane entry or the store holds none there,
 * so the caller judges it by the other rules; `undefined` when the lane
 * read fails, so the page is withheld (fail closed).
 */
function lanePageAt(
  root: string,
  laneRoot: string,
  path: string,
  configPath: string | undefined,
): LanePage | null | undefined {
  if (!underBrain(root, path)) return null;
  const brainRel = relative(join(root, BRAIN_ROOT_REL), path).split(sep).join("/");
  if (lanePlaceOf(brainRel) === null) return null;
  try {
    return readLanePage(laneRoot, join(laneRoot, relative(root, path)), configPath);
  } catch {
    return undefined;
  }
}

/** Whether `path` (already inside `root`) is under `root`'s `Brain/` folder. */
function underBrain(root: string, path: string): boolean {
  return pathIsInside(path, join(root, BRAIN_ROOT_REL));
}

/**
 * The predicate of a server with no vault: a record-lane page is a lane
 * record (`storeLaneReadable`), a memory page (a preference or a signal)
 * is its store record, judged by `isPathReadableAtReach` and the owner
 * rule over the fields the record carries; local reach with the gate off
 * withholds nothing.
 */
function vaultlessReadable(
  ctx: ServerContext,
  reach: TransportReach,
): ReadablePredicate | undefined {
  const scope = resolveOwnerScopeDelivery(
    null,
    ctx.agentName,
    defaultConfigPath(),
    OWNER_SCOPE_DELIVERY_POLICY,
  ).enforcedScope;
  if (reach === TRANSPORT_REACH.local && scope === null) return undefined;
  const root = laneVaultRoot(null);
  const configPath = ctx.configPath ?? undefined;
  const lanes = storeLaneReadable(reach, scope, root, configPath);
  const cache: FrontmatterCache = new Map();
  return (rel) => {
    // A path that leaves the stand-in root names no record, and is
    // answered before anything is read.
    const path = resolve(root, rel);
    if (!pathIsInside(path, root)) return false;
    const page = lanePageAt(root, root, path, configPath);
    if (page === undefined) return false;
    if (page !== null) return lanes(page);
    return (
      isPathReadableAtReach(null, rel, reach, cache) &&
      (scope === null || isPathOwnerVisible(null, rel, scope, cache))
    );
  };
}

/**
 * The rule over a record-lane page kept as a store record: the same
 * `visibility:` and owner rules the vault check applies to a page's
 * frontmatter, read from the record's fields, and - below local reach -
 * the partition the store holds the entry in. An entry the store holds in
 * `private` is withheld whatever its fields say, so a caller below local
 * reach sees the same entry the reference view withholds. Only called once
 * the request withholds something (remote reach, or the ownership gate
 * on). Each question reads the fold once (a cache hit after a fingerprint
 * check), so no verdict is kept between questions: one kept as shared
 * could go stale when the fold becomes incomplete inside one request.
 */
function storeLaneReadable(
  reach: TransportReach,
  scope: string | null,
  root: string,
  configPath: string | undefined,
): (page: LanePage) => boolean {
  const withheldByPartition = (path: string): boolean => {
    try {
      return laneEntryInPrivate(root, path, configPath);
    } catch {
      // The partition cannot be determined, so the entry is withheld
      // (fail closed), as the reference view withholds it.
      return true;
    }
  };
  return (page) => {
    if (reach !== TRANSPORT_REACH.local && withheldByPartition(page.path)) return false;
    return (
      isRemotelyReadable(remoteDenyVisibilityTokens(page.frontmatter), reach) &&
      (scope === null || isOwnerVisible(pageOwner(page.frontmatter), scope))
    );
  };
}
