/**
 * Dangling-target scan over the search index and the materialisation of
 * one target's stub. The scan reads the search store, so it lives with
 * the search module and the note tools import it from here; the pure
 * materialiser stays in `brain/notes/scaffold-stub.ts`.
 *
 * ## Why the scan refuses instead of returning nothing
 *
 * `resolveLinkTargets` runs as a global post-pass but `replaceDocAliases`
 * runs only for the documents a run actually read, so a dangling count
 * taken after an incremental pass differs from one taken after a forced
 * full pass. An empty list from a partially-resolved index reads as "this
 * vault has no broken links", which is a clean bill of health for a vault
 * nobody finished measuring. `link-ratchet.ts:211-233` already models the
 * refusal - `unmeasurable("partial-resolution")`, verified from the
 * index's own state keys rather than documented - and this follows it.
 * An unmeasurable index is a distinct outcome from a clean one, and there
 * is no fallback that reports zero.
 */

import type { SearchConfigOperations } from "./types.ts";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { REDACTION_PLACEHOLDER, stripPrivateRegions } from "../redactor.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import type { extractLinks } from "./links.ts";
import { requireNextStep } from "../answers/next-step.ts";
import type { DanglingLinkTarget } from "../brain/wikilink.ts";
import {
  MissingOperationError,
  type PlatformDirsEnv,
  type OwnerProtection,
} from "../paths/index.ts";

// ----- Why a dangling scan could not answer ---------------------------------

/**
 * The state of one dangling-target scan. Three of the four members are
 * refusals, and that is the point: each names a different reason the
 * index could not be believed, and none of them is spelled as an empty
 * result.
 */
export const DANGLING_SCAN = Object.freeze({
  /** The index recorded a forced full pass as its last run; the list is real. */
  measured: "measured",
  /** No index database at the configured path. */
  indexMissing: "index_missing",
  /** An index exists and could not be opened or queried. */
  indexUnreadable: "index_unreadable",
  /** The last index run was not a forced full pass, so a count is not reproducible. */
  partialResolution: "partial_resolution",
} as const);

/** Closed union over {@link DANGLING_SCAN}. */
export type DanglingScan = (typeof DANGLING_SCAN)[keyof typeof DANGLING_SCAN];

/** Membership list, measurable first. */
export const DANGLING_SCANS: ReadonlyArray<DanglingScan> = Object.freeze(
  Object.values(DANGLING_SCAN),
);

/**
 * `unknown` rather than `string`: the value crosses the MCP and CLI JSON
 * boundaries, and the vocabulary census probes every guard with `null`,
 * `42` and `{}`.
 */
export function isDanglingScan(value: unknown): value is DanglingScan {
  return typeof value === "string" && (DANGLING_SCANS as ReadonlyArray<string>).includes(value);
}

/** What one scan found, or why it declined to say. */
export interface DanglingScanResult {
  readonly state: DanglingScan;
  /**
   * The unresolved targets. Empty unless the state is `measured` - and an
   * empty list under any other state means "not measured", never "none".
   */
  readonly targets: ReadonlyArray<DanglingLinkTarget>;
  /** Why the scan could not measure; `null` when it did. */
  readonly detail: string | null;
  /** The registered command that makes a measurement possible. */
  readonly nextCommand: string;
}

/**
 * The command that produces an index a dangling scan can believe.
 * Resolved from the diagnostics registry rather than written here, so a
 * registry rename fails at import instead of inside the refusal it was
 * meant to explain.
 */
const REINDEX_COMMAND = requireNextStep("search-index-missing").nextCommand;

/** Default cap on targets returned by one scan. */
export const DANGLING_SCAN_DEFAULT_LIMIT = 100;

/**
 * The `limit` handed to `Store.listDangling` so it groups every
 * unresolved row rather than the first page of them.
 *
 * `listDangling` takes a required cap; there is no "all" spelling. The
 * caller's own limit cannot be that cap, because it has to be applied
 * after the ownership filter - see the call site.
 */
const UNBOUNDED_TARGETS = Number.MAX_SAFE_INTEGER;

function refusal(state: DanglingScan, detail: string): DanglingScanResult {
  return Object.freeze({
    state,
    targets: Object.freeze([]),
    detail,
    nextCommand: REINDEX_COMMAND,
  });
}

export interface ListDanglingOptions {
  readonly protectToOwner: OwnerProtection;
  /** What a resolution of the search configuration takes from its caller. */
  readonly searchOperations: SearchConfigOperations;
  readonly platformDirsEnv: PlatformDirsEnv;
  /** Maximum targets returned. Defaults to {@link DANGLING_SCAN_DEFAULT_LIMIT}. */
  readonly limit?: number;
  /**
   * Owner scope the listing is filtered against
   * (a-label-is-not-a-boundary, U3). Absent / `null` filters nothing,
   * which is what both existing callers get.
   *
   * The predicate cannot be SQL - `documents` has no owner column
   * (`src/core/search/schema.ts:103-113`) - so it lands here, one layer
   * above `listDangling`, where the vault root is in hand and
   * `isPathOwnerVisible` can be asked. A target whose sources are ALL
   * filtered away is dropped WHOLE: the surviving `target` string is the
   * link spelling a hidden note wrote, so publishing it would name a
   * private page's title and confirm the existence of the note that
   * pointed at it.
   */
  readonly ownerScope?: string | null;
  /**
   * The vault-relative paths the caller may read at its reach, applied
   * the same way as {@link ListDanglingOptions.ownerScope}: a source the
   * caller may not read is dropped, and a target left with no source is
   * dropped whole. Absent filters nothing.
   */
  readonly readable?: (rel: string) => boolean;
}

/**
 * List the vault's unresolved wikilink targets from the search index,
 * refusing rather than reporting zero when the index cannot be believed.
 *
 * The search configuration and store are reached through deferred imports,
 * as they were before this scan moved into the search module; the cut of
 * the search module's own cycles decides whether they can become static.
 */
export async function listDanglingTargets(
  vault: string,
  opts: ListDanglingOptions,
  configPath: string,
): Promise<DanglingScanResult> {
  const limit = Math.max(0, Math.floor(opts.limit ?? DANGLING_SCAN_DEFAULT_LIMIT));
  const { existsSync } = await import("node:fs");
  const { resolveSearchConfig } = await import("./search-config.ts");
  const { LAST_FULL_INDEX_AT_STATE_KEY, LAST_INDEXED_AT_STATE_KEY, Store } =
    await import("./store.ts");

  let config;
  try {
    config = resolveSearchConfig({
      vault,
      configPath,
      protectToOwner: opts.protectToOwner,
      searchOperations: opts.searchOperations,
      platformDirsEnv: opts.platformDirsEnv,
    });
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return refusal(DANGLING_SCAN.indexUnreadable, hostPathFree(err, vault, null));
  }
  if (!existsSync(config.dbPath)) {
    // The path is deliberately absent: `admin-tools.ts:137` says the same
    // thing the same way, and the caller already knows which vault it
    // asked about. `nextCommand` carries the remedy.
    return refusal(DANGLING_SCAN.indexMissing, "the vault has no search index yet");
  }

  let store;
  try {
    store = await Store.open(config, { mode: "read" });
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return refusal(DANGLING_SCAN.indexUnreadable, hostPathFree(err, vault, config.dbPath));
  }
  try {
    const full = store.getState(LAST_FULL_INDEX_AT_STATE_KEY);
    const last = store.getState(LAST_INDEXED_AT_STATE_KEY);
    if (full === null || last === null || full !== last) {
      return refusal(
        DANGLING_SCAN.partialResolution,
        `last full index ${full ?? "(never)"} is not the last index run ${last ?? "(never)"}; ` +
          "a dangling list is only reproducible after a forced full pass",
      );
    }
    // The limit caps what the CALLER receives, so it is applied AFTER
    // the ownership filter, never before it. Asking the store for
    // `limit` targets and then hiding some of them silently returns
    // fewer rows than the caller asked for and than the vault holds -
    // and the shortfall is proportional to how much the other owner
    // wrote, which is the existence leak read off a row count. Ordering
    // it this way costs nothing: `listDangling` reads every unresolved
    // row out of sqlite regardless and applies `limit` while grouping.
    const scope = opts.ownerScope ?? null;
    const visible = await visibleTargets(
      vault,
      store.listDangling(UNBOUNDED_TARGETS),
      scope,
      opts.readable,
    );
    return Object.freeze({
      state: DANGLING_SCAN.measured,
      targets: Object.freeze(visible.slice(0, limit)),
      detail: null,
      nextCommand: REINDEX_COMMAND,
    });
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return refusal(DANGLING_SCAN.indexUnreadable, hostPathFree(err, vault, config.dbPath));
  } finally {
    await store.close();
  }
}

/**
 * Drop the sources the scope may not see, and drop the WHOLE target when
 * none of them survives.
 *
 * Filtering `sources` alone would not close this: `target` is the link
 * text a hidden note wrote, so a target reachable only from hidden
 * sources publishes that note's private outbound link - and, when the
 * link was written by title, the private page's title with it. A target
 * that still has a visible source stays, because that source's own text
 * already names it to this caller.
 *
 * The owner-scope view is reached through a deferred import, as it was
 * before this scan moved into the search module.
 */
async function visibleTargets(
  vault: string,
  targets: ReadonlyArray<DanglingLinkTarget>,
  scope: string | null,
  readable: ((rel: string) => boolean) | undefined,
): Promise<ReadonlyArray<DanglingLinkTarget>> {
  const linked = privateWithheld()
    ? openLinksOf(vault, (await import("./links.ts")).extractLinks)
    : null;
  if (scope === null && readable === undefined && linked === null) return targets;
  const { ownerScopeView } = await import("../sources/owner-scope-view.ts");
  const view = scope === null ? null : ownerScopeView(vault, scope);
  const kept: DanglingLinkTarget[] = [];
  for (const target of targets) {
    const sources = target.sources.filter(
      (source) =>
        (view === null || view.visible(source)) &&
        (readable === undefined || readable(source)) &&
        (linked === null || linked(source, target.target)),
    );
    if (sources.length === 0) continue;
    kept.push(
      sources.length === target.sources.length
        ? target
        : Object.freeze({ target: target.target, sources: Object.freeze(sources) }),
    );
  }
  return Object.freeze(kept);
}

/**
 * Whether a page names a link target outside its private regions. The index
 * holds the links of a whole page, so a page that has such a region is read
 * again; one that cannot be read names nothing.
 */
function openLinksOf(
  vault: string,
  linksOf: typeof extractLinks,
): (rel: string, target: string) => boolean {
  const pages = new Map<string, ((target: string) => boolean) | null>();
  return (rel, target) => {
    let named = pages.get(rel);
    if (named === undefined) {
      named = openLinks(vault, rel, linksOf);
      pages.set(rel, named);
    }
    return named === null || named(target);
  };
}

/** The test of {@link openLinksOf} for one page, or null when it has no private region. */
function openLinks(
  vault: string,
  rel: string,
  linksOf: typeof extractLinks,
): ((target: string) => boolean) | null {
  let text: string;
  try {
    text = readFileSync(join(vault, rel), "utf8");
  } catch {
    return () => false;
  }
  const open = stripPrivateRegions(text);
  if (open === text) return null;
  const names = new Set(linksOf(open).map((link) => link.targetPath));
  // A relation is a link of the frontmatter, written there without brackets too.
  const head = /^---\r?\n[\s\S]*?\r?\n---/.exec(open)?.[0] ?? "";
  return (target) => names.has(target) || head.includes(target);
}

/**
 * `err`'s own message with this install's absolute host paths removed.
 *
 * The `detail` this returns crosses the MCP boundary and lands in model
 * context - the contract `src/mcp/tools.ts:94-118` states, and the reason
 * `vaultStoreReference` renders `vault://<hex>` instead of a vault path
 * unless `expose_host_paths` is set. A sqlite error embeds the database
 * file it failed on, so passing the raw message through told any agent
 * that called this on an unindexed or locked vault where the operator's
 * home directory is.
 *
 * Substitution rather than suppression: WHICH file the store failed on is
 * not information the caller needs (there is one), but WHAT the
 * filesystem said about it is the whole of the diagnosis. Longest first,
 * so the database path is replaced before the directory that contains it
 * can consume its prefix.
 */
function hostPathFree(err: unknown, vault: string, dbPath: string | null): string {
  const raw = err instanceof Error ? err.message : String(err);
  const hostPaths = (dbPath === null ? [vault] : [dbPath, dirname(dbPath), vault])
    .filter((candidate) => candidate.length > 0)
    .toSorted((a, b) => b.length - a.length);
  let out = raw;
  for (const hostPath of hostPaths) out = out.split(hostPath).join(REDACTION_PLACEHOLDER);
  return out;
}
