/**
 * Entries that follow a moved file (rule B1).
 *
 * A recorded item of the base whose breach disappeared may be inherited
 * by one current item that the base does not hold, when both are of the
 * same group and each endpoint stayed equal or succeeded its old path.
 * Every pairing is one-to-one, so a split cannot duplicate a tolerance
 * and a merge cannot sum counts. The same function serves the gate and
 * the update, so both see the same pairs whatever the order of lines.
 */

import { compareCodeUnits } from "./types.ts";

/** An item that can be inherited: a baseline entry, or an entry of another tracked list. */
export interface Movable {
  /** Items of different groups never pair: the rule and shape, or the level of a cut. */
  readonly group: string;
  readonly file: string;
  /** The target of an edge, `null` for a count. */
  readonly target: string | null;
  readonly external: boolean;
  /** The count of a count item, `null` for an edge. */
  readonly count: number | null;
}

export type EndpointRole = "file" | "target";

/** When a path of the tree succeeds a path of the base. */
export interface Succession {
  succeeds(oldPath: string, newPath: string, role: EndpointRole): boolean;
  /** Whether a pair of paths is an exact successor through a validated shim; preferred over others. */
  exact(oldPath: string, newPath: string, role: EndpointRole): boolean;
}

/**
 * Succession by inventory alone: `q` succeeds `p` when the tree lacks
 * `p` and the base lacks `q`.
 */
export function inventorySuccession(
  tree: ReadonlySet<string>,
  base: ReadonlySet<string>,
): Succession {
  return {
    succeeds: (oldPath, newPath) => !tree.has(oldPath) && !base.has(newPath),
    exact: () => false,
  };
}

type Eligibility = "exact" | "plain" | null;

function endpoint(
  oldPath: string,
  newPath: string,
  role: EndpointRole,
  succession: Succession,
): Eligibility {
  if (oldPath === newPath) return "exact";
  if (succession.exact(oldPath, newPath, role)) return "exact";
  return succession.succeeds(oldPath, newPath, role) ? "plain" : null;
}

/** Whether `fresh` may inherit `old`, and whether every changed endpoint changed through a shim. */
function eligibility(old: Movable, fresh: Movable, succession: Succession): Eligibility {
  if (old.group !== fresh.group || (old.target === null) !== (fresh.target === null)) return null;
  if (old.file === fresh.file && old.target === fresh.target && old.external === fresh.external) {
    return null;
  }
  const file = endpoint(old.file, fresh.file, "file", succession);
  if (file === null) return null;
  if (old.target === null || fresh.target === null) return file;
  if (old.external !== fresh.external) return null;
  if (old.external) return old.target === fresh.target ? file : null;
  const target = endpoint(old.target, fresh.target, "target", succession);
  if (target === null) return null;
  return file === "exact" && target === "exact" ? "exact" : "plain";
}

function compareCounts(a: Movable, b: Movable): number {
  return (b.count ?? 0) - (a.count ?? 0) || compareCodeUnits(a.file, b.file);
}

/** Counts: exact pairs first, then largest with largest, ties by file. */
function matchCounts<T extends Movable>(
  vanished: ReadonlyArray<T>,
  fresh: ReadonlyArray<T>,
  succession: Succession,
  into: Map<T, T>,
): void {
  const olds = vanished.toSorted(compareCounts);
  const news = fresh.toSorted(compareCounts);
  const used = new Set<T>();
  for (const wanted of ["exact", "plain"] as const) {
    for (const item of news) {
      if (into.has(item)) continue;
      const old = olds.find((candidate) => {
        if (used.has(candidate)) return false;
        const found = eligibility(candidate, item, succession);
        return wanted === "exact" ? found === "exact" : found !== null;
      });
      if (old === undefined) continue;
      used.add(old);
      into.set(item, old);
    }
  }
}

/**
 * Edges: a maximum-cardinality bipartite matching by augmenting paths,
 * visiting current items and their candidates in the order given, exact
 * candidates first.
 */
function matchEdges<T extends Movable>(
  vanished: ReadonlyArray<T>,
  fresh: ReadonlyArray<T>,
  succession: Succession,
  into: Map<T, T>,
): void {
  const candidates = new Map<T, T[]>();
  for (const item of fresh) {
    const exact: T[] = [];
    const plain: T[] = [];
    for (const old of vanished) {
      const found = eligibility(old, item, succession);
      if (found === "exact") exact.push(old);
      else if (found === "plain") plain.push(old);
    }
    candidates.set(item, [...exact, ...plain]);
  }
  const owner = new Map<T, T>();
  const augment = (item: T, visited: Set<T>): boolean => {
    for (const old of candidates.get(item)!) {
      if (visited.has(old)) continue;
      visited.add(old);
      const holder = owner.get(old);
      if (holder === undefined || augment(holder, visited)) {
        owner.set(old, item);
        return true;
      }
    }
    return false;
  };
  for (const item of fresh) augment(item, new Set());
  for (const [old, item] of owner) into.set(item, old);
}

/**
 * The predecessor of each current item that inherits one. `vanished`
 * are the items of the base whose identity has no current item;
 * `fresh` are the current items whose identity the base lacks, in the
 * canonical order of their list.
 */
export function matchSuccessors<T extends Movable>(
  vanished: ReadonlyArray<T>,
  fresh: ReadonlyArray<T>,
  succession: Succession,
): Map<T, T> {
  const pairs = new Map<T, T>();
  const groups = new Set([...vanished, ...fresh].map((item) => item.group));
  for (const group of [...groups].toSorted(compareCodeUnits)) {
    const olds = vanished.filter((item) => item.group === group);
    const news = fresh.filter((item) => item.group === group);
    if (olds.length === 0 || news.length === 0) continue;
    const counts = news.every((item) => item.count !== null);
    if (counts) matchCounts(olds, news, succession, pairs);
    else matchEdges(olds, news, succession, pairs);
  }
  return pairs;
}
