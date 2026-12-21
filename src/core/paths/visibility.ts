/**
 * Content visibility scoping (typed graph semantics, unit 3), and the
 * memory lifecycle state that removes a tombstoned or superseded memory
 * from what consumers reach, with its `superseded_by` chain walk and the
 * serve-with-correction verdict a serving surface acts on.
 *
 * A page may carry a `visibility:` frontmatter field (string or string
 * array) that scopes which consumers can reach it. The rule, defined
 * once here and consumed identically by the CLI and the MCP read
 * surface:
 *
 *   - A page with no `visibility:` is at DEFAULT visibility and is
 *     always reachable (zero behaviour change for vaults that never set
 *     the field).
 *   - A page that declares visibility values is reachable only when the
 *     caller's requested scope includes at least one of those values.
 *
 * Visibility values are opaque, language-neutral tokens (e.g. `private`,
 * `team`, `agent:foo`); nothing here hardcodes a natural-language
 * phrase or a closed enum.
 *
 * ONE of those tokens is additionally RESERVED - see
 * {@link REMOTE_DENY_VISIBILITY_TOKEN} - as a controlled-vocabulary
 * identifier meaning "not readable at remote reach". That is a second,
 * independent question from the caller-scope rule above, answered by
 * {@link isRemotelyReadable}, and the two compose: the caller's scope may
 * only ever NARROW, and can no longer lift the reserved token.
 */

import { TRANSPORT_REACH, type TransportReach } from "./transport-reach.ts";
import type { FrontmatterMap } from "../text/index.ts";

/**
 * Lower-case + NFC + trim a single visibility token. Exported because the
 * MCP argument gate refuses the reserved token by its NORMALIZED form -
 * a caller spelling `Private` or ` PRIVATE ` must meet the same refusal
 * as one that spells the identifier exactly.
 */
export function normToken(raw: string): string {
  return raw.normalize("NFC").trim().toLowerCase();
}

/**
 * The visibility tokens a page declares. Empty array = default
 * visibility (reachable by every consumer).
 */
export function pageVisibility(meta: FrontmatterMap): string[] {
  const v = meta["visibility"];
  const list = Array.isArray(v) ? v : typeof v === "string" && v.length > 0 ? [v] : [];
  return list.map((s) => normToken(String(s))).filter((s) => s.length > 0);
}

/** Normalise a caller's requested visibility scope into a token set. */
export function normalizeVisibilityScope(values: ReadonlyArray<string>): Set<string> {
  const out = new Set<string>();
  for (const v of values) {
    const t = normToken(v);
    if (t) out.add(t);
  }
  return out;
}

/**
 * Is a page with `pageTags` reachable by a caller requesting `scope`?
 * Default-visibility pages (no tags) are always reachable; a tagged
 * page is reachable only when one of its tags is in the requested
 * scope (an empty scope reaches default pages only).
 *
 * The reserved token ({@link REMOTE_DENY_VISIBILITY_TOKEN}) DOMINATES:
 * a page carrying it is reachable only when the scope names it too, so
 * `visibility: [private, team]` is not lifted by a caller asking for
 * `team`. Any-tag matching let the co-tag open the private class.
 */
export function isVisible(pageTags: ReadonlyArray<string>, scope: ReadonlySet<string>): boolean {
  if (pageTags.length === 0) return true;
  if (pageTags.includes(REMOTE_DENY_VISIBILITY_TOKEN)) {
    return scope.has(REMOTE_DENY_VISIBILITY_TOKEN);
  }
  for (const t of pageTags) if (scope.has(t)) return true;
  return false;
}

/**
 * The one visibility token that denies a remote read.
 *
 * A vocabulary identifier, in the same sense as `kind: entity` or an
 * entity `status` value - not a natural-language phrase, and not the head
 * of a list of translations. It is written here once, already in the
 * normal form {@link normToken} produces, so a page cannot spell it a
 * second way and mean something else.
 *
 * Every OTHER token, reserved-adjacent or not, keeps exactly the
 * caller-liftable semantics {@link isVisible} gives it: this constant
 * reserves one identifier and defines no policy for any other.
 */
export const REMOTE_DENY_VISIBILITY_TOKEN = "private";

/**
 * May a caller that reached this process at `reach` read a page carrying
 * `pageTags`?
 *
 * Deny by default at {@link TRANSPORT_REACH.remote} for the reserved
 * token, and nothing else: an untagged page, and a page carrying only
 * non-reserved tokens, answer `true` at every reach and are left entirely
 * to {@link isVisible}. A vault that never wrote the reserved token
 * therefore sees no change from this predicate at all.
 *
 * `pageTags` must come from {@link pageVisibility}, which is where the
 * normalisation happens; passing raw frontmatter strings would compare an
 * un-normalised token against a normalised constant and silently admit a
 * page that declared the reserved token in another case.
 */
export function isRemotelyReadable(
  pageTags: ReadonlyArray<string>,
  reach: TransportReach,
): boolean {
  if (reach === TRANSPORT_REACH.local) return true;
  return !pageTags.includes(REMOTE_DENY_VISIBILITY_TOKEN);
}

/**
 * The stricter of two `visibility:` token lists (each already normalised
 * by `pageVisibility`), for a page derived from both pages (a tension page from its two source
 * notes, a preference the dream pass drafts from its signals).
 *
 * - Either list carries the reserved token: the reserved token alone,
 *   which no caller below local reach reads.
 * - One list is empty (default visibility): the other one.
 * - Both carry tokens: the tokens they share, so only a scope that
 *   reaches both pages reaches the derived one; when they share none, no
 *   single scope reaches both, and the reserved token is stamped.
 */
export function strictestVisibility(
  a: ReadonlyArray<string>,
  b: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const reserved = Object.freeze([REMOTE_DENY_VISIBILITY_TOKEN]);
  if (a.includes(REMOTE_DENY_VISIBILITY_TOKEN) || b.includes(REMOTE_DENY_VISIBILITY_TOKEN)) {
    return reserved;
  }
  if (a.length === 0) return Object.freeze([...b]);
  if (b.length === 0) return Object.freeze([...a]);
  const shared = a.filter((t) => b.includes(t));
  return shared.length > 0 ? Object.freeze([...new Set(shared)]) : reserved;
}

/**
 * {@link strictestVisibility} folded over any number of token lists, for a
 * page derived from several pages. No lists (or only default ones) give the
 * default visibility, an empty list.
 */
export function strictestVisibilityOf(
  lists: ReadonlyArray<ReadonlyArray<string>>,
): ReadonlyArray<string> {
  return lists.reduce<ReadonlyArray<string>>((acc, l) => strictestVisibility(acc, l), []);
}

// ----- Memory lifecycle state ----------------------------------------------

/**
 * Cross-type lifecycle status value (Belief lifecycle suite, t_7d5a3589).
 * Written into the `_status` frontmatter slot by the tombstone/supersede
 * lifecycle module to mark a memory of any type retired-in-place. Lives
 * in the kernel (not in the lifecycle module) so `preference.ts` can tolerate the
 * value on read without importing from `lifecycle/` - the design's
 * one-directional import rule (lifecycle imports from types/preference,
 * never the reverse).
 */
export const BRAIN_TOMBSTONE_STATUS = "tombstoned";

/** On-disk frontmatter key holding a memory's operational status. */
export const LIFECYCLE_STATUS_KEY = "_status";
/** Normalized (un-prefixed) status key produced by `normalizeDerivedKeys`. */
export const LIFECYCLE_STATUS_KEY_NORMALIZED = "status";
/** Frontmatter key: ISO-8601 UTC second the tombstone was applied. */
export const TOMBSTONED_AT_KEY = "tombstoned_at";
/** Frontmatter key: operator-supplied tombstone reason. */
export const TOMBSTONE_REASON_KEY = "tombstone_reason";

// ----- Lifecycle state ------------------------------------------------------

export interface LifecycleState {
  readonly tombstoned: boolean;
  /** ISO-8601 UTC second, or `null` when not tombstoned. */
  readonly tombstonedAt: string | null;
  readonly tombstoneReason: string | null;
  /** Normalized successor wikilink (`[[...]]`), or `null`. */
  readonly supersededBy: string | null;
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

/** Frontmatter key: wikilink to the successor that replaced this entry. */
export const SUPERSEDED_BY_KEY = "superseded_by";
/**
 * Hard cap on chain-walk depth. Guards against a pathological or
 * cyclic `superseded_by` graph turning {@link resolveChainTip} into an
 * unbounded loop; far beyond any realistic supersession depth.
 */
export const MAX_CHAIN_DEPTH = 64;

// ----- Scalar read ----------------------------------------------------------

export function readScalar(meta: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = meta[key];
  return typeof value === "string" && value !== "" ? value : null;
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

// ----- Serve-with-correction coupling --------------------------------------

/** The verdict a serving surface acts on for one retired-but-serveable row. */
export type CouplingVerdict =
  | { readonly action: "serve_coupled"; readonly correctionPath: string }
  | { readonly action: "drop" };

export interface CouplingInput {
  /**
   * Path of the retired-but-serveable row's page. Caller context, not a
   * verdict input: the predicate never reads it - the verdict turns on
   * the successor fields alone - while callers carry the path into the
   * receipts and records they write once the verdict is in. It stays on
   * the input so every surface hands one shape and the pairing of
   * predecessor to verdict is visible at the call site.
   */
  readonly predecessorPath: string;
  /** Chain-tip successor path from resolveChainTip/buildChainLookup, null when unresolved. */
  readonly successorPath: string | null;
  /** True when the successor page is readable at the caller's reach. */
  readonly successorReadable: boolean;
}

/** Action values, spelled once so the fail-closed default is visible here. */
const SERVE_COUPLED = "serve_coupled" as const;
const DROP = "drop" as const;

/**
 * Decide whether a retired-but-serveable row may be served. Resolved AND
 * readable successor yields `serve_coupled` carrying the correction path;
 * every other combination drops the row. Pure and deterministic.
 */
export function couplingVerdict(input: CouplingInput): CouplingVerdict {
  if (input.successorPath === null || !input.successorReadable) {
    return { action: DROP };
  }
  return { action: SERVE_COUPLED, correctionPath: input.successorPath };
}

/**
 * The slice of `resolveChainTip`'s result a verdict needs - structural,
 * so the Brain serving surfaces can hand one over without this module
 * importing the lifecycle's types.
 */
export interface ChainResolution {
  /** False when the walk stopped at an id the lookup could not resolve. */
  readonly resolvedAll: boolean;
  /** True when a cycle or the depth cap short-circuited the walk. */
  readonly cycle: boolean;
  /** Normalized identifier of the chain tip the walk stopped on. */
  readonly tip: string;
}

/**
 * The one mapping from a resolved chain to the verdict, shared by every
 * Brain serving surface: a chain that resolved on every hop to its tip
 * serves the row beside that tip; a dangling hop, a cycle or a depth-cap
 * stop is an unresolved correction and drops the row fail-closed. The
 * caller's readability composition is folded into the chain lookup it
 * built (a page the caller may not read is not indexed), so a fully
 * resolved chain is by construction readable at the caller's reach.
 */
export function chainVerdict(
  predecessorPath: string,
  resolution: ChainResolution,
): CouplingVerdict {
  const resolved = resolution.resolvedAll && !resolution.cycle;
  return couplingVerdict({
    predecessorPath,
    successorPath: resolved ? resolution.tip : null,
    successorReadable: resolved,
  });
}

// Page axes: pure facts of a memory page's frontmatter (lifecycle, tier, merge pointer).

/** The lifecycle axis; see `page-meta/lifecycle.ts` for each value. */
export const PAGE_LIFECYCLE = Object.freeze({
  draft: "draft",
  stable: "stable",
  verified: "verified",
  deprecated: "deprecated",
  archived: "archived",
  disputed: "disputed",
} as const);

export type PageLifecycle = (typeof PAGE_LIFECYCLE)[keyof typeof PAGE_LIFECYCLE];

/** The tier axis; see `page-meta/tier.ts` for each value. */
export const PAGE_TIER = Object.freeze({
  core: "core",
  supporting: "supporting",
  peripheral: "peripheral",
} as const);

export type PageTier = (typeof PAGE_TIER)[keyof typeof PAGE_TIER];

/**
 * Read `merged_into:` from a frontmatter map. Returns the canonical
 * page id (e.g. `pref-foo`) when set, or `null` when absent.
 * Non-string values are treated as absent so a malformed file does
 * not poison the canonical lookup.
 */
export function readMergedInto(meta: Readonly<Record<string, unknown>>): string | null {
  const v = meta["merged_into"];
  if (typeof v === "string" && v.trim().length > 0) return v.trim();
  return null;
}

/**
 * What a page id points at, for a set of pages a caller already holds.
 *
 * The merge graph lives in frontmatter, so every question about it is
 * really a question about a pointer lookup. Passing the lookup rather
 * than a vault path is what lets one definition of "already resolved"
 * serve a detector working from records it has parsed and a writer
 * working from files on disk.
 */
export type MergePointerLookup = (id: string) => string | null;

/**
 * A {@link MergePointerLookup} over pages already in memory. Entries are
 * `[id, pointer]` pairs; a `null` or empty pointer means the page
 * carries none.
 */
export function mergePointerLookup(
  entries: Iterable<readonly [string, string | null]>,
): MergePointerLookup {
  const pointers = new Map<string, string>();
  for (const [id, target] of entries) {
    if (target !== null && target.trim().length > 0) pointers.set(id, target.trim());
  }
  return (id) => pointers.get(id) ?? null;
}

/**
 * True when a merge has already resolved this page into another one -
 * the single definition every duplicate detector asks (GitHub #180).
 *
 * The test is the presence of a pointer, not where the pointer leads,
 * and that IS the transitive answer rather than an approximation of one:
 * a chain (`b -> x -> a`), a pointer that leaves the group entirely, and
 * a pointer whose target nobody kept all begin with a pointer on this
 * page. A page that has been de-canonicalised is not a merge candidate
 * again whatever its canonical turned out to be, so following the chain
 * further could only ever confirm what the first hop already said.
 *
 * A DANGLING target is deliberately included. It means the merge
 * happened and the canonical was later lost - a lint problem, never a
 * licence to re-merge the page at some new canonical and overwrite the
 * record of the first decision.
 *
 * Where the chain leads does matter to the write seam, which has to
 * refuse a pointer that would close a loop; that question is
 * {@link resolveCanonicalId}'s, and it walks.
 */
export function isMergeResolved(id: string, pointerOf: MergePointerLookup): boolean {
  return pointerOf(id) !== null;
}
