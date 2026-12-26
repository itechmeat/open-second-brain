/**
 * Machine-local cache of the signal dedup index (issue #195).
 *
 * `buildDedupIndex` reads the frontmatter of every `sig-*.md` in
 * `inbox/`, `inbox/processed/`, `inbox/archived/` and `pending/`. On a slow mount (WSL's
 * 9p view of a Windows drive) that is roughly 4 ms per file, and the set only
 * grows. This module persists what the walk learned so the next walk reads
 * only what changed.
 *
 * ## Validity
 *
 * The cache must stay correct when a sync tool (Syncthing) rewrites a file
 * under the same name, so it never trusts a file name alone. Two tiers:
 *
 *   1. DIRECTORY. A directory whose listing (count plus a digest of the
 *      sorted names) and own mtime are unchanged since a build that saw it
 *      QUIET is reused without touching its files. Every way a sync tool or
 *      this tool changes a signal file - create, delete, and the
 *      write-temp-then-rename a sync tool uses to replace one - changes the
 *      directory's mtime, so this tier never serves a replaced file.
 *   2. FILE. Otherwise each file is stat'ed and its entry reused when its
 *      size and mtime match the cached ones; any other file is re-read. A
 *      replaced file carries a different mtime (a sync tool stamps the
 *      remote side's), so it is re-read. The lookup is by file name across
 *      all these directories, so a signal the dream pass moved into the
 *      archive (a rename keeps size and mtime) is not re-read either.
 *
 * "Quiet" is git's racy-clean rule: a directory or file whose mtime is within
 * {@link RACY_WINDOW_MS} of the build is not trusted by the directory tier or
 * cached at all, because a write in the same timestamp tick would be
 * invisible to the comparison.
 *
 * What neither tier sees: an in-place edit of a signal's `dedup_hash` or `id`
 * frontmatter that keeps the directory listing, the directory mtime, the
 * file size and the file mtime all unchanged. Both fields are written once,
 * when the signal is created, by every writer in this repository.
 *
 * ## Location
 *
 * Outside the vault, under the user cache directory, keyed by a digest of
 * the vault's absolute path: stat data is per machine, and a cache inside a
 * synced vault would be rewritten from every machine in turn. It is listed
 * in the data-ownership statement (`OUT_OF_VAULT_STATE`,
 * `dedup_index_cache`). `OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR` moves it;
 * `OPEN_SECOND_BRAIN_DEDUP_CACHE=0` turns it off.
 *
 * Every read and write here is best-effort: a missing, corrupt, foreign or
 * unwritable cache means a full walk, never a wrong index or a failure.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

import { atomicWriteFileSync } from "../fs-atomic.ts";
import { RACY_WINDOW_MS as RACY_WINDOW_MS_VALUE } from "../fs/index.ts";
import type { Safeguard } from "../integrity/index.ts";
import { APP_DIR_NAME } from "../paths/index.ts";
import { cacheBaseDir } from "../runtime/platform-dirs.ts";
import { memoryFromStore } from "../store/read/memory-ids.ts";
import { readSignals } from "../store/read/signals.ts";
import { parseFrontmatterText } from "../vault.ts";
import type {
  DedupIndexEntry,
  DedupIndexOptions,
  LoadDedupIndexOptions,
} from "../brain/dedup-hash.ts";
import { brainDirs } from "../brain/paths.ts";
import {
  BRAIN_ARCHIVED_SIGNALS_REL,
  BRAIN_INBOX_REL,
  BRAIN_PENDING_REL,
  BRAIN_PROCESSED_REL,
} from "../brain/path-constants.ts";

/**
 * Bumped whenever the file layout below changes; other versions are ignored.
 * One more directory is no change of it: a version that does not index that
 * directory reads the others and drops it on its next write.
 */
const CACHE_VERSION = 1;

const CACHE_DIR_ENV = "OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR";
const CACHE_SWITCH_ENV = "OPEN_SECOND_BRAIN_DEDUP_CACHE";
const CACHE_SUBDIR = "dedup-index";

/** One file's cached parse: stat identity plus the two fields the index needs. */
export interface CachedFileEntry {
  readonly size: number;
  readonly mtimeMs: number;
  readonly hash: string | null;
  readonly id: string | null;
}

/** One directory's cached state. */
export interface CachedDirEntry {
  readonly mtimeMs: number;
  readonly count: number;
  readonly namesDigest: string;
  /** True when the build saw the directory outside the racy window. */
  readonly quiet: boolean;
  readonly files: Readonly<Record<string, CachedFileEntry>>;
}

export interface DedupIndexCacheData {
  readonly version: number;
  readonly vault: string;
  /** Keyed by the directory's absolute path. */
  readonly dirs: Readonly<Record<string, CachedDirEntry>>;
}

/**
 * Where this vault's cache lives, or null when caching is switched off.
 * Resolved per call so a test (or an operator) can move or disable it.
 */
export function dedupIndexCachePath(
  vault: string,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (env[CACHE_SWITCH_ENV]?.trim() === "0") return null;
  const override = env[CACHE_DIR_ENV]?.trim();
  const dir = override ? override : join(cacheBaseDir(), APP_DIR_NAME, CACHE_SUBDIR);
  const key = createHash("sha256").update(resolve(vault)).digest("hex").slice(0, 32);
  return join(dir, `${key}.json`);
}

/** Digest of a directory listing, independent of enumeration order. */
export function namesDigest(names: ReadonlyArray<string>): string {
  return createHash("sha256").update(names.toSorted().join("\u0000")).digest("hex");
}

/** Read the cache for `vault`; null when absent, unreadable, foreign or stale-format. */
export function readDedupIndexCache(vault: string): DedupIndexCacheData | null {
  const path = dedupIndexCachePath(vault);
  if (path === null) return null;
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as Partial<DedupIndexCacheData>;
    if (data.version !== CACHE_VERSION) return null;
    // A digest collision or a copied cache directory must not hand one
    // vault another vault's index.
    if (data.vault !== resolve(vault)) return null;
    if (data.dirs === null || typeof data.dirs !== "object") return null;
    return data as DedupIndexCacheData;
  } catch {
    return null;
  }
}

/** Persist the cache; best-effort, never throws. */
export function writeDedupIndexCache(
  vault: string,
  dirs: Readonly<Record<string, CachedDirEntry>>,
): void {
  const path = dedupIndexCachePath(vault);
  if (path === null) return;
  try {
    mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 });
    const data: DedupIndexCacheData = { version: CACHE_VERSION, vault: resolve(vault), dirs };
    atomicWriteFileSync(path, JSON.stringify(data));
  } catch {
    // A read-only home or a full disk costs the next caller a full walk.
  }
}

// ----- the dedup index -----------------------------------------------------
//
// Every signal file's `dedup_hash` mapped to its `{id, path}`, first
// holder winning. The walk, its cache and the switched-vault store fold
// live here, in a domain file outside the integrity leaf, because the
// index is a read of the signal corpus by either spelling - files on an
// unswitched machine, the store fold on a switched one - and the hash
// it indexes is the integrity leaf's (`core/brain/dedup-hash.ts`, which
// keeps `computeDedupHash` and the entry/options shapes).

const DEFAULT_CONCURRENCY = 32;

/**
 * Read-side complement of computeDedupHash. Walks `Brain/inbox/`,
 * `Brain/inbox/processed/`, `Brain/inbox/archived/` and `Brain/pending/`,
 * and maps every `sig-*.md`'s `dedup_hash` to its `{id, path}` (first seen wins, directories
 * in that order, files in sorted name order within a directory - a fixed
 * order, so two files sharing a hash resolve to the same winner on every
 * machine rather than to whichever one `readdir` happened to list first).
 *
 * The archive is included on purpose. It holds inbox signals the dream pass
 * archived because they left the contradiction window unconsumed; they used
 * to stay in the inbox for ever, and so in this index. Leaving them out would
 * let a re-imported old session re-create an archived signal as a fresh
 * inbox signal, which could then count toward a candidate it never earned.
 *
 * So are the signals that wait for approval, last: an event captured twice
 * would otherwise put the same signal before the person twice.
 *
 * Shared by every capture path (inline scan, session import, session
 * lifecycle, fact extraction, the import census), so they cross-deduplicate.
 * The callers that write also mutate the returned map as they create
 * signals, which keeps it hot for the rest of their run.
 *
 * Revalidated against the cache above, so a rebuild reads only what
 * changed. Synchronous; {@link loadDedupIndex} is the same walk with
 * parallel I/O, several times faster on a slow mount.
 */
export function buildDedupIndex(
  vault: string,
  opts: DedupIndexOptions = {},
): Map<string, DedupIndexEntry> {
  if (memoryFromStore(vault)) return storeDedupIndex(vault, opts);
  const started = Date.now();
  const plan = planWalk(vault, opts);
  for (const file of plan.toStat) {
    opts.safeguard?.checkpoint();
    statOne(file);
  }
  for (const file of plan.toParse()) {
    opts.safeguard?.checkpoint();
    readOne(file, opts.onError);
  }
  return finishWalk(vault, plan, started);
}

/**
 * {@link buildDedupIndex} with the file stats and reads issued in parallel.
 * A slow mount is latency-bound rather than bandwidth-bound: measured on a
 * WSL 9p mount of a Windows drive, 4000 sequential reads took 16 s and the
 * same reads 32 at a time about 1.2 s. It also yields to the event loop, so
 * a process ceiling timer can fire while it runs.
 */
export async function loadDedupIndex(
  vault: string,
  opts: LoadDedupIndexOptions = {},
): Promise<Map<string, DedupIndexEntry>> {
  if (memoryFromStore(vault)) return storeDedupIndex(vault, opts);
  const started = Date.now();
  const concurrency = Math.max(1, opts.concurrency ?? DEFAULT_CONCURRENCY);
  const plan = planWalk(vault, opts);
  const statFile = async (file: WalkFile): Promise<void> => {
    try {
      const st = await stat(file.path);
      file.size = st.size;
      file.mtimeMs = st.mtimeMs;
    } catch {
      if (followApproval(file)) return statFile(file);
      file.statFailed = true;
    }
  };
  await pool(plan.toStat, concurrency, opts.safeguard, statFile);
  await pool(plan.toParse(), concurrency, opts.safeguard, async (file) => {
    let text: string | null = null;
    while (text === null) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- a second read only where the page went meanwhile
        text = await readFile(file.path, "utf8");
      } catch (err) {
        if (followApproval(file)) continue;
        opts.onError?.(file.path, `dedup-index read failed: ${errorText(err)}`);
        return;
      }
    }
    parseOne(file, text, opts.onError);
  });
  return finishWalk(vault, plan, started);
}

/** The indexed folders' vault-relative paths, in first-holder order. */
const INDEXED_FOLDER_RELS: ReadonlyArray<string> = Object.freeze([
  BRAIN_INBOX_REL,
  BRAIN_PROCESSED_REL,
  BRAIN_ARCHIVED_SIGNALS_REL,
  BRAIN_PENDING_REL,
]);

function indexedFolders(opts: DedupIndexOptions): ReadonlyArray<string> {
  return opts.staged === false
    ? INDEXED_FOLDER_RELS.filter((rel) => rel !== BRAIN_PENDING_REL)
    : INDEXED_FOLDER_RELS;
}

/**
 * The index of a switched vault (design D14), which may have no `Brain/`
 * folder at all: the store's signals in the indexed folders (where
 * their pages would be), first holder winning in the same order as the
 * walk (folder order, then page name). Read from the signal fold, which
 * is one streamed read of the store's `events` stream per process; no
 * page is rebuilt and no file cache is kept.
 */
function storeDedupIndex(vault: string, opts: DedupIndexOptions): Map<string, DedupIndexEntry> {
  const { safeguard } = opts;
  safeguard?.checkpoint();
  const byFolder = new Map<string, Array<{ path: string; entry: DedupIndexEntry; hash: string }>>(
    indexedFolders(opts).map((rel) => [rel, []]),
  );
  const signals = readSignals(
    { vault },
    {
      states: "all",
      ...(safeguard !== undefined ? { checkpoint: () => safeguard.checkpoint() } : {}),
    },
  );
  for (const signal of signals) {
    safeguard?.checkpoint();
    const folder = byFolder.get(signal.path.slice(0, signal.path.lastIndexOf("/")));
    if (folder === undefined) continue;
    const hash = signal.frontmatter["dedup_hash"];
    if (typeof hash !== "string" || hash.length === 0) continue;
    const path = join(vault, ...signal.path.split("/"));
    folder.push({ path: signal.path, entry: { id: signal.id, path }, hash });
  }
  const out = new Map<string, DedupIndexEntry>();
  for (const pages of byFolder.values()) {
    for (const page of pages.toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
      if (!out.has(page.hash)) out.set(page.hash, page.entry);
    }
  }
  return out;
}

// ----- walk internals ------------------------------------------------------

/** One signal file's state during a walk. */
interface WalkFile {
  readonly dir: string;
  readonly name: string;
  path: string;
  /** Where a signal that waits stands once it is approved. */
  approvedPath?: string;
  size?: number;
  mtimeMs?: number;
  statFailed?: boolean;
  entry?: CachedFileEntry;
}

interface WalkDir {
  readonly dir: string;
  readonly files: WalkFile[];
  readonly mtimeMs: number | null;
  readonly namesDigest: string;
  readonly fast: boolean;
}

interface WalkPlan {
  readonly dirs: WalkDir[];
  readonly toStat: WalkFile[];
  /** What the cache held of the folders this walk leaves out. */
  readonly left: Readonly<Record<string, CachedDirEntry>>;
  toParse(): WalkFile[];
}

function planWalk(vault: string, opts: DedupIndexOptions): WalkPlan {
  const { safeguard } = opts;
  const { pending, inbox, processed, archived } = brainDirs(vault);
  const withStaged = opts.staged !== false;
  const cache = opts.fresh === true ? null : readDedupIndexCache(vault);
  const byName = new Map<string, CachedFileEntry>();
  if (cache !== null) {
    for (const d of Object.values(cache.dirs)) {
      for (const [name, e] of Object.entries(d.files ?? {})) byName.set(name, e);
    }
  }
  const listed = new Map<string, WalkDir>();
  const toStat: WalkFile[] = [];
  // Those that wait first: one that is approved meanwhile is in this listing
  // or in that of the inbox.
  for (const dir of [...(withStaged ? [pending] : []), inbox, processed, archived]) {
    safeguard?.checkpoint();
    if (!existsSync(dir)) continue;
    let names: string[];
    let mtimeMs: number | null = null;
    try {
      names = readdirSync(dir)
        .filter((n) => n.startsWith("sig-") && n.endsWith(".md"))
        .toSorted();
      mtimeMs = statSync(dir).mtimeMs;
    } catch {
      continue;
    }
    const digest = namesDigest(names);
    const cached = cache?.dirs[dir];
    const fast =
      cached !== undefined &&
      cached.quiet === true &&
      cached.mtimeMs === mtimeMs &&
      cached.count === names.length &&
      cached.namesDigest === digest &&
      names.every((n) => cached.files[n] !== undefined);
    const files: WalkFile[] = names.map((name) => ({
      dir,
      name,
      path: join(dir, name),
      ...(dir === pending ? { approvedPath: join(inbox, name) } : {}),
    }));
    if (fast) {
      for (const f of files) f.entry = cached.files[f.name]!;
    } else {
      toStat.push(...files);
    }
    listed.set(dir, { dir, files, mtimeMs, namesDigest: digest, fast });
  }
  const unread = withStaged ? undefined : cache?.dirs[pending];
  return {
    // One that waits stands behind the others: the first holder of a hash counts.
    dirs: [inbox, processed, archived, pending].flatMap((dir) => listed.get(dir) ?? []),
    toStat,
    left: unread === undefined ? {} : { [pending]: unread },
    toParse: () =>
      toStat.filter((f) => {
        if (f.statFailed === true || f.size === undefined) return true;
        const hit = byName.get(f.name);
        if (hit !== undefined && hit.size === f.size && hit.mtimeMs === f.mtimeMs) {
          f.entry = hit;
          return false;
        }
        return true;
      }),
  };
}

/** Turn to where an approved signal stands, once; false when there is no other place. */
function followApproval(file: WalkFile): boolean {
  if (file.approvedPath === undefined) return false;
  file.path = file.approvedPath;
  file.approvedPath = undefined;
  // What was measured is the page that waited: the next walk reads this one again.
  file.size = file.mtimeMs = undefined;
  return true;
}

function statOne(file: WalkFile): void {
  try {
    const st = statSync(file.path);
    file.size = st.size;
    file.mtimeMs = st.mtimeMs;
  } catch {
    if (followApproval(file)) statOne(file);
    else file.statFailed = true;
  }
}

function readOne(file: WalkFile, onError: DedupIndexOptions["onError"]): void {
  let text: string;
  try {
    text = readFileSync(file.path, "utf8");
  } catch (err) {
    if (followApproval(file)) readOne(file, onError);
    else onError?.(file.path, `dedup-index read failed: ${errorText(err)}`);
    return;
  }
  parseOne(file, text, onError);
}

function parseOne(file: WalkFile, text: string, onError: DedupIndexOptions["onError"]): void {
  try {
    const [meta] = parseFrontmatterText(text);
    const hash = meta["dedup_hash"];
    const id = meta["id"];
    file.entry = {
      size: file.size ?? -1,
      mtimeMs: file.mtimeMs ?? -1,
      hash: typeof hash === "string" && hash.length > 0 ? hash : null,
      id: typeof id === "string" ? id : null,
    };
  } catch (err) {
    onError?.(file.path, `dedup-index parse failed: ${errorText(err)}`);
  }
}

function finishWalk(vault: string, plan: WalkPlan, started: number): Map<string, DedupIndexEntry> {
  const out = new Map<string, DedupIndexEntry>();
  const nextDirs: Record<string, CachedDirEntry> = { ...plan.left };
  const racyFloor = started - RACY_WINDOW_MS_VALUE;
  let changed = false;
  for (const d of plan.dirs) {
    const cachedFiles: Record<string, CachedFileEntry> = {};
    for (const f of d.files) {
      const e = f.entry;
      if (e === undefined) continue;
      if (e.hash !== null && e.id !== null && !out.has(e.hash)) {
        out.set(e.hash, { id: e.id, path: f.path });
      }
      if (e.size < 0 || e.mtimeMs < 0 || e.mtimeMs > racyFloor) continue;
      cachedFiles[f.name] = e;
    }
    if (!d.fast) changed = true;
    nextDirs[d.dir] = {
      mtimeMs: d.mtimeMs ?? -1,
      count: d.files.length,
      namesDigest: d.namesDigest,
      quiet: d.mtimeMs !== null && d.mtimeMs <= racyFloor && dirUnchanged(d),
      files: cachedFiles,
    };
  }
  if (changed) writeDedupIndexCache(vault, nextDirs);
  return out;
}

function dirUnchanged(d: WalkDir): boolean {
  try {
    return statSync(d.dir).mtimeMs === d.mtimeMs;
  } catch {
    return false;
  }
}

async function pool<T>(
  items: ReadonlyArray<T>,
  limit: number,
  safeguard: Safeguard | undefined,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const item = items[next++]!;
      try {
        safeguard?.checkpoint();
        // oxlint-disable-next-line no-await-in-loop -- a bounded worker pool, sequential per worker by design
        await task(item);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
