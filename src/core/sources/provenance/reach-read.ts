/**
 * The frontmatter read the remote-reach rule and the ownership rule rest
 * on, and those rules at a path.
 *
 * Shared by the search filters and the sources that decide what a caller
 * may see (ingest, intake, page origins). The cache is created per call
 * by the caller and keyed by vault-relative path.
 */

import { existsSync, lstatSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import {
  declaredNoteIds,
  insideWithheldSkill,
  listVaultNotePaths,
  parseFrontmatterWithNotices,
  quotedNotes,
  quotesReadable,
  restatedNote,
  rewrittenSkillOpen,
} from "../../vault.ts";
import { resolveSkillsDir } from "../../config.ts";
import { machineStateLocation } from "../../state/machine-state.ts";
import { privateRegionSpans } from "../../redactor.ts";
import { pathIsInside, posixRel, realVaultRelative } from "../../path-safety.ts";
import { BRAIN_ROOT_REL } from "../../fs/index.ts";
import {
  isBrainLogRel,
  isCompiledDigestRel,
  isGeneratedListRel,
  SWITCHED_SKILLS_DIR,
} from "../../brain/path-constants.ts";
import { DEGRADATION_CODE } from "../../integrity/index.ts";
import type { FrontmatterMap } from "../../text/index.ts";
import {
  declaresVisibilityUnclearly,
  plainVisibilityTokens,
  REMOTE_DENY_VISIBILITY_TOKEN,
  isRemotelyReadable,
  visibilityIsUnclear,
} from "../../paths/index.ts";
import { isOwnerVisible, pageOwner, remoteDenyVisibilityTokens } from "../../paths/index.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../paths/index.ts";
import { storeRecordPages } from "../../rules/memory-pages.ts";
import type { StoreMemoryPage } from "../../rules/index.ts";
import { memoryFromStore } from "../../store/read/memory-ids.ts";
import type { CachedFrontmatter, FrontmatterCache } from "../../brain/artifact-ref-view.ts";
import { isStoreRecordPath } from "./store-record-path.ts";

export type { CachedFrontmatter, FrontmatterCache };

/**
 * One frontmatter read per (vault, path) pair, shared across every filter
 * stage of a single `search()` call, carrying the read verdict alongside
 * the parsed map - see {@link CachedFrontmatter}.
 */
export function readCachedFrontmatterEntry(
  cache: FrontmatterCache,
  vault: string | null,
  path: string,
): CachedFrontmatter {
  // One spelling per (vault, rel): fold Windows separators before the
  // cache key and the join, so a caller handed `notes\page.md` and one
  // handed `notes/page.md` share one cached entry - and one read - of
  // the same logical page where `\` is a separator. Where it is a legal
  // filename character the rel passes through unchanged, and the
  // containment check below judges exactly that spelling.
  const rel = posixRel(path);
  // Containment of the JOINED path inside the vault, before cache or
  // read: a rel that climbs out of the vault names no page, and probing
  // it would open - and parse - a file BESIDE the vault. The check is
  // lexical, against traversal only: both sides are resolved (collapsing
  // `..` segments) and compared on the host's own separator, so a
  // symlink inside the vault is judged by its spelled place, exactly as
  // the vault walk that produced the rel saw it. The refusal is the
  // unreadable verdict every caller of this helper already fails closed
  // on.
  if (vault === null ? !isPlainRel(rel) : !pathIsInside(join(vault, rel), vault)) {
    const refusal: CachedFrontmatter = Object.freeze({ meta: {}, unreadable: true });
    cache.set(rel, refusal);
    return refusal;
  }
  const cached = cache.get(rel);
  if (cached !== undefined) return cached;
  // No vault (design D14): a memory page the store's folds rebuild
  // answers; any other path names no file, and reads as the missing file
  // it would be on a vault.
  if (vault === null) {
    const page = storedPageAt(cache, null, rel);
    const entry = page === null ? MISSING_PAGE : storedPageEntry(page);
    cache.set(rel, entry);
    return entry;
  }
  // A memory page on a store-only machine is no file (task 2.10): the page
  // the store's folds rebuild answers, and a page the store holds as
  // private reads as reserved, the fail-closed side of the page rule. The
  // store answers first: a legacy file left in the vault until removal is
  // stale once the machine switched (`memoryPageNamed` reads the same way).
  const stored = storedPageAt(cache, vault, rel);
  if (stored !== null) {
    const entry = storedPageEntry(stored);
    cache.set(rel, entry);
    return entry;
  }
  const [meta, , notices] = parseFrontmatterWithNotices(join(vault, rel), {
    site: FRONTMATTER_CACHE_SITE,
  });
  const entry: CachedFrontmatter = Object.freeze({
    meta,
    unreadable: notices.some((n) => n.code === DEGRADATION_CODE.frontmatterUnreadable),
  });
  cache.set(rel, entry);
  return entry;
}

/** The cache entry of a page the store's folds rebuilt; a private one reads as reserved. */
function storedPageEntry(page: StoreMemoryPage): CachedFrontmatter {
  const [meta] = page.read();
  return Object.freeze({ meta: page.private ? reservedMeta(meta) : meta, unreadable: false });
}

/**
 * The store's memory pages by vault-relative path, built once per search
 * call (one cache) and vault: `null` on an unswitched machine. A lookup per
 * candidate would rebuild every memory page of the store each time.
 */
const STORED_PAGES = new WeakMap<
  FrontmatterCache,
  Map<string, ReadonlyMap<string, StoreMemoryPage> | null>
>();

function storedPageAt(
  cache: FrontmatterCache,
  vault: string | null,
  rel: string,
): StoreMemoryPage | null {
  let byVault = STORED_PAGES.get(cache);
  if (byVault === undefined) {
    byVault = new Map();
    STORED_PAGES.set(cache, byVault);
  }
  const key = vault ?? "";
  let pages = byVault.get(key);
  if (pages === undefined) {
    pages = memoryFromStore(vault)
      ? new Map(storeRecordPages(vault, { signalStates: "all" }).map((p) => [p.rel, p] as const))
      : null;
    byVault.set(key, pages);
  }
  return pages?.get(rel) ?? null;
}

/**
 * The text of the memory page at `path` as the store's folds rebuild it on
 * a store-only machine (or with no vault), from the same once-per-search
 * build as the frontmatter; `null` when the store holds no such page (or
 * the machine reads the legacy tree).
 */
export function storedMemoryPageText(
  cache: FrontmatterCache,
  vault: string | null,
  path: string,
): string | null {
  return storedPageAt(cache, vault, posixRel(path))?.text ?? null;
}

/**
 * A new cache to ask again about `paths` with: every file is read anew. The
 * memory pages the store rebuilt for `cache` are taken over, because a build
 * reads the whole store; only when one of `paths` is such a page, or repeats
 * another one, are they built again as well.
 */
export function cacheForRecheck(
  cache: FrontmatterCache,
  vault: string | null,
  paths: Iterable<string>,
): FrontmatterCache {
  const next: FrontmatterCache = new Map();
  for (const path of paths) {
    const { meta } = readCachedFrontmatterEntry(cache, vault, path);
    if (storedPageAt(cache, vault, path) !== null || repeatsNotes(meta)) return next;
  }
  const built = STORED_PAGES.get(cache);
  if (built !== undefined) STORED_PAGES.set(next, built);
  return next;
}

/** Whether a page with this frontmatter quotes or restates another page. */
function repeatsNotes(meta: FrontmatterMap): boolean {
  return quotedNotes(meta).length > 0 || restatedNote(meta) !== null;
}

/** The entry of a path that names no page: unreadable, as a missing file reads. */
const MISSING_PAGE: CachedFrontmatter = Object.freeze({ meta: {}, unreadable: true });

/** A relative path that stays where it is put: no root, no `..` segment. */
function isPlainRel(rel: string): boolean {
  return rel !== "" && !isAbsolute(rel) && !rel.split("/").includes("..");
}

/** `meta` with the reserved visibility token added. */
function reservedMeta(meta: FrontmatterMap): FrontmatterMap {
  const current = meta["visibility"];
  let tokens: ReadonlyArray<string> = [];
  if (Array.isArray(current)) tokens = current;
  else if (typeof current === "string") tokens = [current];
  return { ...meta, visibility: [...tokens, REMOTE_DENY_VISIBILITY_TOKEN] };
}

/** Attribution recorded on the notices this cache's reads produce. */
const FRONTMATTER_CACHE_SITE = "search.result-filters";

/**
 * May a caller at `reach` read the page at this vault-relative path? The
 * one place the reserved-token rule meets the filesystem, so every
 * surface that owns a path - ranked results, the by-chunk-id drill-down,
 * a report row naming an artifact - resolves it identically.
 *
 * FAILS CLOSED at {@link TRANSPORT_REACH.remote} on a page whose file
 * cannot be READ, the routine trigger being a document still in the index
 * whose file was deleted, renamed or made unreadable since the last run.
 * An unreadable visibility claim is not the absence of one, the
 * convention {@link isPathOwnerVisible} beside it already holds for
 * ownership. The verdict comes from {@link readCachedFrontmatterEntry}
 * rather than from an empty metadata map, because the parser resolves an
 * unreadable file to `{}` and never throws, so a `catch` arm here would
 * be dead code. At {@link TRANSPORT_REACH.local} the page is readable
 * unconditionally - that caller can open the file directly anyway, and
 * hiding a stale index row from the operator who has to fix it helps
 * nobody.
 *
 * `indexedTags` are the tokens the index measured for this path when the
 * caller is about to serve INDEXED text (a snippet, a chunk), and the
 * verdict honours both sets: the file decides for a page reserved since
 * the last run, the index decides for bytes that were reserved when they
 * were captured. Without the second, deleting or moving a private page
 * and writing a public one at its path made the stale private chunks
 * pass this check - the file said "public" - and a remote search served
 * the private body. Omitted by surfaces that serve the file itself.
 *
 * The file's verdict comes from {@link remoteDenyVisibilityTokens}, not
 * from `pageVisibility` alone: a page that states its reservation with an
 * informal marker (`access: private`, `confidentiality: secret`,
 * `sensitivity: confidential`) is remote-denied here exactly as one that
 * spells `visibility: private`. The marker adds no caller-scope token -
 * {@link applyVisibilityScope} still reads `pageVisibility` - so the
 * caller-liftable vocabulary is unchanged.
 *
 * A path that resolves OUTSIDE the vault answers `false` at every reach,
 * before any read: it names no page anyone could be shown, and some
 * callers hand this function a path the caller of a tool chose, which
 * must never make the server open a file beside the vault (a named pipe
 * there would block the read for good).
 *
 * A compiled digest page ({@link BRAIN_COMPILED_DIGEST_RELS}) answers
 * `false` at remote reach whatever its frontmatter says: it compiles
 * records that may be reserved, and its own tags cannot say so. Its
 * dedicated readers render it per reader and never ask this predicate
 * about the page itself. The same holds of a page that lists the notes of the
 * vault ({@link BRAIN_GENERATED_LISTS_REL}).
 *
 * A Brain log page ({@link isBrainLogRel}) answers `false` below local
 * reach for the same reason: its event bodies name reserved preference
 * ids, retired ids and evidence artifacts, and the page carries no
 * visibility that could say so. The log's dedicated readers render its
 * events per reader instead.
 *
 * A brain store record ({@link isStoreRecordPath}) answers `false` below
 * local reach too: it is not a file in the vault, so no frontmatter can
 * be measured for it, and its body may name the same reserved ids a log
 * page does. Store records reach local callers only until the store has
 * per-record visibility of its own.
 *
 * A page is judged by the notes it quotes or restates as well
 * ({@link quotedNotesReadable}): a tension, a pledge, a distillation, an
 * ingest summary; unless `asksQuotes` says that the caller asks
 * about them itself. Below local reach a page of a skill, or a rewrite of one,
 * is judged by that skill too ({@link skillKeepsPage}).
 *
 * Below local reach a page reached through a link inside the vault is judged
 * at the place the link leads to as well ({@link linkedPlace}): the reader
 * gets that file, and its path says what the spelled one does not.
 */
export function isPathReadableAtReach(
  vault: string | null,
  path: string,
  reach: TransportReach,
  frontmatterCache: FrontmatterCache,
  indexedTags: ReadonlyArray<string> = [],
  asksQuotes = false,
): boolean {
  if (!readableAt(vault, path, reach, frontmatterCache, indexedTags, asksQuotes)) return false;
  if (vault === null || reach === TRANSPORT_REACH.local) return true;
  const place = linkedPlace(vault, path);
  return (
    place === null ||
    (place !== UNKNOWN_PLACE && readableAt(vault, place, reach, frontmatterCache, [], asksQuotes))
  );
}

/** The answer of {@link linkedPlace} for a path that cannot be followed: no place judged open. */
const UNKNOWN_PLACE = Symbol("unknown place");

/**
 * The vault-relative place the page at `path` leads to through links inside
 * the vault, or `null` when that is the path itself or lies outside the
 * vault, where the rules of its own path are all there is. A file of the
 * brain has its place under `Brain/`, also where that is itself a link to
 * another folder of the vault.
 */
export function linkedPlace(vault: string, path: string): string | null | typeof UNKNOWN_PLACE {
  const rel = posixRel(path);
  try {
    const real = realVaultRelative(vault, rel);
    const place = real === null ? null : underBrain(vault, real);
    return place === rel ? null : place;
  } catch {
    return UNKNOWN_PLACE;
  }
}

/** The real place `real` by its name under `Brain/` when that is a link to a folder it lies in. */
function underBrain(vault: string, real: string): string {
  const brain = lstatSync(join(vault, BRAIN_ROOT_REL), { throwIfNoEntry: false });
  if (brain?.isSymbolicLink() !== true) return real;
  const folder = realVaultRelative(vault, BRAIN_ROOT_REL);
  return folder !== null && real.startsWith(`${folder}/`)
    ? `${BRAIN_ROOT_REL}${real.slice(folder.length)}`
    : real;
}

/** {@link isPathReadableAtReach} for the path as it is spelled. */
function readableAt(
  vault: string | null,
  path: string,
  reach: TransportReach,
  frontmatterCache: FrontmatterCache,
  indexedTags: ReadonlyArray<string>,
  asksQuotes: boolean,
): boolean {
  if (vault !== null && !pathIsInside(join(vault, path), vault)) return false;
  if (reach !== TRANSPORT_REACH.local && (namesNotesUnsaid(path) || isStoreRecordPath(path))) {
    return false;
  }
  const entry = readCachedFrontmatterEntry(frontmatterCache, vault, path);
  const tags = entry.unreadable ? UNMEASURABLE_VISIBILITY : remoteDenyVisibilityTokens(entry.meta);
  return (
    isRemotelyReadable(tags, reach) &&
    isRemotelyReadable(indexedTags, reach) &&
    (reach === TRANSPORT_REACH.local ||
      !skillKeepsPage(vault, path, entry.meta, frontmatterCache)) &&
    (asksQuotes || quotedNotesReadable(vault, entry.meta, reach, frontmatterCache))
  );
}

/** The skill folders of a vault as one call judged them (one cache), by vault. */
const SKILL_FOLDERS = new WeakMap<FrontmatterCache, Map<string, (rel: string) => boolean>>();

/**
 * Whether a skill withheld from a reader on another machine keeps the page at
 * `path` with it: the page lies in that skill's folder, or is a staged rewrite
 * of it. Neither says so itself.
 */
function skillKeepsPage(
  vault: string | null,
  path: string,
  meta: FrontmatterMap,
  cache: FrontmatterCache,
): boolean {
  if (!rewriteShown(vault, meta)) return true;
  if (vault === null) return false;
  let byVault = SKILL_FOLDERS.get(cache);
  if (byVault === undefined) {
    byVault = new Map();
    SKILL_FOLDERS.set(cache, byVault);
  }
  let inside = byVault.get(vault);
  if (inside === undefined) {
    inside = insideWithheldSkill(vault);
    byVault.set(vault, inside);
  }
  return inside(join(vault, path));
}

/**
 * {@link rewrittenSkillOpen} for the skills of this machine: those of the vault
 * (of the device with none) and those of the configured `skills_dir`.
 */
export function rewriteShown(vault: string | null, meta: FrontmatterMap): boolean {
  return rewrittenSkillOpen(vault, meta, () => {
    const configured = resolveSkillsDir();
    return [
      ...(configured === null ? [] : [configured]),
      ...(vault === null ? [join(machineStateLocation(null).root, SWITCHED_SKILLS_DIR)] : []),
    ];
  });
}

/**
 * Who asks about the notes a page repeats: a reader; a sender, whose text is
 * about to leave the machine; or a model on this machine, which gets a note
 * whose visibility cannot be told as the owner does.
 */
type QuoteAsker = "reader" | "sender" | "local-model";

/**
 * May a caller at `reach` read the notes a page with this frontmatter
 * quotes or restates? {@link quotesReadable} over the notes of `vault`; a page
 * that repeats none is answered without a read. For a sender the question is
 * stricter: a note that holds a private region gives nothing to a page that
 * repeats it, because the page does not say where on the note a sentence stood.
 */
export function quotedNotesReadable(
  vault: string | null,
  meta: FrontmatterMap,
  reach: TransportReach,
  cache: FrontmatterCache,
  asker: QuoteAsker = "reader",
  asked: ReadonlySet<string> = new Set(),
): boolean {
  if (reach === TRANSPORT_REACH.local) return true;
  if (!repeatsNotes(meta)) return true;
  if (vault === null) return quotedNotes(meta).length === 0 && asker !== "sender";
  return quotesReadable(
    vault,
    meta,
    (rel) => {
      const note = readCachedFrontmatterEntry(cache, vault, rel).meta;
      return (
        !asked.has(rel) &&
        quotedNotes(note).length === 0 &&
        (isPathReadableAtReach(vault, rel, reach, cache, [], true) ||
          (asker === "local-model" && isOpenButUnclear(vault, rel, note))) &&
        (asker !== "sender" || givesQuotes(vault, rel, cache)) &&
        quotedNotesReadable(vault, note, reach, cache, asker, new Set([...asked, rel]))
      );
    },
    (id) => notesByDeclaredId(vault, cache).get(id) ?? [],
    (rel) =>
      pathIsInside(join(vault, rel), vault) &&
      (existsSync(join(vault, rel)) || storedMemoryPageText(cache, vault, rel) !== null),
  );
}

/**
 * Whether the page at `path` is one the product compiles from notes and rules
 * that may be private, without a visibility that says so: a digest, a list over
 * the vault, a log page.
 */
function namesNotesUnsaid(path: string): boolean {
  return isCompiledDigestRel(path) || isGeneratedListRel(path) || isBrainLogRel(path);
}

/** Whether only a visibility that cannot be told closes the page at `path` to a remote reader. */
function isOpenButUnclear(vault: string, path: string, meta: FrontmatterMap): boolean {
  return (
    visibilityIsUnclear(meta) &&
    pathIsInside(join(vault, path), vault) &&
    !namesNotesUnsaid(path) &&
    !isStoreRecordPath(path)
  );
}

/** Whether a sentence repeated from the page at `path` may leave this machine with another page. */
function givesQuotes(vault: string, path: string, cache: FrontmatterCache): boolean {
  const text = pageTextAt(vault, path, cache);
  return (
    text !== null && !declaresVisibilityUnclearly(text) && privateRegionSpans(text).length === 0
  );
}

/**
 * The visibility tokens that say whether the page at `path` may be sent to a
 * model, or `null` when it may not be told: the page cannot be read, or it
 * repeats a note a remote caller may not read. The tokens fold in an informal
 * privacy marker's reservation (`paths/privacy-markers.ts`), so a marker-only
 * page, which has no caller-scope token at all, is withheld like a formal one.
 *
 * `leavesMachine` says that the model runs on another machine, which is what
 * is assumed of a caller that does not say: a page whose visibility cannot be
 * told is `null` then, the notes it repeats are held to the same, and so are a
 * page the product compiles from notes it does not mark ({@link namesNotesUnsaid})
 * and a page a withheld skill keeps ({@link skillKeepsPage}). A page behind a
 * link is then judged at the place it leads to as well ({@link linkedPlace}).
 */
export function sendableVisibility(
  vault: string | null,
  path: string,
  cache: FrontmatterCache,
  leavesMachine = true,
): ReadonlyArray<string> | null {
  const own = sendableAt(vault, path, cache, leavesMachine);
  if (own === null || vault === null || !leavesMachine) return own;
  const place = linkedPlace(vault, path);
  if (place === null) return own;
  const linked = place === UNKNOWN_PLACE ? null : sendableAt(vault, place, cache, leavesMachine);
  return linked === null ? null : [...new Set([...own, ...linked])];
}

/** {@link sendableVisibility} for the path as it is spelled. */
function sendableAt(
  vault: string | null,
  path: string,
  cache: FrontmatterCache,
  leavesMachine: boolean,
): ReadonlyArray<string> | null {
  if (leavesMachine && namesNotesUnsaid(path)) return null;
  const entry = readCachedFrontmatterEntry(cache, vault, path);
  if (entry.unreadable) return null;
  const asker = leavesMachine ? "sender" : "local-model";
  if (!quotedNotesReadable(vault, entry.meta, TRANSPORT_REACH.remote, cache, asker)) return null;
  if (!leavesMachine) return plainVisibilityTokens(entry.meta);
  const text = pageTextAt(vault, path, cache);
  if (text === null || declaresVisibilityUnclearly(text)) return null;
  if (skillKeepsPage(vault, path, entry.meta, cache)) return null;
  return remoteDenyVisibilityTokens(entry.meta);
}

/**
 * Whether the page at `path` is open to a remote reader by what it says of
 * itself, by its skill and by the notes it repeats, whatever kind of page it is. For a caller
 * that answers for the rows of a list the product writes
 * ({@link isPathReadableAtReach} withholds the page whole).
 */
export function ownWordsReadable(
  vault: string | null,
  path: string,
  cache: FrontmatterCache,
): boolean {
  const entry = readCachedFrontmatterEntry(cache, vault, path);
  return (
    !entry.unreadable &&
    isRemotelyReadable(remoteDenyVisibilityTokens(entry.meta), TRANSPORT_REACH.remote) &&
    !skillKeepsPage(vault, path, entry.meta, cache) &&
    quotedNotesReadable(vault, entry.meta, TRANSPORT_REACH.remote, cache)
  );
}

/** Why a page's text stays: the page is no page of the vault, is reserved, or its reservation is unknown. */
export type RemoteTextRefusal = "internal" | "private" | "unreadable";

/**
 * The text of the page at `path` for a service on another machine that
 * stores what it is sent, or why it stays here. The page rule is the one of
 * every remote reader ({@link isPathReadableAtReach}); a page whose
 * reservation cannot be told is refused as well. `indexed` are the tokens an
 * index measured for text it captured earlier, `null` when it measured none.
 * Private regions are the caller's to cut.
 */
export function pageTextForRemote(
  vault: string | null,
  path: string,
  indexed: ReadonlyArray<string> | null,
  cache: FrontmatterCache,
): { readonly refusal: RemoteTextRefusal } | { readonly refusal: null; readonly text: string } {
  if (isStoreRecordPath(path)) return { refusal: "internal" };
  // What the index says is settled without the file: a search that finds
  // nothing asks this of every page that waits for a vector.
  if (indexed?.includes(REMOTE_DENY_VISIBILITY_TOKEN)) return { refusal: "private" };
  if (indexed === null || readCachedFrontmatterEntry(cache, vault, path).unreadable) {
    return { refusal: "unreadable" };
  }
  if (!isPathReadableAtReach(vault, path, TRANSPORT_REACH.remote, cache, indexed)) {
    const open = ownWordsReadable(vault, path, cache);
    return { refusal: open ? "internal" : "private" };
  }
  const text = pageTextAt(vault, path, cache);
  if (text === null || declaresVisibilityUnclearly(text)) return { refusal: "unreadable" };
  const { meta } = readCachedFrontmatterEntry(cache, vault, path);
  if (!quotedNotesReadable(vault, meta, TRANSPORT_REACH.remote, cache, "sender")) {
    return { refusal: "private" };
  }
  return { refusal: null, text };
}

/** The whole text of a page, from the store or its file; `null` when it cannot be read. */
export function pageTextAt(
  vault: string | null,
  path: string,
  cache: FrontmatterCache,
): string | null {
  const stored = storedMemoryPageText(cache, vault, path);
  if (stored !== null) return stored;
  if (vault === null) return null;
  try {
    // Strict, and without a leading byte order mark: the text as the indexer reads it.
    return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(join(vault, path)));
  } catch {
    return null;
  }
}

/** The notes of a vault by the `id:` they declare, read once per call (one cache) and vault. */
const DECLARED_IDS = new WeakMap<
  FrontmatterCache,
  Map<string, ReadonlyMap<string, ReadonlyArray<string>>>
>();

function notesByDeclaredId(
  vault: string,
  cache: FrontmatterCache,
): ReadonlyMap<string, ReadonlyArray<string>> {
  let byVault = DECLARED_IDS.get(cache);
  if (byVault === undefined) {
    byVault = new Map();
    DECLARED_IDS.set(cache, byVault);
  }
  const known = byVault.get(vault);
  if (known !== undefined) return known;
  const notes = declaredNoteIds(
    listVaultNotePaths(vault, { skipFiles: [], judging: true }).map((rel) => ({
      rel,
      meta: readCachedFrontmatterEntry(cache, vault, rel).meta,
    })),
  );
  byVault.set(vault, notes);
  return notes;
}

/**
 * The tag list an unreadable page answers with: the reserved token, so a
 * page nobody can measure is treated exactly as one that reserved itself.
 * Spelled as a constant rather than an inline literal so the fail-closed
 * choice is visible at the definition rather than inferred from a branch.
 */
const UNMEASURABLE_VISIBILITY: ReadonlyArray<string> = Object.freeze([
  REMOTE_DENY_VISIBILITY_TOKEN,
]);

/**
 * May a caller scoped to `scope` see the page at this vault-relative
 * path? The one place the ownership rule meets the filesystem, so every
 * surface that owns a path - ranked search results, source-derived
 * pages, any future one - resolves ownership identically.
 *
 * FAILS CLOSED: a page whose file cannot be READ has an unknowable owner
 * and is hidden under an active scope rather than leaked - the routine
 * trigger being a document still in the index whose file was deleted,
 * renamed, or made unreadable since the last index run. The verdict comes
 * from {@link readCachedFrontmatterEntry} rather than from an empty
 * metadata map, because the parser resolves an unreadable file to `{}`
 * and never throws, so a `catch` arm here would be dead code. This is
 * stricter than visibility scoping's fail-open default - deliberate,
 * because agent-scope is an isolation boundary.
 */
export function isPathOwnerVisible(
  vault: string | null,
  path: string,
  scope: string,
  frontmatterCache: FrontmatterCache,
): boolean {
  const entry = readCachedFrontmatterEntry(frontmatterCache, vault, path);
  if (entry.unreadable) return false;
  return isOwnerVisible(pageOwner(entry.meta), scope);
}
