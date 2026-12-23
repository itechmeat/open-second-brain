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

import { existsSync, lstatSync, realpathSync } from "node:fs";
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
import {
  BRAIN_ARCHIVED_SIGNALS_REL,
  BRAIN_INBOX_REL,
  BRAIN_PREFERENCES_REL,
  BRAIN_PROCESSED_REL,
  BRAIN_RETIRED_REL,
  BRAIN_ROOT_REL,
} from "../../core/brain/path-constants.ts";
import {
  type ArtifactRefScope,
  artifactRefScope,
  laneRefMatch,
  resolveArtifactRef,
  storeLaneEntryAt,
  withReferenceFold,
} from "../../core/brain/artifact-ref-resolve.ts";
import { isBrainArtifactId, stripBrainIdPrefix } from "../../core/brain/wikilink.ts";
import { lanePlaceOf } from "../../core/store/lane-paths.ts";
import { landingPath, pathIsInside, posixRel } from "../../core/path-safety.ts";
import { MissingOperationError } from "../../core/paths/index.ts";
import { resolveOwnerScopeDelivery } from "../../core/rules/preferences-collect.ts";
import {
  isPathOwnerVisible,
  isPathReadableAtReach,
  type FrontmatterCache,
} from "../../core/sources/provenance/reach-read.ts";
import { listVaultNotePaths } from "../../core/vault.ts";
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
 * Whether a vault-relative path names nothing at all: no store record and
 * no file. A path whose record or file cannot be asked about is not gone.
 */
function namesNoPage(vault: string, rel: string, scope?: ArtifactRefScope): boolean {
  const path = resolve(vault, rel);
  if (!pathIsInside(path, resolve(vault)) || laneRefMatch(vault, rel, scope).kind !== "none") {
    return false;
  }
  try {
    return lstatSync(path, { throwIfNoEntry: false }) === undefined;
  } catch {
    return false;
  }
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

/** A scheme (`https:`, `session:`), which no page path has; a drive letter is one character. */
const ADDRESS_RE = /^[a-z][a-z0-9+.-]+:/i;
/** A first segment that is a host name: an address written without its scheme. */
const HOST_RE = /^(?:[a-z0-9-]+\.)+[a-z]{2,}\//i;
const NOTE_FILE_RE = /\.(?:md|mdx|markdown|txt)$/i;
const OTHER_FILE_RE = /\.[a-z][a-z0-9]{0,7}$/i;
/** The lines a reference into a file names: `src/main.ts:120-145`. */
const LINES_RE = /:\d+(?:-\d+)?$/;
/** A link, with the reason a writer may have put after it: `[[pref-x]] (repeated)`. */
const LINK_RE = /^\[\[([\s\S]+?)\]\](?:\s*\([\s\S]*\))?$/;
/** The id of a rule, a signal, a decision, a source or an entity. */
const RECORD_ID_RE = /^(?:pref|ret|sig|decision|src|ent)-[^\s/.]+$/;
/** The folders a rule or a signal moves between while it keeps its slug. */
const MOVING_FOLDERS: ReadonlyArray<string> = [
  BRAIN_PREFERENCES_REL,
  BRAIN_RETIRED_REL,
  BRAIN_INBOX_REL,
  BRAIN_PROCESSED_REL,
  BRAIN_ARCHIVED_SIGNALS_REL,
];

/**
 * The kinds of reference a record stores that name no page: a session, a
 * turn of it, a continuity record, and what a generation was handed.
 */
const PAGELESS_KINDS: ReadonlySet<string> = new Set([
  "session",
  "session_turn",
  "turn_range",
  "session_import",
  "session_lifecycle",
  "continuity_record",
  "write_session",
  "context_pack",
  "dream_stage",
]);

/** A recorded source taken apart. */
interface SpelledSource {
  /** What it names: no brackets, alias, anchor or line numbers. */
  readonly target: string;
  /** The same with its alias and anchor, which may be part of a file name. */
  readonly written: string;
  /** Whether it was written as a link. */
  readonly linked: boolean;
}

function spelledSource(source: string): SpelledSource {
  const text = source.trim();
  const link = LINK_RE.exec(text);
  const written = posixRel((link === null ? text : link[1]!).trim()).replace(LINES_RE, "");
  return {
    target: written.split(/[|#]/, 1)[0]!.trim().replace(LINES_RE, ""),
    written,
    linked: link !== null,
  };
}

/** Whether `path` names a file or a store record; a folder is no page. */
function namesFile(vault: string, path: string, scope: ArtifactRefScope): boolean {
  if (path === "" || namesNoPage(vault, path, scope)) return false;
  try {
    return lstatSync(resolve(vault, path), { throwIfNoEntry: false })?.isDirectory() !== true;
  } catch {
    return true;
  }
}

/**
 * Whether a path or a name that resolves to nothing has the form of a page
 * or a record of this brain: a note file, a path under `Brain/`, a record
 * id, a link, or another file in a folder this vault has. An address, free
 * text and a file of a code repository have not. A path without an
 * extension that is no link has not either: `Notes/<slug>-applied` is a
 * convention of the log.
 */
function hasPageForm(vault: string, path: string, linked: boolean): boolean {
  if (ADDRESS_RE.test(path) || path.startsWith("~/")) return false;
  if (path.startsWith(`${BRAIN_ROOT_REL}/`) || RECORD_ID_RE.test(path)) return true;
  if (!path.includes("/")) return linked || NOTE_FILE_RE.test(path);
  const inFolder = (): boolean => existsSync(join(vault, path.split("/", 1)[0]!));
  if (HOST_RE.test(path)) return inFolder();
  if (NOTE_FILE_RE.test(path)) return true;
  if (!OTHER_FILE_RE.test(path)) return linked;
  return !path.startsWith("/") && inFolder();
}

/**
 * Where the rule or the signal `target` names is now: its record keeps the
 * id when it moves between the folders of the inbox, and a retired rule
 * changes `pref-` to `ret-`. `null` when none is found, and for a path
 * outside those folders, which only shares a file name with the record.
 */
function recordNow(vault: string, target: string, scope: ArtifactRefScope): string | null {
  const slash = target.lastIndexOf("/");
  if (slash >= 0 && !MOVING_FOLDERS.includes(target.slice(0, slash))) return null;
  const id = target.slice(slash + 1).replace(/\.md$/i, "");
  if (!isBrainArtifactId(id)) return null;
  const slug = stripBrainIdPrefix(id);
  const ids = slug === id ? [id] : [id, `ret-${slug}`, `pref-${slug}`];
  for (const candidate of ids) {
    const rel = resolveArtifactRef(vault, candidate, scope);
    if (rel !== null) return rel;
  }
  return null;
}

/** Whether an item stays whose source resolves to nothing: only when that source names no page. */
function missingSourceShown(vault: string, { target, written, linked }: SpelledSource): boolean {
  return !hasPageForm(vault, target, linked) && !hasPageForm(vault, written, linked);
}

/**
 * {@link vaultPlaces} for the sources of one request: a plain relative path
 * lies where it is spelled when its folder does and it is no link itself, so
 * each folder is examined once and not once for each of its pages.
 */
function vaultPlacesByFolder(vault: string): (ref: string) => string | null | undefined {
  const placeOf = vaultPlaces(vault);
  const plain = new Map<string, boolean>();
  return (ref) => {
    if (isAbsolute(ref) || DOT_SEGMENT_RE.test(ref)) return placeOf(ref);
    const folder = posix.dirname(posixRel(ref));
    let asSpelled = plain.get(folder);
    if (asSpelled === undefined) {
      asSpelled = folder === "." || placeOf(folder) === folder;
      plain.set(folder, asSpelled);
    }
    return asSpelled && !isLink(join(vault, ref)) ? ref : placeOf(ref);
  };
}

/** Whether `path` is a link; yes for one that cannot be asked about. */
function isLink(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;
  } catch {
    return true;
  }
}

/** The notes of a vault by name, walked once when a name is first asked for. */
function notesByName(vault: string): (name: string) => ReadonlyArray<string> {
  const key = (name: string): string => name.normalize("NFC").toLowerCase();
  let index: Map<string, string[]> | undefined;
  return (name) => {
    if (index === undefined) {
      index = new Map();
      for (const path of listVaultNotePaths(vault)) {
        const rel = posixRel(path);
        const stem = key(rel.slice(rel.lastIndexOf("/") + 1).replace(/\.md$/i, ""));
        const held = index.get(stem);
        if (held === undefined) index.set(stem, [rel]);
        else held.push(rel);
      }
    }
    return index.get(key(name)) ?? [];
  };
}

/** Whether a source is shown, given the kind the record stores for it, if any. */
export type SourceShown = (source: string, kind?: string) => boolean;

/**
 * May the caller be shown an item that quotes `source`, given the rule
 * `visible` for what the source names?
 *
 * Below local reach a source is resolved whatever its spelling: a path with
 * or without its extension, alias or anchor, a record id, or the name of a
 * note, as a link names it. What it resolves to decides; of several notes
 * with one name all must be visible. A rule or a signal that only moved is
 * judged where it is now. A source that resolves to nothing takes the item
 * with it when it has the form of a page or a record ({@link hasPageForm}):
 * what a deleted or renamed page said about its reservation is gone with
 * the page, so it may have been reserved. A server with no vault can look
 * no note up, so there a source that names one takes the item with it. A
 * source of a kind that names no page reserves nothing. At local reach (the
 * ownership gate) a source that is gone reserves nothing.
 */
export function sourceShown(
  ctx: ServerContext,
  vault: string,
  visible: (ref: string) => boolean,
): SourceShown {
  if (contextReach(ctx) === TRANSPORT_REACH.local) {
    return (source) => visible(source) || namesNoPage(vault, source);
  }
  // One scope and one walk for every source of the request.
  const scope = artifactRefScope(vault);
  const vaultless = contextVault(ctx) === null;
  const placeOf = vaultPlacesByFolder(vault);
  const named = vaultless ? () => [] : notesByName(vault);
  const readable = readableAtContextReach(ctx);
  // A view cuts a path at the first `#` or `|`, so one that holds such a
  // sign in its file name is judged as the path it is.
  const shows = (page: string): boolean => (/[#|]/.test(page) ? readable(page) : visible(page));
  /** Every page a source resolves to; none when it names nothing that is there. */
  const pagesNamed = ({ target, written, linked }: SpelledSource): ReadonlyArray<string> => {
    if (written !== target && namesFile(vault, written, scope)) return [written];
    const page = resolveArtifactRef(vault, target, scope);
    // The resolver answers a `.md` path as it is written, there or not.
    if (page !== null && (page !== target || !namesNoPage(vault, page, scope))) return [page];
    if (namesFile(vault, target, scope)) return [target];
    const record = recordNow(vault, target, scope);
    if (record !== null) return [record];
    return target.includes("/") ? [] : named(linked ? target.replace(/\.md$/i, "") : target);
  };
  const judge = (source: string): boolean => {
    const taken = spelledSource(source);
    if (taken.target === "") return true;
    const target = vaultless ? taken.target : placeOf(taken.target);
    // A path outside the vault names no page of it; one that cannot be
    // examined may name any page.
    if (target === null || target === undefined) return target === null;
    // Without an alias or an anchor what is written is that place too.
    const written = taken.written === taken.target ? target : taken.written;
    const spelled = { ...taken, target, written };
    const pages = pagesNamed(spelled);
    if (pages.length > 0) return pages.every(shows);
    return missingSourceShown(vault, spelled);
  };
  // Rows quote the same source again and again within one request.
  const verdicts = new Map<string, boolean>();
  return (source, kind) => {
    if (kind !== undefined && PAGELESS_KINDS.has(kind)) return true;
    const known = verdicts.get(source);
    if (known !== undefined) return known;
    let verdict: boolean;
    try {
      verdict = withReferenceFold(() => judge(source));
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      // A lookup that fails says nothing of a reservation: withheld.
      verdict = false;
    }
    verdicts.set(source, verdict);
    return verdict;
  };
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
