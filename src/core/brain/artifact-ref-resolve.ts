/**
 * Resolve a reference a report row or a log event carries to the
 * vault-relative path of the page it names, or `null` when it names none
 * on disk and, on a machine whose lane pages live in the store, no lane
 * entry the store holds.
 *
 * Extracted from `./artifact-ref-view.ts` so a writer below the search
 * layer can resolve references the same way: the brain store's partition
 * rule for log events (`store/reference-privacy.ts`) is reached from the
 * log appender, and the view module imports a search type the log must
 * not depend on. This module imports nothing above `brain/paths.ts` and the
 * frontmatter parser (`vault.ts`).
 */

import { isAbsolute, join, posix } from "node:path";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";

import { pathIsInside, posixRel, vaultRelative } from "../path-safety.ts";
import { type FrontmatterMap, topicKey } from "../text/index.ts";
import {
  laneFoldIncomplete,
  type LaneFolded,
  wholeLaneStoreFold,
} from "../store/lane-fold-cache.ts";
import { brainRelOfEntry, lanePlaceOf } from "../store/lane-paths.ts";
import { LANE_ENTRY_ID_MAX, laneEntryKey } from "../store/lane-records.ts";
import {
  memoryEntities,
  memoryFromStore,
  memoryRelOf,
  signalRecordRel,
} from "../store/read/memory-ids.ts";
import type { StoreEntities, StoreSignal } from "../store/read/store-entities.ts";
import { storeOnlyMode } from "../store/store-only.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { matchFrontmatterBlock, parseFrontmatterText, vaultNoteNames } from "../vault.ts";
import {
  BRAIN_ARCHIVED_SIGNALS_REL,
  BRAIN_DECISIONS_REL,
  BRAIN_INBOX_REL,
  BRAIN_PENDING_REL,
  BRAIN_PREFERENCES_REL,
  BRAIN_PROCESSED_REL,
  BRAIN_RETIRED_REL,
  BRAIN_SOURCES_REL,
} from "./path-constants.ts";
import { type BrainDirs, brainDirs } from "./paths.ts";
import {
  ANCHORED_WIKILINK_RE,
  isBrainArtifactId,
  PREF_ID_PREFIX,
  RETIRED_ID_PREFIX,
  stripWikilinkDecoration,
} from "./wikilink.ts";

/**
 * What resolving a bare id needs to know about the vault: whether its
 * memory records are read from the store (`memoryFromStore`), its Brain
 * folders (`brainDirs`) and, on a store-only machine, the store's memory
 * entities. Each reads the disk (the machine's switch state, a realpath
 * per folder, the store's shard fingerprints), so a caller that resolves many
 * references in one operation shares one scope, whose answers are worked
 * out on first use and then kept: paying them for every string of every
 * row made a batch append cost milliseconds per record.
 */
export interface ArtifactRefScope {
  readonly fromStore: () => boolean;
  readonly dirs: () => BrainDirs;
  /** The store's memory entities (`memoryEntities`), read on a store-only machine only. */
  readonly entities: () => StoreEntities | null;
  /** The store's lane entries, on a machine whose lane pages live in the store; else `null`. */
  readonly lanes: () => StoreLanes | null;
  /**
   * Whether the question that answers {@link lanes} failed (whether the
   * lane pages live in the store could not be told): {@link lanes} then
   * answers `null`, as for a machine whose lane pages are files, and
   * {@link laneRefMatch} answers `unknown` for a lane-shaped reference.
   */
  readonly lanesUnknown: () => boolean;
  /**
   * Whether one of `folders` may hold a page `<id>.md`, from one listing of
   * them ({@link listedOnce}). Absent, the disk is asked for each id.
   */
  readonly mayHold?: (folders: ReadonlyArray<string>, id: string) => boolean;
  /** Whether the vault may hold the first folder of `path`, from the same listing. */
  readonly mayLead?: (path: string) => boolean;
}

/**
 * What the store holds of the lane entries, read from the fold of every
 * partition whatever the caller's reach: a reference must be found to be
 * judged, and a miss reads as "names nothing", which is visible (design D6).
 */
export interface StoreLanes {
  /** Whether the fold holds a lane entry at the vault-relative POSIX path `rel`. */
  readonly holds: (rel: string) => boolean;
  /**
   * The vault-relative POSIX path of the lane entry whose id is `id`, in
   * any lane the fold holds ({@link laneIdIndex}).
   */
  readonly byId: (id: string) => string | null;
  /** The one resolution of a vault-relative reference ({@link laneRefMatch}). */
  readonly match: (bare: string) => LaneRefMatch;
}

/**
 * What a reference names among the store-held lane entries, by the one
 * resolution both reference views and both write-side judges use
 * ({@link laneRefMatch}): an entry (its page path, its fields and whether
 * it is private: held in `private`, or any entry while the fold of every
 * partition may miss a record), `unknown` when the store cannot say
 * (that fold may miss a record and the reference could name a lane entry
 * it does not show, or the question failed), or `none`.
 */
export type LaneRefMatch =
  | {
      readonly kind: "entry";
      readonly rel: string;
      readonly meta: FrontmatterMap;
      readonly private: boolean;
    }
  | { readonly kind: "unknown" }
  | { readonly kind: "none" };

const NO_LANE_REF: LaneRefMatch = Object.freeze({ kind: "none" });
const UNKNOWN_LANE_REF: LaneRefMatch = Object.freeze({ kind: "unknown" });

/** The longest lane folder name (a lane name, `LEDGER_NAME_RE`). */
const LANE_FOLDER_MAX = 64;

/**
 * Whether the vault-relative reference `bare` could name a lane entry,
 * judged before any fold read (design R15): one non-blank line that is a
 * bare id no longer than any lane id (an inner space included, design R3)
 * or a `Brain/` path no longer than any lane entry's page path.
 */
function laneShaped(bare: string): boolean {
  if (bare.trim() === "" || /[\r\n]/.test(bare)) return false;
  if (!bare.includes("/")) return !bare.includes("\\") && bare.length <= LANE_ENTRY_ID_MAX;
  return (
    bare.startsWith(BRAIN_PREFIX) &&
    bare.length <=
      BRAIN_PREFIX.length + LANE_FOLDER_MAX + 1 + LANE_ENTRY_ID_MAX + MARKDOWN_EXT.length
  );
}

/**
 * `bare` brought to the one spelling of an in-vault lane path: a
 * `Brain/` path with redundant separators (`Brain//decisions/<id>.md`)
 * or a trailing slash names the entry its canonical spelling does, so
 * the lookup and both privacy checks judge the same reference. A path
 * that is not a lane path, or that climbs (`.` or `..`), is returned
 * with its separators collapsed for the checks to refuse.
 */
function canonicalLaneSpelling(bare: string): string {
  if (!bare.startsWith(BRAIN_PREFIX)) return bare;
  return bare.replace(/\/+/g, "/").replace(/\/$/, "");
}

/**
 * Resolve the vault-relative reference `bare` in `fold`: a bare id in any
 * lane ({@link laneIdIndex}); a `Brain/` path as written (whatever its
 * extension), then its `.md` twin. See {@link LaneRefMatch}.
 */
function matchInFold(fold: LaneFolded, bare: string): LaneRefMatch {
  const incomplete = laneFoldIncomplete(fold);
  const entryAt = (rel: string): LaneRefMatch | null => {
    const place = lanePlaceOf(rel.slice(BRAIN_PREFIX.length));
    if (place === null) return null;
    const key = laneEntryKey(place.lane, place.entry);
    const value = fold.entries.get(key);
    if (value === undefined) return incomplete ? UNKNOWN_LANE_REF : NO_LANE_REF;
    return {
      kind: "entry",
      rel,
      meta: value.fields as FrontmatterMap,
      private: incomplete || fold.privateKeys.has(key),
    };
  };
  if (!bare.includes("/")) {
    const rel = laneIdIndex(fold).get(bare);
    if (rel !== undefined) return entryAt(rel) ?? NO_LANE_REF;
    return incomplete && laneShaped(bare) ? UNKNOWN_LANE_REF : NO_LANE_REF;
  }
  const segments = bare.split("/");
  if (!bare.startsWith(BRAIN_PREFIX) || segments.some((s) => s === "" || s === "." || s === "..")) {
    return NO_LANE_REF;
  }
  const exact = entryAt(bare);
  if (exact?.kind === "entry" || bare.endsWith(MARKDOWN_EXT)) return exact ?? NO_LANE_REF;
  const twin = entryAt(bare + MARKDOWN_EXT);
  if (twin?.kind === "entry") return twin;
  return exact?.kind === "unknown" || twin?.kind === "unknown" ? UNKNOWN_LANE_REF : NO_LANE_REF;
}

/**
 * The one resolution of a reference to a store-held lane entry, for both
 * reference views and both write-side judges, with a vault or without
 * one (`vault` is then the lane root a store-only machine uses): the
 * reference is unbracketed, its alias and anchor dropped, an absolute
 * path made vault-relative, then resolved by {@link matchInFold} against
 * the fold of every partition of the store `scope` was made for. `none`
 * for a string that cannot name a lane entry (judged before any fold
 * read, design R15) and on a machine whose lane pages are files;
 * `unknown` when the question fails, the question whether the lane pages
 * live in the store included (design R3). A caller treats `unknown` as
 * private (fail closed).
 */
export function laneRefMatch(
  vault: string,
  ref: string,
  scope: ArtifactRefScope = artifactRefScope(vault),
): LaneRefMatch {
  try {
    const spelled = posixRel(unbracket(ref));
    if (spelled.length === 0) return NO_LANE_REF;
    const bare = isAbsolute(spelled) ? vaultRelative(spelled, vault) : spelled;
    if (bare.length === 0 || isAbsolute(bare)) return NO_LANE_REF;
    const canonical = canonicalLaneSpelling(bare);
    if (!laneShaped(canonical)) return NO_LANE_REF;
    const lanes = scope.lanes();
    if (lanes === null) return scope.lanesUnknown() ? UNKNOWN_LANE_REF : NO_LANE_REF;
    return lanes.match(canonical);
  } catch {
    return UNKNOWN_LANE_REF;
  }
}

/**
 * The fold of every partition each configuration names, read once for
 * the reference being judged ({@link withReferenceFold}); `null` outside
 * such a judgement.
 */
let referenceFolds: Map<string | undefined, LaneFolded> | null = null;

/**
 * Run `judge`, the judgement of one reference, reading the fold of every
 * partition at most once (design R15): the lane match, the bare-id
 * resolution and a lane entry's own record all read the fold this
 * judgement read first. A later judgement reads the fold again, so a
 * write between two references is seen.
 */
export function withReferenceFold<T>(judge: () => T): T {
  if (referenceFolds !== null) return judge();
  referenceFolds = new Map();
  try {
    return judge();
  } finally {
    referenceFolds = null;
  }
}

/** The fold of every partition, the one the reference being judged read when there is one. */
function laneFoldOf(configPath?: string): LaneFolded {
  if (referenceFolds === null) return wholeLaneStoreFold(configPath);
  let fold = referenceFolds.get(configPath);
  if (fold === undefined) {
    fold = wholeLaneStoreFold(configPath);
    referenceFolds.set(configPath, fold);
  }
  return fold;
}

/** The extensions a lane entry's page name drops to give its id. */
const ID_EXTENSIONS: ReadonlyArray<string> = [".md", ".json"];

/** Rank of the lanes a bare id was resolved in before every lane was. */
const LANE_RANK: Readonly<Record<string, number>> = { sources: 0, decisions: 1, entities: 2 };

/** The id index of each fold object (a fold is rebuilt when the store changes). */
const idIndexes = new WeakMap<LaneFolded, ReadonlyMap<string, string>>();

/**
 * Every lane entry of `fold` by its bare id (design D12 item 3): the last
 * segment of its page path (`brainRelOfEntry`, the lane map) with `.md` or
 * `.json` dropped, in every lane the fold holds. Of several entries with
 * one id the one in `private` is kept (fail closed), then the sources,
 * decisions and entities lanes, then the first path.
 */
function laneIdIndex(fold: LaneFolded): ReadonlyMap<string, string> {
  const known = idIndexes.get(fold);
  if (known !== undefined) return known;
  const ranked = new Map<string, { readonly rel: string; readonly rank: readonly number[] }>();
  for (const [key, value] of fold.entries) {
    const rel = brainRelOfEntry(value.lane, value.entry);
    const name = rel.slice(rel.lastIndexOf("/") + 1);
    const ext = ID_EXTENSIONS.find((e) => name.endsWith(e) && name.length > e.length);
    if (ext === undefined) continue;
    const id = name.slice(0, -ext.length);
    const rank = [fold.privateKeys.has(key) ? 0 : 1, LANE_RANK[value.lane] ?? 3];
    const held = ranked.get(id);
    // Both sides of the last tie-break are canonical `Brain/` paths, so
    // the pick does not depend on the order the fold lists its entries.
    const canonical = `${BRAIN_ROOT_REL}/${rel}`;
    const better =
      held === undefined ||
      rank[0]! < held.rank[0]! ||
      (rank[0] === held.rank[0] &&
        (rank[1]! < held.rank[1]! || (rank[1] === held.rank[1] && canonical < held.rel)));
    if (better) ranked.set(id, { rel: canonical, rank });
  }
  const index = new Map([...ranked].map(([id, held]) => [id, held.rel]));
  idIndexes.set(fold, index);
  return index;
}

/** The {@link StoreLanes} of `vault`, or `null` when its lane pages are files or that cannot be told. */
function storeLanesOf(vault: string, configPath?: string): StoreLanes | null {
  try {
    return storeLanesAsked(vault, configPath);
  } catch {
    return null;
  }
}

/**
 * The {@link StoreLanes} of `vault`, or `null` when its lane pages are
 * files; throws when the question whether they live in the store fails.
 */
function storeLanesAsked(vault: string, configPath?: string): StoreLanes | null {
  if (!storeOnlyMode({ vault, ...(configPath !== undefined ? { configPath } : {}) }).storeOnly) {
    return null;
  }
  const prefix = `${BRAIN_ROOT_REL}/`;
  // A fold that may miss a record is cached nowhere else (it is rebuilt
  // from every shard on each read), so the scope keeps the first one it
  // reads: every verdict over it fails closed, so a later change cannot
  // make one of them less private. A complete fold is asked again each
  // time, so a lane write the scope outlives is seen.
  let degraded: LaneFolded | undefined;
  const whole = (): LaneFolded => {
    if (degraded !== undefined) return degraded;
    const fold = laneFoldOf(configPath);
    if (laneFoldIncomplete(fold)) degraded = fold;
    return fold;
  };
  return {
    holds: (rel) => {
      const place = rel.startsWith(prefix) ? lanePlaceOf(rel.slice(prefix.length)) : null;
      if (place === null) return false;
      return whole().entries.has(laneEntryKey(place.lane, place.entry));
    },
    // A bare id (no separator) resolves by the match of the id index, so
    // the view's later `laneRefMatch` of the same string reads its memo.
    byId: (id) => {
      const match = matchOf(whole(), id);
      return match.kind === "entry" ? match.rel : null;
    },
    match: (bare) => matchOf(whole(), bare),
  };
}

/** The matches of each fold object, so a second lookup of one reference reads no index. */
const matches = new WeakMap<LaneFolded, Map<string, LaneRefMatch>>();

/** {@link matchInFold}, remembered per fold object (a fold is rebuilt when the store changes). */
function matchOf(fold: LaneFolded, bare: string): LaneRefMatch {
  let known = matches.get(fold);
  if (known === undefined) {
    known = new Map();
    matches.set(fold, known);
  }
  let match = known.get(bare);
  if (match === undefined) {
    match = matchInFold(fold, bare);
    // Bounded: a long-lived fold of an unchanged store meets many strings.
    if (known.size >= MATCH_MEMO_MAX) known.clear();
    known.set(bare, match);
  }
  return match;
}

/** The most references one fold remembers matches for. */
const MATCH_MEMO_MAX = 4096;

const BRAIN_PREFIX = `${BRAIN_ROOT_REL}/`;

/**
 * The page path of the store-held lane entry a reference names: a bare id
 * in any lane the store holds ({@link laneIdIndex}), an
 * extensionless `Brain/` path by its `.md` twin, or a `Brain/` page path
 * as written; `null` when the fold of every partition holds no such entry
 * or the lane pages of `vault` are files. The store half of
 * {@link resolveArtifactRef}, for a machine with no vault to probe.
 */
export function resolveStoreLaneRef(
  vault: string,
  ref: string,
  scope: ArtifactRefScope = artifactRefScope(vault),
): string | null {
  const match = laneRefMatch(vault, ref, scope);
  return match.kind === "entry" ? match.rel : null;
}

/**
 * The page path of the store-held lane entry named by the bare id `id`, or
 * `null`: an id that cannot name a lane entry reads no fold (design R15).
 */
function laneIdPath(lanes: StoreLanes, id: string): string | null {
  return laneShaped(id) ? lanes.byId(id) : null;
}

/** A lane entry the store holds, as a reference judge reads it (design D6, D7). */
export interface StoreLaneEntry {
  /** The vault-relative POSIX path of its page. */
  readonly rel: string;
  /** Its fields, as a page's frontmatter. */
  readonly meta: FrontmatterMap;
  /**
   * Whether it lives in `private`, by the rule of `laneEntryInPrivate` for
   * a held lane path: true while the fold may miss a record (fail closed).
   */
  readonly private: boolean;
  /**
   * Set when the store holds no live entry there and the winning record of
   * its key is a removal held in `private`: the path is private below
   * local reach, and it has no fields for any other rule to read.
   */
  readonly removed?: true;
}

/**
 * The store-held lane entry at the vault-relative POSIX path `rel`, read
 * from the fold of every partition, or `null` when the store holds none
 * there or the lane pages of `vault` are files. A path whose entry was
 * removed by a record held in `private` answers as a private entry with
 * no fields (`removed`): the entry was private when it went, so a file
 * left at its path does not answer for it below local reach.
 */
export function storeLaneEntryAt(
  vault: string,
  rel: string,
  configPath?: string,
): StoreLaneEntry | null {
  const prefix = `${BRAIN_ROOT_REL}/`;
  // Canonicalized before it is split (F1): a doubled separator or a
  // trailing slash names the entry its canonical spelling does.
  const canonical = canonicalLaneSpelling(rel);
  const segments = canonical.split("/");
  if (!canonical.startsWith(prefix) || segments.some((s) => s === "" || s === "." || s === "..")) {
    return null;
  }
  const place = lanePlaceOf(canonical.slice(prefix.length));
  if (place === null) return null;
  // The rule of `laneEntryInPrivate`, read from one fold here: that module
  // reaches this one through the write-side judge, so it is not imported.
  // While the fold may miss a record, a lane path names an entry that may
  // be private whether or not the fold shows it, and a failed question
  // answers the same (fail closed).
  try {
    if (storeLanesOf(vault, configPath) === null) return null;
    const fold = laneFoldOf(configPath);
    if (laneFoldIncomplete(fold)) return { rel: canonical, meta: {}, private: true };
    const key = laneEntryKey(place.lane, place.entry);
    const value = fold.entries.get(key);
    if (value === undefined) {
      return fold.privateRemovals.has(key)
        ? { rel: canonical, meta: {}, private: true, removed: true }
        : null;
    }
    return {
      rel: canonical,
      meta: value.fields as FrontmatterMap,
      private: fold.privateKeys.has(key),
    };
  } catch {
    return { rel: canonical, meta: {}, private: true };
  }
}

/** A scope for `vault` that works each answer out once, on first use. */
export function artifactRefScope(
  vault: string,
  fromStore?: boolean,
  configPath?: string,
): ArtifactRefScope {
  let store = fromStore;
  let dirs: BrainDirs | undefined;
  let entities: { readonly value: StoreEntities | null } | undefined;
  let lanes: { readonly value: StoreLanes | null; readonly unknown: boolean } | undefined;
  const asked = (): { readonly value: StoreLanes | null; readonly unknown: boolean } => {
    try {
      return { value: storeLanesAsked(vault, configPath), unknown: false };
    } catch {
      return { value: null, unknown: true };
    }
  };
  return {
    fromStore: () => (store ??= memoryFromStore(vault, configPath)),
    dirs: () => (dirs ??= brainDirs(vault)),
    entities: () =>
      (entities ??= {
        value: memoryEntities({ vault, ...(configPath !== undefined ? { configPath } : {}) }),
      }).value,
    lanes: () => (lanes ??= asked()).value,
    lanesUnknown: () => (lanes ??= asked()).unknown,
  };
}

/**
 * `scope` with the vault and the folders of the id pages listed once, for a
 * reader that judges the texts of a whole log: most of them are sentences that
 * name no page, and asking the disk for each in every folder costs more than
 * reading the log. A page made after the listing is found by the id of a record
 * alone, so a writer that refers to the pages it makes keeps the scope as it is.
 */
export function listedOnce(vault: string, scope: ArtifactRefScope): ArtifactRefScope {
  let pages: ReadonlySet<string> | null | undefined;
  let top: ReadonlySet<string> | null | undefined;
  return {
    ...scope,
    mayHold: (folders, id) => {
      // A record made after the listing is asked for by its id.
      if (/^(?:pref|ret|sig|decision)-/u.test(id)) return true;
      if (pages === undefined) pages = namesIn(folders);
      return mayBeOneOf(pages, `${id}${MARKDOWN_EXT}`);
    },
    mayLead: (path) => {
      if (top === undefined) top = namesIn([vault]);
      // The path the disk would be asked for: `drafts/../notes/a` is in `notes`.
      const [first = "", ...rest] = posix.normalize(path).split("/");
      return first === "" || rest.length === 0 || mayBeOneOf(top, first);
    },
  };
}

/** The spelling two names share when some file system takes them for one. */
const sameName = (name: string): string => name.normalize("NFC").toLowerCase().toUpperCase();

/** Whether `name` can be one of the listed `names`; Windows drops a last dot or space and has short names. */
const mayBeOneOf = (names: ReadonlySet<string> | null, name: string): boolean =>
  names === null || /~|[. ]$/u.test(name) || names.has(sameName(name));

/** The names in `folders`, or `null` when one that is there cannot be listed. */
function namesIn(folders: ReadonlyArray<string>): ReadonlySet<string> | null {
  const names = new Set<string>();
  for (const folder of folders) {
    try {
      for (const name of readdirSync(folder)) names.add(sameName(name));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") return null;
    }
  }
  return names;
}

/** The `.md` extension every Brain artifact id resolves through. */
const MARKDOWN_EXT = ".md";

/**
 * Strip the wikilink brackets a report row may have kept around its
 * reference, leaving the target verbatim.
 *
 * The brackets are SYNTAX, not part of the reference: a retirement's
 * `retired_by`, a dream transition's `link` and an evidence row's
 * `artifact` all carry `[[…]]` straight out of frontmatter or a log
 * body, and `[[Brain/preferences/pref-x.md]]` names exactly the page
 * `Brain/preferences/pref-x.md`. Before this, such a reference matched
 * neither branch below and the row failed OPEN.
 *
 * Deliberately NOT `parseWikilinkRich`: that normaliser collapses folder
 * segments and drops `.md`, which turns a path-shaped link into a bare
 * basename that resolves to no artifact - the same fail-open by a longer
 * route.
 *
 * The alias and anchor DO come off, through the decoration-only half of
 * that normaliser. Leaving them on was a fail-open with a comment on it:
 * `pref-x|alias`, `pref-x#Raw` and
 * `Brain/preferences/pref-x.md|the rule` end in neither `.md` nor an id
 * any directory holds, so they resolved to nothing and their rows passed
 * unconditionally - and these are not hypothetical spellings, they are
 * what `brain_apply_evidence` documents for its own `artifact` argument.
 * Cutting decoration can only ever SHORTEN the target, so a reference
 * that resolved before still resolves and one that did not may now.
 */
function unbracket(ref: string): string {
  const match = ANCHORED_WIKILINK_RE.exec(ref.trim());
  return stripWikilinkDecoration(match === null ? ref : match[1]!);
}

/** The page of a signal, under the name its record gives it. */
const signalPageOf = (id: string, { state, record }: StoreSignal): string =>
  signalRecordRel(id, state, record.body["path"]);

/** The page of a record, and whether the record is withheld from other machines. */
interface RecordPage {
  readonly rel: string;
  readonly private: boolean;
}

/** The signals whose page is not called by their id, by the name of that page. */
const renamedSignals = new WeakMap<StoreEntities, ReadonlyMap<string, RecordPage>>();

/** The pages of {@link renamedSignals}; of two with one name the private one is kept. */
function renamedPages(entities: StoreEntities): ReadonlyMap<string, RecordPage> {
  const known = renamedSignals.get(entities);
  if (known !== undefined) return known;
  const pages = new Map<string, RecordPage>();
  for (const [id, signal] of entities.signals) {
    const rel = signalPageOf(id, signal);
    const name = nameOf(rel);
    if (name !== id && pages.get(name)?.private !== true) {
      pages.set(name, { rel, private: signal.private });
    }
  }
  renamedSignals.set(entities, pages);
  return pages;
}

/**
 * The page the store record called `id` would have: the page of that name, or
 * the one of the record with that id. A signal can have a page of another name,
 * which a synced peer writes, so both can be there: the private one decides.
 */
export function memoryPageRel(entities: StoreEntities | null, id: string): string | null {
  if (entities === null) return null;
  const signal = entities.signals.get(id);
  const own = signal === undefined ? memoryRelOf(entities, id) : signalPageOf(id, signal);
  const named = renamedPages(entities).get(id);
  if (named === undefined) return own;
  const isOwnPrivate = (signal ?? entities.preferences.get(id.replace(/^ret-/u, "pref-")))?.private;
  return own !== null && isOwnPrivate === true && !named.private ? own : named.rel;
}

/**
 * Resolve a bare Brain artifact id to its vault-relative path, or `null`
 * when no artifact of that id is on disk.
 *
 * ## Why the directory list is the whole boundary
 *
 * `visible()` reads an id that resolves to no file as "this row names
 * nothing that could be hidden" and lets the row through. That reading is
 * true only for ids this function would have FOUND had the artifact
 * existed - so every directory omitted here is a directory whose pages
 * are silently unclassifiable, and every binding's fail-closed promise
 * turns into a fail-open one for exactly those pages. The list is
 * therefore every `Brain/` directory holding id-addressable Markdown:
 *
 *   - `preferences` / `retired` carry `owner:` through the preference
 *     writer, and carry `visibility:` wherever an operator wrote one;
 *   - `inbox` / `processed` / `pending` carry whatever an operator or an
 *     importer wrote into a signal's frontmatter;
 *   - `sources` (`src-<slug>.md`) and `entities` are taggable the same
 *     way, and `brain_search_by_source` already filters the first of them
 *     on the search side - so an id-shaped reference to one reaching a
 *     view here and passing was the two halves disagreeing;
 *   - `decisions` (`decision-<slug>.md`) is named by id in the
 *     decision-change receipts (`[[decision-<slug>]]`).
 *
 * `log` is deliberately absent - a log shard is named by date, is shared
 * by construction, and carries no per-page claim to read. `bases` holds
 * `.base` view definitions rather than Markdown pages, and `snapshots`
 * holds dated copies addressed by path rather than by id.
 */
function artifactPath(
  vault: string,
  id: string,
  scope: ArtifactRefScope,
  laneMatch?: LaneRefMatch,
): string | null {
  const dirs = scope.dirs();
  const fromStore = scope.fromStore();
  // Store-only (task 2.10): a preference or a signal is a record of the
  // folds, not a file, and still names the page it would be, so the id
  // keeps naming something the view must judge rather than nothing.
  if (fromStore) {
    const rel = memoryPageRel(scope.entities(), id);
    if (rel !== null) return rel;
  }
  const memoryDirs = fromStore
    ? []
    : [dirs.preferences, dirs.retired, dirs.inbox, dirs.processed, dirs.archived, dirs.pending];
  const folders = [
    ...memoryDirs,
    join(vault, BRAIN_SOURCES_REL),
    dirs.entities,
    join(vault, BRAIN_DECISIONS_REL),
  ];
  for (const dir of scope.mayHold?.(folders, id) === false ? [] : folders) {
    const abs = join(dir, `${id}${MARKDOWN_EXT}`);
    // The visibility predicate speaks vault-relative POSIX paths - the
    // form a path-shaped reference already carries. Handing it the native
    // `Brain\preferences\...` spelling on Windows would match no rule and
    // let a hidden artifact through, the fail-open this view exists to
    // prevent. Slicing the vault's length off `abs` has the same failure
    // for a vault spelled `/v/` or `/v/x/..` (`join` normalizes `abs`, not
    // `vault`), so the path is taken relative to the resolved vault.
    if (existsSync(abs)) return vaultRelative(abs, vault);
  }
  // A machine whose lane pages live in the store holds these as lane
  // entries, not files (design D6 item 1). A lane match the caller already
  // made for this reference is used as it is (design R15).
  if (laneMatch !== undefined) return laneMatch.kind === "entry" ? laneMatch.rel : null;
  const lanes = scope.lanes();
  return lanes === null ? null : laneIdPath(lanes, id);
}

/**
 * The candidate an extensionless vault-page reference denotes: the bare
 * spelling when that file exists, else its `.md` twin when the twin
 * exists - the same first-existing rule the claim ledger's write side
 * applies to an extensionless source, so the read-side gate cannot drift
 * from the spelling the writer used. When neither file exists the
 * reference names nothing here (`null` reads as visible): a convention
 * like `Notes/<slug>-applied` in a log payload is not a page, and
 * judging it as a missing `.md` page would drop every row carrying it.
 * Both candidates are probed only inside the vault, so a
 * traversal-shaped reference never reaches the filesystem outside it.
 */
function pageCandidate(vault: string, bare: string, scope: ArtifactRefScope): string | null {
  // A sentence with a path in it leads nowhere either.
  if (!bare.startsWith(BRAIN_PREFIX) && scope.mayLead?.(bare) === false) return null;
  if (isVaultFile(vault, bare)) return bare;
  // A store-held lane entry is no file: the path as written names it when
  // the store holds one there (a `.json` session file, for one), before
  // any `.md` twin is tried.
  if (bare.startsWith(`${BRAIN_ROOT_REL}/`) && scope.lanes()?.holds(bare) === true) return bare;
  const twin = bare + MARKDOWN_EXT;
  if (isVaultFile(vault, twin)) return twin;
  // A store-held lane entry is no file: its `.md` twin names it when the
  // store holds one there (design D6 item 1).
  if (!bare.startsWith(`${BRAIN_ROOT_REL}/`)) return null;
  return scope.lanes()?.holds(twin) === true ? twin : null;
}

/**
 * Whether a file is at the vault-relative path, so it can name a page. One that
 * cannot be asked about is taken to be there: the visibility rule then refuses
 * what it cannot read.
 */
export function isVaultFile(vault: string, rel: string): boolean {
  const path = join(vault, rel);
  if (!pathIsInside(path, vault)) return false;
  try {
    return statSync(path).isFile();
  } catch (error) {
    return !NO_FILE.has((error as NodeJS.ErrnoException).code);
  }
}

/** The errors that say nothing is at a path, the last two of a name no file can have. */
const NO_FILE: ReadonlySet<string | undefined> = new Set([
  "ENOENT",
  "ENOTDIR",
  "ENAMETOOLONG",
  "EINVAL",
  "ERR_INVALID_ARG_VALUE",
]);

/**
 * The vault-relative path `ref` names, or `null` when it names nothing on
 * disk. A reference that names a path is resolved as one, including its
 * extensionless spelling, whose .md twin is the page an Obsidian writer
 * named (a gate that resolved only the .md form failed OPEN for exactly
 * that spelling). A bare id is a Brain artifact id ({@link artifactPath}).
 * A `.md` path is returned as written, even outside the vault: the caller
 * decides what a path outside the vault means.
 *
 * Two spellings are brought to the vault-relative POSIX form first, since
 * the visibility rules and the callers' join speak only that form:
 *
 *  - on Windows a `\` is a separator (`posixRel`), so
 *    `Brain\preferences\pref-x` is the path it spells rather than a bare
 *    id that resolves to nothing;
 *  - an absolute path is made relative to the vault: one inside the vault
 *    names its page, one outside comes back climbing out of it (or
 *    absolute, on another Windows drive), which every caller refuses.
 *
 * A caller that resolves many references in one operation passes one
 * `scope` for all of them (see {@link ArtifactRefScope}). A caller that
 * already asked {@link laneRefMatch} for `ref` with the same scope passes
 * its answer as `laneMatch`, so a bare id reads no lane index again.
 */
/**
 * The page a bare memory-record id (a preference or a signal) names, or
 * `null` for any other reference: the first step {@link resolveArtifactRef}
 * takes for a bare id, which a view below local reach judges before a
 * shared lane entry of the same id (code review of packages 1 to 5).
 */
export function memoryRecordRel(
  vault: string,
  ref: string,
  scope: ArtifactRefScope = artifactRefScope(vault),
): string | null {
  const spelled = posixRel(unbracket(ref));
  if (spelled.length === 0) return null;
  const bare = canonicalLaneSpelling(isAbsolute(spelled) ? vaultRelative(spelled, vault) : spelled);
  if (bare.length === 0 || bare.endsWith(MARKDOWN_EXT) || bare.includes("/")) return null;
  if (scope.fromStore()) return memoryPageRel(scope.entities(), bare);
  const dirs = scope.dirs();
  for (const dir of [
    dirs.preferences,
    dirs.retired,
    dirs.inbox,
    dirs.processed,
    dirs.archived,
    dirs.pending,
  ]) {
    const abs = join(dir, `${bare}${MARKDOWN_EXT}`);
    if (existsSync(abs)) return vaultRelative(abs, vault);
  }
  return null;
}

export function resolveArtifactRef(
  vault: string,
  ref: string,
  scope: ArtifactRefScope = artifactRefScope(vault),
  laneMatch?: LaneRefMatch,
): string | null {
  const spelled = posixRel(unbracket(ref));
  if (spelled.length === 0) return null;
  const bare = canonicalLaneSpelling(isAbsolute(spelled) ? vaultRelative(spelled, vault) : spelled);
  if (bare.length === 0) return null;
  if (bare.endsWith(MARKDOWN_EXT)) return bare;
  if (bare.includes("/")) return pageCandidate(vault, bare, scope);
  return artifactPath(vault, bare, scope, laneMatch);
}

// ----- What else a text calls a page by ---------------------------------------
//
// Beside the path and the file name a reference resolves to: the id a memory
// page declares while its file has another name, the topic it is about, and
// the name or the alias of a note. The log rule (`log-events-at-reach.ts`)
// asks for the pages here and asks its view about each one found: this gives
// paths and no verdict.
//
// Everything is worked out on first use and kept for the life of the view:
// the folders are listed for the first id, and the heads of the memory pages
// are read for the first id no file has, or the first topic. One request reads
// each head once however long its log is.

/** The head of one memory page. */
export interface MemoryPageHead {
  /** Vault-relative path, `/`-separated. */
  readonly rel: string;
  readonly meta: Readonly<Record<string, unknown>>;
}

/**
 * One page of a rule. A slug can be used again after its rule was retired, so
 * a rule has a page for each retirement (`ret-<slug>`, `ret-<slug>-2`, ...)
 * and the live one, and `pref-<slug>` was the id of each of them in its time.
 */
export interface RuleLife {
  /** The name of the page. */
  readonly name: string;
  /** When the rule was made, in ms; `null` when the page does not say. */
  readonly began: number | null;
  /** When it was retired; `Infinity` for the live one, `null` when the page does not say. */
  readonly ended: number | null;
}

/** The pages a name stands for, by their vault-relative paths. */
export interface NamedPages {
  /** Whether a memory page has the name `id`. */
  readonly hasPage: (id: string) => boolean;
  /** The memory pages that declare `id` as their own. */
  readonly declaring: (id: string) => ReadonlyArray<string>;
  /** The memory pages about `topic`, whatever its spelling. */
  readonly onTopic: (topic: string) => ReadonlyArray<string>;
  /** The memory pages that may declare any id and any topic, since they cannot be read. */
  readonly unread: () => ReadonlyArray<string>;
  /** The pages the rule `slug` has had, one after another ({@link RuleLife}). */
  readonly lives: (slug: string) => ReadonlyArray<RuleLife>;
  /** The notes called `name`. */
  readonly notes: (name: string) => ReadonlyArray<string>;
  /** Whether a file, a memory record or a lane entry is at `path`, vault-relative or absolute. */
  readonly hasPath: (path: string) => boolean;
  /** `path`, vault-relative or absolute, as a vault-relative one. */
  readonly relOf: (path: string) => string;
}

/** Where the names come from: the page files, or the records of the store. */
export interface NamedPagesSource {
  /** The names of the memory pages, without `.md`. */
  readonly names: () => ReadonlySet<string>;
  /** The heads that could be read. */
  readonly heads: () => ReadonlyArray<MemoryPageHead>;
  /** What could not be read: such a page may be about anything. */
  readonly unread: () => ReadonlyArray<string>;
  /** The root the lane entries are read under. */
  readonly root: string;
  /** Whether that root is a vault with notes and files in it. */
  readonly hasNotes: boolean;
}

const PAGE_EXT = ".md";

/** The folders of the memory pages. */
const MEMORY_FOLDERS: ReadonlyArray<string> = Object.freeze([
  BRAIN_PREFERENCES_REL,
  BRAIN_RETIRED_REL,
  BRAIN_INBOX_REL,
  BRAIN_PROCESSED_REL,
  BRAIN_ARCHIVED_SIGNALS_REL,
  BRAIN_PENDING_REL,
]);

/** The page of a second or later retirement (`collisionCandidateName`), its number cut off. */
const LATER_RETIREMENT_RE = /^ret-(.+)-(?:[2-9]|[1-9]\d+)$/u;

const nameOf = (rel: string): string => posix.basename(rel, PAGE_EXT);

const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** `make` called once, when its value is first asked for. */
function once<T>(make: () => T): () => T {
  let held: { readonly value: T } | undefined;
  return () => (held ??= { value: make() }).value;
}

function gather(into: Map<string, string[]>, key: string, rel: string): void {
  if (key === "") return;
  const held = into.get(key);
  if (held === undefined) into.set(key, [rel]);
  else held.push(rel);
}

const NONE: ReadonlyArray<string> = Object.freeze([]);

/** The {@link NamedPages} of one source. */
export function namedPagesOf({
  names,
  heads,
  unread,
  root,
  hasNotes,
}: NamedPagesSource): NamedPages {
  const named = once(names);
  const byId = once(() => {
    const out = new Map<string, string[]>();
    for (const { rel, meta } of heads()) gather(out, textOf(meta["id"]), rel);
    return out;
  });
  const byTopic = once(() => {
    const out = new Map<string, string[]>();
    for (const { rel, meta } of heads()) {
      const topic = textOf(meta["topic"]);
      if (topic !== "") gather(out, topicKey(topic), rel);
    }
    return out;
  });
  const rels = once(() => new Set([...heads().map(({ rel }) => rel), ...unread()]));
  const byName = once(() => new Map(heads().map(({ rel, meta }) => [nameOf(rel), meta] as const)));
  const noteNames = once(() => (hasNotes ? vaultNoteNames(root) : null));
  const aliasesOf = (name: string): ReadonlyArray<unknown> => {
    const aliases = byName().get(name)?.["aliases"];
    return Array.isArray(aliases) ? aliases : [];
  };
  const laterNames = once(() => {
    const out = new Map<string, string[]>();
    for (const name of named()) {
      const base = LATER_RETIREMENT_RE.exec(name)?.[1];
      if (base !== undefined) gather(out, base, name);
    }
    return out;
  });
  /** The retired pages of `slug`. `ret-tea-2` is one of `tea` or of `tea-2`: its aliases say. */
  const retiredNames = (slug: string): string[] => {
    const id = `${PREF_ID_PREFIX}${slug}`;
    const first = `${RETIRED_ID_PREFIX}${slug}`;
    const base = LATER_RETIREMENT_RE.exec(first)?.[1];
    // The first page may be older than the alias.
    const isOwn = (): boolean =>
      base === undefined ||
      aliasesOf(first).includes(id) ||
      !aliasesOf(first).includes(`${PREF_ID_PREFIX}${base}`);
    const later = (laterNames().get(slug) ?? []).filter((name) => aliasesOf(name).includes(id));
    return named().has(first) && isOwn() ? [first, ...later] : later;
  };
  const momentOf = (name: string, field: string): number | null => {
    const at = Date.parse(textOf(byName().get(name)?.[field]));
    return Number.isNaN(at) ? null : at;
  };
  const lives = new Map<string, ReadonlyArray<RuleLife>>();
  /** What is at each path asked for: the rows of a log repeat the texts of others. */
  const paths = new Map<string, boolean>();
  const relOf = (path: string): string =>
    isAbsolute(path) ? vaultRelative(path, root) : posixRel(path);
  const isThere = (path: string): boolean => {
    const rel = relOf(path);
    return (
      (hasNotes && isVaultFile(root, rel)) ||
      // A record keeps its name when it moves, so its folder is asked too.
      (MEMORY_FOLDERS.includes(posix.dirname(rel)) &&
        named().has(nameOf(rel)) &&
        rels().has(rel)) ||
      storeLaneEntryAt(root, rel) !== null
    );
  };
  return Object.freeze({
    hasPage: (id: string) => named().has(id),
    declaring: (id: string) => byId().get(id) ?? NONE,
    onTopic: (topic: string) => {
      const key = topicKey(topic);
      return key === "" ? NONE : (byTopic().get(key) ?? NONE);
    },
    unread: once(unread),
    lives: (slug: string) => {
      let held = lives.get(slug);
      if (held === undefined) {
        const live = `${PREF_ID_PREFIX}${slug}`;
        held = [
          ...retiredNames(slug),
          // A folder that cannot be listed may hold one more page of the rule.
          ...(named().has(nameOf(UNLISTED_PAGE))
            ? [posix.join(BRAIN_RETIRED_REL, UNLISTED_PAGE)]
            : []),
          ...(named().has(live) ? [live] : []),
        ].map((name) => ({
          name,
          // Both are read from the head, and only when a moment is asked for.
          get began() {
            return momentOf(name, "created_at");
          },
          get ended() {
            return name === live ? Infinity : momentOf(name, "retired_at");
          },
        }));
        lives.set(slug, held);
      }
      return held;
    },
    notes: (name: string) => noteNames()?.named(name) ?? NONE,
    hasPath: (path: string) => {
      let held = paths.get(path);
      if (held === undefined) paths.set(path, (held = isThere(path)));
      return held;
    },
    relOf,
  });
}

/**
 * An address: a link to it names no note. A colon alone makes none, for a
 * note's name or alias may hold one.
 */
export const ADDRESS_RE = /^(?:[a-z][a-z0-9+.-]+:\/\/|mailto:)/iu;

const NOTE_EXT_RE = /\.md$/iu;
/** What is left of the `\|` before the label of a link in a table row. */
const ROW_BAR_RE = /\/$/u;

const LINK_LINES_RE = /:L?\d+(?:-L?\d+)?$/u;
const LINK_BLOCK_RE = /\^[^^/]*$/u;
/** What makes an address of a path on this machine; a drive follows a slash of its own. */
const FILE_SCHEME_RE = /^file:(?:\/\/(?:localhost)?)?(?=\/)(?:\/(?=[a-z]:))?/iu;
const LOCAL_ADDRESS_RE = /^(?:file|obsidian):/iu;

/** The file an address of this machine gives beside its action, still escaped; nothing for any other. */
export const openedFile = (address: string): string | undefined =>
  LOCAL_ADDRESS_RE.test(address)
    ? (
        /[?&](?:file|(?:file)?path)=([^&#]*)/iu.exec(address) ??
        /^obsidian:\/\/vault\/[^/]+\/(.*)$/isu.exec(address)
      )?.[1]
    : undefined;

/** `text` without its escapes, or as it stands when they cannot be read. */
function unescapedLink(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** `/`, `./` and `../` before a path: which folder a link counts from is not known. */
const LINK_START_RE = /^(?:\.{0,2}\/)+/u;

/** What a link may mean by `called`: as it stands, without its lines, without its block. */
function calledPaths(called: string): ReadonlyArray<string> {
  const given = called.trim();
  const opened = openedFile(given);
  const file = opened === undefined ? given : unescapedLink(opened).split("#", 1)[0]!;
  const whole = file.replace(FILE_SCHEME_RE, "").replaceAll("\\", "/").replace(ROW_BAR_RE, "");
  const placed = whole.replace(LINK_LINES_RE, "");
  // Without its line, or without its line and its column.
  const spelled = [
    whole,
    placed,
    placed.replace(LINK_LINES_RE, ""),
    whole.replace(LINK_BLOCK_RE, ""),
  ];
  return [...new Set(spelled.map((path) => path.trim().replace(NOTE_EXT_RE, "")))];
}

const nameAt = (path: string): string => path.replace(LINK_START_RE, "");

/** Where the pages of rules are, as far as a link may give the way there. */
const RULE_FOLDER_RE = /^(?:(?:.*\/)?Brain\/)?(?:preferences|retired)\/(?=[^/]+$)/u;

/** The names `called` may have as a memory record: its id, or the place of the page of a rule. */
export const recordNames = (called: string): ReadonlyArray<string> =>
  calledPaths(called).map((path) => nameAt(path).replace(RULE_FOLDER_RE, ""));

/** What asks for the notes at a path or with a name. */
export type NoteLookup = Pick<NamedPages, "hasPage" | "hasPath" | "notes" | "relOf">;

function notesAt(pages: NoteLookup, path: string): ReadonlyArray<string> {
  const name = nameAt(path);
  if (name === "" || ADDRESS_RE.test(name)) return [];
  if (isBrainArtifactId(name) && pages.hasPage(name)) return [];
  const places = [...(isAbsolute(path) ? [path] : []), ...(name.includes("/") ? [name] : [])];
  const at = places.flatMap((place) => [`${place}${PAGE_EXT}`, place]).find(pages.hasPath);
  return at === undefined ? pages.notes(name) : [pages.relOf(at)];
}

/**
 * The files a link may lead to, given what it calls its target: the one at that
 * path, or every note with that name or alias when it gives no folder or none
 * is there. The id of a memory record names the record alone. A name with a dot
 * may be a note too (`Plan.draft`), so only an address is left out unasked.
 */
export const notesCalled = (pages: NoteLookup, called: string): ReadonlyArray<string> =>
  calledPaths(called).flatMap((path) => notesAt(pages, path));

/**
 * The files of {@link notesCalled} that `visible` hides. Many rows give the name
 * of many notes, so what it leads to is judged once.
 */
export function hiddenNotes(
  pages: NoteLookup,
  visible: (rel: string) => boolean,
): (called: string) => ReadonlyArray<string> {
  const known = new Map<string, ReadonlyArray<string>>();
  const hiddenAt = (path: string): ReadonlyArray<string> => {
    let hidden = known.get(path);
    if (hidden === undefined) {
      hidden = notesAt(pages, path).filter((rel) => !visible(rel));
      known.set(path, hidden);
    }
    return hidden;
  };
  return (called) => calledPaths(called).flatMap(hiddenAt);
}

/** A Markdown destination up to the parenthesis that closes it, those of its own in pairs. */
export function destinationOf(rest: string): string {
  let open = 0;
  for (const { 0: mark, index } of rest.matchAll(/[()]/gu)) {
    if (mark === "(") open += 1;
    else if (open === 0) return rest.slice(0, index);
    else open -= 1;
  }
  return rest;
}

/** The title alone, after a name that may hold a quote or a parenthesis too. */
export const LAST_TITLE_RE = /\s(?:"[^"]*"|'[^']*'|\([^()]*\))\s*$/u;

/** What the text after the `](` of a Markdown link may call its target. */
export function markdownTargets(rest: string): ReadonlyArray<string> {
  // An ending may be a title, a query or a part of the name.
  const whole = /^\s*<([^>]*)>/u.exec(rest)?.[1] ?? destinationOf(rest).trim();
  const readings = [/\s["'(].*$/su, LAST_TITLE_RE, /\?.*$/su].map((end) => whole.replace(end, ""));
  return [whole, ...readings].map((target) => {
    const plain = target.split("#", 1)[0]!;
    // The value in an address is read without its escapes where it ends.
    return openedFile(plain) === undefined ? unescapedLink(plain) : plain;
  });
}

/** What `ref` calls its target when all of it is one link; nothing for any other text. */
export function linkTargets(ref: string): ReadonlyArray<string> {
  const link = ref.trim().replace(/^!/u, "");
  const body = ANCHORED_WIKILINK_RE.exec(link)?.[1];
  const target = body === undefined ? [] : [stripWikilinkDecoration(body)];
  if (!link.startsWith("[") || !link.endsWith(")")) return target;
  // The label may hold an image or a link of its own, or stand in brackets: `[[1]](note.md)`.
  return [...target, ...link.split("](").slice(1).flatMap(markdownTargets)];
}

/**
 * The {@link NamedPages} of a vault whose references resolve through `scope`:
 * the page files, or the records of the store on a machine that keeps its
 * memory there.
 */
export function vaultNamedPages(vault: string, scope: ArtifactRefScope): NamedPages {
  const files = once(() => MEMORY_FOLDERS.flatMap((folder) => pageFiles(vault, folder)));
  const records = once(() => storeHeads(scope.entities()));
  const read = once(() =>
    files().map((rel) => ({ rel, meta: fileHead(join(vault, ...rel.split("/"))) })),
  );
  return namedPagesOf({
    root: vault,
    hasNotes: true,
    names: () =>
      new Set(
        (scope.fromStore()
          ? records().map(({ rel }) => rel)
          : files().filter((rel) => !UNLISTED_SIGNALS.has(rel))
        ).map(nameOf),
      ),
    heads: () =>
      scope.fromStore()
        ? records()
        : read().flatMap(({ rel, meta }) => (meta === null ? [] : [{ rel, meta }])),
    unread: () =>
      scope.fromStore()
        ? unreadRecords(scope.entities())
        : read().flatMap(({ rel, meta }) => (meta === null ? [rel] : [])),
  });
}

/**
 * The page files of one folder, by their vault-relative paths. A folder that is
 * there and cannot be listed answers one page that cannot be read either.
 */
function pageFiles(vault: string, folder: string): string[] {
  try {
    return readdirSync(join(vault, ...folder.split("/")))
      .filter((name) => name.endsWith(PAGE_EXT))
      .map((name) => posix.join(folder, name));
  } catch (error) {
    const isThere = (error as NodeJS.ErrnoException).code !== "ENOENT";
    return isThere ? [posix.join(folder, UNLISTED_PAGE)] : [];
  }
}

/** Stands for the pages of a folder that cannot be listed; no page is called this. */
const UNLISTED_PAGE = `*${PAGE_EXT}`;

/** The folders of signals hide no page of a rule when they cannot be listed. */
const UNLISTED_SIGNALS: ReadonlySet<string> = new Set(
  MEMORY_FOLDERS.filter(
    (folder) => folder !== BRAIN_PREFERENCES_REL && folder !== BRAIN_RETIRED_REL,
  ).map((folder) => posix.join(folder, UNLISTED_PAGE)),
);

/** The head of a page file, or `null` when it cannot be read. */
function fileHead(path: string): FrontmatterMap | null {
  try {
    const text = readFileSync(path, "utf8");
    const length = matchFrontmatterBlock(text)?.length ?? 0;
    return length === 0 ? {} : parseFrontmatterText(text.slice(0, length))[0];
  } catch {
    return null;
  }
}

/** The heads the memory records of the store stand for. */
function storeHeads(entities: StoreEntities | null): MemoryPageHead[] {
  if (entities === null) return [];
  const heads: MemoryPageHead[] = [];
  for (const [id, { state }] of entities.preferences) {
    const rel = memoryRelOf(entities, id) ?? memoryRelOf(entities, id.replace(/^pref-/u, "ret-"));
    if (rel !== null) heads.push({ rel, meta: { ...state.fields, id: nameOf(rel) } });
  }
  for (const [id, signal] of entities.signals) {
    heads.push({ rel: signalPageOf(id, signal), meta: { ...signal.frontmatter, id } });
  }
  return heads;
}

/** One page for the records of the store that cannot be read, when a private one may be among them. */
export function unreadRecords(entities: StoreEntities | null): ReadonlyArray<string> {
  if (entities === null) return NONE;
  const isPrivate = (held: string): boolean => held.startsWith("private/");
  return entities.unreadable.length > 0 || entities.pendingBlobs.some(isPrivate)
    ? [posix.join(BRAIN_RETIRED_REL, UNLISTED_PAGE)]
    : NONE;
}
