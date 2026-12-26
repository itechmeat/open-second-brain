/**
 * The group `noteLinks` of the link graph, through the door of
 * `core/brain/link-graph`: the notes linked to one note and the shortest
 * chain between two, over the graph a caller may read. The property tests
 * use a fixed seed and compare with a plain search over a graph that is
 * built apart from the module, from the visible notes alone.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as fc from "fast-check";

import { openLinkGraph } from "../../src/core/brain/link-graph/index.ts";
import type {
  LinkedNote,
  NoteGraphJudges,
  NoteGraphStore,
} from "../../src/core/brain/link-graph/index.ts";
import { openSearch } from "../../src/core/search/index.ts";
import { LINEAR_CEILING_MS } from "../helpers/linear-time.ts";
import { makeConfig } from "../helpers/search-fixtures.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(120_000);
pinHome("o2b-note-links-home-");
const mkTemp = tempDirs();

const { NOTE_CHAIN_MAX_HOPS, openNoteGraph } = await openLinkGraph().noteLinks();

const { Store, indexVault } = await openSearch().groups("index", "store");

const SEED = 20261225;
const RUNS = 4000;

interface Written {
  readonly source: string;
  readonly target: string;
  readonly wikilink: boolean;
}

interface World {
  readonly notes: ReadonlyArray<string>;
  readonly links: ReadonlyArray<Written>;
  readonly aliases: ReadonlyArray<{ readonly note: string; readonly alias: string }>;
  readonly hiddenNotes: ReadonlySet<string>;
  readonly hiddenLinks: ReadonlySet<string>;
  readonly hiddenAliases: ReadonlySet<string>;
}

const linkKey = (source: string, target: string, wikilink: boolean): string =>
  `${source}|${wikilink}|${target}`;
const aliasKey = (note: string, alias: string): string => `${note}|${alias}`;

/** A store over `world`, its rows in the order `shuffle` gives. */
function storeOf(
  world: World,
  shuffle: <T>(rows: ReadonlyArray<T>) => ReadonlyArray<T> = (rows) => rows,
): NoteGraphStore {
  const ids = new Map(shuffle(world.notes).map((path, index) => [path, { id: index + 1 }]));
  return {
    listDocuments: () => ids,
    writtenLinks: () =>
      shuffle(world.links).map(({ source, target, wikilink }) => ({
        source: ids.get(source)!.id,
        target,
        wikilink,
      })),
    documentAliases: () =>
      shuffle(world.aliases).map(({ note, alias }) => ({ document: ids.get(note)!.id, alias })),
  };
}

function judgesOf(world: World, judged: string[] = []): NoteGraphJudges {
  return {
    note: (path) => {
      judged.push(path);
      return !world.hiddenNotes.has(path);
    },
    link: (source, { target, wikilink }) =>
      !world.hiddenLinks.has(linkKey(source, target, wikilink)),
    alias: (note, alias) => !world.hiddenAliases.has(aliasKey(note, alias)),
  };
}

const OPEN: NoteGraphJudges = { note: () => true, link: () => true, alias: () => true };

const byUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const baseOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1, -".md".length);

/** What `target` means among `notes`: the rules of the search index, written plainly. */
function meant(
  world: World,
  notes: ReadonlyArray<string>,
  { target, wikilink }: Written,
): string | null {
  if (notes.includes(target)) return target;
  const named = notes.filter((path) => baseOf(path) === target);
  if (wikilink && !target.includes("/") && named.length === 0) {
    const owner = world.aliases
      .filter(
        ({ note, alias }) =>
          notes.includes(note) &&
          alias === target.toLowerCase() &&
          !world.hiddenAliases.has(aliasKey(note, alias)),
      )
      .map(({ note }) => note)
      .toSorted(byUnits)[0];
    if (owner !== undefined) return owner;
  }
  if (notes.includes(`${target}.md`)) return `${target}.md`;
  const nested = named.filter((path) => path.includes("/"));
  return nested.length === 1 ? nested[0]! : null;
}

/** The directed links of the graph that holds only what may be read. */
function plainGraph(world: World): ReadonlyMap<string, ReadonlySet<string>> {
  const notes = world.notes.filter((path) => !world.hiddenNotes.has(path));
  const out = new Map<string, Set<string>>(notes.map((path) => [path, new Set<string>()]));
  for (const link of world.links) {
    if (!out.has(link.source)) continue;
    if (world.hiddenLinks.has(linkKey(link.source, link.target, link.wikilink))) continue;
    const target = meant(world, notes, link);
    if (target !== null && target !== link.source) out.get(link.source)!.add(target);
  }
  return out;
}

function directionsBetween(
  graph: ReadonlyMap<string, ReadonlySet<string>>,
  from: string,
  to: string,
): string[] {
  return [
    ...(graph.get(from)!.has(to) ? ["outgoing"] : []),
    ...(graph.get(to)!.has(from) ? ["incoming"] : []),
  ];
}

function plainRows(world: World, path: string): LinkedNote[] {
  const graph = plainGraph(world);
  return [...graph.keys()]
    .toSorted(byUnits)
    .map((other) => ({ path: other, directions: directionsBetween(graph, path, other) }))
    .filter((row) => row.directions.length > 0) as LinkedNote[];
}

/** The first shortest chain in the order of its paths, by listing every chain length by length. */
function plainChain(world: World, from: string, to: string): string[] | null {
  const graph = plainGraph(world);
  let chains: string[][] = [[from]];
  for (let hops = 0; hops <= NOTE_CHAIN_MAX_HOPS; hops += 1) {
    const arrived = chains.filter((chain) => chain.at(-1) === to);
    if (arrived.length > 0) {
      return arrived.toSorted((a, b) => {
        const at = a.findIndex((path, index) => path !== b[index]);
        return at === -1 ? 0 : byUnits(a[at]!, b[at]!);
      })[0]!;
    }
    chains = chains.flatMap((chain) =>
      [...graph.keys()]
        .filter(
          (next) =>
            !chain.includes(next) && directionsBetween(graph, chain.at(-1)!, next).length > 0,
        )
        .map((next) => [...chain, next]),
    );
  }
  return null;
}

const FOLDERS = ["", "a/", "b/"];
const NAMES = ["Ash", "Birch", "Cedar", "Dogwood", "Elm"];
const ALIASES = ["fir", "ash", "ash.md"];
const notePath = fc
  .tuple(fc.constantFrom(...FOLDERS), fc.constantFrom(...NAMES))
  .map(([folder, name]) => `${folder}${name}.md`);
const written = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...NAMES) },
  { weight: 2, arbitrary: notePath },
  { weight: 3, arbitrary: notePath.map((path) => path.slice(0, -".md".length)) },
  { weight: 4, arbitrary: fc.constantFrom("Fir", "fir", "ash", "nowhere") },
);

/** A small vault whose notes share names, with some of it hidden. */
const world: fc.Arbitrary<World> = fc
  .uniqueArray(notePath, { minLength: 3, maxLength: 8 })
  .chain((notes) =>
    fc
      .record({
        links: fc.array(
          fc.record({
            source: fc.constantFrom(...notes),
            target: written,
            wikilink: fc.boolean(),
            hidden: fc.nat(5).map((n) => n === 0),
          }),
          { maxLength: 16 },
        ),
        aliases: fc.array(
          fc.record({
            note: fc.constantFrom(...notes),
            alias: fc.constantFrom(...ALIASES),
            hidden: fc.boolean(),
          }),
          { maxLength: 6 },
        ),
        hiddenNotes: fc.subarray(notes, { maxLength: 3 }),
      })
      .map(({ links, aliases, hiddenNotes }) => ({
        notes,
        links,
        aliases,
        hiddenNotes: new Set(hiddenNotes),
        hiddenLinks: new Set(
          links
            .filter((l) => l.hidden)
            .map(({ source, target, wikilink }) => linkKey(source, target, wikilink)),
        ),
        hiddenAliases: new Set(
          aliases.filter((a) => a.hidden).map(({ note, alias }) => aliasKey(note, alias)),
        ),
      })),
  );

/** A world where Alpha, Beta and the others link as `edges` say, everything open. */
function worldOf(edges: Readonly<Record<string, ReadonlyArray<string>>>, hidden: string[] = []) {
  const names = [...new Set([...Object.keys(edges), ...Object.values(edges).flat()])];
  return {
    notes: names.map((name) => `${name}.md`),
    links: Object.entries(edges).flatMap(([source, targets]) =>
      targets.map((target) => ({ source: `${source}.md`, target, wikilink: true })),
    ),
    aliases: [],
    hiddenNotes: new Set(hidden.map((name) => `${name}.md`)),
    hiddenLinks: new Set<string>(),
    hiddenAliases: new Set<string>(),
  } satisfies World;
}

describe("the notes linked to a note", () => {
  test("each stands once with its directions, in the order of its path", () => {
    const graph = openNoteGraph(storeOf(worldOf({ B: ["C", "D", "B"], A: ["B"], D: ["B"] })), OPEN);
    expect(graph.linkedNotes("B.md")).toEqual([
      { path: "A.md", directions: ["incoming"] },
      { path: "C.md", directions: ["outgoing"] },
      { path: "D.md", directions: ["outgoing", "incoming"] },
    ]);
  });

  test("a note with very many links is answered in a time that grows with their number", () => {
    const targets = Array.from({ length: 100_000 }, (_, n) => `N${n}`);
    const graph = openNoteGraph(storeOf(worldOf({ Hub: targets })), OPEN);
    const started = performance.now();
    expect(graph.linkedNotes("Hub.md")).toHaveLength(targets.length);
    expect(performance.now() - started).toBeLessThan(LINEAR_CEILING_MS);
  });

  test("they are the ones of the graph that holds only what may be read", async () => {
    await fc.assert(
      fc.asyncProperty(world, async (w) => {
        const graph = openNoteGraph(storeOf(w), judgesOf(w));
        for (const path of w.notes.filter((note) => !w.hiddenNotes.has(note))) {
          expect(graph.linkedNotes(path)).toEqual(plainRows(w, path));
        }
      }),
      { seed: SEED, numRuns: RUNS },
    );
  });
});

describe("the chain between two notes", () => {
  test("it equals that of a plain search over the graph that may be read, whatever the order of the rows", async () => {
    await fc.assert(
      fc.asyncProperty(world, fc.nat(), fc.nat(), fc.nat(1000), async (w, first, second, shift) => {
        const open = w.notes.filter((note) => !w.hiddenNotes.has(note));
        fc.pre(open.length > 1);
        const from = open[first % open.length]!;
        const to = open[second % open.length]!;
        const graph = openNoteGraph(storeOf(w), judgesOf(w));
        const chain = graph.shortestChain(from, to);
        expect(chain?.map((step) => step.path) ?? null).toEqual(plainChain(w, from, to));
        // Every step shows the directions that may be read, seen from the note before.
        const plain = plainGraph(w);
        for (const [index, step] of (chain ?? []).entries()) {
          expect(step.directions as string[]).toEqual(
            index === 0 ? [] : directionsBetween(plain, chain![index - 1]!.path, step.path),
          );
        }
        const turned = storeOf(w, (rows) => {
          const at = rows.length === 0 ? 0 : shift % rows.length;
          return [...rows.slice(at), ...rows.slice(0, at)].toReversed();
        });
        expect(openNoteGraph(turned, judgesOf(w)).shortestChain(from, to)).toEqual(chain);
      }),
      { seed: SEED, numRuns: RUNS },
    );
  });

  test("a step may go against the link", () => {
    const graph = openNoteGraph(storeOf(worldOf({ A: ["B"], C: ["B"] })), OPEN);
    expect(graph.shortestChain("A.md", "C.md")).toEqual([
      { path: "A.md", directions: [] },
      { path: "B.md", directions: ["outgoing"] },
      { path: "C.md", directions: ["incoming"] },
    ]);
  });

  test("six steps are found, seven are not", () => {
    const line = worldOf({ A: ["B"], B: ["C"], C: ["D"], D: ["E"], E: ["F"], F: ["G"], G: ["H"] });
    const graph = openNoteGraph(storeOf(line), OPEN);
    expect(graph.shortestChain("A.md", "G.md")).toHaveLength(7);
    expect(graph.shortestChain("A.md", "H.md")).toBeNull();
  });

  test("a note and itself are a chain of one", () => {
    const graph = openNoteGraph(storeOf(worldOf({ A: ["B"] })), OPEN);
    expect(graph.shortestChain("A.md", "A.md")).toEqual([{ path: "A.md", directions: [] }]);
  });

  test("a longer way is found behind each closed one, at every length", () => {
    // Ways of two to six steps from A to Z, all but the longest through a hidden note.
    const edges: Record<string, string[]> = { A: [] };
    const hidden: string[] = [];
    for (let hops = 2; hops <= NOTE_CHAIN_MAX_HOPS; hops += 1) {
      const names = Array.from({ length: hops - 1 }, (_, index) => `N${hops}${index}`);
      edges["A"]!.push(names[0]!);
      names.forEach((name, index) => (edges[name] = [names[index + 1] ?? "Z"]));
      if (hops < NOTE_CHAIN_MAX_HOPS) hidden.push(names.at(-1)!);
    }
    const w = worldOf(edges, hidden);
    const chain = openNoteGraph(storeOf(w), judgesOf(w)).shortestChain("A.md", "Z.md");
    expect(chain).toHaveLength(NOTE_CHAIN_MAX_HOPS + 1);
  });

  test("only notes on a shortest way are judged", () => {
    const w = worldOf({ A: ["B", "Side"], B: ["C"], Side: ["Far"], Far: ["C"] });
    const judged: string[] = [];
    openNoteGraph(storeOf(w), judgesOf(w, judged)).shortestChain("A.md", "C.md");
    expect(judged).not.toContain("Side.md");
    expect(judged).not.toContain("Far.md");
  });
});

describe("the name of a note", () => {
  const w: World = {
    ...worldOf({}),
    notes: [
      "Plan.md",
      "a/Plan.md",
      "a/Only.md",
      "a/Twin.md",
      "b/Twin.md",
      "c/Pair.md",
      "d/Pair.md",
    ],
    hiddenNotes: new Set(["b/Twin.md"]),
  };
  const find = (name: string) => openNoteGraph(storeOf(w), judgesOf(w)).findNote(name);

  test("it is a path, with or without the ending, or a file name that one readable note has", () => {
    expect(find("a/Only.md")).toEqual({ path: "a/Only.md" });
    expect(find("a/Only")).toEqual({ path: "a/Only.md" });
    expect(find("Only")).toEqual({ path: "a/Only.md" });
    expect(find("Only.md")).toEqual({ path: "a/Only.md" });
    // A note at the top is meant by its path before a file name is looked for.
    expect(find("Plan")).toEqual({ path: "Plan.md" });
  });

  test("a hidden note is no note, and does not make a name ambiguous", () => {
    expect(find("Twin")).toEqual({ path: "a/Twin.md" });
    expect(find("b/Twin.md")).toEqual({ refusal: "unknown" });
    expect(find("nowhere")).toEqual({ refusal: "unknown" });
    expect(find("Pair")).toEqual({ refusal: "ambiguous" });
  });
});

describe("the rules of a written name", () => {
  /** The links the graph finds in the files of `w` with everything open, held equal to those of the index. */
  async function resolvedAsIndexed(w: World): Promise<string[]> {
    const vault = mkTemp("o2b-note-links-");
    for (const note of w.notes) {
      const aliases = w.aliases.filter((a) => a.note === note).map((a) => a.alias);
      const links = w.links
        .filter((l) => l.source === note)
        .map((l) => (l.wikilink ? `[[${l.target}]]` : `[text](${l.target})`));
      mkdirSync(dirname(join(vault, note)), { recursive: true });
      writeFileSync(
        join(vault, note),
        [
          "---",
          ...(aliases.length > 0 ? [`aliases: [${aliases.join(", ")}]`] : ["kind: note"]),
          "---",
          "",
          `# ${note}`,
          "",
          ...links,
          "",
        ].join("\n"),
      );
    }
    const config = makeConfig({ vault, dbPath: join(vault, ".index", "brain.sqlite") });
    await indexVault(config);
    const store = await Store.open(config, { mode: "read" });
    try {
      const paths = new Map([...store.listDocuments()].map(([path, d]) => [d.id, path]));
      const resolved = store
        .resolvedDocLinkPairs()
        .filter(({ source, target }) => source !== target)
        .map(({ source, target }) => `${paths.get(source)} > ${paths.get(target)}`);
      const graph = openNoteGraph(store, OPEN);
      const ours = w.notes.flatMap((note) =>
        graph
          .linkedNotes(note)
          .filter((row) => row.directions.includes("outgoing"))
          .map((row) => `${note} > ${row.path}`),
      );
      expect(ours.toSorted()).toEqual([...new Set(resolved)].toSorted());
      return ours;
    } finally {
      await store.close();
    }
  }

  test("with everything open they are those of the search index", async () => {
    await fc.assert(
      fc.asyncProperty(world, async (w) => void (await resolvedAsIndexed(w))),
      { seed: SEED, numRuns: 25 },
    );
  });

  test("an alias is found whatever the case and the composition of its letters", async () => {
    const wikilink = true;
    const found = await resolvedAsIndexed({
      ...worldOf({}),
      notes: ["Ash.md", "Birch.md", "Cedar.md"],
      aliases: [{ note: "Birch.md", alias: "\u00c9lan" }],
      links: [
        { source: "Ash.md", target: "e\u0301lan", wikilink },
        { source: "Cedar.md", target: "\u00c9LAN", wikilink },
      ],
    });
    expect(found).toEqual(["Ash.md > Birch.md", "Cedar.md > Birch.md"]);
  });

  test("of two notes with one alias the first in the order of the index is meant", async () => {
    // The order of code units and that of UTF-8 bytes differ for these two.
    const [first, second] = [0xfffd, 0x1f680].map((code) => `${String.fromCodePoint(code)}.md`);
    expect(byUnits(first!, second!)).toBe(1);
    const found = await resolvedAsIndexed({
      ...worldOf({}),
      notes: ["Ash.md", first!, second!],
      aliases: [first!, second!].map((note) => ({ note, alias: "fir" })),
      links: [{ source: "Ash.md", target: "fir", wikilink: true }],
    });
    expect(found).toEqual([`Ash.md > ${first}`]);
  });
});
