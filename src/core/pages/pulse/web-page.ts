/**
 * The live web page of the pulse board (design D13): the board document
 * the browser fetches from `/board.json`, and the packaged page shell that
 * renders it.
 *
 * The document is the contract between the board builder (which folds the
 * snapshot into it) and the page's script (which only renders it): the
 * browser computes none of the order, the groups, the marks or the counts
 * itself (D13.8). It names no device, no shard, no store id and no path of
 * the machine; `markdown_page` is the only path and names the view
 * folder's page.
 *
 * The shell is one packaged file, `web/shell.html`, with exactly one inline
 * `<style>` and one inline `<script>`, and its tab icon (the Open Second
 * Brain logo) as inline `data:` images; the manifest and the home screen
 * icon it links are served beside it (`web-app.ts`). The content security
 * policy of every answer names the script and the style by the SHA-256 of
 * their exact text (D13.3), computed here once at start over the fixed
 * file, never over anything a record holds.
 */

import { createHash } from "node:crypto";
import { lstatSync, type Stats } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readOwnRegularBytes } from "../../board/regular-file.ts";

/** The schema of the board document. */
export const PULSE_WEB_SCHEMA = 1;

/**
 * Where an item is shown inside its group (D7.3; D6 of change
 * pulse-notices): `open` for an ask that waits for the owner, `answered`
 * for an item that waits for an agent, `news` for an open notice, `closed`.
 */
export type PulseWebSection = "open" | "answered" | "news" | "closed";

/** A project group, an unadopted 2.2.0 group, or "Outside projects" (D4). */
export type PulseWebGroupKind = "project" | "old" | "outside";

/** The kinds of an item. */
export type PulseWebItemKind = "question" | "approval" | "action" | "notice";

/** The state of an item's current round. */
export type PulseWebItemState = "open" | "answered" | "done" | "withdrawn";

/** Whether the agent of an item stopped or goes on meanwhile. */
export type PulseWebWaiting = "blocked" | "continuing";

/** The operation of a change entry (D15). */
export type PulseWebChangeOp =
  | "raised"
  | "edited"
  | "closed"
  | "withdrawn"
  | "reopened"
  | "answered"
  | "renumbered"
  | "renamed"
  | "adopted"
  | "moved"
  | "archived";

/**
 * The newest change entry of an item (D15), used for the browser
 * notification of D14 and, by its `id`, as the change the owner's mark of
 * a notice names (change pulse-notices, D5); never shown on the page.
 */
export interface PulseWebLastChange {
  /** The record id of the change: the same on every machine and for ever. */
  readonly id: string;
  /** The record's time, an ISO instant. */
  readonly at: string;
  /** The operation; the notification's title and its exclusions read it (D14.2, D14.3). */
  readonly op: PulseWebChangeOp;
  /** The sentence the agent wrote, or the product's fixed sentence. */
  readonly text: string;
}

/** One item of the board, as the page shows it. */
export interface PulseWebItem {
  readonly id: string;
  /** The reply token without its `=`, for example `o2b4`. */
  readonly token: string;
  /** The token the item had before a renumber, while the "was" mark stands. */
  readonly former_token: string | null;
  /** The end of the seven-day "was" mark, `null` when none. */
  readonly was_until: string | null;
  /** The token is about to change (D2): its copy button is disabled. */
  readonly number_changing: boolean;
  readonly section: PulseWebSection;
  readonly kind: PulseWebItemKind;
  readonly state: PulseWebItemState;
  readonly waiting: PulseWebWaiting | null;
  readonly blocked: boolean;
  /** The agent that raised it owes news on it; never `true` for a notice. */
  readonly stale: boolean;
  /** The name of the agent that raised the item. */
  readonly agent: string;
  readonly raised_at: string;
  readonly updated_at: string;
  /** A calendar date as stored, `null` when none; always `null` for a notice. */
  readonly deadline: string | null;
  readonly summary: string;
  readonly details: string | null;
  readonly meanwhile: string | null;
  /** The answer text, for a closed or an answered item. */
  readonly answer: string | null;
  readonly closed_at: string | null;
  readonly withdrawn: boolean;
  /** An open item that is no notice: it waits for the owner. A notice never does. */
  readonly needs_owner: boolean;
  /** Always `false`: archived items are not in the document. */
  readonly archived: boolean;
  readonly last_change: PulseWebLastChange | null;
  /**
   * The open notices this item replaced, in the order its records named
   * them, with their texts as they stood when they were replaced (change
   * pulse-notices, design D9.2 point 2); empty when it replaced none on
   * the board.
   */
  readonly replaces: ReadonlyArray<PulseWebReplacedNotice>;
  /**
   * The token of the item that replaced this one while a replacement is
   * its winning close; `null` otherwise.
   */
  readonly replaced_by: string | null;
}

/** One notice an item replaced, as the page shows it under the successor (design D9.2). */
export interface PulseWebReplacedNotice {
  readonly token: string;
  /** Its summary as it stood when it was replaced. */
  readonly summary: string;
  /** Its details as they stood when it was replaced; `null` when it held none. */
  readonly details: string | null;
  /** ISO 8601 instant of the replacement. */
  readonly replaced_at: string;
}

/** The work lines of one session block (D11). */
export interface PulseWebLines {
  readonly now: string | null;
  readonly recent: ReadonlyArray<string>;
  readonly next: ReadonlyArray<string>;
}

/** One session block of a group (D11). */
export interface PulseWebSession {
  /** The agent's name; `null` for the one unlabelled block of a project. */
  readonly label: string | null;
  /** The short session tag, when two blocks carry the same name. */
  readonly tag: string | null;
  readonly lines: PulseWebLines;
}

/** One group of the board, in the page's order (D7.2). */
export interface PulseWebGroup {
  readonly id: string;
  /** The project's name; the page shows "Outside projects" for `outside` whatever this holds. */
  readonly name: string;
  /**
   * The project's display name (change pulse-project-names, design D6),
   * already rendered by the board's one defensive rule; `null` for a
   * project without one, an old group and "Outside projects". The page
   * shows it in place of `name` where it is not `null`.
   */
  readonly display_name: string | null;
  readonly letters: string | null;
  readonly kind: PulseWebGroupKind;
  /** At most three blocks, most recently active first. */
  readonly sessions: ReadonlyArray<PulseWebSession>;
  /** The session blocks beyond the three shown. */
  readonly more_sessions: number;
  /**
   * In the page's order: the open asks, the answered items, the open
   * notices from the newest to the oldest, then the closed items shown.
   */
  readonly items: ReadonlyArray<PulseWebItem>;
  /** Closed items beyond the ones shown. */
  readonly closed_count: number;
}

/** The counts of the header line (D7.1; D6 of change pulse-notices). */
export interface PulseWebCounts {
  /** The open items that are not notices. */
  readonly waiting_for_owner: number;
  /** The open notices. */
  readonly news: number;
  readonly blocking_work: number;
  readonly closed_recently: number;
}

/**
 * One outdated server of this machine, as the page names it
 * (`outdated-facts.ts`): names only, never a path, a command line or a
 * session id; `null` for a fact the product could not learn.
 */
export interface PulseWebOutdatedServer {
  /** The server's process id. */
  readonly pid: number;
  /** The host that runs it ("Claude Code", "Codex"). */
  readonly host: string | null;
  /** The project of its working folder as the board names projects. */
  readonly project: string | null;
  /** The last part of its working folder, `~` for the home folder. */
  readonly folder: string | null;
  /** The version it runs. */
  readonly running: string;
  /** The version installed when it was refused. */
  readonly installed: string;
  /** When its process started, an ISO instant. */
  readonly started: string | null;
  /** When it was first refused, an ISO instant. */
  readonly refused_at: string;
}

/** The board document of `/board.json` (D13.8). */
export interface PulseWebBoard {
  readonly schema: typeof PULSE_WEB_SCHEMA;
  /** The service's revision counter when the document was served. */
  readonly revision: number;
  /**
   * Kept for a reader of an earlier release: always `en`, the language of
   * the page's fixed words (change pulse-writing-language). The board has
   * no language; the record texts are in whatever language their writers
   * used.
   */
  readonly language: string;
  /** The snapshot's build time. */
  readonly generated_at: string;
  readonly last_change_at: string | null;
  /** The view folder's page path, `null` when this machine writes no page. */
  readonly markdown_page: string | null;
  /** A 2.2.0 writer still writes (D12.3). */
  readonly notice: boolean;
  /**
   * How many outdated servers of this machine cannot write the board
   * (change stale-session-after-update, design D7.5); the page words the
   * line, in English, and shows none at zero.
   */
  readonly outdated_servers: number;
  /** Whether the check stopped at its bounds: the servers are at least `outdated_servers`. */
  readonly outdated_servers_at_least: boolean;
  /**
   * The outdated servers the check named, so the owner can tell which
   * session to restart: at most 50, by project, folder and process id,
   * fewer than `outdated_servers` past that; empty with none.
   */
  readonly outdated_server_list: ReadonlyArray<PulseWebOutdatedServer>;
  readonly counts: PulseWebCounts;
  readonly groups: ReadonlyArray<PulseWebGroup>;
}

/** The document without the revision: what a board provider gives the server. */
export type PulseWebBoardBody = Omit<PulseWebBoard, "revision">;

/** The packaged page shell, read once, with its content security policy. */
export interface PulseWebShell {
  /** The whole document, served as is. */
  readonly html: string;
  /** The exact text of its one script element. */
  readonly script: string;
  /** The exact text of its one style element. */
  readonly style: string;
  /** The `Content-Security-Policy` header value of every answer. */
  readonly csp: string;
}

/** The folder of the page's packaged files (`shell.html` and `icons/`), beside this module. */
export const PULSE_WEB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "web");

/** The packaged shell's name in {@link PULSE_WEB_DIR}. */
export const PULSE_WEB_SHELL_FILE = "shell.html";

/** The packaged shell. */
export const PULSE_WEB_SHELL_PATH = resolve(PULSE_WEB_DIR, PULSE_WEB_SHELL_FILE);

/** The largest page shell the start reads, in bytes: the packaged one is under 100 KiB. */
export const PULSE_WEB_SHELL_MAX_BYTES = 1024 * 1024;

/** A packaged file of the page the start does not read; the message names no path. */
export class PulseWebFileRefused extends Error {
  override readonly name = "PulseWebFileRefused";
}

/** Why the packaged file at `path` was not read, judged by an `lstat` of the file itself. */
function packagedRefusal(path: string, maxBytes: number): string {
  let seen: Stats;
  try {
    seen = lstatSync(path);
  } catch {
    return "is missing";
  }
  if (seen.isSymbolicLink()) return "is a symbolic link";
  if (!seen.isFile()) return "is not a regular file";
  if (seen.size > maxBytes) return `is larger than ${maxBytes / 1024} KiB`;
  return "cannot be read";
}

/**
 * The bytes of the packaged file at `path`, read once at start only when
 * the file itself is a regular file of at most `maxBytes`, not a link,
 * and with no wait, so a FIFO put in its place cannot hold the start; the
 * folders above it are not checked. Throws {@link PulseWebFileRefused}
 * naming `label` and the reason otherwise.
 */
export function readPackagedWebFile(path: string, label: string, maxBytes: number): Buffer {
  const bytes = readOwnRegularBytes(path, maxBytes, { whole: true });
  if (bytes === null) {
    throw new PulseWebFileRefused(`${label} ${packagedRefusal(path, maxBytes)}`);
  }
  return bytes;
}

/** The base64 SHA-256 of a text, as a content security policy source names it. */
export function cspHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("base64");
}

/**
 * The content security policy of the page (D13.6, "Headers, exactly"):
 * `img-src data:` for the page's tab icon, which the shell carries as
 * inline `data:` images, `img-src 'self'` and `manifest-src 'self'` for the
 * web app manifest of the installable page and its icons (`web-app.ts`),
 * which the browser loads under the page's policy.
 */
export function pulseWebCsp(script: string, style: string): string {
  return (
    "default-src 'none'; " +
    `script-src 'sha256-${cspHash(script)}'; ` +
    `style-src 'sha256-${cspHash(style)}'; ` +
    "img-src data: 'self'; manifest-src 'self'; " +
    "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
  );
}

/** The text of the one element `tag` of a document; throws unless exactly one plain one exists. */
function onlyElementText(html: string, tag: "script" | "style"): string {
  const opening = new RegExp(`<${tag}\\b[^>]*>`, "gi");
  const plain = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "gi");
  const openings = html.match(opening) ?? [];
  const matches = [...html.matchAll(plain)];
  if (openings.length !== 1 || matches.length !== 1) {
    throw new Error(`the page shell must hold exactly one plain <${tag}> element`);
  }
  return matches[0]?.[1] ?? "";
}

/** The shell's parts and policy from its text. */
export function parsePulseWebShell(html: string): PulseWebShell {
  const script = onlyElementText(html, "script");
  const style = onlyElementText(html, "style");
  return { html, script, style, csp: pulseWebCsp(script, style) };
}

/**
 * Read the packaged shell; throws {@link PulseWebFileRefused} when it is
 * not a regular file of at most {@link PULSE_WEB_SHELL_MAX_BYTES}, and
 * another error when it is malformed.
 */
export function loadPulseWebShell(path: string = PULSE_WEB_SHELL_PATH): PulseWebShell {
  const bytes = readPackagedWebFile(path, "the packaged page shell", PULSE_WEB_SHELL_MAX_BYTES);
  return parsePulseWebShell(bytes.toString("utf8"));
}
