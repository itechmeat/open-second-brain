/** Read-only lifecycle state and supersession traversal. */

import { existsSync, readdirSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";

import type { FrontmatterMap } from "../../text/index.ts";
import { parseFrontmatter } from "../../vault.ts";
import { lanePagesInStore, listLaneTree, parseLanePage } from "../../store/lane-pages.ts";
import { BRAIN_ROOT_REL } from "../../fs/index.ts";
import { vaultRelative } from "../../path-safety.ts";
import { MEMORY_FOLDERS, memoryFolderRel, storeMemoryPages } from "../memory-pages.ts";
import { memoryFromStore } from "../../store/read/memory-ids.ts";
import {
  normalizeChainLink,
  readScalar,
  resolveChainTip,
  SUPERSEDED_BY_KEY,
  type ChainLookup,
  type ChainLookupEntry,
  type ResolveChainTipResult,
} from "../../paths/index.ts";

// The pure read side of the protocol (keys, state, predicate, link
// normaliser and chain walk) lives in the paths kernel, which the claims
// read too; this module keeps the readers over the vault and the store.

/**
 * The bare memory id a caller's reference names, whichever form it takes:
 * `store:<id>` (how a store-only writer names a record), a wikilink, or a
 * legacy page path (`Brain/inbox/sig-x.md`). For the verbs addressed by
 * id (retire, reject, expire), so each takes the same forms the
 * lifecycle verbs take.
 */
export function memoryIdOfRef(raw: string): string {
  let value = raw.trim().normalize("NFC");
  const fence = /^\[\[([^\]]+)\]\]$/.exec(value);
  if (fence) value = fence[1]!.trim();
  const bare = (value.startsWith("store:") ? value.slice("store:".length) : value).replaceAll(
    "\\",
    "/",
  );
  // A path names its own record: only a page path of a memory folder
  // (any case, `.md` or not) is the record of its basename. Any other path
  // (`Notes/sig-x.md`) names another file, and is returned as written so
  // the verb refuses it instead of acting on a namesake.
  const slash = bare.lastIndexOf("/");
  if (slash >= 0) {
    const dir = bare.slice(0, slash).toLowerCase();
    const isMemoryFolder = MEMORY_FOLDERS.some((f) => memoryFolderRel(f).toLowerCase() === dir);
    if (!isMemoryFolder) return bare;
  }
  return normalizeChainLink(bare);
}

/**
 * Build a {@link ChainLookup} over every markdown file under `Brain/`,
 * keyed by bare basename. Reads each file's frontmatter once. A node
 * that exists but carries no `superseded_by` resolves to a tip entry;
 * an unknown basename resolves to `null`. A page whose vault-relative
 * path `readable` refuses is not indexed at all, so it reads exactly as
 * an unknown basename; absent, every page is indexed.
 */
export function buildChainLookup(
  vault: string | null,
  readable?: (rel: string) => boolean,
): ChainLookup {
  const index = new Map<string, ChainLookupEntry>();
  // No vault: no pages on disk, only the store's.
  if (vault !== null) {
    const root = join(vault, BRAIN_ROOT_REL);
    // Once switched the memory pages are the store's: the frozen legacy
    // copies of those folders are not walked, so a page the store no
    // longer holds cannot keep resolving from a stale file.
    const skip = memoryFromStore(vault)
      ? new Set(MEMORY_FOLDERS.map((f) => join(vault, ...memoryFolderRel(f).split("/"))))
      : new Set<string>();
    // Once switched every other page under `Brain/` is a lane entry: the
    // lane store answers for it, never a frozen legacy file.
    if (lanePagesInStore(vault)) addStoredLanePages(vault, root, index, readable, skip);
    else if (existsSync(root)) walk(vault, root, index, readable, skip);
  }
  addStoredMemoryPages(vault, index, readable);
  return (link: string): ChainLookupEntry | null => index.get(normalizeChainLink(link)) ?? null;
}

/**
 * On a store-only machine the memory pages are records, not files (task
 * 2.10): index the pages the store's folds rebuild, under the same rules
 * as a file of the walk.
 */
function addStoredMemoryPages(
  vault: string | null,
  index: Map<string, ChainLookupEntry>,
  readable: ((rel: string) => boolean) | undefined,
): void {
  for (const folder of MEMORY_FOLDERS) {
    for (const page of storeMemoryPages(vault, folder) ?? []) {
      if (readable !== undefined && !readable(page.rel)) continue;
      const supersededBy = readScalar(page.read()[0], SUPERSEDED_BY_KEY);
      index.set(normalizeChainLink(page.name), { supersededBy });
    }
  }
}

/**
 * On a store-only machine the non-memory pages under `Brain/` are entries
 * of their lanes: index them under the walk's rules (no dot folder, `.md`
 * only, the `readable` filter before the page is read).
 */
function addStoredLanePages(
  vault: string,
  root: string,
  index: Map<string, ChainLookupEntry>,
  readable: ((rel: string) => boolean) | undefined,
  skip: ReadonlySet<string>,
): void {
  for (const path of listLaneTree(vault, root, ".md")) {
    const below = relative(root, path).split(sep);
    if (below.slice(0, -1).some((segment) => segment.startsWith("."))) continue;
    if ([...skip].some((dir) => path.startsWith(dir + sep))) continue;
    if (readable !== undefined && !readable(vaultRelative(path, vault))) continue;
    const [meta] = parseLanePage(vault, path);
    const id = normalizeChainLink(basename(path));
    index.set(id, { supersededBy: readScalar(meta, SUPERSEDED_BY_KEY) });
  }
}

function walk(
  vault: string,
  dir: string,
  index: Map<string, ChainLookupEntry>,
  readable: ((rel: string) => boolean) | undefined,
  skip: ReadonlySet<string>,
): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".") || skip.has(full)) continue;
      walk(vault, full, index, readable, skip);
      continue;
    }
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue;
    // Asked before the page is parsed, so a page the caller may not read
    // contributes nothing - not even its basename.
    if (readable !== undefined && !readable(vaultRelative(full, vault))) continue;
    let meta: FrontmatterMap;
    try {
      [meta] = parseFrontmatter(full);
    } catch {
      continue;
    }
    const id = normalizeChainLink(entry.name);
    const supersededBy = readScalar(meta, SUPERSEDED_BY_KEY);
    index.set(id, { supersededBy });
  }
}

/**
 * Convenience: resolve a chain tip against the live vault. Builds the
 * lookup from disk on each call - callers that resolve many tips in one
 * pass should reuse a {@link buildChainLookup} result via
 * {@link resolveChainTip} directly.
 */
export function resolveChainTipInVault(
  vault: string,
  start: string,
  opts: {
    readonly maxDepth?: number;
    /** The vault-relative paths the caller may read; see {@link buildChainLookup}. */
    readonly readable?: (rel: string) => boolean;
  } = {},
): ResolveChainTipResult {
  // `store:<id>` names a store-only record by its id, as the writers
  // answer; the wikilink fence goes first, so `[[store:<id>]]` does too.
  let id = start.trim();
  const fence = /^\[\[([^\]]+)\]\]$/.exec(id);
  if (fence) id = fence[1]!.trim();
  if (id.startsWith("store:")) id = id.slice("store:".length);
  return resolveChainTip(id, buildChainLookup(vault, opts.readable), opts);
}

export {
  isTombstoned,
  LIFECYCLE_STATUS_KEY,
  LIFECYCLE_STATUS_KEY_NORMALIZED,
  readLifecycleState,
  TOMBSTONE_REASON_KEY,
  TOMBSTONED_AT_KEY,
  type LifecycleState,
  MAX_CHAIN_DEPTH,
  normalizeChainLink,
  readScalar,
  resolveChainTip,
  SUPERSEDED_BY_KEY,
  type ChainLookup,
  type ChainLookupEntry,
  type ResolveChainTipResult,
} from "../../paths/index.ts";
