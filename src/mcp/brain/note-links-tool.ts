/**
 * What `brain_note_links` answers: the notes linked to a note, or the
 * shortest chain of links between two. Loaded by the first call.
 *
 * What the caller may not read is not there: the graph asks about every note,
 * link and alias an answer depends on, and an unreadable note is refused in
 * the words for a name no note has.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

import type {
  LinkGraphNoteLinksGroup,
  NoteGraphJudges,
} from "../../core/brain/link-graph/index.ts";
import { defaultConfigPath } from "../../core/config.ts";
import { canonicalNotePath } from "../../core/path-safety.ts";
import { TRANSPORT_REACH } from "../../core/paths/index.ts";
import { processDirsEnv, restrictToOwner } from "../../core/runtime/index.ts";
import { openSearch, type SearchOpenLinksGroup } from "../../core/search/index.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import { type FrontmatterCache, pageTextAt } from "../../core/sources/provenance/reach-read.ts";
import { MCPError } from "../protocol.ts";
import { searchConfigOperations } from "../rule-claims-operations.ts";
import { contextReach, type ServerContext } from "../tool-contract.ts";
import { readableAtContextReachOrUndefined } from "./reach-readable.ts";

const TOOL = "brain_note_links";

type OpenNamesOf = SearchOpenLinksGroup["openNamesOf"];
type NoteGraph = ReturnType<LinkGraphNoteLinksGroup["openNoteGraph"]>;

/**
 * Whether the file of the note at `path` is still in the vault. The index
 * holds every name composed; a name from a Mac may stand decomposed on a file
 * system that keeps the two apart, and a folder in both forms side by side.
 */
function isInVault(vault: string, path: string): boolean {
  if (existsSync(join(vault, path))) return true;
  let places = [vault];
  for (const name of path.split("/")) {
    const forms = [...new Set([name, name.normalize("NFD")])];
    places = places
      .flatMap((at) => forms.map((form) => join(at, form)))
      .filter((place) => existsSync(place));
  }
  return places.length > 0;
}

/**
 * What is there for this caller: a note it may read whose file is still in the
 * vault, and below local reach a link or an alias only while its page shows it
 * outside its private regions.
 */
function judgesFor(ctx: ServerContext, openNamesOf: OpenNamesOf): NoteGraphJudges {
  const { vault } = ctx;
  const readable = readableAtContextReachOrUndefined(ctx);
  const note = (path: string): boolean =>
    (readable === undefined || readable(path)) && isInVault(vault, path);
  if (contextReach(ctx) === TRANSPORT_REACH.local) {
    return { note, link: () => true, alias: () => true };
  }
  const pages = new Map<string, ReturnType<OpenNamesOf> | null>();
  // One for all pages: the memory pages of the store are built once for each.
  const cache: FrontmatterCache = new Map();
  const shownBy = (path: string): ReturnType<OpenNamesOf> | null => {
    let names = pages.get(path);
    if (names === undefined) {
      const text = pageTextAt(vault, path, cache);
      names = text === null ? null : openNamesOf(text);
      pages.set(path, names);
    }
    return names;
  };
  return {
    note,
    link: (source, { target, wikilink }) =>
      shownBy(source)?.[wikilink ? "wikilinks" : "markdownLinks"].has(target) ?? false,
    alias: (path, alias) => shownBy(path)?.aliases.has(alias) ?? false,
  };
}

/** The path of the note the caller calls `name`. */
function noteCalled(graph: NoteGraph, name: string): string {
  const found = graph.findNote(canonicalNotePath(name));
  if ("path" in found) return found.path;
  throw new MCPError(
    INVALID_PARAMS,
    found.refusal === "ambiguous"
      ? `${TOOL}: '${name}' names more than one note; send the path of the one you mean`
      : `${TOOL}: no note '${name}' in the search index; a note written after the last index run is not in it yet`,
  );
}

/** What the caller asks: the links of a note, `limit` rows at most, or its chain to another. */
export interface NoteLinksQuestion {
  readonly path: string;
  readonly to: string | undefined;
  readonly limit: number;
}

/** The notes linked to a note, or the shortest chain between two. Throws `SearchError` without an index. */
export async function noteLinks(
  ctx: ServerContext,
  { path: from, to, limit }: NoteLinksQuestion,
): Promise<Record<string, unknown>> {
  const { resolveSearchConfig, Store, openNamesOf } = await openSearch().groups(
    "config",
    "store",
    "openLinks",
  );
  const { openNoteGraph, NOTE_CHAIN_MAX_HOPS } = await (
    await import("../../core/brain/link-graph/index.ts")
  )
    .openLinkGraph()
    .noteLinks();
  const configPath = ctx.configPath ?? defaultConfigPath();
  const config = resolveSearchConfig({
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    vault: ctx.vault,
    configPath,
    searchOperations: await searchConfigOperations(configPath),
  });
  const store = await Store.open(config, { mode: "read" });
  try {
    const graph = openNoteGraph(store, judgesFor(ctx, openNamesOf));
    const path = noteCalled(graph, from);
    if (to === undefined) {
      const links = graph.linkedNotes(path);
      return { path, links: links.slice(0, limit), total: links.length };
    }
    const ends = { path, to: noteCalled(graph, to) };
    const chain = graph.shortestChain(ends.path, ends.to);
    if (chain === null) return { ...ends, connected: false, max_hops: NOTE_CHAIN_MAX_HOPS };
    return {
      ...ends,
      connected: true,
      hops: chain.length - 1,
      chain: chain.map((step, index) => (index === 0 ? { path: step.path } : step)),
    };
  } finally {
    await store.close();
  }
}
