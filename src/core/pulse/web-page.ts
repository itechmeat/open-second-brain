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
 * `<style>` and one inline `<script>`. The content security policy of every
 * answer names both by the SHA-256 of their exact text (D13.3), computed
 * here once at start over the fixed file, never over anything a record
 * holds.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The schema of the board document. */
export const PULSE_WEB_SCHEMA = 1;

/** Where an item is shown inside its group (D7.3). */
export type PulseWebSection = "open" | "answered" | "closed";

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
  | "archived";

/**
 * The newest change entry of an item (D15), used for the browser
 * notification of D14 only and never shown on the page.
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
  /** The reply token without its `=`, for example `osb4`. */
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
  readonly stale: boolean;
  /** The name of the agent that raised the item. */
  readonly agent: string;
  readonly raised_at: string;
  readonly updated_at: string;
  /** A calendar date as stored, `null` when none. */
  readonly deadline: string | null;
  readonly summary: string;
  readonly details: string | null;
  readonly meanwhile: string | null;
  /** The answer text, for a closed or an answered item. */
  readonly answer: string | null;
  readonly closed_at: string | null;
  readonly withdrawn: boolean;
  /** The item's state is `open`: it waits for the owner. */
  readonly needs_owner: boolean;
  /** Always `false`: archived items are not in the document. */
  readonly archived: boolean;
  readonly last_change: PulseWebLastChange | null;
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
  readonly letters: string | null;
  readonly kind: PulseWebGroupKind;
  /** At most three blocks, most recently active first. */
  readonly sessions: ReadonlyArray<PulseWebSession>;
  /** The session blocks beyond the three shown. */
  readonly more_sessions: number;
  /** In the page's order: open items, answered items, then the closed items shown. */
  readonly items: ReadonlyArray<PulseWebItem>;
  /** Closed items beyond the ones shown. */
  readonly closed_count: number;
}

/** The counts of the header line (D7.1). */
export interface PulseWebCounts {
  readonly waiting_for_owner: number;
  readonly blocking_work: number;
  readonly closed_recently: number;
}

/** The board document of `/board.json` (D13.8). */
export interface PulseWebBoard {
  readonly schema: typeof PULSE_WEB_SCHEMA;
  /** The service's revision counter when the document was served. */
  readonly revision: number;
  /** The board language, for information only: the page's fixed words are English. */
  readonly language: string;
  /** The snapshot's build time. */
  readonly generated_at: string;
  readonly last_change_at: string | null;
  /** The view folder's page path, `null` when this machine writes no page. */
  readonly markdown_page: string | null;
  /** A 2.2.0 writer still writes (D12.3). */
  readonly notice: boolean;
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

/** The packaged shell, beside this module. */
export const PULSE_WEB_SHELL_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "web",
  "shell.html",
);

/** The base64 SHA-256 of a text, as a content security policy source names it. */
export function cspHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("base64");
}

/** The content security policy of the page (D13.6, "Headers, exactly"). */
export function pulseWebCsp(script: string, style: string): string {
  return (
    "default-src 'none'; " +
    `script-src 'sha256-${cspHash(script)}'; ` +
    `style-src 'sha256-${cspHash(style)}'; ` +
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

/** Read the packaged shell; throws when the package lacks it or it is malformed. */
export function loadPulseWebShell(path: string = PULSE_WEB_SHELL_PATH): PulseWebShell {
  return parsePulseWebShell(readFileSync(path, "utf8"));
}
