/**
 * Stage 0 of the dream pass: read the whole `Brain/` tree into memory.
 *
 * Pure with respect to the vault: it opens no writer, takes no clock and
 * touches nothing on disk, which is why it is the one part of the pass
 * that is provably runnable on its own (see `dream-step.ts`).
 *
 * A file whose frontmatter will not parse is collected into `corrupted`
 * rather than aborting the scan; the planning phase turns each entry into
 * a `skip-corrupted-frontmatter` log event.
 */

import { legacyVaultOf } from "../brain/no-vault.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

import { remoteDenyVisibilityTokens } from "../paths/index.ts";
import type { FrontmatterMap } from "../text/index.ts";
import type { CorruptedEntry, PreferenceRecord, RetiredRecord, ScanResult } from "./dream-plan.ts";
import type { SignalRecord } from "../rules/index.ts";
import {
  chainVerdict,
  isTombstoned,
  MissingOperationError,
  requirePolicyOperations,
  resolveChainTip,
  SUPERSEDED_BY_KEY,
} from "../paths/index.ts";
import { brainDirs, brainDirsOf, collisionCandidateName } from "../brain/paths.ts";
import type { MemoryFolder, MemoryPage, RulesDreamScanGroup } from "../rules/index.ts";
import { OPERATION } from "../brain/policy/index.ts";
import {
  progressCounter,
  withProgress,
  type ProgressCounter,
  type ProgressSink,
} from "../answers/progress.ts";
import type { Safeguard } from "../brain/policy/index.ts";

const MARKDOWN_EXT = ".md";

/** What a scan of the memory pages takes from its caller. */
export type DreamScanOperations = RulesDreamScanGroup;

/** The members of {@link DreamScanOperations}, complete by its type. */
export const DREAM_SCAN_MEMBERS: Readonly<Record<keyof DreamScanOperations, true>> = {
  buildChainLookup: true,
  legacyMemoryPage: true,
  parsePreferenceMeta: true,
  parseSignalPage: true,
  storeMemoryPages: true,
};

/** `operations`, or the refusal that names the member a scan for `consumer` lacks. */
export function requireDreamScanOperations(
  operations: DreamScanOperations | undefined,
  consumer: string,
): DreamScanOperations {
  requirePolicyOperations(operations, Object.keys(DREAM_SCAN_MEMBERS), consumer);
  return operations!;
}

/** The one stage this read has: it walks the four Brain directories. */
const SCAN_STAGE = "scan";

/**
 * What a caller may hand the scan.
 *
 * The rules operations are required; the deadline and the observer are
 * optional, and their absence means nobody asked, which is the house
 * observer idiom. Those two arrived together because the scan is one of
 * the two units `runDreamStep` runs on its own: reached that way it is a
 * whole call rather than a phase of one, and a call that can walk a large
 * tree needs a deadline and something to say while it does.
 */
export interface ScanBrainOptions {
  /** The parsers and folds of the memory pages (`loadDreamScanOperations`, or the pass's own). */
  readonly operations: DreamScanOperations;
  /**
   * Cooperative deadline; checked once per file read and once per
   * directory.
   *
   * `dream()` DOES pass this one, and the asymmetry with `onProgress`
   * below is deliberate rather than an oversight. A deadline is about the
   * wall-clock the work costs, and the work costs the same inside a pass
   * as it does on its own: the scan is where a large `Brain/` tree is
   * read, so a pass whose scan was unguarded would sit past its budget
   * with the next checkpoint hundreds of files away. A stream, by
   * contrast, is about who is speaking, and inside a pass that is the
   * pass.
   */
  readonly safeguard?: Safeguard;
  /**
   * Where this scan reports, when it is the whole run.
   *
   * `dream()` deliberately does NOT pass one: its own counter already
   * owns a `scan` stage and hands the same sink a second stream would
   * duplicate. A counter with no sink emits nothing, so the pass costs
   * the full run exactly what it did before.
   */
  readonly onProgress?: ProgressSink;
  /** The machine config whose store the pages are read from; absent: the default config. */
  readonly configPath?: string;
}

/** The per-file boundary every collector crosses: deadline, then tick. */
interface DirectoryWalk {
  step(): void;
}

/**
 * Absolute paths of the `.md` files directly inside `dir`, or nothing when it
 * does not exist. Sorted by name in code-unit order: `readdirSync` returns the
 * filesystem's storage order (hash order on ext4, name order on NTFS and
 * APFS), and every list the dream pass writes - `moved_to_processed`, the
 * evidence a promoted preference cites - inherits this order, so an unsorted
 * walk made the same corpus write different bytes on different machines.
 */
function markdownFilesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).toSorted()) {
    if (name.endsWith(MARKDOWN_EXT)) out.push(join(dir, name));
  }
  return out;
}

/**
 * The pages of one memory folder in the order {@link markdownFilesIn}
 * lists them: the files on an unswitched machine, the pages rebuilt from
 * the store's folds on a store-only one (task 2.10), already sorted by
 * name the same way.
 */
function memoryPagesIn(
  operations: DreamScanOperations,
  vault: string | null,
  folder: MemoryFolder,
  configPath: string | undefined,
): MemoryPage[] {
  return (
    operations.storeMemoryPages(vault, folder, configPath !== undefined ? { configPath } : {}) ??
    markdownFilesIn(brainDirs(legacyVaultOf(vault, "memoryPagesIn"))[folder]).map((full) =>
      operations.legacyMemoryPage(legacyVaultOf(vault, "memoryPagesIn"), folder, basename(full)),
    )
  );
}

/**
 * A record's `visibility:` tokens plus any informal privacy marker's
 * reservation (`remoteDenyVisibilityTokens`), as a spreadable slice: `{}`
 * for default visibility, so a record from an untagged page keeps its
 * exact shape.
 *
 * The scan is the one place the pass holds a page's raw frontmatter, so
 * the marker union rides in here: the planner modules are pure folds over
 * the records' token lists (`strictestVisibilityOf` in the topic plan and
 * the cross-topic promotion), and a page saying `access: private` under
 * the informal key must reserve every page drafted from it exactly as a
 * formal `visibility: private` does.
 */
function visibilitySlice(meta: FrontmatterMap): { visibility?: ReadonlyArray<string> } {
  const tokens = remoteDenyVisibilityTokens(meta);
  return tokens.length > 0 ? { visibility: Object.freeze(tokens) } : {};
}

/**
 * Signals from one directory. `inbox/`, `processed/` and `archived/` differ
 * only in the flags they stamp on each record, so they share this walk.
 */
function collectSignals(
  operations: DreamScanOperations,
  files: ReadonlyArray<MemoryPage>,
  active: boolean,
  signals: SignalRecord[],
  corrupted: CorruptedEntry[],
  walk: DirectoryWalk,
  archived = false,
): void {
  for (const page of files) {
    walk.step();
    const full = page.path;
    try {
      // Belief lifecycle suite (t_7d5a3589): a tombstoned signal is
      // excluded from the dream pass so it is never re-clustered.
      const [meta, body] = page.read();
      if (isTombstoned(meta)) continue;
      signals.push({
        path: full,
        signal: operations.parseSignalPage(meta, body, full),
        active,
        ...(archived ? { archived: true as const } : {}),
        ...visibilitySlice(meta),
      });
    } catch (error) {
      if (error instanceof MissingOperationError) throw error;
      corrupted.push({ path: full });
    }
  }
}

function collectPreferences(
  operations: DreamScanOperations,
  files: ReadonlyArray<MemoryPage>,
  preferences: PreferenceRecord[],
  corrupted: CorruptedEntry[],
  walk: DirectoryWalk,
  tombstoned: CorruptedEntry[],
): void {
  for (const page of files) {
    walk.step();
    const full = page.path;
    const rawMeta = page.read()[0];
    // The tombstoned file stays on disk for audit; the pass never plans
    // over it, but its path is still recorded (finding 64): the cross-
    // topic slug check must see a `pref-cross-*` filename it would
    // otherwise re-plan and collide with under `overwrite: false`.
    if (isTombstoned(rawMeta)) {
      tombstoned.push({ path: full });
      continue;
    }
    // Belief lifecycle suite (A4): capture the raw superseded_by pointer
    // (the typed parser drops it) so accelerated chain decay can see a
    // temporally-superseded ancestor.
    const supersededBy =
      typeof rawMeta["superseded_by"] === "string" && rawMeta["superseded_by"] !== ""
        ? (rawMeta["superseded_by"] as string)
        : null;
    try {
      preferences.push({
        path: full,
        pref: operations.parsePreferenceMeta(rawMeta, full),
        supersededBy,
        ...visibilitySlice(rawMeta),
      });
    } catch (error) {
      if (error instanceof MissingOperationError) throw error;
      corrupted.push({ path: full });
    }
  }
}

function collectRetired(
  operations: DreamScanOperations,
  vault: string | null,
  files: ReadonlyArray<MemoryPage>,
  retired: RetiredRecord[],
  corrupted: CorruptedEntry[],
  walk: DirectoryWalk,
): void {
  // The serve-with-correction chain index, built on the first
  // pointer-bearing record and reused for the rest of the walk: a vault
  // whose retired records carry no pointer never pays for it. The scan
  // runs at the operator's own reach, so every on-disk page is indexed -
  // resolution here asks only whether the chain terminates, not who may
  // read it.
  let chainLookup: ReturnType<DreamScanOperations["buildChainLookup"]> | null = null;
  for (const page of files) {
    walk.step();
    const full = page.path;
    // Retired files we only need for topic + id (for supersede
    // bookkeeping) plus the optional `user_rejected_reason` that
    // drives signal-suppression (v0.10.1, _summary §6). We do a
    // lightweight frontmatter parse to avoid the strict folder
    // invariant check failing on permissive setups.
    try {
      const [meta] = page.read();
      const topic = typeof meta["topic"] === "string" ? meta["topic"] : "";
      const id = typeof meta["id"] === "string" ? meta["id"] : "";
      const principle = typeof meta["principle"] === "string" ? meta["principle"] : "";
      const scope = typeof meta["scope"] === "string" ? meta["scope"] : undefined;
      const userReason =
        typeof meta["user_rejected_reason"] === "string"
          ? (meta["user_rejected_reason"] as string).trim()
          : "";
      if (topic && id) {
        // Serve-with-correction coupling (truth-correctable-time-aware,
        // contract item 3): a retired record whose frontmatter declares
        // a successor - the serveable-retired regime - is scanned only
        // when that chain resolves to a tip, and is dropped fail-closed
        // when a hop dangles, so the pass never plans over a correction
        // that is not there. A record with no pointer is not in the
        // predicate's regime and is scanned as before.
        const pointer = meta[SUPERSEDED_BY_KEY];
        if (typeof pointer === "string" && pointer.trim() !== "") {
          chainLookup ??= operations.buildChainLookup(vault);
          const verdict = chainVerdict(id, resolveChainTip(pointer, chainLookup));
          if (verdict.action === "drop") continue;
        }
        retired.push({
          path: full,
          topic,
          id,
          principle,
          ...(scope ? { scope } : {}),
          ...(userReason ? { user_rejected_reason: userReason } : {}),
          ...visibilitySlice(meta),
        });
      }
    } catch (error) {
      if (error instanceof MissingOperationError) throw error;
      corrupted.push({ path: full });
    }
  }
}

/**
 * Read the whole `Brain/` tree into memory. Pure: it opens no writer, takes
 * no clock and touches nothing on disk, which is why it is the one part of
 * the pass that is provably runnable on its own (see `dream-step.ts`).
 */
export function scanBrain(vault: string | null, opts: ScanBrainOptions): ScanResult {
  requireDreamScanOperations(opts?.operations, "scanBrain");
  const progress = progressCounter(OPERATION.dream, opts.onProgress);
  return withProgress(progress, () => scanBrainRun(vault, opts, progress));
}

function scanBrainRun(
  vault: string | null,
  opts: ScanBrainOptions,
  progress: ProgressCounter,
): ScanResult {
  const dirs = brainDirsOf(vault);
  const { configPath, operations } = opts;
  // The four listings are `readdirSync` with no parse, so front-loading
  // them costs a directory read each and buys the stage its denominator:
  // the file count IS the unit this stage ticks in, and a reader watching
  // a bare counter cannot tell a scan a tenth of the way through from one
  // about to finish. The stage still opens before the first checkpoint,
  // so an already-elapsed guard leaves a stream that spoke once.
  const inbox = memoryPagesIn(operations, vault, "inbox", configPath);
  const processed = memoryPagesIn(operations, vault, "processed", configPath);
  // Archived signals are read as inactive history: the plan never counts
  // them, but a preference whose evidence link resolves to one still
  // derives its sign from it (see `deriveActiveSign`).
  const archived = memoryPagesIn(operations, vault, "archived", configPath);
  const preferenceFiles = memoryPagesIn(operations, vault, "preferences", configPath);
  const retiredFiles = memoryPagesIn(operations, vault, "retired", configPath);
  progress.start(
    SCAN_STAGE,
    inbox.length +
      processed.length +
      archived.length +
      preferenceFiles.length +
      retiredFiles.length,
  );
  const signals: SignalRecord[] = [];
  const preferences: PreferenceRecord[] = [];
  const retired: RetiredRecord[] = [];
  const corrupted: CorruptedEntry[] = [];
  const tombstonedPreferences: CorruptedEntry[] = [];
  // One boundary for all four collectors: the per-file read is where the
  // work is, so it is where the deadline is honoured and where a reader
  // learns the scan is still moving. Collapsed into one object because
  // four collectors taking two more parameters each is four chances to
  // thread one of them and forget the other.
  const walk: DirectoryWalk = {
    step: () => {
      opts.safeguard?.checkpoint();
      progress.advance(SCAN_STAGE);
    },
  };

  // The directory boundary is a checkpoint too, and not only for
  // symmetry: a tree with no markdown in it crosses no per-file boundary
  // at all, and a deadline that only a populated vault can trip is a
  // deadline that is absent exactly where a caller cannot predict it.
  // The tick stays per file - a directory is not a unit of work a reader
  // can count.
  const collectors: ReadonlyArray<() => void> = [
    () => collectSignals(operations, inbox, true, signals, corrupted, walk),
    () => collectSignals(operations, processed, false, signals, corrupted, walk),
    () => collectSignals(operations, archived, false, signals, corrupted, walk, true),
    () =>
      collectPreferences(
        operations,
        preferenceFiles,
        preferences,
        corrupted,
        walk,
        tombstonedPreferences,
      ),
    () => collectRetired(operations, vault, retiredFiles, retired, corrupted, walk),
  ];
  for (const collect of collectors) {
    opts.safeguard?.checkpoint();
    collect();
  }

  const archivedNames = archivedNamesOf(operations, vault, dirs.archived, configPath);
  return {
    signals: withFreeSignalIds(signals, inbox, processed, archivedNames),
    preferences,
    retired,
    corrupted,
    tombstonedPreferences,
    archivedNames,
  };
}

/**
 * The scanned signals, with a free id for each inbox signal whose name in
 * `processed/` a different signal already holds: the same topic written
 * again on one day after a pass consumed the first, or another device's
 * signal that arrived by sync. Named here, before anything is planned, so
 * the rule's evidence, the log and the moved file all name the same signal;
 * the apply step renames the page (`settleSignalNames`). A byte-identical
 * page in `processed/` is the same signal and keeps its id. The store keeps
 * one record per id, so a rebuilt page has nothing to settle.
 */
function withFreeSignalIds(
  signals: SignalRecord[],
  inbox: ReadonlyArray<MemoryPage>,
  processed: ReadonlyArray<MemoryPage>,
  archivedNames: ReadonlySet<string>,
): SignalRecord[] {
  const held = new Map(processed.filter((p) => !p.stored).map((p) => [p.name, p.path]));
  if (held.size === 0) return signals;
  const taken = new Set([...held.keys(), ...archivedNames, ...inbox.map((p) => p.name)]);
  return signals.map((rec) => {
    const holder = held.get(`${rec.signal.id}${MARKDOWN_EXT}`);
    if (!rec.active || holder === undefined || sameFile(rec.path, holder)) return rec;
    let attempt = 2;
    while (taken.has(`${collisionCandidateName(rec.signal.id, attempt)}${MARKDOWN_EXT}`)) attempt++;
    const id = collisionCandidateName(rec.signal.id, attempt);
    taken.add(`${id}${MARKDOWN_EXT}`);
    return { ...rec, signal: { ...rec.signal, id } };
  });
}

/** Whether two files are proven to hold the same bytes; one that cannot be read is not. */
export function sameFile(a: string, b: string): boolean {
  try {
    return readFileSync(a).equals(readFileSync(b));
  } catch {
    return false;
  }
}

/** The archived folder's entry names; the rebuilt pages' names on a store-only machine. */
function archivedNamesOf(
  operations: DreamScanOperations,
  vault: string | null,
  dir: string,
  configPath: string | undefined,
): ReadonlySet<string> {
  const stored = operations.storeMemoryPages(
    vault,
    "archived",
    configPath !== undefined ? { configPath } : {},
  );
  return stored === null ? entryNamesIn(dir) : new Set(stored.map((page) => page.name));
}

/** Every entry name directly inside `dir`, or none when it does not exist. */
function entryNamesIn(dir: string): ReadonlySet<string> {
  if (!existsSync(dir)) return new Set();
  return new Set(readdirSync(dir));
}

/** What the archive rule needs from the inbox, read the way the pass reads it. */
export interface InboxArchiveScan {
  /** Paths of the Markdown files directly in `inbox/`, the files the pass walks. */
  readonly inboxPaths: ReadonlyArray<string>;
  /** Active inbox signal records: tombstoned and unparseable files left out. */
  readonly signals: ReadonlyArray<SignalRecord>;
  /** Every entry name in `inbox/archived/`. */
  readonly archivedNames: ReadonlySet<string>;
}

/**
 * The inbox half of {@link scanBrain}, for the `inbox-archivable` doctor
 * check: the same walk and the same per-file skips, so the check selects
 * from exactly the records the pass would.
 */
export function scanInboxForArchive(
  vault: string | null,
  operations: DreamScanOperations,
  configPath?: string,
): InboxArchiveScan {
  requireDreamScanOperations(operations, "scanInboxForArchive");
  const dirs = brainDirsOf(vault);
  const inbox = memoryPagesIn(operations, vault, "inbox", configPath);
  const signals: SignalRecord[] = [];
  collectSignals(operations, inbox, true, signals, [], { step: () => {} });
  return {
    inboxPaths: inbox.map((page) => page.path),
    signals,
    archivedNames: archivedNamesOf(operations, vault, dirs.archived, configPath),
  };
}
