/**
 * The page store of the Brain record lanes (design D14 item 2, task 2.10
 * WP6): the one place the lane modules (dead-ends, handoffs, pledges,
 * obligations, decisions, ...) read and write their pages, so each of them
 * keeps its page format and follows the machine's switch with no code of
 * its own.
 *
 *  - **Store-only machine** (`store-only.ts`): a page is a `lane-entry`
 *    record (`lane-records.ts`), addressed by its legacy path
 *    (`lane-paths.ts`): its frontmatter becomes the entry's fields, its
 *    body the entry's text. A write appends a record through
 *    {@link storeWrite}; a removal appends the entry's tombstone; a move
 *    is the tombstone of the old entry and the new entry, written as one
 *    operation in one partition. Reads fold the lane-entry records. No
 *    byte is written under `<vault>/Brain/`, and no vault is needed.
 *  - **Unswitched machine**: the page is the legacy file, written exactly
 *    as before, with the phase 1 dual write behind the flag
 *    ({@link routeWrite}). A removal or a move dual-writes too: the
 *    stored entry's tombstone, and its entry at the new path
 *    (`./lane-dual-moves.ts`), so a page removed before the switch is not
 *    live again after it.
 *
 * Privacy (phase 1 rules): a page is private when its frontmatter
 * reserves it, or when its fields or text name a private page or one that
 * cannot be judged. Each call is one operation with one verdict, and every
 * record it writes lands in one partition; an enclosing
 * `withOperationPrivacy` raises it too.
 *
 * Authority follows the origin channel (`authorityFromOrigin`): a command
 * the user ran is `human`, an agent tool call is `agent`. Standing rules
 * are always `human` (D14 item 4).
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

import { BRAIN_ROOT_REL } from "../fs/index.ts";
import type { Authority } from "./constants.ts";
import { acquireLockSyncWithRetry } from "../brain/sync-lockfile.ts";
import { BRAIN_SNAPSHOT_REASON, type DestructiveSnapshotGate } from "../brain/types.ts";
import { assertVaultIdentityForWrite } from "../brain/vault-identity.ts";
import {
  assertPageNotLocked,
  atomicCreateFileSyncExclusive,
  atomicWriteFileSync,
  FileAlreadyExistsError,
  removeTreeSync,
  renameWithRetry,
} from "../fs-atomic.ts";
import { assertOutsideCore } from "../path-safety.ts";
import { noVaultRoot } from "../runtime/platform-dirs.ts";
import type { FrontmatterMap } from "../text/index.ts";
import {
  keepHeldFields,
  keepHeldFieldsInText,
  parseFrontmatter,
  parseFrontmatterText,
  readPageToReplace,
  writeFrontmatterAtomic,
  type WriteFrontmatterAtomicOptions,
} from "../vault.ts";
import { assertStoreContentWrite } from "./content-write-gates.ts";
import { type DualWriteContext } from "./dual-write.ts";
import { laneLockTarget, laneStoreFold, wholeLaneStoreFold } from "./lane-fold-cache.ts";
import * as reach from "./lane-reach-guard.ts";
import * as standing from "./lane-standing.ts";
import {
  brainRelOf,
  entryRecord,
  entryText,
  fieldsCopy,
  heldInStore,
  insideBrain,
  isPrivateEntry,
  laneSkillJudge,
  legacyPagePrivate,
  lanePagesInStore,
  replacedShared,
  sameEntry,
  storeEntries,
  storeEntry,
  storeEntryRead,
  storedEntryPrivate,
  tombstoneOf,
  type LaneEntrySnapshot,
  type LanePage,
} from "./lane-entry-store.ts";
import { laneTextParts } from "./lane-raw.ts";
import {
  assertFoldersApart,
  assertLaneDestination,
  dualWriteLaneMove,
  dualWriteLaneRemoval,
  dualWriteLaneTreeMove,
  laneMoveRecords,
  sameLaneEntry,
  type LaneMove,
  storedContent,
  storedLanePathsBelow,
} from "./lane-dual-moves.ts";
import { rawToKeep } from "./lane-raw.ts";
import { brainRelOfEntry, lanePlaceOf } from "./lane-paths.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS, withLocalLock } from "./local-lock.ts";
import { assertKeepsPrivateParts } from "./lane-reach-guard.ts";
import { assertNoteVaultForWrite } from "../vault-adapter/index.ts";
import { withOperationPrivacy } from "./operation-scope.ts";
import { routeWrite, storeWrite } from "./store-write.ts";

export {
  laneEntryClockMs,
  laneEntryInPrivate,
  lanePagesInStore,
  readLaneEntrySnapshot,
  type LaneEntrySnapshot,
  type LanePage,
} from "./lane-entry-store.ts";
export {
  LaneEntryChangedError,
  LaneWriteNotAppliedError,
  LaneWriteUnverifiedError,
} from "./lane-authority.ts";
export { readLaneBase } from "./lane-standing.ts";
export { isPrivateFrontmatter, isPrivatePageFile } from "./private-page.ts";

/**
 * The vault root a lane module works under when no vault is configured.
 * Nothing is ever written below it: with no vault the machine is
 * store-only, so every lane page is a store record. It only gives the lane
 * modules a stable root to build their paths from.
 */
export function laneVaultRoot(vault: string | null | undefined): string {
  return vault ?? noVaultRoot();
}

/**
 * The write guard of a lane write: the vault identity guard (freeze,
 * migration gate, identity marker) on an unswitched machine. On a
 * store-only one the store write checks the store identity in place of
 * the vault marker (design D14 item 13), and the freeze still holds
 * (`./content-write-gates.ts`); a migration gate left naming the vault is
 * a leftover there and refuses nothing.
 */
export function assertLaneWrite(vault: string): void {
  if (lanePagesInStore(vault)) assertStoreContentWrite(vault);
  else assertVaultIdentityForWrite(vault);
}

/** `routeWrite` for a lane path; a path outside `Brain/` is written as a file. */
function routeLaneWrite(
  vault: string,
  path: string,
  spec: Parameters<typeof routeWrite>[0],
  configPath?: string,
): void {
  // A path outside `Brain/` is no lane entry in either mode: a file, never
  // dual-written as a record (it has no place in the lane path rule).
  if (!insideBrain(vault, path)) {
    guardUserVaultWrite(vault, path, configPath);
    spec.legacy();
    return;
  }
  reach.storeWriteAtReach(() => routeWrite(spec));
}

/**
 * The guard of a lane module's write outside `Brain/` on a store-only
 * machine. A path in the user's vault (a materialised `skills/` page, a
 * runbook) goes through the vault adapter's write guard: the vault must be
 * the one bound to this machine's store, and not frozen. With no vault
 * (the no-vault root) there is no user vault to write into, and the
 * adapter refuses by name. A path outside the vault (device-local machine
 * state) has no vault to guard. An unswitched machine guards with
 * `assertLaneWrite` as before.
 */
function guardUserVaultWrite(vault: string, path: string, configPath?: string): void {
  if (!lanePagesInStore(vault, configPath)) return;
  const rel = relative(vault, path);
  if (rel.startsWith("..") || isAbsolute(rel)) return;
  assertNoteVaultForWrite(
    vault === laneVaultRoot(null) ? null : vault,
    "a lane write into the vault",
  );
}

/**
 * Refuse a lane write as a file into the fixed core of the vault, before a
 * folder or a lock file is made. A page held in the store writes no file.
 */
function assertLaneFileOutsideCore(vault: string, path: string, configPath?: string): void {
  if (!heldInStore(vault, path, configPath)) assertOutsideCore(vault, path);
}

function context(vault: string, configPath?: string): DualWriteContext {
  return {
    ...(existsSync(vault) ? { vault } : {}),
    ...(configPath !== undefined ? { configPath } : {}),
  };
}

// ----- Reads --------------------------------------------------------------------

/**
 * Whether the lane file at `path` exists, or, for a lane folder, whether
 * any entry lives below it (what `existsSync` answers for a directory).
 */
export function lanePageExists(vault: string, path: string): boolean {
  if (!heldInStore(vault, path)) return existsSync(path);
  const rel = brainRelOf(vault, path);
  if (rel === "" || rel.startsWith("..")) return false;
  if (lanePlaceOf(rel) !== null && storeEntry(vault, path) !== null) return true;
  const prefix = `${rel}/`;
  for (const value of storeEntries().values()) {
    if (brainRelOfEntry(value.lane, value.entry).startsWith(prefix)) return true;
  }
  return false;
}

/** The page at `path`, or null when there is none. Throws on a legacy page that cannot be read. */
export function readLanePage(vault: string, path: string, configPath?: string): LanePage | null {
  if (heldInStore(vault, path, configPath)) {
    const value = storeEntry(vault, path, configPath);
    return value === null ? null : { path, frontmatter: fieldsCopy(value), body: value.text };
  }
  if (!existsSync(path)) return null;
  const [frontmatter, body] = parseFrontmatterText(readFileSync(path, "utf8"));
  return { path, frontmatter, body };
}

/**
 * `parseFrontmatter(path)` for a lane page: its frontmatter and body, read
 * from the fold on a store-only machine. A page that is not there reads as
 * an empty map and body, as the legacy parser answers an absent file.
 */
export function parseLanePage(vault: string, path: string): readonly [FrontmatterMap, string] {
  if (!heldInStore(vault, path)) return parseFrontmatter(path);
  const value = storeEntry(vault, path);
  return value === null ? [{}, ""] : [fieldsCopy(value), value.text];
}

/**
 * {@link parseLanePage} for a writer about to replace the page whole: a
 * page that is not there is empty, and one that is there and cannot be read
 * throws (`readPageToReplace`), so its reservation and text are not lost.
 */
export function readLanePageToReplace(
  vault: string,
  path: string,
): readonly [FrontmatterMap, string] {
  return heldInStore(vault, path) ? parseLanePage(vault, path) : readPageToReplace(path);
}

/**
 * The write lock of the lane file at `path`, as `acquireLockSyncWithRetry`
 * hands it: the legacy lockfile beside the page on an unswitched machine,
 * a device-local lock on a store-only one (no lock file in the vault).
 */
export function acquireLaneLock(
  vault: string,
  path: string,
  options: { readonly budgetMs?: number } = {},
): { release(): void } {
  if (!heldInStore(vault, path)) {
    assertOutsideCore(vault, path);
    return options.budgetMs === undefined
      ? acquireLockSyncWithRetry(path)
      : acquireLockSyncWithRetry(path, options.budgetMs);
  }
  const target = laneLockTarget(path);
  mkdirSync(dirname(target), { recursive: true });
  const release = acquireDirLock(target, {
    staleMs: STORE_LOCK_STALE_MS,
    budgetMs: options.budgetMs ?? 10_000,
    label: "lane page lock",
    remedy: "retry once the other writer finishes",
  });
  return { release };
}

/**
 * Run `fn` holding the write lock of the lane file at `path`: the legacy
 * lockfile beside it on an unswitched machine (`sync-lockfile.ts`), a
 * device-local lock keyed by the path on a store-only one, so no lock file
 * lands in the vault.
 */
export function withLaneLock<T>(vault: string, path: string, fn: () => T): T {
  if (!heldInStore(vault, path)) {
    assertOutsideCore(vault, path);
    const handle = acquireLockSyncWithRetry(path);
    try {
      return fn();
    } finally {
      handle.release();
    }
  }
  return withLocalLock(laneLockTarget(path), fn);
}

/**
 * The raw text of a lane file, as `readFileSync(path, "utf8")` reads it:
 * a missing file throws an `ENOENT` error, so a caller's own missing-file
 * handling (a named refusal, a skipped row) keeps working in both modes.
 */
export function readLaneFile(vault: string, path: string): string {
  if (!heldInStore(vault, path)) return readFileSync(path, "utf8");
  const text = readLaneText(vault, path);
  if (text !== null) return text;
  const error = new Error(`ENOENT: no such lane file, open '${path}'`) as NodeJS.ErrnoException;
  error.code = "ENOENT";
  throw error;
}

/**
 * The byte size of the lane file at `path`: the file's size on an
 * unswitched machine (throwing for a missing path or one that is not a
 * regular file, as a `statSync` walk would skip it), the UTF-8 length of
 * the entry's text on a store-only one.
 */
export function laneFileBytes(vault: string, path: string): number {
  if (!heldInStore(vault, path)) {
    const stat = statSync(path);
    if (!stat.isFile()) throw new Error(`not a regular file: ${path}`);
    return stat.size;
  }
  return Buffer.byteLength(readLaneFile(vault, path), "utf8");
}

/** The raw text of a lane file (a page, or a JSON or text file), or null. */
export function readLaneText(vault: string, path: string): string | null {
  if (heldInStore(vault, path)) {
    const value = storeEntry(vault, path);
    return value === null ? null : entryText(path, value);
  }
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/**
 * Refuse a text about to replace the lane file at `path` whole when that would
 * lose a part the owner marked private (`assertKeepsPrivateParts`).
 */
export function assertLaneKeepsPrivateParts(vault: string, path: string, next: string): void {
  assertKeepsPrivateParts(readLaneText(vault, path) ?? "", next);
}

/**
 * The names of the lane files directly in `dir` that end in `ext`, sorted:
 * what `readdirSync(dir).filter(...)` gives on an unswitched machine.
 */
export function listLaneFiles(vault: string, dir: string, ext = ".md"): string[] {
  if (!heldInStore(vault, dir)) {
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => name.endsWith(ext))
      .toSorted();
  }
  const names: string[] = [];
  const prefix = brainRelOf(vault, dir);
  for (const value of storeEntries().values()) {
    const rel = brainRelOfEntry(value.lane, value.entry);
    const slash = rel.lastIndexOf("/");
    const parent = slash === -1 ? "" : rel.slice(0, slash);
    if (parent !== prefix || !rel.endsWith(ext)) continue;
    names.push(basename(rel));
  }
  return names.toSorted();
}

/**
 * The stems of the `<prefix><stem>.md` pages a lane folder holds, in
 * either mode ({@link listLaneFiles}); a folder that does not exist holds
 * none.
 */
export function laneStems(vault: string, dir: string, prefix: string): string[] {
  if (!lanePageExists(vault, dir)) return [];
  return listLaneFiles(vault, dir, ".md")
    .filter((name) => name.startsWith(prefix))
    .map((name) => name.slice(prefix.length, -".md".length));
}

/**
 * The vault (or lane root) an absolute `Brain/` path was built under: the
 * part before its last `Brain` segment. For a reader handed only a page
 * path (an entity record's `path`), so it can read the page in both modes.
 */
export function vaultOfBrainPath(path: string): string {
  const parts = path.split(sep);
  const at = parts.lastIndexOf(BRAIN_ROOT_REL);
  return at <= 0 ? dirname(path) : parts.slice(0, at).join(sep) || sep;
}

/**
 * Store-only machine: the absolute paths of every lane file below `dir`, at
 * any depth, sorted (the store has no directories; a folder is a path
 * prefix). An unswitched machine walks its own tree, so this answers `[]`
 * there and the caller keeps its legacy walk.
 */
export function listLaneTree(vault: string, dir: string, ext = ".md"): string[] {
  if (!heldInStore(vault, dir)) return [];
  return storedLanePathsBelow(laneVaultRoot(vault), dir, ext);
}

/**
 * A change stamp of the lane entries a store-only machine reads: it moves
 * whenever a lane record lands, so a reader's memo (the entity index) keyed
 * by it never serves a stale build. The stamp is the stored lane fold's
 * fingerprint, which includes the availability of the blobs a fold skipped
 * (`lane-fold-cache.ts`): a lane update whose body is a pending blob keeps
 * the stamp until its blob arrives, and moves it then, so a memo warmed on
 * the old page is not served after the update becomes readable. Empty on
 * an unswitched machine.
 */
export function laneStoreStamp(vault: string): string {
  if (!lanePagesInStore(vault)) return "";
  return laneStoreFold().fingerprint;
}

// ----- Writes -------------------------------------------------------------------

/**
 * Write the page at `path` (frontmatter and body), with the options
 * `writeFrontmatterAtomic` takes. `overwrite: false` refuses a page that
 * exists with a `FileAlreadyExistsError`, so a slug allocation ladder
 * (`allocateAndCreate`) works the same in both modes. Returns whether
 * anything was written.
 */
export function writeLanePage(
  vault: string,
  path: string,
  frontmatter: FrontmatterMap,
  body: string,
  opts: WriteFrontmatterAtomicOptions & {
    /** The machine config selecting the store for this write. */
    readonly configPath?: string;
    /**
     * The writer's own authority (the restamp passes the snapshot's); the
     * lane's own when absent. The record is still raised to the authority
     * of the record that holds the key (`lane-standing.ts`). The legacy
     * file write ignores it.
     */
    readonly authority?: Authority;
    /** The base the write was computed from (`readLaneBase`); refused when it changed. */
    readonly replaces?: LaneEntrySnapshot | null;
  } = {},
): boolean {
  assertLaneFileOutsideCore(vault, path, opts.configPath);
  let written = true;
  // An overwrite with what the entry already holds writes nothing, as the
  // legacy writer skips a byte-identical file: a page re-rendered on every
  // run must not grow the shards or move the entry's clock.
  if (opts.overwrite === true && heldInStore(vault, path, opts.configPath)) {
    reach.assertLaneWriteAtReach(vault, [path], opts.configPath);
    standing.checkLaneBase(vault, path, opts.replaces, opts.configPath);
    if (sameEntry(storeEntry(vault, path, opts.configPath), frontmatter, body)) return false;
  }
  const replaced = opts.overwrite === true && legacyPagePrivate(vault, path, opts.configPath);
  withCreateLock(
    vault,
    path,
    opts.overwrite !== true,
    opts.existsErrorKind,
    () =>
      routeLaneWrite(
        vault,
        path,
        {
          legacy: () => {
            mkdirSync(dirname(path), { recursive: true });
            const { authority: _a, configPath: _c, replaces: _r, ...fileOpts } = opts;
            written = writeFrontmatterAtomic(path, frontmatter, body, fileOpts);
          },
          store: () => {
            // Reach and privacy judged again from the fold the records are
            // built from (design R5).
            const fold = wholeLaneStoreFold(opts.configPath);
            reach.assertWritableInFold(vault, fold, [path], opts.configPath);
            return [
              ...replacedShared(vault, path, opts.configPath),
              entryRecord(
                vault,
                path,
                frontmatter,
                body,
                replaced ||
                  reach.entryPrivateInFold(vault, fold, path) ||
                  isPrivateEntry(vault, frontmatter, body, undefined, opts.configPath),
                "judged",
                undefined,
                opts.authority,
                standing.holderAuthority(vault, fold, path),
                opts.configPath,
              ),
            ];
          },
          context: context(vault, opts.configPath),
        },
        opts.configPath,
      ),
    opts.configPath,
  );
  standing.readBackLanePage(vault, path, frontmatter, body, opts.configPath);
  return written;
}

/**
 * Write a lane file whole from its text: a page (`.md`, its frontmatter
 * and body are split into the entry's fields and text), a JSON file (its
 * object becomes the fields) or any other text. With `exclusive`, a file
 * that exists is refused with a `FileAlreadyExistsError` in both modes.
 */
export function writeLaneText(
  vault: string,
  path: string,
  text: string,
  opts: {
    readonly exclusive?: boolean;
    readonly replaces?: LaneEntrySnapshot | null;
  } = {},
): void {
  assertLaneFileOutsideCore(vault, path);
  if (opts.exclusive !== true && heldInStore(vault, path)) {
    reach.assertLaneWriteAtReach(vault, [path]);
    standing.checkLaneBase(vault, path, opts.replaces);
    const { fields, body } = laneTextParts(path, text);
    const raw = rawToKeep(path, text, fields, body);
    if (sameEntry(storeEntry(vault, path), fields, body, raw)) return;
  }
  const replaced = opts.exclusive !== true && legacyPagePrivate(vault, path);
  withCreateLock(vault, path, opts.exclusive === true, undefined, () =>
    routeLaneWrite(vault, path, {
      legacy: () => {
        mkdirSync(dirname(path), { recursive: true });
        if (opts.exclusive === true) atomicCreateFileSyncExclusive(path, text);
        else atomicWriteFileSync(path, text);
      },
      store: () => {
        // Reach and privacy judged again from the fold the records are
        // built from (design R5).
        const fold = wholeLaneStoreFold();
        reach.assertWritableInFold(vault, fold, [path]);
        const { fields, body } = laneTextParts(path, text);
        const raw = rawToKeep(path, text, fields, body);
        return [
          ...replacedShared(vault, path),
          entryRecord(
            vault,
            path,
            fields,
            body,
            replaced ||
              reach.entryPrivateInFold(vault, fold, path) ||
              isPrivateEntry(vault, fields, body, raw),
            "judged",
            raw,
            undefined,
            standing.holderAuthority(vault, fold, path),
          ),
        ];
      },
      context: context(vault),
    }),
  );
  standing.readBackLaneText(vault, path, text);
}

/**
 * The fields a writer rendered for the page at `path`, with the ones the
 * page holds and the writer does not write (`keepHeldFields`). Throws on a
 * page that is there and cannot be read: what it reserves is unknown. `own`
 * may depend on what the page holds.
 */
export function withHeldFields(
  vault: string,
  path: string,
  rendered: FrontmatterMap,
  own: ReadonlyArray<string> | ((held: FrontmatterMap) => ReadonlyArray<string>) = [],
): FrontmatterMap {
  const [held] = readLanePageToReplace(vault, path);
  return keepHeldFields(held, rendered, typeof own === "function" ? own(held) : own);
}

/** {@link withHeldFields} for a page rendered as text; its own lines stay byte for byte. */
export function textWithHeldFields(
  vault: string,
  path: string,
  text: string,
  own: ReadonlyArray<string> = [],
): string {
  return keepHeldFieldsInText(readLanePageToReplace(vault, path)[0], text, own);
}

/**
 * {@link writeLaneText} for a page rendered whole from a parsed record: the
 * fields the page holds and the writer does not write are kept.
 */
export function rewriteLaneText(
  vault: string,
  path: string,
  text: string,
  opts: {
    readonly own?: ReadonlyArray<string>;
    readonly replaces?: LaneEntrySnapshot | null;
  } = {},
): void {
  const { own, ...write } = opts;
  writeLaneText(vault, path, textWithHeldFields(vault, path, text, own), write);
}

/**
 * Run a create-once write of `path` under a device-local create lock on a
 * store-only machine, so the existence check and the record append are one
 * step: of two writers racing for one entry, one creates it and the other
 * gets the `FileAlreadyExistsError` the unswitched path's exclusive create
 * gives. An unswitched machine needs no lock (its create is a hardlink),
 * and an overwrite takes none. The lock is keyed apart from the page lock,
 * so a caller holding `withLaneLock` on the same page does not deadlock.
 */
function withCreateLock(
  vault: string,
  path: string,
  createOnce: boolean,
  existsKind: string | undefined,
  fn: () => void,
  configPath?: string,
): void {
  if (!createOnce || !heldInStore(vault, path, configPath)) {
    fn();
    return;
  }
  withLocalLock(laneLockTarget(path, "create\u0000"), () => {
    // Checked outside the store write, so the refusal reaches the caller as
    // the same `FileAlreadyExistsError` (EEXIST) the unswitched path throws;
    // against every partition, so a create never lands over an entry.
    reach.assertLaneWriteAtReach(vault, [path], configPath);
    if (storeEntryRead(vault, path, configPath).value !== null) {
      throw new FileAlreadyExistsError(path, {
        ...(existsKind !== undefined ? { kind: existsKind } : {}),
        displayPath: brainRelOf(vault, path),
      });
    }
    fn();
  });
}

/**
 * Remove the page at `path`; a page that is not there is a no-op. Returns
 * whether this call removed it (`false` when it was already gone, a lost
 * race with another remover included).
 *
 * `beforeRemoval`, when given, runs ahead of the removal on both
 * machines, after the refusals that stand before any write; on an
 * unswitched machine it runs inside the removal's recovery point. A copy
 * written there (a legacy move with a rewrite, a publish, an archive
 * copy) is refused with the removal when the point cannot be written, so
 * the page never ends up in both places.
 */
export function removeLanePage(
  vault: string,
  path: string,
  snapshotGate: DestructiveSnapshotGate,
  beforeRemoval?: () => void,
): boolean {
  if (heldInStore(vault, path)) {
    reach.assertLaneRemovalAtReach(vault);
    beforeRemoval?.();
    if (reach.withheldPrivateKey(vault, path) || storeEntry(vault, path) === null) return false;
    // In the partition the entry lives in, never re-judged from its
    // content now; the reach check, the winner and that partition come
    // from one fold, read as the write builds its records.
    return (
      standing.readBackAppended(
        vault,
        reach.storeWriteAtReach(() =>
          storeWrite(() => reach.removalRecordsAtReach(vault, [path]), context(vault)),
        ),
      ).length > 0
    );
  }
  assertOutsideCore(vault, path);
  assertPageNotLocked(path);
  return snapshotGate(vault, BRAIN_SNAPSHOT_REASON.noteDelete, () => {
    beforeRemoval?.();
    guardUserVaultWrite(vault, path);
    assertOutsideCore(vault, path);
    assertPageNotLocked(path);
    let removed = true;
    try {
      rmSync(path);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      removed = false;
    }
    // The entry the dual write put in the store goes too (`./lane-dual-moves.ts`).
    dualWriteLaneRemoval(vault, () => [path], context(vault));
    return removed;
  }).result;
}

/**
 * Move the page at `from` to `to` (an archive move), optionally rewritten
 * to `rewrite`'s frontmatter and body on the way (a reject that retires a
 * staged page). One operation: on a store-only machine the old entry's
 * tombstone and the new entry are written together: the tombstone in the
 * partition the entry lives in, the new entry there too, or in `private`
 * when the rewritten page is private or the page is one of a private skill at
 * either path.
 * On an unswitched machine a plain move is a rename; a rewrite writes the
 * new page (refusing one that exists) and then removes the old one.
 */
export function moveLanePage(
  vault: string,
  from: string,
  to: string,
  snapshotGate: DestructiveSnapshotGate,
  rewrite?: { readonly frontmatter: FrontmatterMap; readonly body: string },
): void {
  assertLaneDestination(vault, from, to);
  if (!heldInStore(vault, from)) {
    assertOutsideCore(vault, from);
    assertOutsideCore(vault, to);
    if (rewrite !== undefined) {
      removeLanePage(
        vault,
        from,
        snapshotGate,
        // The new page and the removal of the old one share one recovery point.
        // What leaves a private page or skill stays private, whatever the new
        // words say of themselves.
        () =>
          withOperationPrivacy(
            () =>
              legacyPagePrivate(vault, from) ||
              storedEntryPrivate(vault, from) ||
              laneSkillJudge(vault, wholeLaneStoreFold())(from),
            () =>
              writeLanePage(vault, to, rewrite.frontmatter, rewrite.body, {
                overwrite: false,
                vaultForRelativePath: vault,
              }),
          ),
      );
      return;
    }
    assertPageNotLocked(from);
    snapshotGate(vault, BRAIN_SNAPSHOT_REASON.noteDelete, () => {
      guardUserVaultWrite(vault, from);
      assertPageNotLocked(from);
      // Read before the rename replaces it, as a write over the page reads it.
      const destinationPrivate = legacyPagePrivate(vault, to);
      mkdirSync(dirname(to), { recursive: true });
      renameWithRetry(from, to);
      dualWriteLaneMove(vault, { from, to, destinationPrivate }, context(vault));
    });
    return;
  }
  // The removal guard first: while the fold may miss a record, a source
  // the caller's fold does not show gets the fixed answer, not a path.
  reach.assertLaneRemovalAtReach(vault);
  const value = reach.withheldPrivateKey(vault, from) ? null : storeEntry(vault, from);
  if (value === null) throw new Error(`no lane page to move: ${from}`);
  reach.assertLaneWriteAtReach(vault, [to]);
  // A move onto the entry it moves changes nothing.
  if (rewrite === undefined && sameLaneEntry(vault, from, to)) return;
  // The tombstone stays where the entry lives: it must reach every device
  // that saw the entry. The new entry stays there too, unless a rewrite
  // whose page is private raises it to `private`, as does an entry it
  // replaces that is private (nothing lowers an entry's partition) and a
  // fold that may miss a record (the entry may have been raised in it).
  const ofSkill = laneSkillJudge(vault, wholeLaneStoreFold());
  const isPrivate =
    [from, to].some((path) => storedEntryPrivate(vault, path) || ofSkill(path)) ||
    (rewrite !== undefined && isPrivateEntry(vault, rewrite.frontmatter, rewrite.body));
  standing.readBackAppended(
    vault,
    withOperationPrivacy(isPrivate, () =>
      reach.storeWriteAtReach(() =>
        storeWrite(() => {
          // One fold for the reach checks, the moved value, its partition
          // and the tombstone's (design R5): below local reach a source
          // raised since the read above refuses the move, and a destination
          // is judged again; at local reach a source raised meanwhile moves
          // the entry into `private`.
          const fold = wholeLaneStoreFold();
          const source = reach.moveSourceAtReach(vault, fold, from, to);
          if (source === null) return [];
          return [
            // A shared entry this move replaces with a private one goes first.
            ...replacedShared(vault, to),
            tombstoneOf(source.value, false, source.partition, fold.authorities.get(source.key)),
            entryRecord(
              vault,
              to,
              rewrite?.frontmatter ?? source.value.fields,
              rewrite?.body ?? source.value.text,
              isPrivate ||
                [from, to].some(laneSkillJudge(vault, fold)) ||
                reach.entryPrivateInFold(vault, fold, from) ||
                reach.entryPrivateInFold(vault, fold, to),
              "located",
              rewrite === undefined ? source.value.raw : undefined,
              undefined,
              standing.movedStanding(vault, fold, from, to),
            ),
          ];
        }, context(vault)),
      ),
    ),
  );
}

// ----- Folders of lane files (dream bundles) ------------------------------------

/**
 * The names of the folders directly below `dir` that hold lane files: the
 * subdirectories on an unswitched machine, the first path segments of the
 * entries below `dir` on a store-only one (the store has no directories).
 */
export function listLaneDirs(vault: string, dir: string): string[] {
  if (!heldInStore(vault, dir)) {
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted();
  }
  const names = new Set<string>();
  for (const path of listLaneTree(vault, dir, "")) {
    const rest = relative(dir, path).split(sep);
    if (rest.length > 1) names.add(rest[0]!);
  }
  return [...names].toSorted();
}

/**
 * Move the folder `from` (every lane file below it) to `to`. A rename on an
 * unswitched machine; on a store-only one each entry's tombstone and its
 * new entry, all in one store write, each in the entry's own partition.
 * Folders that overlap, one inside the other, are refused in both modes
 * before anything moves; a folder moved onto itself changes nothing.
 */
export function moveLaneTree(
  vault: string,
  from: string,
  to: string,
  snapshotGate: DestructiveSnapshotGate,
): void {
  const movedTo = (path: string): LaneMove => ({
    from: path,
    to: join(to, relative(from, path)),
  });
  // Judged from the paths alone, so a legacy move reads no store first.
  assertLaneDestination(vault, from, to, [movedTo(join(from, "page.md"))]);
  if (relative(from, to) === "") return;
  assertFoldersApart(from, to);
  if (!heldInStore(vault, from)) {
    assertOutsideCore(vault, from);
    assertOutsideCore(vault, to);
    snapshotGate(vault, BRAIN_SNAPSHOT_REASON.noteDelete, () => {
      guardUserVaultWrite(vault, from);
      mkdirSync(dirname(to), { recursive: true });
      renameWithRetry(from, to);
      dualWriteLaneTreeMove(vault, from, to, context(vault));
    });
    return;
  }
  reach.assertLaneRemovalAtReach(vault);
  const paths = reach.treeMembersAtReach(vault, () => listLaneTree(vault, from, ""));
  if (paths.length === 0) return;
  assertLaneDestination(vault, from, to, paths.map(movedTo));
  const destinations = paths.map((path) => movedTo(path).to);
  reach.assertLaneWriteAtReach(vault, destinations);
  // One store write, every record built from one fold (`laneMoveRecords`),
  // each entry placed by itself (design D14 item 18): a shared entry and
  // its tombstone stay in `shared`, so a device that holds only `shared`
  // sees it leave the folder, and a private entry's text never reaches
  // `shared`. An enclosing private operation still raises the moved
  // entries, never their tombstones.
  standing.readBackAppended(
    vault,
    reach.storeWriteAtReach(() =>
      storeWrite(() => {
        const fold = wholeLaneStoreFold();
        // Below local reach a member raised since the check above refuses the
        // whole move (design R5).
        const kept = reach.pathsAtReach(vault, fold, paths);
        // The destinations are judged again against the same fold.
        reach.assertWritableInFold(
          vault,
          fold,
          kept.map((path) => movedTo(path).to),
        );
        const ofSkill = laneSkillJudge(vault, fold);
        return kept.flatMap((path) =>
          laneMoveRecords(vault, fold, movedTo(path), storedContent, ofSkill),
        );
      }, context(vault)),
    ),
  );
}

/** Remove the folder `dir` and every lane file below it; absent is a no-op. */
export function removeLaneTree(
  vault: string,
  dir: string,
  snapshotGate: DestructiveSnapshotGate,
): void {
  if (!heldInStore(vault, dir)) {
    assertOutsideCore(vault, dir);
    snapshotGate(vault, BRAIN_SNAPSHOT_REASON.noteDelete, () => {
      guardUserVaultWrite(vault, dir);
      removeTreeSync(dir);
      dualWriteLaneRemoval(vault, () => storedLanePathsBelow(vault, dir, "", true), context(vault));
    });
    return;
  }
  // One store write, so a folder is never half removed; each tombstone in
  // the partition its entry lives in, so a device that holds only `shared`
  // sees the folder's shared entries go.
  reach.assertLaneRemovalAtReach(vault);
  const paths = reach.treeMembersAtReach(vault, () => listLaneTree(vault, dir, ""));
  if (paths.length === 0) return;
  standing.readBackAppended(
    vault,
    reach.storeWriteAtReach(() =>
      storeWrite(() => reach.removalRecordsAtReach(vault, paths), context(vault)),
    ),
  );
}
