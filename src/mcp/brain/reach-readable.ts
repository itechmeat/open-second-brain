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

import { existsSync, lstatSync, readdirSync, realpathSync, statSync, type Stats } from "node:fs";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";

import { isOwnerVisible, pageOwner } from "../../core/paths/index.ts";
import { remoteDenyVisibilityTokens } from "../../core/paths/index.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../core/paths/index.ts";
import { isRemotelyReadable } from "../../core/paths/index.ts";
import {
  isLaneEntryPath,
  laneEntryInPrivate,
  lanePagesInStore,
  type LanePage,
} from "../../core/store/lane-entry-store.ts";
import { laneVaultRoot, readLanePage, readLaneText } from "../../core/store/lane-pages.ts";
import {
  BRAIN_ARCHIVED_SIGNALS_REL,
  BRAIN_INBOX_REL,
  BRAIN_PREFERENCES_REL,
  BRAIN_PROCESSED_REL,
  BRAIN_RETIRED_REL,
} from "../../core/brain/path-constants.ts";
import { BRAIN_ROOT_REL } from "../../core/fs/index.ts";
import type { ArtifactRef, ArtifactRefView } from "../../core/brain/artifact-ref-view.ts";
import {
  type ArtifactRefScope,
  artifactRefScope,
  LAST_TITLE_RE,
  laneRefMatch,
  memoryPageRel,
  openedFile,
  resolveArtifactRef,
  storeLaneEntryAt,
  withReferenceFold,
} from "../../core/brain/artifact-ref-resolve.ts";
import { lanePlaceOf } from "../../core/store/lane-paths.ts";
import { storeOnlyMode } from "../../core/store/store-only.ts";
import { landingPath } from "../../core/fs/index.ts";
import { pathIsInside, posixRel } from "../../core/path-safety.ts";
import { recordRefs } from "../../core/brain/log-events-at-reach.ts";
import {
  RICH_WIKILINK_RE,
  extractId,
  isBrainArtifactId,
  maskCodeRegions,
  stripBrainIdPrefix,
  stripWikilinkDecoration,
} from "../../core/brain/wikilink.ts";
import { MissingOperationError } from "../../core/paths/index.ts";
import { memorySource } from "../../core/store/read/memory-ids.ts";
import { resolveOwnerScopeDelivery } from "../../core/rules/preferences-collect.ts";
import {
  isPathOwnerVisible,
  isPathReadableAtReach,
  linkedPlace,
  quotedNotesReadable,
  rewriteShown,
  storedMemoryPageText,
} from "../../core/sources/provenance/reach-read.ts";
import type { FrontmatterCache } from "../../core/brain/artifact-ref-view.ts";
import { listVaultFilePaths, type NoteNames, vaultNoteNames } from "../../core/vault.ts";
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
   * nothing here. A source past a limit of the judge is not.
   */
  readonly spelledShown: (source: string) => boolean;
  /**
   * What the source is to the reader: a `page` it may read, `none` for one
   * that names no page at all, `gone` for one that has the form of a page or a
   * record and names none that is there, `withheld` for any other. Of several
   * links the one that withholds most decides.
   */
  readonly verdict: (source: string) => Verdict;
}

type Verdict = "page" | "none" | "gone" | "withheld";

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
 * reservation is gone with it, so it may have been reserved. The kind of a
 * source excuses that one case: a session may have the name of a file. It is
 * free text of the writer, so it never excuses a page that is there.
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
    const verdict = sources.verdict(source);
    if (verdict === "gone") return kind !== undefined && PAGELESS_KINDS.has(kind);
    return verdict !== "withheld";
  };
}

/**
 * `view`, asked about what a record says it was taken from: the source of a
 * claim, for one. The field holds a reference and nothing else, in any spelling,
 * so below local reach the judge of recorded sources answers too
 * ({@link recordedSources}). A source that names no page is shown, as `view`
 * shows it: a claim may cite a note nobody has written, and one the hygiene
 * resolver settled cites the resolver. At local reach it is `view` as it is.
 */
export function sourceRefView(ctx: ServerContext, view: ArtifactRefView): ArtifactRefView {
  const reach = sourceReach(ctx);
  if (!reach.belowLocal) return view;
  // With no vault the records are read below the stand-in root.
  const vault = laneVaultRoot(contextVault(ctx));
  const { verdict } = recordedSources(vault, readableAtContextReach(ctx), view, reach);
  const visible = (ref: ArtifactRef): boolean =>
    view.visible(ref) && (!ref || verdict(ref) !== "withheld");
  return Object.freeze({
    ...view,
    filtersNothing: false,
    visible,
    row: (...refs: ReadonlyArray<ArtifactRef>) => refs.every(visible),
    keep: <T>(rows: ReadonlyArray<T>, refsOf: (row: T) => ReadonlyArray<ArtifactRef>) =>
      rows.filter((row) => refsOf(row).every(visible)),
  });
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
 * Below local reach a link that finds a page by a name without a folder is
 * asked about every note of that name. When no name of a link finds a page, it
 * is asked once, as it was written, where its record is now
 * ({@link recordNow}), then which notes have that name ({@link notesByName}; all of them must be shown), then whether a
 * looser reading of it names a note that is withheld ({@link looseNames}),
 * then whether it has the form of a page at all ({@link pageForms}). A source
 * longer than {@link LONGEST_SOURCE} is not looked at, and neither is one with
 * several links once the request has read {@link MOST_LINKS} of them; it is
 * shown only when it is an address of the web or one run of plain text
 * ({@link oneName}) and what is left of it without its padding is shown. Both
 * limits hold for every answer of the judge. A reader of everything has nothing withheld.
 *
 * What the names of one request are judged by (the state of the store, the
 * folders, the places links lead to) is worked out once and shared.
 */
export function recordedSources(
  vault: string,
  readable: ReadablePredicate,
  refs: Pick<ArtifactRefView, "visible">,
  { belowLocal, vaultless }: SourceReach,
): RecordedSources {
  const placesOf = vaultPlaces(vault);
  const scope = artifactRefScope(vault);
  const lookAt = pageLooks(vault, scope);
  const notes = vaultless ? NO_NOTES : notesByName(vault);
  const named = notes.named;
  const files = vaultless ? NO_FILES : otherFiles(vault);
  const padsWithheld = (text: string): boolean => !notes.padded(text).every(shownAt);
  const formOf = pageForms(vault);
  const vaultName = basename(resolve(vault));
  const shownAt = remembered(
    (rel) =>
      (readable(rel) || lookAt(rel).nothing || (lookAt(rel).noFile && refs.visible(rel))) &&
      recordIdsAt(rel).every(refs.visible),
  );
  const judge = (name: string): boolean => {
    const places = placesOf(name);
    // A path outside the vault names no page of it. One that cannot be
    // examined may name any page, so only a reader of everything sees it.
    if (places === null) return true;
    if (places === undefined) return readable(name);
    return places.every(shownAt);
  };
  const nameShown = remembered(judge);
  let links = 0;
  // What is not looked at is not shown, unless there is nothing to look for.
  const lookedAt = remembered((source) => {
    if (source.length > LONGEST_SOURCE) return false;
    const further = linkCount(source) - 1;
    if (further <= 0) return true;
    links += further;
    return links <= MOST_LINKS;
  });
  // The names of one source are judged over one fold of the store.
  const spelledShown = remembered((source) => {
    if (readable === READ_EVERYTHING || lookedAt(source)) {
      return withReferenceFold(() => namesOf(source).every(nameShown));
    }
    const text = trimmed(source, WRAPPING_RE);
    if (WEB_ADDRESS_RE.test(text)) return true;
    if (!oneName(text, formOf) || padsWithheld(text)) return false;
    // What only pads a name to that length leaves it a name, judged as that name is.
    const inner = trimmed(text, AROUND_NAME_RE);
    return inner === "" || inner.length > LONGEST_SOURCE || SHOWN.has(judged(inner));
  });
  const findsPage = remembered((name) => placesOf(name)?.some((rel) => lookAt(rel).page) === true);
  const unfound = (link: SourceLink): Verdict => {
    for (const target of link.targets) {
      const places = placesOf(target) ?? [];
      const record = places.map((rel) => recordNow(vault, rel, scope)).find((rel) => rel !== null);
      if (record !== undefined) return refs.visible(record) ? "page" : "withheld";
      if (target.includes("/")) continue;
      const found = named(link.linked ? target.replace(/\.md$/iu, "") : target);
      if (found.length > 0) return found.every(shownAt) ? "page" : "withheld";
    }
    // `[[#part]]` leads into the page it stands on, unless a note has that very name.
    if (link.linked && link.targets.every((target) => target === "")) {
      return link.forms.flatMap(named).every(shownAt) ? "none" : "withheld";
    }
    // It can only withhold: the note it finds may be another one than was meant.
    const loose = [...link.targets, ...link.forms].flatMap((name) => looseNames(name, vaultName));
    if (!loose.flatMap(named).every(shownAt) || loose.some(padsWithheld)) return "withheld";
    const pageLike = link.forms.some((name) => {
      // With no vault a path is judged as it is written.
      const places = vaultless ? [name] : placesOf(name);
      return places?.some((rel) => formOf(posixForm(rel), link.linked)) === true;
    });
    return pageLike && !link.forms.some(files.has) ? "gone" : "none";
  };
  // A name without a folder stands for every note that has it, also when one of
  // them is where the name is read as a path. Plain text with `.md` is a path.
  // Which folder `./` and `../` of a link count from is not known.
  const namesakesShown = ({ targets, linked }: SourceLink): boolean =>
    targets
      .map((name) => (linked ? name.replace(/^(?:\.{1,2}\/)+/u, "") : name))
      .filter((name) => !name.includes("/") && !RECORD_ID_RE.test(name))
      .filter((name) => linked || !name.endsWith(".md"))
      .every((name) => named(name.replace(/\.md$/iu, "")).every(shownAt));
  const linkVerdict = (link: SourceLink): Verdict => {
    if (!spellings(link.targets).some(findsPage)) return unfound(link);
    return !belowLocal || namesakesShown(link) ? "page" : "withheld";
  };
  const judged = (source: string): Verdict => {
    if (!spelledShown(source)) return "withheld";
    if (!lookedAt(source)) return "none";
    // The whole text may be a file name; as a reference it would end at its first link.
    if (!source.trimStart().startsWith("[[") && findsPage(source)) return "page";
    try {
      const verdicts = new Set(spelledLinks(source).map(linkVerdict));
      return (["withheld", "gone", "page"] as const).find((each) => verdicts.has(each)) ?? "none";
    } catch (error) {
      if (error instanceof MissingOperationError) throw error;
      // A lookup that fails says nothing of a reservation.
      return "withheld";
    }
  };
  const verdicts = new Map<string, Verdict>();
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

/** What stands in a bundle for a link the reader may not follow. */
const LINK_WITHHELD = "(link withheld)";

/** `(…)` with up to two levels of parentheses inside, on one line. */
const DESTINATION = String.raw`(?:[^()\n]|\((?:[^()\n]|\([^()\n]*\))*\))*`;

/**
 * The links and embedded pages of a text: `[[…]]`, `[…](…)` and the line that
 * defines a `[…]:`. A footnote, `[^…]:`, is text of the page itself.
 */
const LINKS_RE = new RegExp(
  [
    String.raw`!?\[\[(?:(?!\]\]|\[\[)[^\n])+\]\]`,
    String.raw`!?\[(?:[^[\]\n]|\[[^[\]\n]*\])*\]\((?:\s*<[^<>\n]*>[^()\n]*|${DESTINATION})\)`,
    String.raw`^ {0,3}\[(?!\^)[^[\]\n]+\]:[ \t]*(?<defined>\S[^\n]*)$`,
  ].join("|"),
  "gmu",
);

/** What a bundle put together for one reader asks about the pages its texts name. */
export interface ShownLinks {
  /** The text without the links to a page the reader may not read. */
  readonly text: (text: string) => string;
  /** May the reader see what this one reference names? */
  readonly ref: (ref: string) => boolean;
}

/** A link in double brackets alone. */
const DOUBLE_BRACKETS_RE = /!?\[\[(?:(?!\]\]|\[\[)[^\n])+\]\]/gu;

/** A day of the log, as the product names it (`logShardWikilink`). */
const LOG_DAY_RE = /^Brain\/log\/\d{4}-\d{2}-\d{2}(?:\.[a-z0-9-]+)?(?:\.md)?$/u;

/**
 * Whether all that a record or a text names here is a day of the log. The day
 * reserves nothing, since each of its events is judged by what it names, and
 * whether it has a page must not show. So the link stays in every spelling, and
 * nothing is asked about the page. An entry that was made from the page of a
 * day is another matter: {@link recordedRefShown} withholds it with that page.
 */
const isLogDay = (ref: string): boolean =>
  ref.length <= LONGEST_SOURCE &&
  spelledLinks(ref).every(({ forms }) => forms.some((form) => LOG_DAY_RE.test(posixForm(form))));

/** The address a label is defined as, without its angles and its title. */
const definedAddress = (defined: string): string =>
  /^<([^>]*)>/u.exec(defined)?.[1] ?? defined.replace(LAST_TITLE_RE, "").trim();

/**
 * A link that names a page the reader may not read gives way to one fixed word,
 * the label included. A link to a page that is gone goes the same way, so the
 * word does not tell a reserved page from an absent one. Everything else stays
 * as it was written: a name in a sentence without a link, a link to a page the
 * reader may read, by any of its names, one into the page itself or to a file
 * that is there, a footnote, and a label before a remark. Brackets in code are
 * code, so there only `[[…]]` that names a page held back gives way.
 */
export function shownLinks(sources: Pick<RecordedSources, "verdict">): ShownLinks {
  const verdict = (ref: string): Verdict => (isLogDay(ref) ? "none" : sources.verdict(ref));
  const shown = (ref: string): boolean => SHOWN.has(verdict(ref));
  const textOf = (text: string): string => {
    const code = maskCodeRegions(text, (region) => IN_CODE.repeat(region.length));
    return text.replace(LINKS_RE, (link, ...rest: unknown[]) => {
      const { defined } = rest.at(-1) as { defined?: string };
      if (code[rest.at(-3) as number] === IN_CODE) {
        return link.replace(DOUBLE_BRACKETS_RE, (inner) =>
          verdict(inner) === "withheld" ? LINK_WITHHELD : inner,
        );
      }
      if (defined === undefined) return shown(link) ? link : LINK_WITHHELD;
      // A remark after a label is text with links of its own.
      if (linkCount(defined) > 0) return link.slice(0, -defined.length) + textOf(defined);
      return shown(definedAddress(defined)) ? link : LINK_WITHHELD;
    });
  };
  return { ref: shown, text: textOf };
}

/** What stands for a character of code while the links beside it are read. */
const IN_CODE = "\0";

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

/** Where the destination of a Markdown link or image starts. */
const MARKDOWN_DESTINATION = "](";

/** A destination up to the parenthesis that closes it, those of its name in pairs. */
const BALANCED_DESTINATION_RE = /^(?:[^()]|\([^()]*\))*/u;

/** The title after a Markdown destination. */
const LINK_TITLE_RE = /\s(?:["'].*|\([^()]*\)\s*)$/su;

/** The place in a page a reference points at: `:12`, `:10-20` or `:L10-L20`. */
const LINE_RANGE_RE = /:L?\d+(?:-L?\d+)?$/u;

/** A name without its line range, or without its line and its column. */
const withoutPlace = (name: string): string =>
  name.replace(LINE_RANGE_RE, "").replace(LINE_RANGE_RE, "");

/**
 * Every name of a page a recorded source may stand for: the source as it is
 * spelled, and all it links to ({@link linksOf}).
 */
function namesOf(ref: string): ReadonlyArray<string> {
  const text = ref.trim();
  const spelled = [
    ref,
    stripWikilinkDecoration(text),
    ...linksOf(text).flatMap(({ targets }) => targets),
  ];
  return spellings(spelled).filter((name) => name === ref || !/^(?:\[\[|\.md$|$)/u.test(name));
}

/**
 * Each name also without its line range or its line and column, with `/` for
 * `\`, and with `.md`, since a bare name is taken for an id, which a note at the
 * root of the vault has none of.
 */
function spellings(spelled: ReadonlyArray<string>): ReadonlyArray<string> {
  const names = new Set(spelled);
  // Once for the column, once for the line.
  for (const name of [...names]) names.add(name.replace(LINE_RANGE_RE, ""));
  for (const name of [...names]) names.add(name.replace(LINE_RANGE_RE, ""));
  for (const name of [...names]) names.add(name.replaceAll("\\", "/"));
  for (const name of [...names].map((held) => held.replace(/[\\/]$/u, ""))) {
    if (!name.endsWith(".md")) names.add(`${name}.md`);
  }
  return [...names];
}

/** One link of a recorded source, or the whole of a source that holds none. */
interface SourceLink {
  /** What it may lead to, without the brackets, the label and the heading. */
  readonly targets: ReadonlyArray<string>;
  /** The readings whose form tells whether it names a page at all. */
  readonly forms: ReadonlyArray<string>;
  /** Whether it is a link or an embedded page. */
  readonly linked: boolean;
}

/**
 * All a text links to; the text itself when it holds no link. Every link
 * counts, so none hides the page another one names.
 */
function linksOf(ref: string): ReadonlyArray<SourceLink> {
  const [, ...destinations] = ref.split(MARKDOWN_DESTINATION);
  const links = [
    ...Array.from(ref.matchAll(RICH_WIKILINK_RE), (link) => link[1]!.trim()).map((inner) => {
      const target = stripWikilinkDecoration(inner);
      // The label and the heading may be part of a file name.
      return { targets: [target], forms: [target, inner], linked: true };
    }),
    ...destinations.map(markdownLink),
  ];
  if (links.length > 0) return links;
  // A link to a name that holds a bracket itself.
  const wrapped = /^!?\[\[(.+)\]\]$/su.exec(ref)?.[1]?.trim();
  if (wrapped !== undefined) {
    const target = stripWikilinkDecoration(wrapped);
    return [{ targets: [target], forms: [target, wrapped], linked: true }];
  }
  const target = stripWikilinkDecoration(ref);
  return [{ targets: [target], forms: [target, ref], linked: false }];
}

/**
 * The readings of the text after `](`: a parenthesis may close the destination
 * or belong to the name or the title, and an ending may be a title or a name.
 * The form is asked of the destination its own parentheses close, since a
 * longer reading takes in the text after the link.
 */
function markdownLink(text: string): SourceLink {
  const angled = /^\s*<([^>]*)>/u.exec(text);
  const ends = [text.indexOf(")"), text.lastIndexOf(")")].filter((end) => end >= 0);
  const readings = (name: string): string[] =>
    [name, name.replace(LINK_TITLE_RE, ""), name.replace(LAST_TITLE_RE, "")].map((reading) => {
      // The heading goes before the escapes: an escaped `#` belongs to the name.
      const heading = reading.indexOf("#");
      return decoded((heading < 0 ? reading : reading.slice(0, heading)).trim());
    });
  const forms = readings(angled?.[1] ?? BALANCED_DESTINATION_RE.exec(text)![0]);
  const others = angled === null ? ends.flatMap((end) => readings(text.slice(0, end))) : [];
  return { targets: [...new Set([...forms, ...others])], forms, linked: true };
}

/** {@link linksOf} of a source as it was written, without the lines it points at. */
function spelledLinks(source: string): ReadonlyArray<SourceLink> {
  const place = (name: string): string =>
    withoutPlace(name)
      .replace(/[\\/]$/u, "")
      .trim();
  return linksOf(source.trim()).map((link) => ({
    ...link,
    targets: link.targets.map(place),
    forms: link.forms.map(place),
  }));
}

function decoded(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

/**
 * The longest source that is read, in characters: the longest path a system
 * takes, which no file of a vault can pass.
 */
const LONGEST_SOURCE = 4096;
/**
 * The most links read for one request beyond the first of each source. A source
 * with one link, as the product writes them, takes none of it.
 */
const MOST_LINKS = 20_000;
/** How many links a text holds at most. */
const linkCount = (source: string): number =>
  source.split("[[").length + source.split(MARKDOWN_DESTINATION).length - 2;
/** What a name is cut from a longer text by: a folder, an escape, a heading, a label, a place, a link. */
const CUTS_NAME_RE = /[/\\%#|^:([]|\.md/iu;
/** An address of the web alone, with no text or link beside it. */
const WEB_ADDRESS_RE = /^https?:\/\/[^\s[\]]+$/iu;

/** The verdicts of a source that is shown. */
const SHOWN: ReadonlySet<Verdict> = new Set(["page", "none"]);

/**
 * Whether a source nobody looks at is one run of plain text, with no part that
 * may name a page by itself.
 */
const oneName = (text: string, formOf: (path: string, linked: boolean) => boolean): boolean =>
  !CUTS_NAME_RE.test(text) && !formOf(text, false);

/** `text` without the characters `of` at its ends; one step for each of them. */
function trimmed(text: string, of: RegExp): string {
  let [start, end] = [0, text.length];
  while (start < end) {
    const first = String.fromCodePoint(text.codePointAt(start)!);
    if (!of.test(first)) break;
    start += first.length;
  }
  while (end > start) {
    // A character beyond the first plane takes two units.
    const pair = end - 2 >= start && text.codePointAt(end - 2)! > 0xffff;
    if (!of.test(text.slice(pair ? end - 2 : end - 1, end))) break;
    end -= pair ? 2 : 1;
  }
  return text.slice(start, end);
}

/** The addresses that open a file of this machine or a note of a vault. */
const LOCAL_ADDRESS_RE = /^(?:file|obsidian):\/*/iu;
/** The quotes, the brackets and the spaces around an address. */
const WRAPPING_RE = /[\p{Quotation_Mark}\x60<>\s]/u;
/** The characters nobody sees, some of which count as letters. */
const UNSEEN_RE = /\p{Default_Ignorable_Code_Point}+/gu;
/** What may stand around a name: all that is no letter and no digit, or that nobody sees. */
const AROUND_NAME_RE = /[^\p{L}\p{N}]|\p{Default_Ignorable_Code_Point}/u;
/** What follows the name of a note file: a place, a remark or the closing quote. */
const AFTER_NOTE_FILE_RE = /\.md(?![\p{L}\p{N}]).*$/isu;
/** A place after a name without an extension: `: 10`, `(lines 3-5)`. */
const REMARK_RE = /[:(][^/:()]*\)?$/u;
/** A number alone beside a word counts something: `call (2)`. */
const COUNTED_WORD_RE = /^[^/]*\(\s*\d+\s*\)$/u;
/** Escaped characters, read run by run: one that cannot be read leaves the others. */
const ESCAPES_RE = /(?:%[0-9a-f]{2})+/giu;

/**
 * The notes a name may stand for when it is read as a person would: out of
 * what stands around it and its escapes, whole and without the place or the
 * heading after it, and as a path from the folder of the vault wherever that
 * folder is said to lie. One reading for every source; an address of the web
 * names no note, and a word before a colon is a label when a path follows it.
 */
function looseNames(name: string, vaultName: string): ReadonlyArray<string> {
  let text = trimmed(name.replace(UNSEEN_RE, ""), WRAPPING_RE);
  if (LOCAL_ADDRESS_RE.test(text)) {
    text = openedFile(text) ?? text.replace(LOCAL_ADDRESS_RE, "/");
  } else if (ADDRESS_RE.test(text)) {
    const labelled = text.replace(ADDRESS_RE, "");
    if (labelled.startsWith("//") || !/[\\/]/u.test(labelled)) return [];
    text = labelled;
  }
  const whole = posixForm(text.replace(ESCAPES_RE, decoded));
  const file = whole.replace(AFTER_NOTE_FILE_RE, "");
  const remark = COUNTED_WORD_RE.test(file) ? undefined : REMARK_RE.exec(file)?.[0];
  const placed = remark !== undefined && /\d/u.test(remark) ? file.slice(0, -remark.length) : file;
  const found = new Set<string>();
  for (const reading of [whole, file, placed, placed.replace(/[#|^].*$/su, "")]) {
    // A note may be called what is trimmed here: `plan (v2)`.
    for (const around of [/[/\s]/u, AROUND_NAME_RE]) {
      const path = posix.normalize(trimmed(reading, around)).replace(/\.md$/iu, "");
      const folders = path.split("/");
      let at = 0;
      if (path !== ".") found.add(path);
      for (const folder of folders) {
        at += folder.length + 1;
        if (at < path.length && folder.toLowerCase() === vaultName.toLowerCase()) {
          found.add(path.slice(at));
        }
      }
    }
  }
  return [...found];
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
  const belowFile = remembered((folder) => isFileOrBelow(folder, root));
  const at = (rel: string): "file" | "folder" | "gone" | "below a file" => {
    const path = resolve(root, rel);
    const entry = entryAt(path);
    if (entry !== undefined) return entry.isDirectory() ? "folder" : "file";
    if (belowFile(dirname(path))) return "below a file";
    const held =
      !pathIsInside(path, root) ||
      memoryPageRel(scope.entities(), posix.basename(posixRel(rel), ".md")) === posixRel(rel);
    return held ? "file" : "gone";
  };
  const look = (rel: string): PageLook => {
    let noFile = false;
    try {
      const here = at(rel);
      // Nothing can be there, and the file above it may be reserved.
      if (here === "below a file") return { nothing: false, noFile, page: false };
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
/**
 * The id of a rule or a signal, or of a decision, a source or an entity. The
 * prefixes of the latter begin ordinary names too (`src-main`), so they need
 * two words after them, as the id of a source or an entity has.
 */
const RECORD_ID_RE = /^(?:(?:pref|ret|sig)-[^\s/.]+|(?:decision|src|ent)-[^\s/.-]+-[^\s/.]+)$/u;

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
 * changes `pref-` to `ret-`. The case it is written in does not matter. `null`
 * when none is found, and for a path outside those folders, which only shares
 * a file name with the record.
 */
function recordNow(vault: string, target: string, scope: ArtifactRefScope): string | null {
  const path = posixForm(target);
  const slash = path.lastIndexOf("/");
  const folder = path.slice(0, Math.max(slash, 0)).toLowerCase();
  if (slash >= 0 && !MOVING_FOLDERS.some((each) => each.toLowerCase() === folder)) return null;
  const written = path.slice(slash + 1).replace(/\.md$/iu, "");
  for (const id of new Set([written, written.toLowerCase()])) {
    if (!isBrainArtifactId(id)) continue;
    const slug = stripBrainIdPrefix(id);
    const ids = slug === id ? [id] : [id, `ret-${slug}`, `pref-${slug}`];
    for (const candidate of ids) {
      const rel = resolveArtifactRef(vault, candidate, scope);
      if (rel !== null) return rel;
    }
  }
  return null;
}

/** The notes of a vault, asked for by what a source calls them. */
interface SourceNoteNames extends Pick<NoteNames, "named"> {
  /** Those `text` calls by name, or by the end of their path, whatever stands around it. */
  readonly padded: (text: string) => ReadonlyArray<string>;
}

/** The files of a vault that are no notes, such as a picture, by name or by the end of their path. */
interface OtherFiles {
  readonly has: (name: string) => boolean;
}

const NO_FILES: OtherFiles = { has: () => false };

/** Walked once when a name with the ending of such a file is first asked for. */
function otherFiles(vault: string): OtherFiles {
  let held: ReadonlyArray<string> | undefined;
  return {
    has: (name) => {
      if (!OTHER_FILE_RE.test(name) || NOTE_FILE_RE.test(name)) return false;
      held ??= listVaultFilePaths(vault).map((rel) => `/${rel.normalize("NFC").toLowerCase()}`);
      const asked = `/${posixForm(name).normalize("NFC").toLowerCase()}`;
      return held.some((path) => path.endsWith(asked));
    },
  };
}

const NO_NOTES: SourceNoteNames = { named: () => [], padded: () => [] };

/** A name as {@link wears} compares it: without the case and what nobody sees. */
const plainName = (name: string): string =>
  name.replace(UNSEEN_RE, "").normalize("NFC").toLowerCase();

/**
 * Whether `text` is `name` with nothing but padding around it: the same from
 * the first letter or digit to the last, and the marks of the name are there.
 * So `C` is not `C++`, and a line of marks is the name of a note only when
 * that name is among them. Both are {@link plainName}s.
 */
const wears = (text: string, name: string): boolean =>
  name !== "" &&
  text.includes(name) &&
  trimmed(text, AROUND_NAME_RE) === trimmed(name, AROUND_NAME_RE);

/** The most that is read of what stands on one side of a name: longer than any file name. */
const LONGEST_SIDE = 512;
const NAMED_RE = /[\p{L}\p{N}]/u;

/**
 * One part of a padded path as {@link wears} reads it: from its first letter
 * or digit to its last with what stands next to them. Marks that do not melt
 * into the last letter are padding too, so that one is read without them as
 * well. Only a bounded piece is normalised: a long run of combining marks
 * takes quadratic time.
 */
function readingsOf(part: string): ReadonlyArray<string> {
  const core = trimmed(part, AROUND_NAME_RE);
  const start = part.indexOf(core);
  const before = part.slice(Math.max(0, start - LONGEST_SIDE), start);
  const after = part.slice(start + core.length);
  const marks = /^\p{M}*/u.exec(after)![0];
  const readings = [plainName(before + core + after.slice(0, LONGEST_SIDE))];
  if (core !== "" && /\p{M}$/u.test(plainName(core + marks.slice(0, LONGEST_SIDE)))) {
    const rest = after.slice(marks.length, marks.length + LONGEST_SIDE);
    readings.push(plainName(before) + plainName(core) + plainName(rest));
  }
  return readings;
}

/** The notes of a vault by name and alias ({@link vaultNoteNames}), and through padding. */
function notesByName(vault: string): SourceNoteNames {
  const { paths, named } = vaultNoteNames(vault);
  /** The notes by their name from its first letter or digit to its last. */
  let byCore: Map<string, string[]> | undefined;
  const cores = (): Map<string, string[]> => {
    if (byCore !== undefined) return byCore;
    byCore = new Map();
    for (const rel of paths()) {
      const stem = posix.basename(rel).replace(/\.md$/iu, "");
      const core = trimmed(plainName(stem), AROUND_NAME_RE);
      const alike = byCore.get(core);
      if (alike === undefined) byCore.set(core, [rel]);
      else alike.push(rel);
    }
    return byCore;
  };
  const padded = (text: string): ReadonlyArray<string> => {
    const seen = text.replace(UNSEEN_RE, "");
    if (trimmed(seen, AROUND_NAME_RE).length > LONGEST_SOURCE) return [];
    const all = seen.split("/");
    const isNamed = (part: string): boolean => NAMED_RE.test(part);
    const last = all.findLastIndex(isNamed);
    // The path without the parts around it that hold no letter and no digit.
    const path = all
      .slice(Math.max(0, all.findIndex(isNamed)), last + 1)
      .filter((part) => part !== "")
      .toReversed()
      .map(readingsOf);
    const wearing = (core: string, asked: ReadonlyArray<ReadonlyArray<string>>) =>
      (cores().get(core) ?? []).filter((rel) => {
        const parts = plainName(rel.replace(/\.md$/iu, "")).split("/").toReversed();
        return asked.every((readings, at) => {
          const part = parts[at];
          return part !== undefined && readings.some((reading) => wears(reading, part));
        });
      });
    // The marks after the path are padding of it, or hold a name of marks alone.
    const rest = all.slice(last + 1).join("/");
    const marks = rest.length > LONGEST_SOURCE ? rest.toLowerCase() : plainName(rest);
    const asked = new Set(path[0]?.map((reading) => trimmed(reading, AROUND_NAME_RE)));
    return [...asked]
      .flatMap((core) => wearing(core, path))
      .concat(wearing("", [[marks], ...path]));
  };
  return { named, padded };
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

/**
 * Whether `folder` in `root`, or the nearest entry above it, is a file. Asked by
 * a look, since not every system tells a path below a file from one that is
 * absent.
 */
function isFileOrBelow(folder: string, root: string): boolean {
  for (let above = folder; above !== root && above !== dirname(above); above = dirname(above)) {
    if (!pathIsInside(above, root)) return false;
    // A link counts as what it leads to.
    if (entryAt(above) !== undefined) {
      return statSync(above, { throwIfNoEntry: false })?.isFile() === true;
    }
  }
  return false;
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
 * there go by the path. It is judged as it is spelled too, and as each such
 * folder when several links lead there. A wikilink stays as it is.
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
    }
    try {
      real ??= { root: canonical(root), brain: brainFolders(root, canonical) };
      const landed = canonical(path);
      const folders = real.brain.filter(({ at }) => pathIsInside(landed, at));
      if (folders.length > 0) {
        const places = folders.map(({ at, rel }) => posix.join(rel, relativeTo(at, landed)));
        return spelled === null ? places : [...new Set([spelled, ...places])];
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
 * skips work for an absent filter can be handed no filter at all. A caller
 * that asks about the notes a tension quotes itself says so (`asksQuotes`).
 */
export function readableAtContextReachOrUndefined(
  ctx: ServerContext,
  asksQuotes = false,
): ReadablePredicate | undefined {
  const reach = contextReach(ctx);
  const vault = contextVault(ctx);
  // A server with no vault is store-only: its record-lane pages are store
  // records, measured by the same frontmatter rules below; local reach
  // with the gate off withholds nothing.
  if (vault === null) return vaultlessReadable(ctx, reach, asksQuotes);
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
    isPathReadableAtReach(ctx.vault, rel, reach, cache, [], asksQuotes) &&
    (scope === null || isPathOwnerVisible(ctx.vault, rel, scope, cache));
  const configPath = ctx.configPath ?? undefined;
  if (!lanePagesInStore(vault, configPath)) return inVault;
  // A store-only machine: a record-lane page under `Brain/` is a store
  // record, measured from its fields; any other path (a memory page, a
  // vault note, a `Brain/` file no lane keeps) is judged by the vault
  // rules. Containment is answered first, so a traversing path reads
  // nothing.
  const lanes = storeLaneReadable(
    reach,
    scope,
    vault,
    configPath,
    (meta) =>
      (reach === TRANSPORT_REACH.local || rewriteShown(vault, meta)) &&
      (asksQuotes || quotedNotesReadable(vault, meta, reach, cache)),
  );
  const judged: ReadablePredicate = (rel) => {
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
  if (reach === TRANSPORT_REACH.local) return judged;
  // The store is asked for the entry at the place a link leads to as well:
  // the file there may be a frozen predecessor of a private one.
  return (rel) => {
    if (!judged(rel)) return false;
    const place = linkedPlace(root, rel);
    return place === null || (typeof place === "string" && judged(place));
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

/**
 * The text of a page below `Brain/` as the brain store holds it: `null` where
 * this machine switched and the store holds no such page, because the tree it
 * left behind is an archive, and `undefined` where a file answers.
 */
export function storedPageText(ctx: ServerContext): (rel: string) => string | null | undefined {
  const cache: FrontmatterCache = new Map();
  const configPath = ctx.configPath ?? undefined;
  const root = resolve(ctx.vault);
  return (asked) => {
    const place = linkedPlace(root, asked);
    const rel = typeof place === "string" ? place : asked;
    const path = resolve(root, rel);
    if (!underBrain(root, path)) return undefined;
    const mode = storeOnlyMode({ vault: ctx.vault, ...(configPath ? { configPath } : {}) });
    if (!mode.storeOnly) return undefined;
    const held =
      storedMemoryPageText(cache, ctx.vault, rel) ??
      // No store entry has a name such as one in a folder with a space.
      (isLaneEntryPath(ctx.vault, path) ? readLaneText(ctx.vault, path) : null);
    return held ?? (mode.reason === "device-switched" ? null : undefined);
  };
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
  asksQuotes: boolean,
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
  const cache: FrontmatterCache = new Map();
  const lanes = storeLaneReadable(
    reach,
    scope,
    root,
    configPath,
    (meta) =>
      (reach === TRANSPORT_REACH.local || rewriteShown(null, meta)) &&
      (asksQuotes || quotedNotesReadable(null, meta, reach, cache)),
  );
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
 * the partition the store holds the entry in and, for a tension, the notes
 * it quotes, for a staged rewrite the skill it replaces (`quotedReadable`). An entry the store holds in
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
  quotedReadable: (meta: LanePage["frontmatter"]) => boolean,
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
      quotedReadable(page.frontmatter) &&
      (scope === null || isOwnerVisible(pageOwner(page.frontmatter), scope))
    );
  };
}
