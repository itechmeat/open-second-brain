/**
 * The read side of the tombstone and supersede protocol: the frontmatter
 * keys of a memory's lifecycle state, the tombstone predicate, the chain
 * link normaliser and the pure `superseded_by` chain walk. Pure, with no
 * disk read: the rule lifecycle's `lifecycle/tombstone-read.ts`, which
 * keeps the readers over the vault and the store, re-exports these names,
 * and the claim graph reads them here.
 */

import { BRAIN_TOMBSTONE_STATUS } from "../../brain/types.ts";

// ----- Constants ------------------------------------------------------------

/** On-disk frontmatter key holding a memory's operational status. */
export const LIFECYCLE_STATUS_KEY = "_status";
/** Normalized (un-prefixed) status key produced by `normalizeDerivedKeys`. */
export const LIFECYCLE_STATUS_KEY_NORMALIZED = "status";
/** Frontmatter key: ISO-8601 UTC second the tombstone was applied. */
export const TOMBSTONED_AT_KEY = "tombstoned_at";
/** Frontmatter key: operator-supplied tombstone reason. */
export const TOMBSTONE_REASON_KEY = "tombstone_reason";
/** Frontmatter key: wikilink to the successor that replaced this entry. */
export const SUPERSEDED_BY_KEY = "superseded_by";
/**
 * Hard cap on chain-walk depth. Guards against a pathological or
 * cyclic `superseded_by` graph turning {@link resolveChainTip} into an
 * unbounded loop; far beyond any realistic supersession depth.
 */
export const MAX_CHAIN_DEPTH = 64;

// ----- Lifecycle state ------------------------------------------------------

export interface LifecycleState {
  readonly tombstoned: boolean;
  /** ISO-8601 UTC second, or `null` when not tombstoned. */
  readonly tombstonedAt: string | null;
  readonly tombstoneReason: string | null;
  /** Normalized successor wikilink (`[[...]]`), or `null`. */
  readonly supersededBy: string | null;
}

export function readScalar(meta: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = meta[key];
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * Read the lifecycle state carried by a raw frontmatter map (the output
 * of {@link parseFrontmatter}). Tolerant of both the `_status` on-disk
 * shape and the normalized `status` shape so it works whether the caller
 * passed raw or `normalizeDerivedKeys`-processed frontmatter.
 */
export function readLifecycleState(meta: Readonly<Record<string, unknown>>): LifecycleState {
  const status =
    readScalar(meta, LIFECYCLE_STATUS_KEY) ?? readScalar(meta, LIFECYCLE_STATUS_KEY_NORMALIZED);
  const tombstoned = status === BRAIN_TOMBSTONE_STATUS;
  return {
    tombstoned,
    tombstonedAt: readScalar(meta, TOMBSTONED_AT_KEY),
    tombstoneReason: readScalar(meta, TOMBSTONE_REASON_KEY),
    supersededBy: readScalar(meta, SUPERSEDED_BY_KEY),
  };
}

/**
 * True when a raw frontmatter map marks a tombstoned memory. This is the
 * shared exclusion predicate wired into recall / inject / active.md /
 * dream so a tombstoned (or superseded-non-tip, which is tombstoned with
 * a `superseded_by` pointer) entry stops appearing.
 */
export function isTombstoned(meta: Readonly<Record<string, unknown>>): boolean {
  return readLifecycleState(meta).tombstoned;
}

// ----- Link normalization ---------------------------------------------------

/**
 * Reduce a wikilink / bare id / basename to its bare identifier: strip
 * the `[[ ]]` fence and any `|alias` display suffix, then the `.md`
 * extension and directory components. Returns the trimmed identifier.
 */
export function normalizeChainLink(raw: string): string {
  let value = raw.trim();
  const fence = /^\[\[([^\]]+)\]\]$/.exec(value);
  if (fence) value = fence[1]!.trim();
  const pipe = value.indexOf("|");
  if (pipe >= 0) value = value.slice(0, pipe).trim();
  // Drop directory components and the markdown extension so a stored
  // vault-relative path and a bare basename resolve to the same node.
  const slash = Math.max(value.lastIndexOf("/"), value.lastIndexOf("\\"));
  if (slash >= 0) value = value.slice(slash + 1);
  if (value.toLowerCase().endsWith(".md")) value = value.slice(0, -3);
  return value;
}

// ----- Chain resolution -----------------------------------------------------

export interface ChainLookupEntry {
  /** Successor wikilink / id, or `null` when this node is a tip. */
  readonly supersededBy: string | null;
}

/** Resolve a normalized node id to its chain entry, or `null` if unknown. */
export type ChainLookup = (link: string) => ChainLookupEntry | null;

export interface ResolveChainTipResult {
  /** Normalized identifier of the resolved tip. */
  readonly tip: string;
  /** Number of successor hops walked from the start. */
  readonly steps: number;
  /** True when a cycle short-circuited the walk. */
  readonly cycle: boolean;
  /**
   * True when every hop resolved to a known node. `false` when the walk
   * stopped at an id the lookup could not resolve (dangling successor).
   */
  readonly resolvedAll: boolean;
}

/**
 * Walk a chain of `superseded_by` links from `start` to its live tip.
 * Pure: the caller supplies the {@link ChainLookup}, so this is unit- and
 * property-testable without disk. Cycle- and depth-guarded.
 */
export function resolveChainTip(
  start: string,
  lookup: ChainLookup,
  opts: { readonly maxDepth?: number } = {},
): ResolveChainTipResult {
  const maxDepth = opts.maxDepth ?? MAX_CHAIN_DEPTH;
  const visited = new Set<string>();
  let current = normalizeChainLink(start);
  let steps = 0;
  visited.add(current);

  while (steps < maxDepth) {
    const entry = lookup(current);
    if (entry === null) {
      // Reached an id the lookup cannot resolve (unknown start or a
      // dangling successor): the walk stops at the last known node.
      return { tip: current, steps, cycle: false, resolvedAll: false };
    }
    if (entry.supersededBy === null || entry.supersededBy === "") {
      return { tip: current, steps, cycle: false, resolvedAll: true };
    }
    const next = normalizeChainLink(entry.supersededBy);
    if (visited.has(next)) {
      return { tip: current, steps, cycle: true, resolvedAll: true };
    }
    visited.add(next);
    current = next;
    steps++;
  }
  // Depth cap reached without terminating: treat as a pathological chain.
  return { tip: current, steps, cycle: true, resolvedAll: true };
}
