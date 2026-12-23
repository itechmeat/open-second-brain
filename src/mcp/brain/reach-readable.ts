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

import { existsSync, lstatSync, readdirSync, realpathSync, type Stats } from "node:fs";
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
import type { ArtifactRef, ArtifactRefView } from "../../core/brain/artifact-ref-view.ts";
import {
  type ArtifactRefScope,
  artifactRefScope,
  laneRefMatch,
  resolveArtifactRef,
  storeLaneEntryAt,
  withReferenceFold,
} from "../../core/brain/artifact-ref-resolve.ts";
import { lanePlaceOf } from "../../core/store/lane-paths.ts";
import { landingPath, pathIsInside, posixRel } from "../../core/path-safety.ts";
import { recordRefs } from "../../core/brain/log-events-at-reach.ts";
import {
  ANCHORED_WIKILINK_RE,
  extractId,
  isBrainArtifactId,
  stripBrainIdPrefix,
  stripWikilinkDecoration,
} from "../../core/brain/wikilink.ts";
import { MissingOperationError } from "../../core/paths/index.ts";
import { memoryRelOf, memorySource } from "../../core/store/read/memory-ids.ts";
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

/** Whether a recorded source is shown, given the kind the record stores for it, if any. */
export type SourceShown = (source: string, kind?: string) => boolean;

/** What a request's reach means for a source that names no page that is there. */
export interface SourceReach {
  /** Below local reach a source with the form of a page that is gone is withheld. */
  readonly belowLocal: boolean;
  /** A server with no vault can look no note up. */
  readonly vaultless: boolean;
}

export function sourceReach(ctx: ServerContext): SourceReach {
  return {
    belowLocal: contextReach(ctx) !== TRANSPORT_REACH.local,
    vaultless: contextVault(ctx) === null,
  };
}

/** How one request judges the sources its entries record. */
export interface RecordedSources {
  /**
   * Whether each page the spelling of the source may stand for
   * ({@link namesOf}) is shown to the reader; a page that is gone reserves
   * nothing here.
   */
  readonly spelledShown: (source: string) => boolean;
  /**
   * What the source is to the reader: a `page` it may read, `none` for one
   * that names no page at all, `gone` for one that has the form of a page or a
   * record and names none that is there, `withheld` for any other.
   */
  readonly verdict: (source: string) => "page" | "none" | "gone" | "withheld";
}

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

/**
 * May the reader see what a recorded source names? The one answer for every
 * lane entry that carries a source: it is shown when each page the source may
 * stand for is. Below local reach a source that has the form of a page and
 * names none that is there is withheld too: what the page said about its
 * reservation is gone with it, so it may have been reserved. A source of a
 * kind that names no page reserves nothing.
 */
export function recordedRefShown(
  vault: string,
  readable: ReadablePredicate,
  refs: Pick<ArtifactRefView, "visible">,
  reach: SourceReach,
): SourceShown {
  const sources = recordedSources(vault, readable, refs, reach);
  if (!reach.belowLocal) return sources.spelledShown;
  return (source, kind) => {
    if (kind !== undefined && PAGELESS_KINDS.has(kind)) return true;
    const verdict = sources.verdict(source);
    return verdict === "page" || verdict === "none";
  };
}

/**
 * The judge of the sources of one request.
 *
 * A file at the path a name spells is judged as that path: read as a
 * reference, a name that holds `#` or `|` would be cut there. Any other
 * spelling (an id, a link, a path without `.md`) is judged by `refs`, and a
 * name of no page reserves nothing. A preference is judged under every id it
 * answers to and a signal under its own ({@link recordIdsAt}): one retired or
 * moved to another folder since is not gone.
 *
 * When no name of the source finds a page, it is asked once, as it was
 * written, where its record is now ({@link recordNow}), then which notes have
 * that name ({@link notesByName}; all of them must be shown), then whether it
 * has the form of a page at all ({@link hasPageForm}).
 *
 * What the names of one request are judged by (the state of the store, the
 * folders, the places links lead to) is worked out once and shared.
 */
export function recordedSources(
  vault: string,
  readable: ReadablePredicate,
  refs: Pick<ArtifactRefView, "visible">,
  { vaultless }: SourceReach,
): RecordedSources {
  const placesOf = vaultPlaces(vault);
  const scope = artifactRefScope(vault);
  const lookAt = pageLooks(vault, scope);
  const named = vaultless ? () => [] : notesByName(vault);
  const formOf = pageForms(vault);
  const shownAt = (rel: string): boolean =>
    (readable(rel) || lookAt(rel).nothing || (lookAt(rel).noFile && refs.visible(rel))) &&
    recordIdsAt(rel).every(refs.visible);
  const judge = (name: string): boolean => {
    const places = placesOf(name);
    // A path outside the vault names no page of it. One that cannot be
    // examined may name any page, so only a reader of everything sees it.
    if (places === null) return true;
    if (places === undefined) return readable(name);
    return places.every(shownAt);
  };
  const nameShown = remembered(judge);
  // The names of one source are judged over one fold of the store.
  const spelledShown = remembered((source) =>
    withReferenceFold(() => namesOf(source).every(nameShown)),
  );
  const findsPage = remembered((name) => placesOf(name)?.some((rel) => lookAt(rel).page) === true);
  const unfound = (source: string): "page" | "none" | "gone" | "withheld" => {
    const spelled = spelledSource(source);
    for (const target of spelled.targets) {
      const places = placesOf(target) ?? [];
      const record = places.map((rel) => recordNow(vault, rel, scope)).find((rel) => rel !== null);
      if (record !== undefined) return refs.visible(record) ? "page" : "withheld";
      if (target.includes("/")) continue;
      const notes = named(spelled.linked ? target.replace(/\.md$/iu, "") : target);
      if (notes.length > 0) return notes.every(shownAt) ? "page" : "withheld";
    }
    const pageLike = [...spelled.targets, spelled.written].some((name) => {
      // With no vault a path is judged as it is written.
      const places = vaultless ? [name] : placesOf(name);
      return places?.some((rel) => formOf(posixForm(rel), spelled.linked)) === true;
    });
    return pageLike ? "gone" : "none";
  };
  const judged = (source: string): "page" | "none" | "gone" | "withheld" => {
    if (!spelledShown(source)) return "withheld";
    if (namesOf(source).some(findsPage)) return "page";
    try {
      return unfound(source);
    } catch (error) {
      if (error instanceof MissingOperationError) throw error;
      // A lookup that fails says nothing of a reservation.
      return "withheld";
    }
  };
  const verdicts = new Map<string, ReturnType<typeof judged>>();
  return {
    spelledShown,
    verdict: (source) => {
      let verdict = verdicts.get(source);
      if (verdict === undefined) {
        verdict = withReferenceFold(() => judged(source));
        verdicts.set(source, verdict);
      }
      return verdict;
    },
  };
}

/** `judge` asked once for each string. */
function remembered(judge: (key: string) => boolean): (key: string) => boolean {
  const answers = new Map<string, boolean>();
  return (key) => {
    let answer = answers.get(key);
    if (answer === undefined) {
      answer = judge(key);
      answers.set(key, answer);
    }
    return answer;
  };
}

/** The id of a signal. */
const SIGNAL_ID_RE = /^sig-[^/\\]+$/u;

/**
 * The ids of the memory record a name in the vault is, or of the one its
 * `Brain/` page holds: a record keeps its id when its page moves.
 */
function recordIdsAt(rel: string): ReadonlyArray<ArtifactRef> {
  const path = posixRel(rel);
  const inBrain = path.startsWith(`${BRAIN_ROOT_REL}/`);
  const id = inBrain ? posix.basename(path, ".md") : path.replace(/\.md$/u, "");
  return SIGNAL_ID_RE.test(id) ? [id] : recordRefs(extractId(id));
}

/** A Markdown link or image: its destination, in angle brackets or with the title after it. */
const MARKDOWN_LINK_RE = /^!?\[.*?\]\((<[^>]*>|(?:[^()]|\([^()]*\))*)/su;

/** The title at the end of a Markdown destination. */
const LINK_TITLE_RE = /\s(?:"[^"]*"|'[^']*'|\([^()]*\))\s*$/u;

/** The place in a page a reference points at: `:12`, `:10-20`, `:L10-L20` or `:12:5`. */
const LINE_RANGE_RE = /(?::L?\d+(?:-L?\d+)?){1,2}$/u;

/**
 * Every name of a page a recorded source may stand for: the source as it is
 * spelled, and what it links to without the brackets, the label and the
 * heading; each also without its line range, with `/` for `\`, and with `.md`,
 * since a bare name is taken for an id, which a note at the root of the vault
 * has none of.
 */
function namesOf(ref: string): ReadonlyArray<string> {
  const names = new Set([ref, ...linkOf(ref.trim()).targets]);
  for (const name of [...names]) names.add(name.replace(LINE_RANGE_RE, ""));
  for (const name of [...names]) names.add(name.replaceAll("\\", "/"));
  for (const name of [...names].map((spelled) => spelled.replace(/[\\/]$/u, ""))) {
    if (!name.endsWith(".md")) names.add(`${name}.md`);
  }
  return [...names].filter((name) => name === ref || !/^(?:\[\[|\.md$|$)/u.test(name));
}

/** A recorded source taken apart. */
interface SourceLink {
  /** What it leads to, without the brackets, the label and the heading. */
  readonly targets: ReadonlyArray<string>;
  /** The same with its label and heading, which may be part of a file name. */
  readonly written: string;
  /** Whether it is a link or an embedded page. */
  readonly linked: boolean;
}

/**
 * What a link or an embedded page leads to; any other text without its label
 * and heading. Parentheses at the end of a Markdown destination are a title or
 * part of the name, so both readings count.
 */
function linkOf(ref: string): SourceLink {
  const markdown = MARKDOWN_LINK_RE.exec(ref);
  if (markdown !== null) {
    const target = markdown[1]!.trim();
    // The heading goes before the escapes: an escaped `#` belongs to the name.
    const targets = [target, target.replace(LINK_TITLE_RE, "")].map((name) =>
      decoded(
        name
          .replace(/^<(.*)>$/su, "$1")
          .replace(/#.*$/su, "")
          .trim(),
      ),
    );
    return { targets, written: targets[0]!, linked: true };
  }
  const link = ANCHORED_WIKILINK_RE.exec(ref.replace(/^!(?=\[\[)/u, ""));
  const written = link === null ? ref : link[1]!.trim();
  return { targets: [stripWikilinkDecoration(written)], written, linked: link !== null };
}

/** {@link linkOf} of a source as it was written, without the lines it points at. */
function spelledSource(source: string): SourceLink {
  const link = linkOf(source.trim());
  const place = (name: string): string =>
    name
      .replace(LINE_RANGE_RE, "")
      .replace(/[\\/]$/u, "")
      .trim();
  return { ...link, targets: link.targets.map(place), written: place(link.written) };
}

function decoded(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

/** What one look at a name in the vault found. */
interface PageLook {
  /**
   * The name stands for nothing at all: no store record and no file, neither
   * as it is spelled nor at the page it resolves to (a bare id, a wikilink, a
   * path without `.md`). The reach rules refuse a path that is gone, because a
   * page that cannot be read may be reserved; whether a recorded source that
   * names nothing is shown is {@link recordedRefShown}'s to say. A name whose
   * record or file cannot be asked about is not gone.
   */
  readonly nothing: boolean;
  /** There is no file at the path itself: it is gone or it is a folder. */
  readonly noFile: boolean;
  /** The name stands for a store record or a file that is there. */
  readonly page: boolean;
}

/** The looks at names in `vault`, each made once, that share one view of the store. */
function pageLooks(vault: string, scope: ArtifactRefScope): (rel: string) => PageLook {
  const root = resolve(vault);
  let source: ReturnType<typeof memorySource> | undefined;
  /** What is at a path; a preference or signal record of the store counts as a file. */
  const at = (rel: string): "file" | "folder" | "gone" => {
    const path = resolve(root, rel);
    const entry = entryAt(path);
    if (entry !== undefined) return entry.isDirectory() ? "folder" : "file";
    const held =
      !pathIsInside(path, root) ||
      memoryRelOf(scope.entities(), posix.basename(posixRel(rel), ".md")) === posixRel(rel);
    return held ? "file" : "gone";
  };
  const look = (rel: string): PageLook => {
    let noFile = false;
    try {
      const here = at(rel);
      noFile = here !== "file";
      source ??= memorySource(vault);
      if (source === "none") return { nothing: false, noFile, page: !noFile };
      const lane = laneRefMatch(vault, rel, scope);
      if (lane.kind !== "none") return { nothing: false, noFile, page: lane.kind === "entry" };
      if (here === "file") return { nothing: false, noFile, page: true };
      const named = resolveArtifactRef(vault, rel, scope, lane);
      const there = named === null || named === rel ? here : at(named);
      const page = there === "file";
      return {
        nothing: here === "gone" && !page && (named === null || there === "gone"),
        noFile,
        page,
      };
    } catch (error) {
      if (error instanceof MissingOperationError) throw error;
      return { nothing: false, noFile, page: false };
    }
  };
  const looks = new Map<string, PageLook>();
  return (rel) => {
    let known = looks.get(rel);
    if (known === undefined) {
      known = look(rel);
      looks.set(rel, known);
    }
    return known;
  };
}

/** A scheme (`https:`, `session:`), which no page path has; a drive letter is one character. */
const ADDRESS_RE = /^[a-z][a-z0-9+.-]+:/iu;
/** A first segment that is a host name: an address written without its scheme. */
const HOST_RE = /^(?:[a-z0-9-]+\.)+[a-z]{2,}\//iu;
const NOTE_FILE_RE = /\.(?:md|mdx|markdown|txt)$/iu;
const OTHER_FILE_RE = /\.[a-z][a-z0-9]{0,7}$/iu;
/** The id of a rule, a signal, a decision, a source or an entity. */
const RECORD_ID_RE = /^(?:pref|ret|sig|decision|src|ent)-[^\s/.]+$/u;

const posixForm = (name: string): string => name.replaceAll("\\", "/");

/**
 * Whether a path or a name that resolves to nothing has the form of a page
 * or a record of this brain: a note file, a path under `Brain/`, a record
 * id, a link, or another file in a folder this vault has. An address, free
 * text and a file of a code repository have not. A path without an
 * extension that is no link has not either: `Notes/<slug>-applied` is a
 * convention of the log.
 */
function pageForms(vault: string): (path: string, linked: boolean) => boolean {
  const inFolder = remembered((folder) => existsSync(join(vault, folder)));
  return (path, linked) => {
    if (path === "" || ADDRESS_RE.test(path) || path.startsWith("~/")) return false;
    if (path.startsWith(`${BRAIN_ROOT_REL}/`) || RECORD_ID_RE.test(path)) return true;
    if (!path.includes("/")) return linked || NOTE_FILE_RE.test(path);
    const [folder] = path.split("/", 1) as [string];
    if (HOST_RE.test(path)) return inFolder(folder);
    if (NOTE_FILE_RE.test(path)) return true;
    if (!OTHER_FILE_RE.test(path)) return linked;
    return !path.startsWith("/") && inFolder(folder);
  };
}

/** The folders a rule or a signal moves between while it keeps its slug. */
const MOVING_FOLDERS: ReadonlyArray<string> = [
  BRAIN_PREFERENCES_REL,
  BRAIN_RETIRED_REL,
  BRAIN_INBOX_REL,
  BRAIN_PROCESSED_REL,
  BRAIN_ARCHIVED_SIGNALS_REL,
];

/**
 * Where the rule or the signal `target` names is now: its record keeps the
 * id when it moves between the folders of the inbox, and a retired rule
 * changes `pref-` to `ret-`. `null` when none is found, and for a path
 * outside those folders, which only shares a file name with the record.
 */
function recordNow(vault: string, target: string, scope: ArtifactRefScope): string | null {
  const path = posixForm(target);
  const slash = path.lastIndexOf("/");
  if (slash >= 0 && !MOVING_FOLDERS.includes(path.slice(0, slash))) return null;
  const id = path.slice(slash + 1).replace(/\.md$/iu, "");
  if (!isBrainArtifactId(id)) return null;
  const slug = stripBrainIdPrefix(id);
  const ids = slug === id ? [id] : [id, `ret-${slug}`, `pref-${slug}`];
  for (const candidate of ids) {
    const rel = resolveArtifactRef(vault, candidate, scope);
    if (rel !== null) return rel;
  }
  return null;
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
        const stem = key(posix.basename(rel).replace(/\.md$/iu, ""));
        const held = index.get(stem);
        if (held === undefined) index.set(stem, [rel]);
        else held.push(rel);
      }
    }
    return index.get(key(name)) ?? [];
  };
}

/** The entry at `path`, if any: a name too long for the disk or below a file has none. */
function entryAt(path: string): Stats | undefined {
  try {
    return lstatSync(path, { throwIfNoEntry: false });
  } catch (error) {
    if (NOT_THERE.has((error as NodeJS.ErrnoException).code)) return undefined;
    throw error;
  }
}

/** A `.` or `..` segment anywhere in a path, or a separator at its end. */
const LOOSE_PATH_RE = /(?:^|[\\/])\.\.?(?:[\\/]|$)|[\\/]$/u;

/**
 * The place in the vault a path names, whichever way it is spelled:
 * absolute, with `.` or `..` segments, or through another name of the vault or
 * of a folder in it. The answer is `null` for a path outside the vault, such
 * as a file of a repository, and `undefined` for one that cannot be examined.
 *
 * A link inside the vault does not leave it: the page is judged where it is
 * spelled, as the vault walk sees it. Only what lands in `Brain/`, or in a
 * folder `Brain/` links to, is named as the `Brain/` page, since the rules
 * there go by the path: as each of them, when several links lead there. A
 * wikilink stays as it is.
 */
function vaultPlaces(vault: string): (ref: string) => ReadonlyArray<string> | null | undefined {
  const root = resolve(vault);
  const canonical = canonicalPaths();
  let real: { readonly root: string; readonly brain: ReadonlyArray<BrainFolder> } | undefined;
  return (ref) => {
    if (ref === "" || ref.trimStart().startsWith("[[")) return [ref];
    const path = resolve(root, ref);
    let spelled: string | null = null;
    if (pathIsInside(path, root)) {
      spelled = isAbsolute(ref) || LOOSE_PATH_RE.test(ref) ? relativeTo(root, path) : ref;
      if (posixRel(spelled).startsWith(`${BRAIN_ROOT_REL}/`)) return [spelled];
    }
    try {
      real ??= { root: canonical(root), brain: brainFolders(root, canonical) };
      const landed = canonical(path);
      const folders = real.brain.filter(({ at }) => pathIsInside(landed, at));
      if (folders.length > 0) {
        return folders.map(({ at, rel }) => posix.join(rel, relativeTo(at, landed)));
      }
      const place = spelled ?? aliasedPlace(path, landed, real.root, canonical);
      return place === null ? null : [place];
    } catch {
      return spelled === null ? undefined : [spelled];
    }
  };
}

/** A folder whose pages are `Brain/` pages: its real path and its name in the vault. */
interface BrainFolder {
  readonly at: string;
  readonly rel: string;
}

/** The folders `Brain/` links to, then `Brain/` itself. */
function brainFolders(root: string, canonical: (path: string) => string): BrainFolder[] {
  const brain = join(root, BRAIN_ROOT_REL);
  const folders: BrainFolder[] = [];
  for (const name of linksIn(brain)) {
    try {
      folders.push({ at: canonical(join(brain, name)), rel: posix.join(BRAIN_ROOT_REL, name) });
    } catch {
      // Where it leads cannot be examined, and neither can a page there.
    }
  }
  return [...folders, { at: canonical(brain), rel: BRAIN_ROOT_REL }];
}

function linksIn(folder: string): string[] {
  try {
    return readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isSymbolicLink())
      .map((entry) => entry.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/**
 * The place in the vault of a path spelled outside it: the first folder on the
 * way that lands in the vault, and the rest as it is spelled. `null` when none
 * does. Throws when one of them cannot be examined.
 */
function aliasedPlace(
  path: string,
  landed: string,
  realRoot: string,
  canonical: (path: string) => string,
): string | null {
  // No link on the way, so no folder on it lands elsewhere.
  if (landed === path) return pathIsInside(path, realRoot) ? relativeTo(realRoot, path) : null;
  const heads = [path];
  while (dirname(heads[0]!) !== heads[0]) heads.unshift(dirname(heads[0]!));
  for (const head of heads) {
    const real = canonical(head);
    if (pathIsInside(real, realRoot)) {
      return relativeTo(realRoot, join(real, relative(head, path)));
    }
  }
  return null;
}

function relativeTo(root: string, path: string): string {
  return posixRel(relative(root, path)) || ".";
}

/** Errors of a look that prove nothing is at the path. */
const NOT_THERE: ReadonlySet<string | undefined> = new Set(["ENOENT", "ENOTDIR", "ENAMETOOLONG"]);

/**
 * The path a path lands on, spelled as the disk spells it, with the part that
 * does not exist appended: two spellings of one folder compare as one. Throws
 * when a part of it cannot be examined, which is not the same as absent. Each
 * folder is looked at once.
 */
function canonicalPaths(): (path: string) => string {
  const known = new Map<string, string>();
  const landOn = (path: string): string => {
    // Most names of a source are at no file: one cheap look says so.
    const entry = entryAt(path);
    if (entry !== undefined) {
      try {
        return realpathSync.native(path);
      } catch (error) {
        if (!NOT_THERE.has((error as NodeJS.ErrnoException).code)) throw error;
      }
    }
    // A link that leads nowhere is followed to where its target would be.
    const target = entry?.isSymbolicLink() === true ? landingPath(path) : path;
    if (target !== path) return canonical(target);
    // The root of a drive that is not there is its own parent.
    return dirname(path) === path ? path : join(canonical(dirname(path)), basename(path));
  };
  const canonical = (path: string): string => {
    let real = known.get(path);
    if (real === undefined) {
      real = landOn(path);
      known.set(path, real);
    }
    return real;
  };
  return canonical;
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
