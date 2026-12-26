/**
 * What one caller may see, over the REFERENCES a report row carries
 * rather than over a ranked search result.
 *
 * Extracted from `./owner-scope-view.ts` when a second rule - the
 * transport-reach visibility boundary - needed the same adapter. The
 * ownership rule and the visibility rule are different questions with
 * different answers, but the plumbing between "a row names `[[pref-x]]`"
 * and "here is the vault-relative path of `pref-x`" is one piece of
 * machinery, and a second copy of it would be a second place for a
 * directory to go missing.
 *
 * Neither this module nor its bindings is a registry: each one delegates
 * the per-PATH decision to the single place that rule meets the
 * filesystem (`isPathOwnerVisible` / `isPathReadableAtReach`, both in
 * `src/core/sources/provenance/reach-read.ts`), so a report-shaped surface and a
 * ranked one cannot drift on what "hidden" means - including the
 * unreadable-file verdict, which an empty frontmatter map cannot express.
 *
 * ## Two conventions every binding inherits
 *
 * FAIL CLOSED, in whichever direction its rule fails closed. A page whose
 * file cannot be read has an unknowable answer, and an unreadable claim
 * is not the absence of one.
 *
 * IDENTICAL TO ABSENT. A withheld row is dropped and nothing counts it: a
 * count would tell the caller that a row it may not see exists, which is
 * the existence leak the search side already avoids. So no surface using
 * one of these views reports how many rows it withheld.
 */

import { resolve } from "node:path";

import { pathIsInside } from "../path-safety.ts";
import type { FrontmatterMap } from "../text/index.ts";
import {
  artifactRefScope,
  type LaneRefMatch,
  laneRefMatch,
  hiddenNotes,
  linkTargets,
  listedOnce,
  memoryRecordRel,
  type NamedPages,
  resolveArtifactRef,
  vaultNamedPages,
  withReferenceFold,
} from "./artifact-ref-resolve.ts";

/**
 * A cached frontmatter read, plus whether the file could be read at all.
 *
 * The two are inseparable because `parseFrontmatter` resolves an
 * unreadable file to EMPTY metadata, which is byte-indistinguishable from
 * a genuinely field-less page. Every fail-open filter is right to ignore
 * the difference; the ownership boundary is not, and would leak an
 * owner-private page the moment its file is deleted, renamed, or made
 * unreadable after the last index run.
 */
export interface CachedFrontmatter {
  readonly meta: FrontmatterMap;
  /** True when the file itself could not be READ, so nothing is known. */
  readonly unreadable: boolean;
}

/** Per-`search()`-call frontmatter read cache, keyed by vault-relative path. */
export type FrontmatterCache = Map<string, CachedFrontmatter>;

/**
 * A reference a report row carries: either a vault-relative path
 * (`Brain/preferences/pref-x.md`, `notes/y.md`), an extensionless
 * vault-page spelling of one (`Brain/notes/private`, the conventional
 * Obsidian wikilink body), or a bare Brain artifact id (`pref-x`,
 * `ret-y`, `sig-2026-05-01-z`), optionally spelled as a wikilink
 * (`[[pref-x]]`, `[[notes/y.md]]`).
 *
 * `null` / `undefined` / empty are accepted and read as "this row names
 * nothing here", which is visible: a row with no subject cannot disclose
 * one.
 */
export type ArtifactRef = string | null | undefined;

/** One rule, bound to one vault, asked over references. */
export interface ArtifactRefView {
  /**
   * True when this view cannot hide anything, so a caller may skip the
   * work of asking it.
   *
   * It exists for the surfaces whose filtered form is not byte-identical
   * to their unfiltered one - a rendered log day is split on its event
   * headings and rejoined - and that must stay verbatim when no rule is
   * live. Read as "is there anything to ask", never as "is the caller
   * entitled": the decision is always {@link ArtifactRefView.visible}.
   */
  readonly filtersNothing: boolean;
  /**
   * True when the caller is below local reach, so records of the store's
   * `private` partition that carry no reference of their own (log events)
   * are withheld from it. Absent means false.
   */
  readonly withholdsPrivate?: boolean;
  /**
   * May the caller see the artifact or page this reference names? While
   * {@link withholdsPrivate} is set the lane verdict comes first: a
   * reference whose match is an entry held in `private` is not visible
   * even when a legacy file of the same stem is on disk, and one whose
   * match is `unknown` is not visible either (fail closed).
   */
  readonly visible: (ref: ArtifactRef) => boolean;
  /**
   * May the caller see a row that names ALL of these? One hidden
   * reference hides the row: a row survives only when every artifact it
   * would disclose is one the caller may already see.
   */
  readonly row: (...refs: ReadonlyArray<ArtifactRef>) => boolean;
  /** Drop the rows whose references are not all visible. */
  readonly keep: <T>(
    rows: ReadonlyArray<T>,
    refsOf: (row: T) => ReadonlyArray<ArtifactRef>,
  ) => ReadonlyArray<T>;
  /**
   * The pages a text can call by another name than a reference resolves
   * by: a declared id, a topic, the name of a note. Absent on a view that
   * hides nothing.
   */
  readonly pages?: NamedPages;
}

/** A view that hides nothing, allocated once. */
export const UNFILTERED_ARTIFACT_REFS: ArtifactRefView = Object.freeze({
  filtersNothing: true,
  visible: () => true,
  row: () => true,
  keep: <T>(rows: ReadonlyArray<T>) => rows,
});

/**
 * Whether every note the link `ref` may lead to is shown. A person links a note
 * by its name, so a link that finds no page as a path or an id still names one,
 * and a name that several notes have names all of them. Asked below local
 * reach alone. A text that is no link is not looked up: a word is no name.
 */
function linkedNotesShown(
  pages: NamedPages,
  visible: (rel: string) => boolean,
): (ref: string) => boolean {
  const hidden = hiddenNotes(pages, visible);
  return (ref) => linkTargets(ref).every((target) => hidden(target).length === 0);
}

/**
 * Bind one per-path rule to one vault, as a reference-shaped view.
 *
 * `pathVisible` is handed the shared per-response frontmatter cache, the
 * same sharing `search()` gives its filter stages, so a response that
 * names the same artifact from several rows parses it once.
 *
 * `unplacedVisible` is the binding's own verdict on a reference that
 * resolves to nothing while the store cannot say whether it names a lane
 * entry (`laneRefMatch` answers `unknown`): a view that restricts reach
 * hides it (fail closed), a view at local reach keeps the verdict of a
 * reference that names nothing (visible), so a local caller's answers do
 * not shrink while a `private` shard is unreadable. Asked first, so a
 * binding that keeps such a reference pays no lane lookup. Absent, the
 * reference is hidden.
 *
 * `withholdsPrivate`: the caller is below local reach, so the lane
 * verdict comes before any disk match ({@link ArtifactRefView.visible}):
 * a reference whose match is a lane entry is judged as that entry's page,
 * in whichever spelling named it (an id ending in `.md`, an extensionless
 * path), and a reference whose resolution throws is withheld, that row
 * only (design R3). The notes a link names are judged too
 * ({@link linkedNotesShown}). Each reference is judged with one lane match and one
 * read of the fold of every partition (design R15).
 */
export function artifactRefView(
  vault: string,
  pathVisible: (rel: string, cache: FrontmatterCache) => boolean,
  unplacedVisible: (ref: string) => boolean = () => false,
  withholdsPrivate = false,
): ArtifactRefView {
  const cache: FrontmatterCache = new Map();
  // Per-response memo over the REFERENCE, beside the one over the path.
  // Rows name the same artifact repeatedly - a log day's events about one
  // preference, a backlink list's sources. A string that resolves to
  // nothing is the common case now that the whole payload is offered
  // rather than four named keys, so the Brain folders are listed once
  // ({@link listedOnce}) instead of asked for each.
  const verdicts = new Map<string, boolean>();
  const scope = listedOnce(vault, artifactRefScope(vault));
  const pages = vaultNamedPages(vault, scope);
  const judge = (ref: string): boolean => {
    // A bare id with no artifact on disk names nothing that could be
    // hidden - see `artifact-ref-resolve.ts` for why that reading is only
    // true while its directory list is complete.
    let match: LaneRefMatch | undefined;
    if (withholdsPrivate) {
      match = laneRefMatch(vault, ref, scope);
      if (match.kind === "unknown" || (match.kind === "entry" && match.private)) return false;
    }
    let rel: string | null;
    try {
      if (withholdsPrivate && !linksShown(ref)) return false;
      // A shared lane entry is judged as its own page, whichever spelling
      // named it (design R3), after the memory record a bare id may also
      // name, which is judged first, as `resolveArtifactRef` does.
      rel =
        match?.kind === "entry"
          ? (memoryRecordRel(vault, ref, scope) ?? match.rel)
          : resolveArtifactRef(vault, ref, scope, match);
    } catch (err) {
      // A lookup that fails withholds its row below local reach, and the
      // other rows are still answered (design R3); at local reach it
      // fails as before.
      if (withholdsPrivate) return false;
      throw err;
    }
    // A reference that resolves outside the vault names no page anyone
    // could be shown, and is hidden before the rule reads anything: log
    // bodies carry strings an earlier caller wrote. One that resolves to
    // nothing is judged by the binding while the store cannot say whether
    // it names a lane entry (`laneRefMatch` answers `unknown`).
    if (rel === null) {
      return unplacedVisible(ref) || (match ?? laneRefMatch(vault, ref, scope)).kind !== "unknown";
    }
    return pathIsInside(resolve(vault, rel), vault) && pathVisible(rel, cache);
  };
  const visible = (ref: ArtifactRef): boolean => {
    if (ref === null || ref === undefined || ref.length === 0) return true;
    const memo = verdicts.get(ref);
    if (memo !== undefined) return memo;
    const verdict = withReferenceFold(() => judge(ref));
    verdicts.set(ref, verdict);
    return verdict;
  };
  const linksShown = linkedNotesShown(pages, visible);
  return Object.freeze({
    filtersNothing: false,
    ...(withholdsPrivate ? { withholdsPrivate: true } : {}),
    visible,
    row: (...refs: ReadonlyArray<ArtifactRef>) => refs.every(visible),
    keep: <T>(rows: ReadonlyArray<T>, refsOf: (r: T) => ReadonlyArray<ArtifactRef>) =>
      rows.filter((r) => refsOf(r).every(visible)),
    pages,
  });
}

/**
 * One view that keeps a reference only when every constituent does.
 *
 * The rules are ANDed rather than folded: they are independent questions
 * with independent answers, and which one dropped a row is not
 * observable, because none of them reports a count.
 */
export function everyArtifactRefView(...views: ReadonlyArray<ArtifactRefView>): ArtifactRefView {
  const live = views.filter((v) => !v.filtersNothing);
  if (live.length === 0) return UNFILTERED_ARTIFACT_REFS;
  const shown = (ref: ArtifactRef): boolean => live.every((v) => v.visible(ref));
  // Which pages a name stands for is the same for every rule over one vault.
  const pages = live.find((v) => v.pages !== undefined)?.pages;
  // Below local reach every rule judges the notes a link names, not only the
  // one that restricts reach.
  const linksShown =
    pages !== undefined && live.some((v) => v.withholdsPrivate === true)
      ? linkedNotesShown(pages, shown)
      : undefined;
  const visible = (ref: ArtifactRef): boolean =>
    shown(ref) && (!ref || linksShown === undefined || linksShown(ref));
  return Object.freeze({
    filtersNothing: false,
    ...(live.some((v) => v.withholdsPrivate === true) ? { withholdsPrivate: true } : {}),
    visible,
    row: (...refs: ReadonlyArray<ArtifactRef>) => refs.every(visible),
    keep: <T>(rows: ReadonlyArray<T>, refsOf: (r: T) => ReadonlyArray<ArtifactRef>) =>
      rows.filter((r) => refsOf(r).every(visible)),
    ...(pages !== undefined ? { pages } : {}),
  });
}

/**
 * The reference view a per-reader render asks: unfiltered when the caller
 * passed no path predicate and is at local reach, the predicate bound to
 * `vault` otherwise. `withholdsPrivate`: the caller is below local reach,
 * so events of the store's `private` partition are withheld from it
 * (`ArtifactRefView.withholdsPrivate`).
 */
export function readerRefView(
  vault: string,
  readable: ((rel: string) => boolean) | undefined,
  withholdsPrivate = false,
): ArtifactRefView {
  if (readable === undefined && !withholdsPrivate) return UNFILTERED_ARTIFACT_REFS;
  // The lane verdict before a disk match is `artifactRefView`'s own: a
  // bare id can name a lane entry held in `private` while a legacy file
  // of the same stem is on disk, and the file must not show the id the
  // write-side judge holds.
  return artifactRefView(
    vault,
    (rel) => readable?.(rel) ?? true,
    () => !withholdsPrivate,
    withholdsPrivate,
  );
}
