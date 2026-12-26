/**
 * Take a partition off this machine on purpose (design D7 of change
 * `store-hardening`).
 *
 * The held partitions are sticky (`held-ledger.ts`): a machine that held a
 * partition whose `store.json` is gone refuses every store operation. This
 * module clears what this machine kept of a partition once its folder no
 * longer carries the identity file: the held marker, the seen-shard
 * entries and the digest caches, marker last, so a failed clearing leaves
 * the machine still holding the partition (it fails closed, and
 * `HeldPartitionLostError` still names the verb). A `store.json` that
 * returns is held again by `recordHeldPartitions`.
 *
 * The board's HTML page (change task-board, design D20.7, D20.8) leaves
 * with the private partition: the leave first runs
 * {@link purgeLostBoardHtml}, then, on its clearing path, takes the page's
 * lock, removes the page's staging folder, the page and its stamp with the
 * digest caches, and releases the lock only after the held marker is gone.
 * A page lock that stays busy past the wait never stops the store's own
 * clearing: the page is left, the clearing runs to the end, and the answer
 * says the page was not removed (`boardPage: "not-removed"`); the next
 * board command, view pass or dream gate removes it, since the purge
 * removes a page wherever this machine does not hold the private partition.
 * The quiet notice's day state (`board/quiet-notice-day`, a date) goes on
 * the same clearing path; a removal that fails stops nothing. The records
 * of observed work (`board/observed-work/`: session identities and changed
 * paths) go there too, and one that stays refuses the leave. The board's
 * device-local index of transcript paths a hook was handed
 * (`board/session-paths.json`, change session-log-profiles, design D5)
 * goes too: the leave clears it on the clearing path, and the purge
 * clears it before its page check, so a store that never had a page still
 * loses it. Its removal runs under the index's own lock within the
 * store's wait, and a removal that fails refuses the leave as
 * `clear-failed`, the held marker still in place; the purge, which
 * tries the lock once, answers `false` and tries again on its next pass.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
} from "node:fs";
import { join } from "node:path";

import { removeTreeSync } from "../fs-atomic.ts";
import { requireViewTargetHost, type ViewTargetHost } from "../paths/index.ts";
import { clearSessionPaths } from "./session-paths-clear.ts";
import { STORE_IDENTITY_FILE, type StorePartition } from "../store-engine/index.ts";
import { forgetHeldPartition, isHeldPartitionMarked } from "./held-ledger.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS, storeLockWaitMs } from "./local-lock.ts";
import { heldPartitions, readStoreId } from "./store-open.ts";
import { forgetSeenPartition } from "./seen-shards.ts";
import {
  BOARD_HTML_LOCK_REL,
  BOARD_HTML_REL,
  BOARD_HTML_STAGE_REL,
  BOARD_HTML_STAMP_REL,
  BOARD_OBSERVED_WORK_REL,
  deviceStateDirFor,
} from "./store-paths.ts";
import { isPathInsideResolved } from "../fs/index.ts";
import { partitionDir } from "../store-engine/index.ts";

/** The target of the page's lock in `stateDir`: the lock directory is `<target>.lock`. */
export function boardHtmlLockTarget(stateDir: string): string {
  return join(stateDir, BOARD_HTML_LOCK_REL.slice(0, -".lock".length));
}

/**
 * Remove the board's HTML page of `stateDir`: its staging folder (every
 * publisher's staging directory in it), then the page, then its stamp. In
 * this order no publisher that lost the lock can put a page back. The page
 * is private, so it goes too when the staging folder cannot be removed.
 * Returns whether the page was there; throws when a removal fails.
 */
export function removeBoardHtml(stateDir: string): boolean {
  const page = join(stateDir, BOARD_HTML_REL);
  const existed = existsSync(page);
  try {
    removeTreeSync(join(stateDir, BOARD_HTML_STAGE_REL));
  } finally {
    rmSync(page, { force: true });
    rmSync(join(stateDir, BOARD_HTML_STAMP_REL), { force: true });
  }
  return existed;
}

function boardHtmlPresent(stateDir: string): boolean {
  return [BOARD_HTML_STAGE_REL, BOARD_HTML_REL, BOARD_HTML_STAMP_REL].some((rel) =>
    existsSync(join(stateDir, rel)),
  );
}

/** Take the page's lock of `stateDir` within `budgetMs`; its release. Throws `ELOCKED` when busy. */
/** The file a page publisher writes into the page's lock directory: its random mark (WP18 review, finding 6). */
export const BOARD_HTML_LOCK_MARK = "mark";

/**
 * Remove the mark of a stale page lock, so the lock library's take-over,
 * which removes only an empty directory, can take it: a publisher that
 * died holding the lock left its mark there. A lock that is not stale is
 * left alone.
 */
export function clearStaleBoardLockMark(stateDir: string): boolean {
  const lockDir = join(stateDir, BOARD_HTML_LOCK_REL);
  try {
    const stat = statSync(lockDir);
    if (Date.now() - stat.mtimeMs < STORE_LOCK_STALE_MS) return false;
    unlinkSync(join(lockDir, BOARD_HTML_LOCK_MARK));
    // The removal renewed the directory's age: it is put back, so the lock stays stale.
    utimesSync(lockDir, stat.atime, stat.mtime);
    return true;
  } catch {
    // No lock, or no mark in it.
    return false;
  }
}

/**
 * Take the page's lock of `stateDir` within `budgetMs`; its release. A
 * lock that went stale with a dead publisher's mark in it during the wait
 * has its mark removed and is tried again within the budget.
 */
export function takeBoardHtmlLock(
  stateDir: string,
  budgetMs: number,
  remedy = "retry once the board page is no longer being written",
): () => void {
  const started = Date.now();
  clearStaleBoardLockMark(stateDir);
  for (;;) {
    try {
      return acquireDirLock(boardHtmlLockTarget(stateDir), {
        staleMs: STORE_LOCK_STALE_MS,
        budgetMs: Math.max(0, budgetMs - (Date.now() - started)),
        label: "board page lock",
        remedy,
      });
    } catch (err) {
      if (!clearStaleBoardLockMark(stateDir)) throw err;
    }
  }
}

/**
 * Remove the board's HTML page when this machine does not hold the private
 * partition: lost (its `store.json` gone, its held marker still here) or
 * left (both gone, the page outliving a leave whose page lock was busy),
 * with no store handle, since no store can be opened when it is lost
 * (design D20.7, D26). The held partitions are read from `root` with
 * `heldPartitions`, never with the check that throws; the store id that
 * names the device state comes from any partition that still shows it,
 * and when none does nothing is removed. The page's lock is tried once:
 * on a busy lock nothing is removed, because its holder is a publisher,
 * whose own reads find the loss, or the leave. When the device state lies
 * inside `vault` (where no page is ever written) no lock is taken there.
 * The same purge removes the board's index of transcript paths a hook was
 * handed (`board/session-paths.json`) and the records of observed work
 * (`board/observed-work/`) whatever comes of the page.
 * `configPath` is the machine config the view folder is resolved from, the
 * default one when absent.
 * Returns `true` when it removed the page; never throws once its view
 * target host is given: without one it refuses by name
 * ({@link ViewTargetHostMissingError}) before anything is read.
 */
export function purgeLostBoardHtml(
  root: string,
  vault: string | null,
  viewTargets: ViewTargetHost,
  configPath?: string,
): boolean {
  const view = requireViewTargetHost(viewTargets, "purgeLostBoardHtml");
  try {
    const found = heldPartitions(root);
    if (found.held.has("private")) return false;
    if (found.storeId === null) return false;
    const stateDir = deviceStateDirFor(found.storeId);
    // The index of transcript paths goes with the page, whether or not a
    // page was ever written (session-paths.ts); a writer that still holds
    // its lock keeps it for this pass, and the next pass tries again; never
    // throws.
    clearSessionPaths(
      {
        storeId: found.storeId,
        storeRoot: root,
        vault,
        view,
        ...(configPath !== undefined ? { configPath } : {}),
      },
      { lockWaitMs: 0 },
    );
    // So do the records of observed work, which nothing looks at any more.
    try {
      removeTreeSync(join(stateDir, BOARD_OBSERVED_WORK_REL));
    } catch {
      // A file another process holds stays for the next pass.
    }
    if (!boardHtmlPresent(stateDir)) return false;
    if (vault !== null && isPathInsideResolved(stateDir, vault, process.platform)) {
      return removeBoardHtml(stateDir);
    }
    const release = takeBoardHtmlLock(stateDir, 0);
    try {
      return removeBoardHtml(stateDir);
    } finally {
      release();
    }
  } catch {
    return false;
  }
}

/** Why {@link leavePartition} refuses. */
export class PartitionLeaveRefusal extends Error {
  constructor(
    readonly reason: "shared" | "still-held" | "files-left" | "no-store-id" | "clear-failed",
    message: string,
  ) {
    super(message);
    this.name = "PartitionLeaveRefusal";
  }
}

/** The home of the board's index of transcript paths, as the board names it. */
export interface BoardIndexHome {
  readonly storeId: string;
  readonly storeRoot: string;
  readonly vault: string | null;
}

/**
 * The board's share of a partition's departure, which the board owner
 * supplies (`../board/departure.ts`, design Decision 2 of the change
 * `decouple-storage-and-diagnostics`): the removal of its index of
 * transcript paths, of the quiet notice's day state and of the records of
 * observed work. The leave says when each is called; the first two never throw.
 */
export interface BoardDeparture {
  /** The view target resolution the board's cleanup runs with. */
  readonly viewTargets: ViewTargetHost;
  /** Remove the board's index of transcript paths: whether none is left. */
  readonly clearSessionPaths: (
    home: BoardIndexHome,
    options?: { readonly lockWaitMs?: number },
  ) => boolean;
  /** Remove the quiet notice's day state of the store `storeId`. */
  readonly clearQuietNoticeDay: (storeId: string) => boolean;
  /** Remove every record of observed work of the store `storeId`; throws when one stays. */
  readonly clearObservedWork: (storeId: string) => void;
}

/** A leave called without one of the operations its departure takes. */
export class PartitionDepartureMissingError extends Error {
  constructor(readonly operation: string) {
    super(
      `leaving a partition takes ${operation} from its owner, and none was supplied; ` +
        "nothing was cleared",
    );
    this.name = "PartitionDepartureMissingError";
  }
}

/** Refuse a missing departure operation before the leave clears anything. */
function assertDepartureOperations(options: {
  readonly board: BoardDeparture | undefined;
  readonly digestCacheRoot: ((storeId: string) => string) | undefined;
}): void {
  if (typeof options.digestCacheRoot !== "function") {
    throw new PartitionDepartureMissingError("digestCacheRoot");
  }
  if (typeof options.board?.clearSessionPaths !== "function") {
    throw new PartitionDepartureMissingError("board.clearSessionPaths");
  }
  if (typeof options.board.clearQuietNoticeDay !== "function") {
    throw new PartitionDepartureMissingError("board.clearQuietNoticeDay");
  }
  if (typeof options.board.clearObservedWork !== "function") {
    throw new PartitionDepartureMissingError("board.clearObservedWork");
  }
  if (
    typeof options.board.viewTargets?.configuredViewTargetDir !== "function" ||
    typeof options.board.viewTargets.resolveViewTargetDir !== "function"
  ) {
    throw new PartitionDepartureMissingError("board.viewTargets");
  }
}

/** What a leave reported: whether it left, and what it cleared. */
export interface LeavePartitionResult {
  readonly left: boolean;
  readonly partition: StorePartition;
  readonly cleared: {
    readonly heldMarker: boolean;
    readonly seenShards: number;
    readonly digestCaches: boolean;
  };
  /**
   * Set when the board's HTML page could not be removed because its lock
   * stayed busy past the wait; the store's clearing ran to the end anyway.
   */
  readonly boardPage?: "not-removed";
}

/**
 * Take `partition` off this machine's held list of the store at `root`:
 * refuse what it cannot do safely, then clear this machine's device-local
 * state of it, marker last.
 */
export function leavePartition(options: {
  readonly root: string;
  readonly partition: StorePartition;
  readonly force?: boolean;
  /** The configured vault: no lock of the board's page is taken inside it. */
  readonly vault?: string | null;
  /** The board's cleanup, supplied by the board owner. */
  readonly board: BoardDeparture;
  /**
   * The folder of every compiled digest cache of the store `storeId`
   * (`../brain/compiled-digest-path.ts`), which the leave removes.
   */
  readonly digestCacheRoot: (storeId: string) => string;
}): LeavePartitionResult {
  assertDepartureOperations(options);
  const { root, partition } = options;
  const purged = purgeLostBoardHtml(root, options.vault ?? null, options.board.viewTargets);
  if (partition === "shared") {
    throw new PartitionLeaveRefusal(
      "shared",
      "the shared partition holds every rule of the brain store; leaving it is leaving " +
        "the store, which this command does not do",
    );
  }
  const dir = partitionDir(root, partition);
  const refuseStillHeld = (): void => {
    if (!existsSync(join(dir, STORE_IDENTITY_FILE))) return;
    throw new PartitionLeaveRefusal(
      "still-held",
      `${join(dir, STORE_IDENTITY_FILE)} is still here, so the ${partition} partition is not ` +
        `left; stop syncing ${dir}, remove the folder, then run the command again`,
    );
  };
  refuseStillHeld();
  if (!isHeldPartitionMarked(root, partition)) {
    return {
      left: false,
      partition,
      cleared: { heldMarker: false, seenShards: 0, digestCaches: false },
    };
  }
  let entries: string[];
  try {
    entries = existsSync(dir) ? readdirSync(dir) : [];
  } catch (err) {
    const code = (err as { code?: string } | null)?.code ?? "unknown";
    throw new PartitionLeaveRefusal(
      "files-left",
      `could not list ${dir} (${code}), so this machine's state of the ${partition} partition ` +
        "cannot be checked; fix the cause, then run the command again",
    );
  }
  if (entries.length > 0 && options.force !== true) {
    throw new PartitionLeaveRefusal(
      "files-left",
      `${dir} still holds ${entries.length} item(s) of the ${partition} partition without its ` +
        `${STORE_IDENTITY_FILE}; remove the folder, or pass --force to leave the partition ` +
        "anyway (its files are then ignored on this machine)",
    );
  }
  let storeId: string | null;
  let idProblem: string | null = null;
  try {
    storeId = readStoreId(partitionDir(root, "shared"));
  } catch (err) {
    storeId = null;
    idProblem = err instanceof Error ? err.message : String(err);
  }
  if (storeId === null) {
    // `idProblem` is null for a missing file and otherwise the read's own
    // error, which already carries the full path, so the wording below
    // names the path once either way.
    const what =
      idProblem ?? `${join(partitionDir(root, "shared"), STORE_IDENTITY_FILE)} is missing`;
    throw new PartitionLeaveRefusal(
      "no-store-id",
      `${what}, so the device-local state of the ${partition} partition cannot be found; ` +
        "restore the shared partition's identity file first (sync, or a backup), then run the " +
        "command again",
    );
  }
  let digestCaches = false;
  let seenShards = 0;
  // The board's page (design D20.8): its lock is held from before the page
  // goes until after the held marker is gone, so no publisher computes in
  // between; none is taken inside the vault, where no page is written.
  // Only when something of the page is present, or was until the purge
  // above (review of WP17, ruling 1): a store that never had a page is left
  // exactly as before the page existed, with no folder made and no lock
  // taken. The leave runs with `store.json` gone, so no publisher can make
  // a page after this check.
  const stateDir = deviceStateDirFor(storeId);
  const vault = options.vault ?? null;
  const boardPage = partition === "private" && (purged || boardHtmlPresent(stateDir));
  const lockPage =
    boardPage && !(vault !== null && isPathInsideResolved(stateDir, vault, process.platform));
  let releasePage: (() => void) | null = null;
  // A page lock that stays busy leaves the page and stops nothing else.
  let pageBusy = false;
  if (lockPage) {
    try {
      mkdirSync(join(stateDir, "board"), { recursive: true, mode: 0o700 });
      releasePage = takeBoardHtmlLock(stateDir, storeLockWaitMs());
    } catch {
      pageBusy = true;
    }
  }
  try {
    if (boardPage && !pageBusy) removeBoardHtml(stateDir);
    // The quiet notice's day state leaves with the board
    // (quiet-notice-day.ts); never throws.
    if (partition === "private") {
      options.board.clearQuietNoticeDay(storeId);
      options.board.clearObservedWork(storeId);
    }
    const cacheDir = options.digestCacheRoot(storeId);
    const existed = existsSync(cacheDir);
    removeTreeSync(cacheDir);
    digestCaches = existed;
    seenShards = forgetSeenPartition(root, storeId, partition);
    // The index of transcript paths leaves with the board (session-paths.ts),
    // under its own lock, waited for within the store's budget: a hook's
    // write still in flight is not undone, and a lock that stays busy
    // refuses the leave here, before the held marker goes, so no clean
    // leave is reported while the file stays (review round 1, finding 4).
    if (
      partition === "private" &&
      !options.board.clearSessionPaths({ storeId, storeRoot: root, vault })
    ) {
      throw new Error(
        "board/session-paths.json, the index of transcript paths, could not be removed",
      );
    }
  } catch (err) {
    releasePage?.();
    throw new PartitionLeaveRefusal(
      "clear-failed",
      `could not clear this machine's state of the ${partition} partition ` +
        `(${err instanceof Error ? err.message : String(err)}); the partition is still held ` +
        "here; fix the cause, then run the command again",
    );
  }
  try {
    // A sync tool may have brought the identity file back while the caches
    // were cleared: the marker goes only while the file is still absent.
    refuseStillHeld();
    let heldMarker: boolean;
    try {
      heldMarker = forgetHeldPartition(root, partition);
    } catch (err) {
      throw new PartitionLeaveRefusal(
        "clear-failed",
        `could not remove the held marker of the ${partition} partition ` +
          `(${err instanceof Error ? err.message : String(err)}); the partition is still held ` +
          "here; fix the cause, then run the command again",
      );
    }
    return {
      left: true,
      partition,
      cleared: { heldMarker, seenShards, digestCaches },
      ...(pageBusy ? { boardPage: "not-removed" as const } : {}),
    };
  } finally {
    releasePage?.();
  }
}
