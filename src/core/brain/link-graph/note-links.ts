/**
 * The links between notes as one caller may see them: the notes linked to a
 * note in both directions, and the shortest chain between two notes.
 *
 * The graph is built from what was written, not from what the index resolved:
 * a name means one of the notes that are there for the caller, so no other
 * note takes a link or makes a name ambiguous. The rules are those of the
 * index (`core/search/store/links.ts` and `aliases.ts`;
 * `tests/contract/link-graph-note-links.test.ts` holds the two equal when
 * everything is open).
 *
 * What is there is asked of the caller's judges, only for the notes and links
 * an answer depends on, and once each. The answer says nothing of what was
 * found closed.
 */

import type { LinkGraphStore, LinkGraphWrittenLink } from "./graph-store.ts";

/** The longest chain that is looked for, in steps. */
export const NOTE_CHAIN_MAX_HOPS = 6;

const NOTE_EXTENSION = ".md";

/** A link seen from the note a row or a step starts at. */
export type LinkDirection = "outgoing" | "incoming";

/** A note and how it is linked; the first note of a chain has no direction. */
export interface LinkedNote {
  readonly path: string;
  readonly directions: ReadonlyArray<LinkDirection>;
}

/** The reads of the open index the graph is built from. */
export type NoteGraphStore = Pick<
  LinkGraphStore,
  "listDocuments" | "writtenLinks" | "documentAliases"
>;

/** A name as a note wrote it, and whether it stands in double brackets. */
export type WrittenName = Pick<LinkGraphWrittenLink, "target" | "wikilink">;

/** What is there for the caller. */
export interface NoteGraphJudges {
  /** Whether the note exists and the caller may read it. */
  readonly note: (path: string) => boolean;
  /** Whether the caller may see that the note at `source` wrote this link. */
  readonly link: (source: string, name: WrittenName) => boolean;
  /** Whether the caller may see that the note declares this alias, given in lower case. */
  readonly alias: (path: string, alias: string) => boolean;
}

/** The note a name means, or why it means none. */
export type FoundNote = { readonly path: string } | { readonly refusal: "unknown" | "ambiguous" };

export interface NoteGraph {
  /** The note called `name`: its path, with or without the ending, or a file name one note has. */
  findNote(name: string): FoundNote;
  /** Every note linked to the note at `path`, in the order of the paths. */
  linkedNotes(path: string): ReadonlyArray<LinkedNote>;
  /**
   * The shortest chain from `from` to `to`, a link followed either way, or
   * null when none of at most {@link NOTE_CHAIN_MAX_HOPS} steps exists. Of
   * several the one whose paths come first in order.
   */
  shortestChain(from: string, to: string): ReadonlyArray<LinkedNote> | null;
}

/** A written name with the notes that wrote it and the notes it can mean. */
interface Name extends WrittenName {
  readonly sources: number[];
  /** Every note the name can mean while nothing is known of what is there. */
  readonly possible: ReadonlySet<number>;
  /** The note it means for the caller, null for none; absent until it was asked. */
  meaning?: number | null;
  readonly closedSources: Set<number>;
  readonly openSources: Set<number>;
}

/** Paths in the order of their code units, the same on every machine. */
function byPath(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Paths in the order of the index, which compares the bytes of UTF-8. It
 * differs from {@link byPath} for a character of two code units.
 */
function byPathInIndex(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function baseName(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name.endsWith(NOTE_EXTENSION) ? name.slice(0, -NOTE_EXTENSION.length) : name;
}

function grouped<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}

/** Build the graph of the open index `store` for the caller `judges` speak for. */
export function openNoteGraph(store: NoteGraphStore, judges: NoteGraphJudges): NoteGraph {
  const pathOf = new Map<number, string>();
  const idOf = new Map<string, number>();
  const byBase = new Map<string, number[]>();
  for (const [path, { id }] of [...store.listDocuments()].toSorted(([a], [b]) => byPath(a, b))) {
    pathOf.set(id, path);
    idOf.set(path, id);
    grouped(byBase, baseName(path), id);
  }

  const order = (a: number, b: number): number => byPath(pathOf.get(a)!, pathOf.get(b)!);

  const aliasesOf = new Map<number, string[]>();
  const ownersOf = new Map<string, number[]>();
  for (const { document, alias } of store.documentAliases()) {
    if (!pathOf.has(document)) continue;
    grouped(aliasesOf, document, alias);
    grouped(ownersOf, alias, document);
  }
  // Of several owners the index takes the first in its own order.
  for (const owners of ownersOf.values()) {
    owners.sort((a, b) => byPathInIndex(pathOf.get(a)!, pathOf.get(b)!));
  }

  // An alias is a word in double brackets, never a path.
  const aliasNamed = ({ target, wikilink }: WrittenName): string | null =>
    wikilink && !target.includes("/") ? target.trim().normalize("NFC").toLowerCase() : null;
  const ownersNamed = (name: WrittenName): ReadonlyArray<number> => {
    const alias = aliasNamed(name);
    return alias === null ? [] : (ownersOf.get(alias) ?? []);
  };

  const nameKey = (target: string, wikilink: boolean): string => `${wikilink ? "[" : "("}${target}`;
  const names = new Map<string, Name>();
  const writtenBy = new Map<number, Name[]>();
  const namesByAlias = new Map<string, Name[]>();
  for (const { source, target, wikilink } of store.writtenLinks()) {
    if (!pathOf.has(source)) continue;
    const key = nameKey(target, wikilink);
    let name = names.get(key);
    if (name === undefined) {
      const byWholePath = [idOf.get(target), idOf.get(target + NOTE_EXTENSION)];
      name = {
        target,
        wikilink,
        sources: [],
        possible: new Set([
          ...byWholePath.filter((id) => id !== undefined),
          ...(byBase.get(target) ?? []),
          ...ownersNamed({ target, wikilink }),
        ]),
        closedSources: new Set(),
        openSources: new Set(),
      };
      names.set(key, name);
      const alias = aliasNamed(name);
      if (alias !== null) grouped(namesByAlias, alias, name);
    }
    name.sources.push(source);
    grouped(writtenBy, source, name);
  }

  /** The written names that can mean `note`. */
  function namesFor(note: number): ReadonlySet<Name> {
    const path = pathOf.get(note)!;
    const texts = [path, baseName(path)];
    if (path.endsWith(NOTE_EXTENSION)) texts.push(path.slice(0, -NOTE_EXTENSION.length));
    const found = new Set<Name>();
    for (const text of texts) {
      for (const wikilink of [true, false]) {
        const name = names.get(nameKey(text, wikilink));
        if (name?.possible.has(note)) found.add(name);
      }
    }
    for (const alias of aliasesOf.get(note) ?? []) {
      for (const name of namesByAlias.get(alias) ?? []) found.add(name);
    }
    return found;
  }

  const noteJudged = new Map<number, boolean>();
  function isThere(note: number): boolean {
    let there = noteJudged.get(note);
    if (there === undefined) {
      there = judges.note(pathOf.get(note)!);
      noteJudged.set(note, there);
    }
    return there;
  }

  /** Whether the caller may see that `source`, a note that is there, wrote `name`. */
  function wrote(source: number, name: Name): boolean {
    if (name.openSources.has(source)) return true;
    if (name.closedSources.has(source)) return false;
    const open = judges.link(pathOf.get(source)!, name);
    (open ? name.openSources : name.closedSources).add(source);
    return open;
  }

  function meaningOf(name: Name): number | null {
    if (name.meaning === undefined) name.meaning = resolved(name);
    return name.meaning;
  }

  function resolved(name: Name): number | null {
    const { target } = name;
    const exact = idOf.get(target);
    if (exact !== undefined && isThere(exact)) return exact;
    const sameBase = byBase.get(target) ?? [];
    const alias = aliasNamed(name);
    if (alias !== null && !sameBase.some(isThere)) {
      const owner = ownersNamed(name).find(
        (id) => isThere(id) && judges.alias(pathOf.get(id)!, alias),
      );
      if (owner !== undefined) return owner;
    }
    const withEnding = idOf.get(target + NOTE_EXTENSION);
    if (withEnding !== undefined && isThere(withEnding)) return withEnding;
    return onlyOne(sameBase.filter((id) => pathOf.get(id)!.includes("/"))) ?? null;
  }

  /** The one of `notes` that is there: null when several are, absent when none is. */
  function onlyOne(notes: ReadonlyArray<number>): number | null | undefined {
    let only: number | undefined;
    for (const note of notes) {
      if (!isThere(note)) continue;
      if (only !== undefined) return null;
      only = note;
    }
    return only;
  }

  function links(from: number, to: number): boolean {
    return (writtenBy.get(from) ?? []).some(
      (name) => name.possible.has(to) && wrote(from, name) && meaningOf(name) === to,
    );
  }

  function linkedNote(note: number, outgoing: boolean, incoming: boolean): LinkedNote {
    const directions: LinkDirection[] = [];
    if (outgoing) directions.push("outgoing");
    if (incoming) directions.push("incoming");
    return { path: pathOf.get(note)!, directions };
  }

  /** The notes `name` can still mean, as far as was judged. */
  function* stillMeant(name: Name): Iterable<number> {
    if (name.meaning === undefined) yield* name.possible;
    else if (name.meaning !== null) yield name.meaning;
  }

  /** Whether `note` is not known to be closed. */
  const mayBeThere = (note: number): boolean => noteJudged.get(note) !== false;

  /** The notes a step from `note` may lead to, as far as was judged. `once` says which names to unfold. */
  function* mayBeLinked(
    note: number,
    once: (way: "to" | "from", name: Name) => boolean,
  ): Iterable<number> {
    for (const name of writtenBy.get(note) ?? []) {
      if (!name.closedSources.has(note) && once("to", name)) yield* stillMeant(name);
    }
    for (const name of namesFor(note)) {
      if (name.meaning !== undefined && name.meaning !== note) continue;
      if (!once("from", name)) continue;
      for (const source of name.sources) if (!name.closedSources.has(source)) yield source;
    }
  }

  /**
   * The steps from every note to `to`, up to and including the notes as far
   * away as `from`, or null when `from` is out of reach. Every name is
   * unfolded once each way: a second note that wrote it, or that it can mean,
   * is no nearer.
   */
  function distancesTo(to: number, from: number): ReadonlyMap<number, number> | null {
    const steps = new Map([[to, 0]]);
    const unfolded = { to: new Set<Name>(), from: new Set<Name>() };
    const once = (way: "to" | "from", name: Name): boolean => {
      if (unfolded[way].has(name)) return false;
      unfolded[way].add(name);
      return true;
    };
    let edge = [to];
    for (let step = 1; step <= NOTE_CHAIN_MAX_HOPS && edge.length > 0; step += 1) {
      const next: number[] = [];
      for (const note of edge) {
        for (const other of mayBeLinked(note, once)) {
          if (steps.has(other) || !mayBeThere(other)) continue;
          steps.set(other, step);
          next.push(other);
        }
      }
      if (steps.has(from)) return steps;
      edge = next;
    }
    return null;
  }

  /** The notes no way of the present round leads on from. */
  const dead = new Set<number>();

  /** Walk down `steps` from `from`, first paths first; null when every way is closed. */
  function walk(from: number, steps: ReadonlyMap<number, number>): number[] | null {
    const left = steps.get(from)!;
    if (left === 0) return [from];
    const nearer = new Set<number>();
    for (const other of mayBeLinked(from, () => true)) {
      if (steps.get(other) === left - 1) nearer.add(other);
    }
    for (const other of [...nearer].toSorted(order)) {
      if (dead.has(other) || !isThere(other)) continue;
      if (!links(from, other) && !links(other, from)) continue;
      const rest = walk(other, steps);
      if (rest !== null) return [from, ...rest];
    }
    dead.add(from);
    return null;
  }
  return {
    findNote(name) {
      for (const path of [name, name + NOTE_EXTENSION]) {
        const exact = idOf.get(path);
        if (exact !== undefined && isThere(exact)) return { path };
      }
      const only = name.includes("/") ? undefined : onlyOne(byBase.get(baseName(name)) ?? []);
      if (only === null) return { refusal: "ambiguous" };
      return only === undefined ? { refusal: "unknown" } : { path: pathOf.get(only)! };
    },

    linkedNotes(path) {
      const note = idOf.get(path)!;
      const others = new Set<number>();
      for (const other of mayBeLinked(note, () => true)) {
        if (other !== note && isThere(other)) others.add(other);
      }
      // Once for all rows: a note with many links would be read whole for each.
      const outgoing = new Set<number | null>();
      for (const name of writtenBy.get(note) ?? []) {
        if (wrote(note, name)) outgoing.add(meaningOf(name));
      }
      return [...others]
        .toSorted(order)
        .map((other) => linkedNote(other, outgoing.has(other), links(other, note)))
        .filter((row) => row.directions.length > 0);
    },

    shortestChain(from, to) {
      const start = idOf.get(from)!;
      const end = idOf.get(to)!;
      // A round that finds every way closed leaves only longer ones.
      for (let round = 1; round <= NOTE_CHAIN_MAX_HOPS; round += 1) {
        const steps = start === end ? new Map([[end, 0]]) : distancesTo(end, start);
        if (steps === null) return null;
        dead.clear();
        const chain = walk(start, steps);
        if (chain === null) continue;
        return chain.map((note, index) => {
          const before = chain[index - 1];
          return before === undefined
            ? linkedNote(note, false, false)
            : linkedNote(note, links(before, note), links(note, before));
        });
      }
      return null;
    },
  };
}
