/**
 * The pulse board's page in the human view (design D6; spec
 * `pulse-page` "The view writer renders one page of the board", "The
 * page shows every group", "The page is protected", "A hand edit is
 * overwritten and never read").
 *
 * `pulse.md` at the root of the view folder, rendered from the board's
 * device-local snapshot: every group with its work lines and its items in
 * board order. Only the view writer writes it, from two places:
 *
 *  1. the board's refresh, after a written rebuild with changes
 *     ({@link refreshPulsePage}): the role comes from the settings
 *     read the refresh already made, never from a read of the whole store;
 *     it writes only into a view folder that already exists, so the move
 *     of the default folder from its legacy place stays with the render
 *     pass;
 *  2. every render pass of the view ({@link passPulsePage}), which
 *     rewrites the page when its bytes differ from the render, so a hand
 *     edit goes at the next pass. An idle pass reads no page file: the
 *     page's settled stat is kept with the checksum of its render.
 *
 * Both decide and write under the device-local page lock, from the
 * snapshot on disk at that moment, so a caller holding an older snapshot
 * never puts an older board back over a newer page. A caller with a
 * budget (`budgetMs`) waits for that lock only until it: a write it then
 * skips keeps nothing in the pass's stats, so the next pass, refresh or
 * render, looks at the page again.
 *
 * Every text an agent wrote (a summary, a work line, each line of the
 * details) and the group's name are written as literal text with the task
 * board's rule ({@link escapeBoardText}), so no image, link, HTML tag,
 * comment or heading forms from a record, also one that never passed the
 * write check.
 *
 * Protection: the first line says the page is generated; every write puts
 * a temp file beside it, makes it read-only (on Windows Node maps this to
 * the read-only attribute) and renames it over the page. On Windows the
 * old page is made writable first, since Windows refuses to replace a
 * read-only file; on Linux and macOS a rename needs no write permission on
 * the file, and no mode is ever changed on a path a link could redirect.
 * The page is no page model of the render pass, so an edit is never
 * ingested and a conflict copy is left alone. A regular file at the page's
 * path that does not open with the marker is a note of the person's own
 * (the view folder may be the vault root): it is never replaced, made
 * writable or removed, the page is not written while it is there, and a
 * render pass reports the page as refused; a file that opens with the
 * marker is the page, hand-edited or not. A page path that leads
 * through a link or out of the view folder is refused. A failure is a
 * line in the device-local hook audit and never fails the caller.
 */

import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { PULSE_PAGE_LOCK, PULSE_STATE_DIR } from "../pulse/constants.ts";
import type { PulseSnapshot, SnapshotGroup, SnapshotItem } from "../pulse/types.ts";
import { resolveVault } from "../config.ts";
import { renameWithRetry } from "../fs-atomic.ts";
import { sha256Hex } from "../integrity/digest.ts";
import { appendAuditRecord } from "../reliability/audit.ts";
import { LockBusyError, withLocalLock } from "../store/local-lock.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { escapeBoardText } from "./board-escape.ts";
import { opensPulsePage } from "./default-folder.ts";
import {
  DEVICE_HOOK_AUDIT_DIR,
  VIEW_PULSE_MARKER,
  VIEW_PULSE_PAGE,
  VIEW_PAGE_EXT,
  VIEW_TEMP_PREFIX,
} from "./constants.ts";
import { viewStrings } from "./i18n.ts";
import { pageFileInside } from "./page-path.ts";
import { sameStat, settledStat, statPage, type PageStats } from "./page-stats.ts";
import { resolveViewTarget } from "./target.ts";

const literal = escapeBoardText;

function workLines(group: SnapshotGroup): string[] {
  const { now, recent, next } = group.lines;
  return [
    ...(now === null ? [] : [`- now: ${literal(now)}`]),
    ...recent.map((line) => `- recent: ${literal(line)}`),
    ...next.map((line) => `- next: ${literal(line)}`),
  ];
}

function itemLines(item: SnapshotItem): string[] {
  const facts = [
    item.state,
    ...(item.waiting === null ? [] : [item.waiting]),
    ...(item.deadline === null ? [] : [`deadline ${item.deadline}`]),
    ...(item.stale ? ["stale"] : []),
  ];
  const out = [
    `### =${item.number} ${item.kind}: ${literal(item.summary)}`,
    "",
    `${facts.join(", ")}.`,
  ];
  // The details go in a quote, each line as literal text, as the task
  // board writes a quote: whatever a record holds, nothing in it renders.
  if (item.details !== null && item.details.trim() !== "") {
    out.push(
      "",
      ...item.details.split(/\r\n|\r|\n/u).map((line) => {
        const shown = literal(line);
        return shown === "" ? ">" : `> ${shown}`;
      }),
    );
  }
  return out;
}

/**
 * The page's text for `snapshot`: the marker, the board language and the
 * time of the board's last change (never the time of the rebuild, so a
 * rebuild with no visible change renders the same bytes), then every group
 * with its work lines and its items.
 */
export function renderPulsePage(snapshot: PulseSnapshot): string {
  const strings = viewStrings(snapshot.language);
  const c = snapshot.counts;
  const lines = [
    VIEW_PULSE_MARKER,
    "",
    "# Pulse board",
    "",
    `Language: ${snapshot.language}. Last change ${snapshot.last_change_at ?? "none"}: ` +
      `${c.open} open, ${c.answered} answered, ${c.blocked} blocked, ${c.stale} stale.`,
  ];
  if (snapshot.groups.length === 0) lines.push("", "No item is on the board.");
  for (const group of snapshot.groups) {
    lines.push("", `## ${strings.scopeProject(literal(group.project))}`);
    const work = workLines(group);
    if (work.length > 0) lines.push("", ...work);
    if (group.items.length === 0) lines.push("", "No item is on the board.");
    for (const item of group.items) lines.push("", ...itemLines(item));
  }
  return `${lines.join("\n")}\n`;
}

/** A failure of the page: one line in the device-local hook audit, never thrown. */
export function notePulsePageFailure(store: StoreHandle, err: unknown): void {
  try {
    appendAuditRecord(join(store.deviceStateDir, DEVICE_HOOK_AUDIT_DIR), {
      timestamp: new Date().toISOString(),
      actor: "pulse-board",
      action: "page-write",
      target: VIEW_PULSE_PAGE,
      ok: false,
      details: { error: err instanceof Error ? err.message : String(err) },
    });
  } catch {
    // best effort: the next render tries again
  }
}

/**
 * The bytes of the regular file at `path`, or `null` when nothing is there
 * or it is no regular file (the write then fails and is noted, as before).
 * A regular file that cannot be read throws: it is never replaced unread.
 */
function pageBytes(path: string): Buffer | null {
  try {
    if (!lstatSync(path).isFile()) return null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  return readFileSync(path);
}

/** The pass's line when a note of the person's own holds the page's path. */
function ownNoteDetail(path: string): string {
  return (
    `${path} is a note of your own (it does not start with the board page's generated line), ` +
    "so the pulse board's page is not written while it is there; move or rename the note " +
    "to get the page"
  );
}

/** The page's file in `target`, or an error when the path leaves the view or runs through a link. */
function pagePath(target: string): string {
  const path = pageFileInside(target, VIEW_PULSE_PAGE);
  if (path === null) {
    throw new Error(`the page path ${join(target, VIEW_PULSE_PAGE)} leaves the view folder`);
  }
  return path;
}

const IS_WINDOWS = process.platform === "win32";

/**
 * On Windows, make `path` writable when it exists (Windows refuses to
 * replace or delete a file with the read-only attribute, and creates no
 * link without a privilege); elsewhere nothing, so no mode is changed on a
 * path a link could redirect.
 */
function makeWritableOnWindows(path: string): void {
  if (!IS_WINDOWS) return;
  try {
    chmodSync(path, 0o644);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

/** Put `text` at `path`, read-only; the caller holds the page lock. */
function placePage(path: string, text: string, createFolder: boolean): void {
  const dir = dirname(path);
  if (createFolder) mkdirSync(dir, { recursive: true });
  const temp = join(
    dir,
    `${VIEW_TEMP_PREFIX}${randomBytes(6).toString("hex")}-pulse${VIEW_PAGE_EXT}`,
  );
  try {
    writeFileSync(temp, text, { flag: "wx" });
    chmodSync(temp, 0o444);
    makeWritableOnWindows(path);
    renameWithRetry(temp, path);
  } catch (err) {
    // A temp file of another writer (`EEXIST`) is not this one's to remove.
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") {
      try {
        makeWritableOnWindows(temp);
        unlinkSync(temp);
      } catch {
        // the temp name is the writer's own; the default folder's move removes it
      }
    }
    throw err;
  }
}

/** The snapshot on disk at this moment, or `null` when there is none to render. */
export type CurrentPulseSnapshot = () => PulseSnapshot | null;

/** What {@link writeCurrentPage} found and did. */
type PageWrite =
  /** The page holds `text`, written now or already. */
  | { readonly status: "page"; readonly text: string }
  /** No snapshot is on disk: nothing is written. */
  | { readonly status: "no-snapshot" }
  /** A note of the person's own holds the path: left exactly as it is. */
  | { readonly status: "own-note" };

/**
 * Under the page lock: render the snapshot on disk at that moment and put
 * it at `path` when the page's bytes differ; `null` when a `budgetMs` is
 * given and the lock stays busy past it. A regular file at `path` that
 * does not open with the page's marker is a note of the person's own (the
 * view folder may be the vault root): it is never replaced, made writable
 * or removed, and the page is not written while it is there. A file that
 * opens with the marker is the page, hand-edited or not.
 */
function writeCurrentPage(
  store: StoreHandle,
  path: string,
  current: CurrentPulseSnapshot,
  createFolder: boolean,
  budgetMs: number | undefined,
): PageWrite | null {
  try {
    return withLocalLock(
      join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_PAGE_LOCK),
      (): PageWrite => {
        const held = pageBytes(path);
        if (held !== null && !opensPulsePage(held)) return { status: "own-note" };
        const snapshot = current();
        if (snapshot === null) return { status: "no-snapshot" };
        const text = renderPulsePage(snapshot);
        if (held === null || !held.equals(Buffer.from(text, "utf8"))) {
          placePage(path, text, createFolder);
        }
        return { status: "page", text };
      },
      budgetMs,
    );
  } catch (err) {
    if (budgetMs === undefined || !(err instanceof LockBusyError)) throw err;
    return null;
  }
}

/** What the board's refresh made of the page. */
export type PulsePageOutcome =
  /** The page holds the snapshot on disk, written now or already. */
  | "page"
  /** Nothing was the refresh's to write: not the writer, no folder, no snapshot, a note of the person's own. */
  | "nothing"
  /** The page lock stayed busy past the budget: the page is left for the next refresh or pass. */
  | "busy"
  /** The page write hit an error, noted in the audit: the page does not hold the snapshot, and the next refresh or pass tries again. */
  | "failed";

/** What the board's refresh hands the page. */
export interface PulsePageOptions {
  /** Whether this device holds the view writer role, from the refresh's settings read. */
  readonly viewWriter: boolean;
  readonly configPath?: string;
  /** The view folder; absent: the one the machine config at `configPath` names. */
  readonly viewTarget?: string;
  /** The snapshot on disk, read under the page lock. */
  readonly current: CurrentPulseSnapshot;
  /** How long to wait for the page lock; absent: the store's lock wait. */
  readonly budgetMs?: number;
}

/**
 * The page after a written rebuild of the board's snapshot with changes
 * (caller 1 of design D6): written when this device is the view writer, a
 * view folder is configured and already exists, and the page's bytes
 * differ from the render of the snapshot on disk. An error of the
 * write is `"failed"`: nothing is known about the page then, so a caller
 * that notes a page left for later keeps its note.
 */
export function refreshPulsePage(store: StoreHandle, options: PulsePageOptions): PulsePageOutcome {
  if (!options.viewWriter) return "nothing";
  try {
    const target =
      options.viewTarget ??
      resolveViewTarget(store.root, options.configPath, resolveVault(options.configPath))?.dir ??
      null;
    // Outside a render pass the folder is never created: the default
    // folder's move from its legacy place belongs to the render pass.
    if (target === null || !existsSync(target)) return "nothing";
    const written = writeCurrentPage(
      store,
      pagePath(target),
      options.current,
      false,
      options.budgetMs,
    );
    if (written === null) return "busy";
    return written.status === "page" ? "page" : "nothing";
  } catch (err) {
    notePulsePageFailure(store, err);
    return "failed";
  }
}

/**
 * The page in a render pass (caller 2 of design D6): rewritten when its
 * bytes differ from the render of the snapshot on disk. The page is read
 * only when its stat or the checksum of `snapshot`'s render differs from
 * the ones `stats` kept, and its stat is kept again once it has settled.
 * Returns the line the pass reports when a note of the person's own holds
 * the page's path (the page is not written then), else `null`. With a
 * `budgetMs`, a page lock busy past it skips the write and keeps no stat,
 * so the next pass looks at the page again.
 */
export function passPulsePage(
  store: StoreHandle,
  target: string,
  snapshot: PulseSnapshot,
  stats: PageStats,
  current: CurrentPulseSnapshot,
  budgetMs?: number,
): string | null {
  try {
    const path = pagePath(target);
    const kept = stats.get(VIEW_PULSE_PAGE);
    const sum = sha256Hex(renderPulsePage(snapshot));
    if (kept !== undefined && kept.sum === sum && sameStat(kept, statPage(path))) return null;
    // Captured before the page is read or written: a stat taken later
    // vouches for the bytes only once its times are older than this.
    const observedAtMs = Date.now();
    const written = writeCurrentPage(store, path, current, true, budgetMs);
    if (written === null) {
      stats.delete(VIEW_PULSE_PAGE);
      return null;
    }
    const stat = written.status === "page" ? statPage(path) : null;
    if (written.status === "page" && stat !== null && settledStat(stat, observedAtMs)) {
      stats.set(VIEW_PULSE_PAGE, { ...stat, sum: sha256Hex(written.text) });
    } else {
      // Nothing is kept for a note of the person's own, so every pass looks again.
      stats.delete(VIEW_PULSE_PAGE);
    }
    return written.status === "own-note" ? ownNoteDetail(path) : null;
  } catch (err) {
    stats.delete(VIEW_PULSE_PAGE);
    notePulsePageFailure(store, err);
    return null;
  }
}
