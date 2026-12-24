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
 * never puts an older board back over a newer page. Both read the watch
 * service's state file at that moment too: the header names the web
 * page's address while a service of this machine serves it (design D13),
 * and the service rewrites the page when its listener starts and when it
 * stops, so every writer renders the same bytes meanwhile. A caller with a
 * budget (`budgetMs`) waits for that lock only until it: a write it then
 * skips keeps nothing in the pass's stats, so the next pass, refresh or
 * render, looks at the page again.
 *
 * Every text a record holds (a summary, a work line, the details, the
 * group's name) is written through the pulse renderer
 * ({@link renderPulseText}): ordinary punctuation as written, and every
 * fragment that could form an image, link, HTML tag, comment, heading,
 * list, emphasis or code as one code span, so nothing of a record renders,
 * also a record that never passed the write check. The details of an item
 * are drawn as blocks: the list lines an author wrote are lists the
 * renderer writes itself, and the text of every line stays literal.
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
import { dirname, isAbsolute, join, relative, sep } from "node:path";

import type {
  CurrentPulseSnapshot,
  PulsePageOptions,
  PulsePageOutcome,
  OutdatedServerCount,
  PulseSnapshot,
  PulseStrings,
  SnapshotGroup,
  SnapshotItem,
  SnapshotSession,
} from "../pulse/index.ts";
import { renameWithRetry } from "../fs-atomic.ts";
import { destinationInGatedVault } from "../migration-gate.ts";
import { sha256Hex } from "../integrity/index.ts";
import { appendAuditRecord } from "../reliability/audit.ts";
import { LockBusyError } from "../store-engine/index.ts";
import { withLocalLock } from "../store/local-lock.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { opensPulsePage } from "./default-folder.ts";
import { DEVICE_HOOK_AUDIT_DIR, VIEW_PULSE_PAGE, VIEW_PAGE_EXT } from "../paths/index.ts";
import { VIEW_PULSE_MARKER, VIEW_TEMP_PREFIX } from "./constants.ts";
import { pageFileInside, requirePolicyOperations } from "../paths/index.ts";
import {
  isMissingOperation,
  requirePulsePageOperations,
  type ViewPassHost,
  type ViewPulsePageOperations,
} from "./ports.ts";
import { pulseTextRenderer, type PulseTextRenderer } from "./pulse-render.ts";
import { sameStat, settledStat, statPage, type PageStats } from "./page-stats.ts";

/** What the lines of one page are made with: the board's reading of its items, its words, and the render of a record's text. */
interface PageWords {
  readonly pulse: ViewPulsePageOperations;
  readonly strings: PulseStrings;
  readonly literal: PulseTextRenderer;
}

/** The most closed items a group lists. */
export const PULSE_PAGE_CLOSED_SHOWN = 3;

/** The day of an ISO instant, as the page shows it. */
const dayOf = (iso: string): string => iso.slice(0, 10);

/**
 * An ISO instant as the page's header shows it: the same UTC day the item
 * lines show, its time to the minute (seconds dropped, never rounded),
 * and the zone.
 */
const instantOf = (iso: string, strings: PulseStrings): string =>
  strings.instant(dayOf(iso), iso.slice(11, 16));

/** The lines of one block of work lines, each a list item under `indent`. */
function blockLines(
  block: SnapshotSession,
  { strings, literal }: PageWords,
  indent: string,
): string[] {
  const { now, recent, next } = block.lines;
  return [
    ...(now === null ? [] : [`${indent}- ${strings.line.now}: ${literal(now)}`]),
    ...recent.map((line) => `${indent}- ${strings.line.recent}: ${literal(line)}`),
    ...next.map((line) => `${indent}- ${strings.line.next}: ${literal(line)}`),
  ];
}

/**
 * The blocks of work lines of `group` (design D11), each its own list:
 * an unlabelled block (one live session, or the lines 2.2.0 wrote) as
 * plain items; a labelled one under its agent's name and, when two names
 * match, its session tag; then the count of the blocks not shown.
 */
function workBlocks(group: SnapshotGroup, words: PageWords): string[][] {
  const { strings, literal } = words;
  const blocks = group.sessions.map((block) => {
    if (block.label === null) return blockLines(block, words, "");
    const tag = block.tag === null ? "" : ` (${literal(block.tag)})`;
    return [`- ${literal(block.label)}${tag}:`, ...blockLines(block, words, "  ")];
  });
  return [
    ...blocks.filter((b) => b.length > 0),
    ...(group.more_sessions > 0 ? [[strings.moreSessions(group.more_sessions)]] : []),
  ];
}

const isClosed = (item: SnapshotItem): boolean =>
  item.state === "done" || item.state === "withdrawn";

/**
 * An open or answered item: its line, the line naming the notices it
 * replaced (change pulse-notices, D9.2), the meanwhile line when present,
 * and its details folded under it. An open notice (change pulse-notices,
 * D6) holds its token, the kind word, the agent and since when alone: no
 * state word, no waiting word, and no deadline and no stale mark, which
 * no listing shows for a notice whatever the snapshot holds.
 */
function openItemLines(
  item: SnapshotItem,
  { pulse, strings, literal }: PageWords,
  allItems: ReadonlyArray<SnapshotItem>,
): string[] {
  const openNotice = item.kind === "notice" && item.state === "open";
  const deadline = pulse.pulseShownDeadline(item);
  const facts = [
    ...pulse.pulseTokenMarks(item, strings),
    ...(openNotice ? [] : [item.state === "answered" ? strings.answered : strings.state.open]),
    strings.kind[item.kind],
    ...(openNotice || item.waiting === null ? [] : [strings.waiting[item.waiting]]),
    literal(item.agent),
    strings.since(dayOf(item.raised_at)),
    ...(deadline === null ? [] : [strings.deadline(literal(deadline))]),
    ...(pulse.pulseShownStale(item) ? [strings.stale] : []),
  ];
  const out = [`=${item.number} ${facts.join(" · ")}: ${literal(item.summary)}`];
  // The tokens of the notices it replaced, resolved over every group of
  // the board (change pulse-notices, D9.2), so an item another project's
  // listing shows names its predecessors by the tokens they carry now.
  const replaced = pulse.pulseReplaces(allItems, item).map((notice) => notice.token);
  if (replaced.length > 0) out.push(strings.replaces(replaced));
  if (item.meanwhile !== null) out.push(`${strings.meanwhile}: ${literal(item.meanwhile)}`);
  // The details are plain text, shown as paragraphs and lists in a
  // quote the renderer owns (each line under `> `): whatever a record
  // holds, nothing in it renders but the lists of its own list lines.
  const details = item.details === null ? "" : literal(item.details, "details");
  if (details !== "") out.push(...details.split("\n"));
  return out;
}

/** A closed item: one line, its outcome and day, kind, summary and answer; no waiting, deadline or stale mark. */
function closedItemLine(item: SnapshotItem, { pulse, strings, literal }: PageWords): string {
  const state = item.state === "withdrawn" ? "withdrawn" : "done";
  // A notice the owner ended reads "seen" where another item reads "done"
  // (change pulse-notices, D6); a withdrawn notice reads as any other. An
  // item a successor replaced reads "replaced by <token>" instead, never
  // both (change pulse-notices, D9.2).
  const day = dayOf(item.closed_at ?? item.updated_at);
  const outcome =
    item.replaced_by != null && item.replaced_by !== ""
      ? strings.replacedBy(item.replaced_by, day)
      : item.kind === "notice" && state === "done"
        ? strings.seen(day)
        : strings.closed(state, day);
  const facts = [...pulse.pulseTokenMarks(item, strings), outcome, strings.kind[item.kind]];
  const out = `=${item.number} ${facts.join(" · ")}: ${literal(item.summary)}`;
  const answer = item.answers.at(-1)?.text;
  return answer === undefined ? out : `${out} — ${strings.answer}: ${literal(answer)}`;
}

/**
 * The blocks of `group`, in the order of design D6 (change
 * pulse-notices) and D7.3: the open items that are not notices in number
 * order, the answered items, one label line with the count of the open
 * notices and every open notice under it, the most recently raised first,
 * then the work lines, the three most recently closed items and a count
 * of the rest (the closed ones the listing gives most recently closed
 * first). Each block is its own paragraph, quote or list on the page, so
 * no item line is ever read as the continuation of the block above it.
 * The listing layer gives the order and the marks, so a snapshot an
 * earlier release built is listed by this release's rules with no rebuild.
 */
function groupBlocks(
  group: SnapshotGroup,
  words: PageWords,
  allItems: ReadonlyArray<SnapshotItem>,
): string[][] {
  const { strings } = words;
  const sections = words.pulse.pulseSections(group.items);
  const blocks = [
    ...sections.asks.map((item) => openItemLines(item, words, allItems)),
    ...sections.answered.map((item) => openItemLines(item, words, allItems)),
    ...(sections.news.length > 0
      ? [
          [strings.newsLabel(sections.news.length)],
          ...sections.news.map((item) => openItemLines(item, words, allItems)),
        ]
      : []),
    ...workBlocks(group, words),
    ...sections.closed
      .slice(0, PULSE_PAGE_CLOSED_SHOWN)
      .map((item) => [closedItemLine(item, words)]),
  ];
  const rest = sections.closed.length - PULSE_PAGE_CLOSED_SHOWN;
  if (rest > 0) blocks.push([strings.closedMore(rest)]);
  if (blocks.length === 0) blocks.push([strings.emptyGroup]);
  return blocks;
}

/**
 * The page host of the vault page: the two reads a page build makes under its
 * lock, and what the page takes from the pulse board.
 */
export interface PulsePageHost extends ViewPulsePageOperations {
  /** The web page's address while a service of this machine serves it, or `null`. */
  readonly servedAddress: (store: Pick<StoreHandle, "deviceStateDir">) => string | null;
  /** The count of outdated servers of this machine that cannot write the board. */
  readonly outdatedServers: (store: Pick<StoreHandle, "deviceStateDir">) => OutdatedServerCount;
}

/** What resolves the view folder and the vault of a configuration for the page. */
export type PulsePageFolderHost = Pick<ViewPassHost, "vault" | "viewTarget">;

const FOLDER_HOST = ["vault", "viewTarget"] as const;
const PAGE_HOST = ["servedAddress", "outdatedServers"] as const;

/** What the page's render takes beside the snapshot. */
export interface PulsePageRenderOptions {
  /**
   * The address of the web page a service of this machine serves, as a
   * browser on this machine opens it (never with the access token: the
   * page is a synced file); `null` or absent while none serves it.
   */
  readonly webAddress?: string | null;
  /**
   * How many outdated servers of this machine cannot write the board (the
   * live marks of `outdated-marks.ts`, change stale-session-after-update,
   * design D7.5); no line at zero or absent, unless the check stopped at
   * its bounds.
   */
  readonly outdatedServers?: number;
  /**
   * Whether the check of the marks stopped at its bounds: the line says
   * "at least", or, at zero, that the count is unknown.
   */
  readonly outdatedServersAtLeast?: boolean;
}

/**
 * The page's text for `snapshot` (design D7; spec `pulse-page`): the
 * marker, the title, one header line naming the time
 * of the board's last change (never the time of the rebuild, so a
 * rebuild with no visible change renders the same bytes) and the counts
 * of what waits for the owner, what blocks work and what closed
 * recently; the line naming how many outdated servers of this machine
 * cannot write the board, while there are any (change
 * stale-session-after-update, design D7.5, `options.outdatedServers`); the
 * line naming the web page's address while a service of
 * this machine serves it (design D13, `options.webAddress`); the notice
 * line while a machine still on 2.2.0 writes the
 * board (design D12.3); then every group in the snapshot's order (the
 * projects, the 2.2.0 groups nobody adopted yet under their old label,
 * design D4.3), "Outside projects" last. Every fixed word is English;
 * the record texts stand as their writers wrote them, in any language
 * (change pulse-writing-language); no device id is written. `pulse` is the
 * board's own reading of its items, with its fixed words.
 */
export function renderPulsePage(
  snapshot: PulseSnapshot,
  pulse: ViewPulsePageOperations,
  options: PulsePageRenderOptions = {},
): string {
  requirePulsePageOperations(pulse, "renderPulsePage");
  const strings = pulse.PULSE_STRINGS;
  const literal = pulseTextRenderer(pulse);
  const words: PageWords = { pulse, strings, literal };
  const { PULSE_OUTSIDE_GROUP } = pulse;
  // Every item of the board, of every group: the tokens of a successor's
  // predecessors are resolved over them all, so an item that another
  // project's group holds is named by the token it carries now (change
  // pulse-notices, D9.2).
  const allItems = snapshot.groups.flatMap((group) => group.items);
  const webAddress = options.webAddress ?? null;
  const outdated = Math.max(0, Math.floor(options.outdatedServers ?? 0));
  // The counts come from the listing layer (change pulse-notices, D6), so
  // a snapshot an earlier release built is counted by this release's
  // rules: news is counted apart from what waits for the owner.
  const t = pulse.pulseTally(snapshot);
  const lines = [
    VIEW_PULSE_MARKER,
    "",
    `# ${strings.title}`,
    "",
    `${strings.lastChange}: ${
      snapshot.last_change_at === null
        ? strings.noChange
        : instantOf(snapshot.last_change_at, strings)
    }. ` +
      strings.counts({ owner: t.waiting, news: t.news, blocked: t.blocking, closed: t.closed }),
    // How many outdated servers of this machine cannot write the board (change
    // stale-session-after-update, design D7.5), first after the header; a
    // check that stopped at its bounds says so also at zero.
    ...(outdated > 0
      ? ["", strings.outdatedServers(outdated, options.outdatedServersAtLeast === true)]
      : options.outdatedServersAtLeast === true
        ? ["", strings.outdatedServersUncompleted()]
        : []),
    // The address of the web page while a service of this machine serves it (design D13).
    ...(webAddress === null ? [] : ["", strings.webPage(webAddress)]),
    // One line while a machine still on 2.2.0 writes the board (design D12.3).
    ...(snapshot.notice ? ["", strings.notice220] : []),
  ];
  // The groups in the board's order; the group of what lies outside every
  // project (design D4) where the owner's order puts it, else last, its
  // heading alone while nothing is there (change pulse-project-order, D2).
  const outside = snapshot.groups.find((g) => g.project === PULSE_OUTSIDE_GROUP) ?? null;
  const placed = pulse.orderPulseGroups(
    [
      ...snapshot.groups
        .filter((g) => g.project !== PULSE_OUTSIDE_GROUP)
        .map((group) => ({ id: group.id, kind: group.kind, project: group.project, group })),
      { id: pulse.PULSE_OUTSIDE_ID, kind: "outside", group: outside },
    ],
    snapshot.project_order,
  );
  for (const { kind, group } of placed) {
    if (kind === "outside") {
      lines.push("", `## ${strings.outsideProjects}`);
      if (group !== null)
        for (const block of groupBlocks(group, words, allItems)) lines.push("", ...block);
      continue;
    }
    if (group === null) continue;
    // A project's display name (change pulse-project-names, D6), rendered
    // defensively, then through the same literal renderer as the key.
    const label = group.kind === "project" ? pulse.pulseShownName(group.display_name) : null;
    lines.push("", `## ${literal(label ?? group.project)}`);
    for (const block of groupBlocks(group, words, allItems)) lines.push("", ...block);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * What a page build of this machine adds to the snapshot: the web page's
 * address while a service serves it, and the count of the outdated servers
 * that cannot write the board, which is a check of the marks (change
 * stale-session-after-update, design D7.5: each Markdown page build counts
 * them and removes the ones that do not count).
 */
function pageExtras(store: StoreHandle, host: PulsePageHost): PulsePageRenderOptions {
  const outdated = host.outdatedServers(store);
  return {
    webAddress: host.servedAddress(store),
    outdatedServers: outdated.count,
    outdatedServersAtLeast: outdated.atLeast,
  };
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
 * given and the lock stays busy past it, or when the page is to change while
 * a migration holds the vault around it: it is left as it is then, for later. A regular file at `path` that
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
  host: PulsePageHost,
): PageWrite | null {
  try {
    return withLocalLock(
      join(store.deviceStateDir, host.PULSE_STATE_DIR, host.PULSE_PAGE_LOCK),
      (): PageWrite | null => {
        const held = pageBytes(path);
        if (held !== null && !opensPulsePage(held)) return { status: "own-note" };
        const snapshot = current();
        if (snapshot === null) return { status: "no-snapshot" };
        const text = renderPulsePage(snapshot, host, pageExtras(store, host));
        if (held === null || !held.equals(Buffer.from(text, "utf8"))) {
          // Asked last, after every wait: a migration may have begun meanwhile.
          if (destinationInGatedVault(dirname(path))) return null;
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

/** The view folder the machine config at `configPath` names, or `null` for none or one refused. */
function configuredTarget(
  store: StoreHandle,
  host: PulsePageFolderHost,
  configPath: string | undefined,
): string | null {
  try {
    return host.viewTarget(store.root, configPath, host.vault(configPath))?.dir ?? null;
  } catch (err) {
    if (isMissingOperation(err)) throw err;
    return null;
  }
}

/**
 * The page's file in the view folder the machine config at `configPath`
 * names, or `null` when it names none (or one that cannot be used). The
 * watch service looks whether the file is still there (design D10.3).
 * Never throws.
 */
export function pulsePageFile(
  store: StoreHandle,
  host: PulsePageFolderHost,
  configPath?: string,
): string | null {
  requirePolicyOperations(host, FOLDER_HOST, "pulsePageFile");
  const target = configuredTarget(store, host, configPath);
  if (target === null) return null;
  return pageFileInside(target, VIEW_PULSE_PAGE);
}

/**
 * Where the page lies as the web page names it (design D13.8): its path
 * inside the vault with `/` between the folders, or, for a view folder
 * outside the vault, the page's file name alone; never a path of the
 * machine. `null` when no view folder is configured. Never throws.
 */
export function pulsePageLocation(
  store: StoreHandle,
  host: PulsePageFolderHost,
  configPath?: string,
): string | null {
  requirePolicyOperations(host, FOLDER_HOST, "pulsePageLocation");
  const file = pulsePageFile(store, host, configPath);
  if (file === null) return null;
  let vault: string | null = null;
  try {
    vault = host.vault(configPath);
  } catch (err) {
    if (isMissingOperation(err)) throw err;
    vault = null;
  }
  if (vault !== null) {
    const inside = relative(vault, file);
    if (inside !== "" && !inside.startsWith("..") && !isAbsolute(inside)) {
      return inside.split(sep).join("/");
    }
  }
  return VIEW_PULSE_PAGE;
}

export type { CurrentPulseSnapshot, PulsePageOptions, PulsePageOutcome };

/**
 * The page after a written rebuild of the board's snapshot with changes
 * (caller 1 of design D6): written when this device is the view writer, a
 * view folder is configured and already exists, and the page's bytes
 * differ from the render of the snapshot on disk. An error of the
 * write is `"failed"`: nothing is known about the page then, so a caller
 * that notes a page left for later keeps its note.
 */
export function refreshPulsePage(
  store: StoreHandle,
  options: PulsePageOptions,
  host: PulsePageHost & PulsePageFolderHost,
): PulsePageOutcome {
  requirePolicyOperations(host, [...PAGE_HOST, ...FOLDER_HOST], "refreshPulsePage");
  requirePulsePageOperations(host, "refreshPulsePage");
  if (!options.viewWriter) return "nothing";
  try {
    const target =
      options.viewTarget ??
      host.viewTarget(store.root, options.configPath, host.vault(options.configPath))?.dir ??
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
      host,
    );
    // Left for later: the caller keeps its note of it.
    if (written === null) return "busy";
    return written.status === "page" ? "page" : "nothing";
  } catch (err) {
    if (isMissingOperation(err)) throw err;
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
 * so the next pass looks at the page again; a migration that holds the vault
 * around the folder does the same.
 */
export function passPulsePage(
  store: StoreHandle,
  target: string,
  snapshot: PulseSnapshot,
  stats: PageStats,
  current: CurrentPulseSnapshot,
  host: PulsePageHost,
  budgetMs?: number,
): string | null {
  requirePolicyOperations(host, PAGE_HOST, "passPulsePage");
  requirePulsePageOperations(host, "passPulsePage");
  try {
    const path = pagePath(target);
    const kept = stats.get(VIEW_PULSE_PAGE);
    const sum = sha256Hex(renderPulsePage(snapshot, host, pageExtras(store, host)));
    if (kept !== undefined && kept.sum === sum && sameStat(kept, statPage(path))) return null;
    // Captured before the page is read or written: a stat taken later
    // vouches for the bytes only once its times are older than this.
    const observedAtMs = Date.now();
    const written = writeCurrentPage(store, path, current, true, budgetMs, host);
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
    if (isMissingOperation(err)) throw err;
    stats.delete(VIEW_PULSE_PAGE);
    notePulsePageFailure(store, err);
    return null;
  }
}
