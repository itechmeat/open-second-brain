/**
 * The board's HTML page on this device (change task-board, WP17; design
 * D20.1, D20.6, D20.7, D29 I5, L1, L2, L3, L6; spec board-html-page).
 *
 * {@link publishBoardHtml} is the only code that writes the page and its
 * stamp. In this order:
 *
 *  1. **Refusals, before anything is read.** Inside a caller's scope below
 *     local reach `local-only` (L3); on a handle without the private
 *     partition `needs-private` (L2); a page folder whose real path (links
 *     followed) lies in the vault, the store or the view folder
 *     `html-refused` (D20.1).
 *  2. **The lock** `board/html-open.lock`, taken once (it is not
 *     re-entrant, so no caller holds it before) within `waitMs`; a lock that
 *     stays busy computes nothing and answers `{ busy: true }`. Its age is
 *     renewed after every step below, so a live publisher's lock never ages
 *     to the stale time between two steps.
 *     Right after it, the publisher writes a fresh random mark into its
 *     lock directory (review of WP18, finding 6: a lock taken over as stale
 *     is a new directory, which holds no mark or another one; no inode or
 *     birth time is relied on, and the lock library's own take-over
 *     callback runs on a timer, which a synchronous publisher never yields
 *     to), renews only a lock that still holds its mark, and removes the
 *     mark before it releases the lock, which removes only an empty
 *     directory; a dead publisher's mark is removed with its stale lock
 *     (`clearStaleBoardLockMark`).
 *  3. **The staging directory**, made once, exclusively, in
 *     `board/html-stage/` before the first read (the fence of D20.7);
 *     every other directory there is removed first: a leftover of a
 *     publisher that died (review of WP17, rulings 2 and 5).
 *  4. **First read** of the held partitions with `heldPartitionsChecked`,
 *     never from the handle: without the private partition, or with it lost
 *     (`HeldPartitionLostError`), the page and its stamp are removed and
 *     nothing is published; any other failure publishes nothing (`busy`).
 *  5. **One projection** on the publisher's handle (`showBoardAnswer`, one
 *     read of the board), of the board the stamp read here names when the
 *     publication follows the stamp (a refresh, ruling 4), then
 *     `publish.decide(answer, stamp)`: the stamp to write after the page,
 *     or `null` for no write. A caller's deadline that has passed after the
 *     projection, or before the staged write, publishes nothing: `busy`
 *     (ruling 3).
 *  6. **Render**, then the **second read**: a publication goes on only when
 *     it gives the same partitions as the first.
 *  7. **Staged writes** of the page and then the stamp, each an exclusive
 *     create (`wx`, mode 0600) in the staging directory that makes no
 *     directory, and their renames into place, the page first. A staged
 *     write or a rename that finds its directory or source gone (the leave
 *     removed the staging folder) publishes nothing: `{ busy: true }`.
 *     Before the first rename the lock must still be the publisher's own:
 *     a lock taken over as stale renames nothing (ruling 2).
 *  8. **Third read**, right after the renames: when it differs from the
 *     first two the page and the stamp are removed (lead ruling D30.7).
 *  9. The staging directory is removed and the lock released, only when it
 *     is still the publisher's own: a lock taken over is its new holder's
 *     to remove, so the publisher only forgets it (`abandonDirLockSync`).
 *
 * The page folder is made with mode 0700 and the files with 0600 on POSIX;
 * on Windows the modes do not apply, and the files take the access of the
 * per-user state folder they lie in.
 */

import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";

import { resolveLockWaitBudgetMs } from "../brain/sync-lockfile.ts";
import { renameWithRetry } from "../fs-atomic.ts";
import { abandonDirLockSync } from "../fs-lock.ts";
import { requireViewTargetHost, type ViewTargetHost } from "../paths/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import type { StorePartition } from "../store/constants.ts";
import {
  BOARD_HTML_LOCK_MARK,
  boardHtmlLockTarget,
  removeBoardHtml,
  takeBoardHtmlLock,
} from "../store/partition-leave.ts";
import {
  heldPartitionsChecked,
  HeldPartitionLostError,
  type StoreHandle,
} from "../store/store-open.ts";
import {
  BOARD_HTML_LOCK_REL,
  BOARD_HTML_STAGE_REL,
  BOARD_HTML_STAMP_REL,
} from "../store/store-paths.ts";
import { REFUSAL_LOCAL_ONLY, REFUSAL_NEEDS_PRIVATE } from "./constants.ts";
import { boardHtmlPath } from "./html-paths.ts";
import { boardHeld } from "./read.ts";
import { renderBoardHtml } from "./render-html.ts";
import { destinationRefused as stateDestinationRefused } from "./state-destination.ts";
import {
  levelSelector,
  parseBoardLevel,
  showBoardAnswer,
  type BoardReadContext,
  type BoardShown,
  type BoardShowRequest,
} from "./show-answer.ts";
import { BOARD_SLICES, type BoardSlice } from "./slices.ts";

/** The refusal of a page folder in the vault, the store or the view folder (design D20.1). */
export const REFUSAL_HTML_REFUSED = "html-refused";

/** The stamp of a page that no `open` has stamped yet: older than every reuse window. */
export const NEVER_OPENED = "1970-01-01T00:00:00.000Z";

/**
 * The open stamp `html-opened.json`: when the page was last opened, with
 * which board and slice, and when an agent's request last started the
 * opener of the page (`html_launched_at`) or of the vault board
 * (`vault_launched_at`), which a failed launch does not take back (review
 * of WP18, findings 1 and 5).
 */
export interface HtmlStamp {
  readonly opened_at: string;
  readonly board: string;
  readonly slice: string;
  readonly html_launched_at?: string;
  readonly vault_launched_at?: string;
}

/** A launch time the stamp may hold: a parseable date. */
const LAUNCH_FIELDS = ["html_launched_at", "vault_launched_at"] as const;

/** One publication: the board to compute inside the lock, and the write decision. */
export interface BoardHtmlPublish extends BoardShowRequest {
  readonly context: BoardReadContext;
  /** The view target resolution the caller supplies. */
  readonly view: ViewTargetHost;
  /** The machine config the view folder is resolved from; the default one when absent. */
  readonly configPath?: string;
  /**
   * Design D26's `publish(answer, stamp)`: from the answer computed inside
   * the lock and the stamp in place, the stamp to write after the page, or
   * `null` to write nothing (an `open` decides open or refresh here, D11.5).
   */
  decide(
    answer: Readonly<Record<string, unknown>>,
    stamp: HtmlStamp | null,
    shown: BoardShown,
  ): HtmlStamp | null;
  /**
   * The board and slice to compute from the stamp read inside the lock,
   * instead of the publication's own (a refresh follows the stamp it finds,
   * so the page and the stamp always name one board: review of WP17,
   * ruling 4).
   */
  readonly follow?: (stamp: HtmlStamp | null) => BoardShowRequest;
}

/** How long a publication may take. */
export interface BoardHtmlPublishOptions {
  /** The wait for the lock, by default the shared lock budget. */
  readonly waitMs?: number;
  /**
   * The caller's deadline on its own clock (`now`): past it after the
   * projection, or before the staged write, nothing is published (`busy`).
   */
  readonly deadlineMs?: number;
  /** The caller's clock for `deadlineMs`; `Date.now` by default. */
  readonly now?: () => number;
}

/** What a publication did. */
export type BoardHtmlPublication =
  | {
      readonly answer: Readonly<Record<string, unknown>>;
      readonly wrote: boolean;
      readonly stamp: HtmlStamp | null;
    }
  | { readonly busy: true }
  | {
      readonly refused:
        | typeof REFUSAL_LOCAL_ONLY
        | typeof REFUSAL_NEEDS_PRIVATE
        | typeof REFUSAL_HTML_REFUSED;
    };

function stampPath(store: StoreHandle): string {
  return join(store.deviceStateDir, BOARD_HTML_STAMP_REL);
}

function parseStamp(text: string): HtmlStamp | null {
  try {
    const value = JSON.parse(text) as Partial<Record<keyof HtmlStamp, unknown>>;
    if (typeof value !== "object" || value === null) return null;
    const { opened_at, board, slice } = value;
    if (typeof opened_at !== "string" || Number.isNaN(Date.parse(opened_at))) return null;
    if (typeof board !== "string" || typeof slice !== "string") return null;
    const launches: Record<string, string> = {};
    for (const key of LAUNCH_FIELDS) {
      const at = value[key];
      if (typeof at === "string" && !Number.isNaN(Date.parse(at))) launches[key] = at;
    }
    return { opened_at, board, slice, ...launches };
  } catch {
    return null;
  }
}

/** The stamp the publisher last wrote on `store`; `null` when there is none or it cannot be read. */
export function readHtmlStamp(store: StoreHandle): HtmlStamp | null {
  try {
    return parseStamp(readFileSync(stampPath(store), "utf8"));
  } catch {
    return null;
  }
}

/**
 * Whether the board's state folder lies where the publisher refuses the
 * page (the vault, the store or the view folder, links followed): neither
 * the page nor the stamp is then written (closure review of WP18, finding 5).
 */
export function boardStateRefused(
  store: StoreHandle,
  vault: string | null,
  configPath: string | undefined,
  viewTargets: ViewTargetHost,
): boolean {
  return destinationRefused(
    join(store.deviceStateDir, "board"),
    store,
    vault,
    configPath,
    viewTargets,
  );
}

/**
 * Whether the board's state folder lies in the vault, the store or the view
 * folder, links followed: the rule of `state-destination.ts`, asked for a
 * store handle (the page and its stamp are refused there; closure review of
 * WP18, finding 5).
 */
function destinationRefused(
  dir: string,
  store: StoreHandle,
  vault: string | null,
  configPath: string | undefined,
  viewTargets: ViewTargetHost,
): boolean {
  return stateDestinationRefused(dir, store.root, vault, configPath, viewTargets);
}

type HeldRead =
  | { readonly held: ReadonlySet<StorePartition> }
  | { readonly lost: true }
  | { readonly unknown: true };

function readHeld(root: string): HeldRead {
  try {
    return { held: heldPartitionsChecked(root).held };
  } catch (err) {
    if (err instanceof HeldPartitionLostError && err.partitions.includes("private")) {
      return { lost: true };
    }
    return { unknown: true };
  }
}

function sameHeld(a: HeldRead, b: HeldRead): boolean {
  if (!("held" in a) || !("held" in b)) return false;
  return a.held.size === b.held.size && [...a.held].every((p) => b.held.has(p));
}

/** Write `text` to `dir/name` by an exclusive create that makes no directory; its path. */
function stageFile(dir: string, name: string, text: string): string {
  const path = join(dir, name);
  const fd = openSync(path, "wx", 0o600);
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return path;
}

/** The answer of a publication that put nothing in place. */
const BUSY = { busy: true } as const;

/** Write a fresh random mark into the lock directory `lockDir`; the mark, or `null`. */
function writeLockMark(lockDir: string): string | null {
  const mark = randomUUID();
  try {
    const fd = openSync(join(lockDir, BOARD_HTML_LOCK_MARK), "wx", 0o600);
    try {
      writeSync(fd, mark);
    } finally {
      closeSync(fd);
    }
    return mark;
  } catch {
    return null;
  }
}

/** The mark the lock directory `lockDir` holds, or `null`. */
function readLockMark(lockDir: string): string | null {
  try {
    return readFileSync(join(lockDir, BOARD_HTML_LOCK_MARK), "utf8");
  } catch {
    return null;
  }
}

/** The page's lock taken with a mark of its own: whether it is still its own, its renewal and release. */
interface MarkedLock {
  readonly ours: () => boolean;
  readonly renew: () => void;
  readonly release: () => void;
}

/**
 * Take the page's lock of `state` within `waitMs` and mark it (see the
 * module docblock); `null` when it stays busy or cannot be taken.
 */
function takeMarkedLock(state: string, waitMs: number | undefined): MarkedLock | null {
  const lockDir = join(state, BOARD_HTML_LOCK_REL);
  const lockTarget = boardHtmlLockTarget(state);
  let release: () => void;
  try {
    release = takeBoardHtmlLock(
      state,
      waitMs ?? resolveLockWaitBudgetMs(),
      "the page is rewritten by the next board command",
    );
  } catch {
    return null;
  }
  const mark = writeLockMark(lockDir);
  const ours = (): boolean => mark !== null && readLockMark(lockDir) === mark;
  return {
    ours,
    renew: () => {
      if (!ours()) return;
      try {
        const now = new Date();
        utimesSync(lockDir, now, now);
      } catch {
        // A lock taken over: the mark check and the staging fence stop this publisher.
      }
    },
    release: () => {
      if (ours()) {
        try {
          unlinkSync(join(lockDir, BOARD_HTML_LOCK_MARK));
          release();
        } catch {
          // Its removal failed: the lock ages to stale and is taken over.
        }
      } else {
        // Taken over: the directory is its new holder's to remove (ruling 2).
        abandonDirLockSync(lockTarget);
      }
    },
  };
}

/**
 * The staging folder, a directory of this device's state and nothing else,
 * emptied of every directory in it: leftovers of publishers that died. A
 * link or a file standing at its path is removed (the link itself, never
 * what it names) and a directory made in its place (review of WP17,
 * ruling 8), so nothing is staged or removed through it.
 */
function freshStage(stageRoot: string): void {
  let own = false;
  try {
    own = lstatSync(stageRoot).isDirectory();
  } catch {
    own = false;
  }
  if (!own) {
    rmSync(stageRoot, { force: true });
    mkdirSync(stageRoot, { mode: 0o700 });
  }
  for (const name of readdirSync(stageRoot)) {
    rmSync(join(stageRoot, name), { recursive: true, force: true });
  }
}

/**
 * The one writer of the page (see the module docblock). `waitMs` bounds
 * the wait for the lock, by default the shared lock budget; `deadlineMs`
 * bounds the whole publication on the caller's clock.
 */
export function publishBoardHtml(
  store: StoreHandle,
  vault: string | null,
  publish: BoardHtmlPublish,
  options: BoardHtmlPublishOptions = {},
): BoardHtmlPublication {
  const view = requireViewTargetHost(publish.view, "publishBoardHtml");
  if (privateWithheld()) return { refused: REFUSAL_LOCAL_ONLY };
  if (!boardHeld(store)) return { refused: REFUSAL_NEEDS_PRIVATE };
  const state = store.deviceStateDir;
  const dir = join(state, "board");
  if (destinationRefused(dir, store, vault, publish.configPath, view)) {
    return { refused: REFUSAL_HTML_REFUSED };
  }
  const clock = options.now ?? Date.now;
  const late = (): boolean => options.deadlineMs !== undefined && clock() > options.deadlineMs;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") chmodSync(dir, 0o700);
  } catch {
    return BUSY;
  }
  const lock = takeMarkedLock(state, options.waitMs);
  if (lock === null) return BUSY;
  // A lock taken over as stale is a new directory without this mark (ruling 2, finding 6).
  const { ours, renew } = lock;
  const removePage = (): void => {
    try {
      removeBoardHtml(state);
    } catch {
      // Left for the next caller's purge.
    }
  };
  let stage: string | null = null;
  try {
    const stageRoot = join(state, BOARD_HTML_STAGE_REL);
    freshStage(stageRoot);
    stage = mkdtempSync(join(stageRoot, "p-"));
    renew();
    const first = readHeld(store.root);
    renew();
    if ("unknown" in first) return BUSY;
    if ("lost" in first || !first.held.has("private")) {
      removePage();
      return { refused: REFUSAL_NEEDS_PRIVATE };
    }
    const stamp = readHtmlStamp(store);
    const request = publish.follow === undefined ? publish : publish.follow(stamp);
    const shown = showBoardAnswer(vault, store, request, publish.context);
    const answer = shown.answer;
    renew();
    if (late()) return BUSY;
    const next = publish.decide(answer, stamp, shown);
    if (next === null) return { answer, wrote: false, stamp };
    const html = renderBoardHtml(answer);
    renew();
    const second = readHeld(store.root);
    renew();
    if ("lost" in second || ("held" in second && !second.held.has("private"))) {
      removePage();
      return { refused: REFUSAL_NEEDS_PRIVATE };
    }
    if (!sameHeld(first, second)) return BUSY;
    if (late()) return BUSY;
    let stagedPage: string;
    let stagedStamp: string;
    try {
      stagedPage = stageFile(stage, "board.html", html);
      stagedStamp = stageFile(stage, "html-opened.json", `${JSON.stringify(next)}\n`);
      renew();
      // A lock taken over as stale is no longer this publisher's: it renames nothing.
      if (!ours()) return BUSY;
      renameWithRetry(stagedPage, boardHtmlPath(store));
    } catch {
      return BUSY;
    }
    let written: HtmlStamp | null = next;
    try {
      renameWithRetry(stagedStamp, stampPath(store));
    } catch {
      written = stamp;
    }
    const third = readHeld(store.root);
    if (!sameHeld(first, third)) {
      removePage();
      return "held" in third && third.held.has("private")
        ? BUSY
        : { refused: REFUSAL_NEEDS_PRIVATE };
    }
    return { answer, wrote: true, stamp: written };
  } catch {
    return BUSY;
  } finally {
    if (stage !== null) rmSync(stage, { recursive: true, force: true });
    lock.release();
  }
}

/**
 * Change the open stamp alone, under the page's lock, while this machine
 * holds the private partition: `change` gets the stamp in place and
 * returns the one to write, or `null` to write nothing. Whether a stamp
 * was written; a busy lock or a failed write writes nothing (review of
 * WP18, findings 1 and 5: a launch reserved and taken back). Where the
 * publisher refuses the page (`vault` and `configPath` name the places, as
 * for the publisher), nothing is written and no folder is made (closure
 * review of WP18, finding 5); the folder is made with the publisher's mode.
 */
export function updateHtmlStamp(
  store: StoreHandle,
  vault: string | null,
  change: (stamp: HtmlStamp | null) => HtmlStamp | null,
  options: {
    readonly waitMs?: number;
    readonly configPath?: string;
    readonly view: ViewTargetHost;
  },
): boolean {
  const view = requireViewTargetHost(options.view, "updateHtmlStamp");
  if (privateWithheld() || !boardHeld(store)) return false;
  const state = store.deviceStateDir;
  const dir = join(state, "board");
  if (destinationRefused(dir, store, vault, options.configPath, view)) return false;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") chmodSync(dir, 0o700);
  } catch {
    return false;
  }
  const lock = takeMarkedLock(state, options.waitMs);
  if (lock === null) return false;
  let staged: string | null = null;
  try {
    const held = readHeld(store.root);
    if (!("held" in held) || !held.held.has("private")) return false;
    const next = change(readHtmlStamp(store));
    if (next === null) return false;
    staged = join(state, "board", `html-opened.${randomUUID()}.tmp`);
    const fd = openSync(staged, "wx", 0o600);
    try {
      writeSync(fd, `${JSON.stringify(next)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (!lock.ours()) return false;
    renameWithRetry(staged, stampPath(store));
    staged = null;
    return true;
  } catch {
    return false;
  } finally {
    if (staged !== null) rmSync(staged, { force: true });
    lock.release();
  }
}

/** Whether `stamp` names the board and slice of `request`. */
function sameBoard(stamp: HtmlStamp, request: BoardShowRequest): boolean {
  return stamp.board === levelSelector(request.level) && stamp.slice === request.slice;
}

/** The context of this machine's own rewrite: its whole local board, at local reach. */
function machineContext(nowMs: number): BoardReadContext {
  return { readable: () => true, now: new Date(nowMs), project: null, captureProject: null };
}

/** The level and slice of `stamp`; the common board for a stamp that names none this build reads. */
function stampedRequest(stamp: HtmlStamp | null): BoardShowRequest {
  const level = parseBoardLevel(stamp?.board ?? "common", null);
  const slice = (BOARD_SLICES as ReadonlyArray<string>).includes(stamp?.slice ?? "")
    ? (stamp!.slice as BoardSlice)
    : "board";
  return { level: "invalid" in level ? { kind: "common" } : level, slice };
}

/**
 * A rewrite of the page with the board and slice of its stamp, while the
 * page exists (design D20.7): through {@link publishBoardHtml}, whose
 * decision inside the lock writes only while the file is still there, with
 * the stamp kept. Nothing is created where no page exists (an `open`
 * creates it). `waitMs` is what is left of the caller's budget. `null` when
 * nothing was attempted; never throws once its view target host is given:
 * without one it refuses by name ({@link ViewTargetHostMissingError})
 * before anything is read.
 */
export function refreshBoardHtml(
  store: StoreHandle,
  vault: string | null,
  nowMs: number,
  options: BoardHtmlPublishOptions & {
    readonly configPath?: string;
    readonly view: ViewTargetHost;
  },
): BoardHtmlPublication | null {
  const view = requireViewTargetHost(options.view, "refreshBoardHtml");
  try {
    if (privateWithheld() || !boardHeld(store)) return null;
    const page = boardHtmlPath(store);
    if (!existsSync(page)) return null;
    const { configPath, view: _view, ...bounds } = options;
    return publishBoardHtml(
      store,
      vault,
      {
        ...stampedRequest(readHtmlStamp(store)),
        context: machineContext(nowMs),
        view,
        ...(configPath !== undefined ? { configPath } : {}),
        // The board the stamp read inside the lock names (ruling 4).
        follow: stampedRequest,
        decide: (_answer, stamp) => {
          if (!existsSync(page)) return null;
          const request = stampedRequest(stamp);
          return (
            stamp ?? {
              opened_at: NEVER_OPENED,
              board: levelSelector(request.level),
              slice: request.slice,
            }
          );
        },
      },
      bounds,
    );
  } catch {
    return null;
  }
}

/**
 * A `show`'s answer, and the page rewritten while it exists (design
 * D20.7): when the page's stamp names the show's level and slice, the
 * rewrite's one projection, computed inside the lock, is the show's answer;
 * otherwise the show computes its own and the page is rewritten with the
 * stamp's. A busy lock leaves the page as it is and the show answers.
 */
export function showWithPage(
  vault: string | null,
  store: StoreHandle,
  request: BoardShowRequest,
  context: BoardReadContext,
  configPath: string | undefined,
  viewTargets: ViewTargetHost,
): Readonly<Record<string, unknown>> {
  const view = requireViewTargetHost(viewTargets, "showWithPage");
  const page = boardHtmlPath(store);
  const present = existsSync(page);
  const stamp = present ? readHtmlStamp(store) : null;
  const same = stamp !== null && sameBoard(stamp, request);
  if (same) {
    const published = publishBoardHtml(store, vault, {
      ...request,
      context,
      view,
      ...(configPath !== undefined ? { configPath } : {}),
      // Only under a stamp of the show's own board (ruling 4): one that an
      // open of another board wrote meanwhile leaves its page as it is.
      decide: (_answer, current) =>
        existsSync(page) && (current === null || sameBoard(current, request))
          ? (current ?? stamp)
          : null,
    });
    if ("answer" in published) return published.answer;
    return showBoardAnswer(vault, store, request, context).answer;
  }
  const own = showBoardAnswer(vault, store, request, context).answer;
  if (present) {
    refreshBoardHtml(store, vault, context.now.getTime(), {
      ...(configPath !== undefined ? { configPath } : {}),
      view,
    });
  }
  return own;
}
