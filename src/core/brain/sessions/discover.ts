/**
 * What session logs exist on this machine, and which were never imported.
 *
 * `importSession` needs a path. That made cross-agent recall worth nothing
 * for any session nobody knew to import: an operator had to already know
 * that Claude Code writes under `~/.claude/projects`, that Codex has moved
 * its rollouts between four subdirectories of `$CODEX_HOME`, that Grok
 * encodes the working directory into a path component, and then run the
 * verb once per file. This module is the other half - the sweep that says
 * what is here and what is still outstanding - and the ledger that makes
 * the second run cheap.
 *
 * ## The ledger is keyed by content, and lives beside the other derived state
 *
 * Re-importing an unchanged log used to re-parse every byte of it to
 * discover it had nothing to write: dedup suppresses the WRITES, not the
 * read. So an entry records the SHA-256 of the file's bytes at the moment
 * it was imported, and a file whose hash still matches is reported as
 * imported without anything opening it again. Content and not mtime, for
 * the reason `ingest/content-manifest.ts` gives at length: an rsync, a
 * Syncthing round trip or a `git checkout` moves the clock and not a byte,
 * and a ledger that believed the clock would re-import the whole machine
 * after any of them.
 *
 * That manifest is the same SHAPE and is deliberately NOT reused. Its keys
 * are canonical vault-RELATIVE paths, resolved against the vault on every
 * lookup (`classifyPaths` does `join(vault, canonicalNotePath(path))`);
 * session logs live outside the vault at absolute machine paths, which
 * `canonicalNotePath` exists to reject. Only the primitive both need -
 * {@link hashFile} - is shared.
 *
 * ## Why the sweep carries a deadline and a progress rail
 *
 * Measured before it was decided, on the shape of a real store: 1227
 * transcripts totalling 596 MB under `~/.claude/projects`, swept as a
 * synthetic fixture of the same size. {@link discoverSessions} takes
 * 3.1 s warm and 6.0 s on the first pass over a cold cache; the walk is
 * 4 ms of that and the hashing is all the rest. It emits 1229 progress
 * records, not one. So it gets both a rail whose denominator is known
 * once the walk is done, and the same cooperative deadline every other
 * long operation here carries - a run that would trip 600 s is one over
 * a store this could not otherwise report on at all. Neither is on by
 * default: the sink is opt-in at the CLI edge, and an absent safeguard is
 * a no-op.
 *
 * Nothing here parses a transcript. Discovery reads bytes to hash them and
 * makes no attempt to interpret them, which is what keeps a sweep over a
 * store this build has no adapter for (Cursor's `state.vscdb`) honest: it
 * is reported as FOUND and never as a gap, because a gap is work an
 * operator can close.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { join, posix as pathPosix, win32 as pathWin32 } from "node:path";
import { platform as nodePlatform } from "node:process";

import { atomicWriteFileSync } from "../../fs-atomic.ts";
import { pathIsInsideOn } from "../../path-safety.ts";
import {
  resolveSessionRootsFor,
  isSessionRuntimeId,
  realPathKeyLookup,
  realPathOf,
  SESSION_RUNTIME_IDS,
  type HostContext,
  type ResolvedSessionRoot,
  type SessionRuntimeId,
} from "../../runtime/host-facts.ts";
import { hashFile } from "../../sources/ingest/content-manifest.ts";
import { DERIVED_STORE_DIR } from "../path-constants.ts";
import { progressCounter, type ProgressSink } from "../progress.ts";
import { OPERATION, type Safeguard } from "../policy/index.ts";
import { acquireLockSyncWithRetry, ingestLockRemedy } from "../sync-lockfile.ts";
import { isoSecondAt } from "../../paths/index.ts";
import { assertVaultIdentityForWrite } from "../vault-identity.ts";
import { machineStatePath } from "../../state/machine-state.ts";
import { claudeSessionRootsSettingOf } from "../../board/machine-settings.ts";
import { discoverConfig } from "../../config.ts";

/** Only ledger schema this build understands. Anything else is refused. */
export const SESSION_LEDGER_SCHEMA_VERSION = 1 as const;

/** Basename of the import ledger inside the derived store. */
const SESSION_LEDGER_FILE = "session-import-ledger.json";

/**
 * The progress stage this sweep opens. One stage, because the walk is
 * three orders of magnitude cheaper than the hashing and a rail that
 * announced it would be reporting on nothing.
 */
const HASH_STAGE = "hash";

/** Absolute path of the session import ledger for a vault. */
export function sessionLedgerPath(vault: string): string {
  return machineStatePath(vault, DERIVED_STORE_DIR, SESSION_LEDGER_FILE);
}

/** What was recorded about one imported session log. */
export interface SessionLedgerEntry {
  /** SHA-256 hex of the file's bytes at the moment it was imported. */
  readonly hash: string;
  /** Which runtime wrote it, for the per-runtime coverage report. */
  readonly runtime: SessionRuntimeId;
  /** When this build imported it, to the second. */
  readonly imported_at: string;
  /**
   * The portable session id the import filed its turns under, present
   * only when the import pinned one explicitly (`--recall-session-id`);
   * absent, the id is the log's basename, as `sessionRefIdentity` derives
   * it. The mining census joins on this, so an explicitly-named import's
   * mining state is not misread as a refused session.
   */
  readonly session_id?: string;
}

/** Absolute log path → what was recorded about it. */
export interface SessionImportLedger {
  readonly schema_version: typeof SESSION_LEDGER_SCHEMA_VERSION;
  readonly entries: Readonly<Record<string, SessionLedgerEntry>>;
}

/** One declared root, measured against the host. */
export interface DiscoveredRoot extends ResolvedSessionRoot {
  /** Whether the directory exists here. Absent is not empty. */
  readonly present: boolean;
}

/** One runtime's coverage: what is here, and how much of it is outstanding. */
export interface RuntimeCoverage {
  readonly runtime: SessionRuntimeId;
  readonly roots: ReadonlyArray<DiscoveredRoot>;
  /** Session logs found under this runtime's roots. */
  readonly found: number;
  /** Of those, the ones the ledger records at their current bytes. */
  readonly imported: number;
  /**
   * Of those, the ones an import would still have work to do on: never
   * recorded, or recorded at different bytes.
   */
  readonly gap: number;
  /**
   * Of those, the ones no adapter in this build can parse. Counted apart
   * from the gap because a gap is work an operator can close, and
   * `found = imported + gap + unparsable` only reads as a coverage answer
   * when the third term is visible.
   */
  readonly unparsable: number;
  /** The gap, as absolute paths, sorted. */
  readonly gapPaths: ReadonlyArray<string>;
}

/** What one machine-wide sweep found. */
export interface SessionDiscovery {
  readonly byRuntime: ReadonlyArray<RuntimeCoverage>;
  readonly found: number;
  readonly imported: number;
  readonly gap: number;
  readonly unparsable: number;
  /**
   * Roots and files that exist and could not be read. Carried even when
   * something was found: a partial sweep found less than it should have,
   * and the counts alone cannot say so.
   */
  readonly unreadable: ReadonlyArray<string>;
}

export interface DiscoverSessionsOptions {
  /** The machine to ask about. Defaults to the one this process runs on. */
  readonly host?: HostContext;
  /** Cooperative deadline, checked once per file. */
  readonly safeguard?: Safeguard;
  /** Where per-file progress goes. Absent means nobody is watching. */
  readonly onProgress?: ProgressSink;
}

/** One file to record as imported. */
export interface SessionImportRecord {
  readonly path: string;
  readonly runtime: SessionRuntimeId;
  /** The explicit recall session id the import used, when one was pinned. */
  readonly sessionId?: string;
}

/**
 * The host this process is running on, with the operator's extra Claude
 * Code session roots carried in: the machine config's `claude_session_roots`
 * and its environment twin, parsed here because the caller named no context.
 * A config that is present and cannot be read or parsed is named among the
 * setting's problems, in fixed words that hold nothing of the file's
 * content; the environment twin is still parsed, so the usable roots are
 * still walked.
 */
function currentHost(): { host: HostContext; settingProblems: ReadonlyArray<string> } {
  const env = process.env;
  const setting = claudeSessionRootsSettingOf(() => discoverConfig().data, env);
  return {
    host: {
      home: env["HOME"] ?? "",
      env,
      claudeSessionRoots: setting.roots,
    },
    settingProblems: setting.problems,
  };
}

/**
 * Read the ledger. A missing file is an empty ledger - every log then
 * classifies as a gap, which is the correct answer for a vault that has
 * imported nothing. A CORRUPT or unknown-schema file is a hard error: a
 * silent reset would report an operator's entire already-imported machine
 * as outstanding and send them to re-import all of it.
 */
export function readSessionLedger(vault: string): SessionImportLedger {
  const path = sessionLedgerPath(vault);
  if (!existsSync(path)) return { schema_version: SESSION_LEDGER_SCHEMA_VERSION, entries: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new Error(`session import ledger is corrupted JSON: ${path}`, { cause: e });
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`session import ledger is not an object: ${path}`);
  }
  const obj = parsed as Record<string, unknown>;
  if (obj["schema_version"] !== SESSION_LEDGER_SCHEMA_VERSION) {
    throw new Error(
      `session import ledger schema_version ${String(obj["schema_version"])} not supported ` +
        `(expected ${SESSION_LEDGER_SCHEMA_VERSION}): ${path}`,
    );
  }
  const entries: Record<string, SessionLedgerEntry> = {};
  const raw = obj["entries"];
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      const entry = readEntry(value);
      if (entry !== null) entries[key] = entry;
    }
  }
  return { schema_version: SESSION_LEDGER_SCHEMA_VERSION, entries };
}

/**
 * One entry, or `null` when it is not one this build can read.
 *
 * The runtime went through JSON, so it is a string until the guard says
 * otherwise: a release that adds a runtime writes entries this one cannot
 * attribute, and attributing them to an arbitrary runtime would be worse
 * than treating the file as never imported.
 */
function readEntry(value: unknown): SessionLedgerEntry | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const hash = row["hash"];
  const runtime = row["runtime"];
  const importedAt = row["imported_at"];
  const sessionId = row["session_id"];
  if (typeof hash !== "string" || !isSessionRuntimeId(runtime)) return null;
  return {
    hash,
    runtime,
    imported_at: typeof importedAt === "string" ? importedAt : "",
    ...(typeof sessionId === "string" && sessionId !== "" ? { session_id: sessionId } : {}),
  };
}

/** Canonical ledger bytes: keys sorted, so a no-op rerun is byte-identical. */
function serializeLedger(entries: Record<string, SessionLedgerEntry>): string {
  const sorted: Record<string, SessionLedgerEntry> = {};
  for (const key of Object.keys(entries).toSorted()) sorted[key] = entries[key]!;
  return (
    JSON.stringify({ schema_version: SESSION_LEDGER_SCHEMA_VERSION, entries: sorted }, null, 2) +
    "\n"
  );
}

/**
 * Record `imports` as imported at their current bytes. Returns `true` when
 * the ledger was rewritten, `false` on a byte-identical no-op.
 *
 * A path that has since vanished is dropped rather than recorded, so it
 * re-classifies as new if it ever reappears. The read, the merge and the
 * write are one critical section under the same lock every other Brain
 * read-modify-write takes: `--discover --all` and an explicit-path import
 * can be running in two processes at once, and two snapshots written back
 * in sequence would each lose the other's entry.
 *
 * An entry is keyed by {@link sessionLogKey} of the record's path: the
 * spelling a sweep of the root produces, so a log imported through a
 * link to its root is found imported by the next sweep and not offered
 * again. The file is still read and checked at the path the caller gave.
 * `host` names the machine whose roots judge the key; a caller that gives
 * none is judged on this one, as the sweep without a host is. An entry the
 * ledger already holds for the same file under another spelling (its real
 * path the record's) is written with the same entry, so no spelling of
 * the file keeps the hash of bytes imported before.
 *
 * Every OTHER entry that no longer names a file is dropped in the same
 * pass. Dropping only the re-submitted ones left a dead key behind for
 * every transcript a runtime renamed, rotated or deleted - and nothing
 * ever removed it, because a re-submission is the one moment the ledger
 * hears a path's name again. The pruning happens here and not in
 * {@link discoverSessions} on purpose: discovery writes nothing, and a
 * report that quietly rewrote the state it reports on would be a report
 * nobody could re-run. The cost is one `existsSync` per entry, on a write
 * path that already hashes a file per record.
 */
export function recordSessionImports(
  vault: string,
  imports: ReadonlyArray<SessionImportRecord>,
  now: Date = new Date(),
  host?: HostContext,
): boolean {
  assertVaultIdentityForWrite(vault);
  const path = sessionLedgerPath(vault);
  const handle = acquireLockSyncWithRetry(path, undefined, { remedy: ingestLockRemedy });
  try {
    const entries: Record<string, SessionLedgerEntry> = { ...readSessionLedger(vault).entries };
    const stamp = isoSecondAt({ nowMs: now.getTime() });
    const ctx = host ?? currentHost().host;
    // The keys the ledger holds, by real path: taken once, when a record
    // is first written, each key resolved once.
    let byReal: Map<string, string[]> | undefined;
    const keysByReal = (): Map<string, string[]> => {
      if (byReal === undefined) {
        byReal = new Map();
        for (const key of Object.keys(entries)) {
          const keyReal = realPathOf(key);
          byReal.set(keyReal, [...(byReal.get(keyReal) ?? []), key]);
        }
      }
      return byReal;
    };
    for (const record of imports) {
      const key = sessionLogKey(record.path, ctx);
      if (!existsSync(record.path)) {
        delete entries[key];
        continue;
      }
      const entry: SessionLedgerEntry = {
        hash: hashFile(record.path),
        runtime: record.runtime,
        imported_at: stamp,
        ...(record.sessionId !== undefined && record.sessionId.trim() !== ""
          ? { session_id: record.sessionId.trim() }
          : {}),
      };
      entries[key] = entry;
      // The same file recorded under another spelling (a root that spelled
      // it first then) is refreshed with it: a sweep that spells it that
      // way again finds its own key first, and must not find the old hash
      // there and report the log outstanding.
      const real = realPathOf(record.path);
      const known = keysByReal();
      const spellings = known.get(real) ?? [];
      for (const alias of spellings) entries[alias] = entry;
      if (!spellings.includes(key)) known.set(real, [...spellings, key]);
    }
    for (const path of Object.keys(entries)) {
      if (!existsSync(path)) delete entries[path];
    }
    const next = serializeLedger(entries);
    if (existsSync(path) && readFileSync(path, "utf8") === next) return false;
    atomicWriteFileSync(path, next);
    return true;
  } finally {
    handle.release();
  }
}

/** Every file matching `root`'s declared glob, sorted, or a read failure. */
function filesUnder(root: DiscoveredRoot): { files: ReadonlyArray<string>; unreadable: string[] } {
  if (!root.present) return { files: [], unreadable: [] };
  try {
    const found = [
      ...new Bun.Glob(root.glob).scanSync({
        cwd: root.path,
        onlyFiles: true,
        // A symlink cycle would drive the walk into unbounded recursion,
        // and a sweep that follows links out of a declared root is
        // reaching further than the declaration says.
        followSymlinks: false,
        // A plain `readdirSync` walk sees dotfiles, and `~/.codex/.tmp`
        // is a declared root; matching it would be inconsistent.
        dot: true,
      }),
    ].map((rel) => join(root.path, rel));
    found.sort();
    return { files: found, unreadable: [] };
  } catch (err) {
    // The root is there and this process cannot see inside it. Reporting
    // zero without saying so is the failure this branch exists to avoid.
    const detail = err instanceof Error ? err.message : String(err);
    return { files: [], unreadable: [`${root.path}: ${detail}`] };
  }
}

/** Whether the declared root exists here, without letting an errno escape. */
function rootPresent(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The ledger entry that counts for the log at `path`, for a sweep's
 * coverage (review round 1, finding 8): the entry keyed by `path` itself,
 * else one whose key has the same real path, whatever spelling it was
 * recorded under. The real paths of the keys are taken on the first miss
 * only, each key once, for the whole sweep; a key that names nothing here
 * resolves to itself, so it matches no file and counts nothing. The rule is
 * `realPathKeyLookup` (`host-facts.ts`), the one the board's lookups of the
 * same ledger and of its scan ledger use (review round 2, finding 16).
 */
function ledgerLookup(
  ledger: SessionImportLedger,
): (path: string) => SessionLedgerEntry | undefined {
  const keyOf = realPathKeyLookup(Object.keys(ledger.entries));
  return (path) => {
    const key = keyOf(path);
    return key === undefined ? undefined : ledger.entries[key];
  };
}

/**
 * Sweep every declared session root on `opts.host` and report, per
 * runtime, what is here and what has never been imported into `vault`.
 *
 * Reads only to hash. Writes nothing - not even the ledger, which records
 * imports and would be lying if a report updated it.
 */
export function discoverSessions(
  vault: string,
  opts: DiscoverSessionsOptions = {},
): SessionDiscovery {
  const machine = opts.host === undefined ? currentHost() : null;
  const host = opts.host ?? machine!.host;
  const ledger = readSessionLedger(vault);
  // A ledger entry counts for a log when their real paths are equal,
  // whatever spelling it was recorded under (review round 1, finding 8):
  // a root this release newly finds (a sibling profile folder) wins the
  // deduplication, and a log recorded under the spelling an earlier
  // release read must not become outstanding again. Each ledger key is
  // resolved at most once per sweep, and only once a log misses its own.
  const recordedFor = ledgerLookup(ledger);
  const unreadable: string[] = [];
  // A machine setting this sweep could not use is named where the sweep
  // names every other thing it could not read.
  if (machine !== null) unreadable.push(...machine.settingProblems);

  // Walk first, so the counter has a denominator before it starts.
  const perRuntime = SESSION_RUNTIME_IDS.map((runtime) => {
    const roots: DiscoveredRoot[] = resolveSessionRootsFor(runtime, host).map((root) => ({
      ...root,
      present: rootPresent(root.path),
    }));
    const files: Array<{ path: string; root: DiscoveredRoot }> = [];
    for (const root of roots) {
      const scan = filesUnder(root);
      unreadable.push(...scan.unreadable);
      for (const path of scan.files) files.push({ path, root });
    }
    return { runtime, roots, files };
  });

  const total = perRuntime.reduce((sum, r) => sum + r.files.length, 0);
  const progress = progressCounter(OPERATION.sessions, opts.onProgress);
  progress.start(HASH_STAGE, total);

  const byRuntime: RuntimeCoverage[] = [];
  try {
    for (const entry of perRuntime) {
      let imported = 0;
      let unparsable = 0;
      const gapPaths: string[] = [];
      for (const file of entry.files) {
        opts.safeguard?.checkpoint();
        progress.advance(HASH_STAGE);
        if (file.root.adapter === null) {
          unparsable += 1;
          continue;
        }
        let hash: string;
        try {
          hash = hashFile(file.path);
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          unreadable.push(`${file.path}: ${detail}`);
          continue;
        }
        if (recordedFor(file.path)?.hash === hash) imported += 1;
        else gapPaths.push(file.path);
      }
      gapPaths.sort();
      byRuntime.push({
        runtime: entry.runtime,
        roots: Object.freeze(entry.roots),
        found: entry.files.length,
        imported,
        gap: gapPaths.length,
        unparsable,
        gapPaths: Object.freeze(gapPaths),
      });
    }
  } catch (err) {
    // The stream promises to terminate whichever way the run ends; a
    // sweep that simply stopped arriving reads as one that hung.
    progress.stop("failed");
    throw err;
  }
  progress.finish();

  return Object.freeze({
    byRuntime: Object.freeze(byRuntime),
    found: byRuntime.reduce((sum, r) => sum + r.found, 0),
    imported: byRuntime.reduce((sum, r) => sum + r.imported, 0),
    gap: byRuntime.reduce((sum, r) => sum + r.gap, 0),
    unparsable: byRuntime.reduce((sum, r) => sum + r.unparsable, 0),
    unreadable: Object.freeze(unreadable.toSorted()),
  });
}

/** One declared root with the runtime that declares it. */
export interface RuntimeRoot {
  readonly runtime: SessionRuntimeId;
  readonly root: ResolvedSessionRoot;
}

/** Which runtime's root a log sits under, and the ledger key it is recorded under. */
export interface SessionLogKey {
  /** The runtime whose root holds the path, or `null` when none does. */
  readonly runtime: SessionRuntimeId | null;
  /** The root's spelling joined with the file's name inside it; the path as given when no root holds it. */
  readonly key: string;
}

/**
 * Which declared root `path` sits under, and the key the ledger records it
 * under: `join(root, relative(root, path))` for the first root that holds
 * it, the path as given otherwise.
 *
 * Pure string work on the paths `realPath` names - no walk, no stat, no
 * hash - because the caller is an explicit-path import that has already
 * done its work and only needs to know whether the file it just imported
 * is part of this machine's coverage. A log the operator copied to `/tmp`
 * is not, and recording it under anything but its own path would put a
 * key in the ledger that no sweep will ever look for again.
 *
 * Containment is judged on the REAL paths of both sides, with
 * `pathIsInsideOn`'s rules for `platform` (a Windows judge folds letter
 * case, as the vault's containment check does): a log named through a
 * symbolic link to a root is inside that root. The key is still the
 * root's own spelling, because that is what the sweep joins
 * (`filesUnder`), and a ledger keyed by the alias would have the sweep
 * report an imported log as outstanding for ever. The key is built with
 * the named platform's own `path` module, so a win32 judgment from any
 * host gives backslash keys, as a Windows sweep's `join` does.
 */
export function sessionLogKeyOn(
  path: string,
  roots: ReadonlyArray<RuntimeRoot>,
  platform: "win32" | "posix",
  realPath: (path: string) => string = (given) => given,
): SessionLogKey {
  const real = realPath(path);
  for (const { runtime, root } of roots) {
    const realRoot = realPath(root.path);
    // `pathIsInsideOn`, not a `${root}/` prefix test: on Windows the
    // separator is `\` and the filesystem is case-insensitive, so a
    // hand-rolled `/` prefix matched nothing and an explicit-path import
    // was never recorded - discovery kept offering a log already imported.
    if (!pathIsInsideOn(platform, real, realRoot)) continue;
    const pathImpl = platform === "win32" ? pathWin32 : pathPosix;
    return { runtime, key: pathImpl.join(root.path, pathImpl.relative(realRoot, real)) };
  }
  return { runtime: null, key: path };
}

/** Every declared root of `ctx`, each with the runtime that declares it, in declared order. */
function runtimeRoots(ctx: HostContext): ReadonlyArray<RuntimeRoot> {
  return SESSION_RUNTIME_IDS.flatMap((runtime) =>
    resolveSessionRootsFor(runtime, ctx).map((root) => ({ runtime, root })),
  );
}

/**
 * The ledger key of a log at `path` on `host` (this machine's by default):
 * the root's spelling when a declared root holds it, the path as given
 * otherwise. See {@link sessionLogKeyOn}.
 */
export function sessionLogKey(path: string, host?: HostContext): string {
  const ctx = host ?? currentHost().host;
  return sessionLogKeyOn(path, runtimeRoots(ctx), hostPlatform(), realPathOf).key;
}

/**
 * Which declared root `path` sits under, or `null` when it sits under
 * none. The runtime half of {@link sessionLogKey}; the two share one
 * judgment, so a path counted as inside a runtime is recorded under that
 * runtime's root.
 */
export function runtimeForPath(path: string, host?: HostContext): SessionRuntimeId | null {
  const ctx = host ?? currentHost().host;
  return sessionLogKeyOn(path, runtimeRoots(ctx), hostPlatform(), realPathOf).runtime;
}

/** This host's path-rules name, narrowed to the two `node:path` flavors. */
function hostPlatform(): "win32" | "posix" {
  return nodePlatform === "win32" ? "win32" : "posix";
}

/** Every outstanding log across every runtime, with the runtime that wrote it. */
export function discoveryGap(discovery: SessionDiscovery): ReadonlyArray<SessionImportRecord> {
  const out: SessionImportRecord[] = [];
  for (const row of discovery.byRuntime) {
    for (const path of row.gapPaths) out.push({ path, runtime: row.runtime });
  }
  return Object.freeze(out);
}
