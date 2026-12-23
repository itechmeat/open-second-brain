/**
 * The board's static HTML page (change task-board, WP17; design D20.2 to
 * D20.5, spec board-html-page).
 *
 * One self-contained, read-only file rendered from the answer object
 * `show` returns (the same object the text and the JSON come from), never
 * from a second read. It carries every item of that answer (D9.10): the
 * text caps each column, the page does not.
 *
 * Rules:
 *
 *  - **Text only.** Every value taken from the answer (a title, a fact, a
 *    project key, a topic, a condition, a health line, a date) is written
 *    as element text through {@link escapeText}: line breaks collapsed,
 *    control and format characters dropped (as the text board's lines drop
 *    them, so no character can turn the text around), then `&`, `<`, `>`,
 *    `"` and `'` escaped. No such value is ever written into an attribute,
 *    a style, a comment or an address.
 *  - **Attributes are the renderer's own.** Classes and ids are fixed words
 *    or selector tokens ({@link selectorToken}): twelve characters of the
 *    lower-case base32 alphabet, or a reserved word, so no project name
 *    reaches an attribute.
 *  - **Nothing to load.** No image, no font, no form, no link element, no
 *    address of any kind; the only `href` attributes are the selector's
 *    fragments. A content security policy refuses every load besides the
 *    page's own inline style and its one script, which it allows by hash
 *    (D20.3).
 *  - **One fixed script reloads the page** ({@link BOARD_HTML_SCRIPT},
 *    lead ruling on the manual check of 2026-11-28). A meta refresh alone
 *    does not keep the choice in Chromium: a page loaded without a fragment
 *    reloads the address it was loaded with, and a page loaded with one
 *    takes the refresh for a move to the same fragment and never reloads.
 *    `location.reload()` reloads the current address, its fragment kept.
 *    No value of the board, a setting or the request is written into the
 *    script. The meta refresh stays, with a longer period, for a browser
 *    with scripts switched off.
 *  - **A selector without script.** One fragment link per choice (all,
 *    each project on the page, no project), one empty marker element per
 *    choice before the board, and one style rule per project choice that
 *    hides the other items while its marker is the target (D20.4). The
 *    choice lives in the address's fragment, which the script's reload
 *    keeps; it works with scripts switched off.
 */

import { createHash } from "node:crypto";

import { privateWithheld } from "../store/caller-reach.ts";
import { BOARD_COLUMNS, columnLabel, openBoard } from "../board/index.ts";
import type { TextItem } from "../board/index.ts";

// The renderer is synchronous, so what it shares with the text of the board is
// loaded with this file, through the door of the board.
const { CAPTURE_HEALTH_PLACEHOLDER, facts } = await openBoard().page();

/**
 * The page's one script (design D20.3): it reloads the page from its file
 * after a minute, its fragment kept. A fixed text: nothing is ever written
 * into it.
 */
export const BOARD_HTML_SCRIPT = "setTimeout(function(){location.reload()},60000)";

/**
 * The page's content security policy (design D20.3): the one script by the
 * hash of its text, computed here, and no other script source.
 */
export const BOARD_HTML_CSP =
  "default-src 'none'; " +
  `script-src 'sha256-${createHash("sha256").update(BOARD_HTML_SCRIPT, "utf8").digest("base64")}'; ` +
  "style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

/**
 * Seconds of the meta refresh, the fallback with scripts switched off:
 * longer than the script's minute, so with scripts on the script reloads
 * first.
 */
export const BOARD_HTML_REFRESH_SECONDS = 120;

/** The selector token of "no project" (design D20.4): four characters, which no hash token has. */
export const NO_PROJECT_TOKEN = "none";

/** The selector token of "all": three characters, which no hash token has; no rule hides an item for it. */
export const ALL_TOKEN = "all";

/** What rewrites the page, said on the page (design D20.7, Limits 9). */
export const BOARD_HTML_REWRITTEN_BY =
  "This file is rewritten by a board command on this machine (show, open or a change) " +
  "and at the end of a dream pass; it reloads itself every minute, or every two minutes " +
  "with scripts switched off.";

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
const TOKEN_CHARS = 12;

/** The lower-case base32 form of `bytes` (RFC 4648 alphabet, no padding). */
function base32(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32[(buffer << (5 - bits)) & 31];
  return out;
}

/**
 * The selector token of a project key (design D20.4): the first twelve
 * characters of the lower-case base32 SHA-256 of the key, so a choice keeps
 * its token whatever the other projects; {@link NO_PROJECT_TOKEN} for no
 * project.
 */
export function selectorToken(projectKey: string | null): string {
  if (projectKey === null) return NO_PROJECT_TOKEN;
  return base32(createHash("sha256").update(projectKey, "utf8").digest()).slice(0, TOKEN_CHARS);
}

const ENTITIES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * One value as element text: line breaks, tabs and the line and paragraph
 * separators collapsed to one space, every control and format character
 * dropped, then the five characters of D20.5 escaped.
 */
export function escapeText(text: string): string {
  return text
    .replace(/[\r\n\t\u2028\u2029]+/gu, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/[&<>"']/gu, (ch) => ENTITIES[ch]!);
}

/** What the page reads of an item: the text board's fields. */
interface PageItem extends TextItem {
  readonly project?: string | null;
}

const STYLE_BASE = [
  ":root { color-scheme: light dark; font-family: system-ui, sans-serif; line-height: 1.4; }",
  "body { margin: 1rem 1.25rem; }",
  "h1 { font-size: 1.25rem; margin: 0 0 0.25rem; }",
  ".meta { margin: 0.15rem 0; font-size: 0.9rem; opacity: 0.8; }",
  "nav { margin: 0.75rem 0; display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; }",
  ".marker { display: block; height: 0; }",
  ".board { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 0.75rem; " +
    "align-items: start; }",
  ".column { border: 1px solid #8886; border-radius: 0.5rem; padding: 0.5rem 0.75rem; }",
  ".column h2 { font-size: 1rem; margin: 0 0 0.5rem; }",
  ".column ul { list-style: none; margin: 0; padding: 0; }",
  ".item { padding: 0.4rem 0; border-top: 1px solid #8884; overflow-wrap: anywhere; }",
  ".id { font-family: ui-monospace, monospace; font-size: 0.85em; opacity: 0.7; }",
  ".title, .facts { unicode-bidi: isolate; }",
  ".facts { display: block; font-size: 0.85em; opacity: 0.8; }",
  "@media (max-width: 60rem) { .board { grid-template-columns: minmax(0, 1fr); } }",
];

/** The style rule of one project choice: its marker targeted hides every other item. */
function choiceRule(id: string): string {
  return `#s-${id}:target ~ .board .item:not(.s-${id}) { display: none; }`;
}

function levelTitle(level: unknown): string {
  const l = (level ?? {}) as { kind?: unknown; key?: unknown; id?: unknown };
  if (l.kind === "project" && typeof l.key === "string") return `Board of the project ${l.key}`;
  if (l.kind === "no-project") return "Board of the cards without a project";
  if (l.kind === "topic" && typeof l.id === "string") return `Board of the topic ${l.id}`;
  return "Board";
}

function itemHtml(item: PageItem, withColumn: boolean): string {
  const known = facts(item);
  if (withColumn && item.column !== null) known.push(columnLabel(item.column));
  const id = selectorToken(typeof item.project === "string" ? item.project : null);
  return (
    `<li class="item s-${id}"><span class="id">${escapeText(item.identity)}</span> ` +
    `<span class="title">${escapeText(item.title)}</span>` +
    (known.length > 0 ? `<span class="facts">${escapeText(known.join("; "))}</span>` : "") +
    "</li>"
  );
}

function sectionHtml(heading: string, items: ReadonlyArray<PageItem>, withColumn: boolean): string {
  return (
    `<section class="column"><h2>${escapeText(heading)} (${items.length})</h2><ul>` +
    items.map((item) => itemHtml(item, withColumn)).join("") +
    "</ul></section>"
  );
}

/**
 * The HTML page of a board answer (`show`'s answer object, a slice's
 * included): see the module docblock. Inside a caller's scope below local
 * reach it renders nothing (an empty string, design L3, L4).
 */
export function renderBoardHtml(answer: Readonly<Record<string, unknown>>): string {
  if (privateWithheld()) return "";
  const items = (answer["items"] as ReadonlyArray<PageItem> | undefined) ?? [];
  const projects = [
    ...new Set(items.flatMap((item) => (typeof item.project === "string" ? [item.project] : []))),
  ].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const choices: Array<readonly [id: string, label: string]> = [
    [ALL_TOKEN, "All"],
    ...projects.map((key) => [selectorToken(key), key] as const),
    [NO_PROJECT_TOKEN, "No project"],
  ];
  const health = answer["health"] as { readonly line?: string | null } | null | undefined;
  const partial = answer["partial"] as { readonly sources?: ReadonlyArray<string> } | null;
  const elsewhere = typeof answer["elsewhere"] === "number" ? answer["elsewhere"] : 0;
  const slice = typeof answer["slice"] === "string" ? answer["slice"] : null;
  const meta = [
    `<p class="meta rendered">Rendered at ${escapeText(String(answer["computedAt"] ?? ""))}. ` +
      `${escapeText(BOARD_HTML_REWRITTEN_BY)}</p>`,
    `<p class="meta health">${escapeText(health?.line ?? CAPTURE_HEALTH_PLACEHOLDER)}</p>`,
  ];
  if (partial?.sources !== undefined && partial.sources.length > 0) {
    meta.push(
      `<p class="meta partial">${escapeText(
        `not read whole: ${partial.sources.join(", ")}; the board may miss items there`,
      )}</p>`,
    );
  }
  if (elsewhere > 0) {
    meta.push(`<p class="meta elsewhere">${elsewhere} more open items elsewhere</p>`);
  }
  const sections =
    slice !== null && slice !== "board"
      ? [sectionHtml(slice, items, true)]
      : BOARD_COLUMNS.map((column) =>
          sectionHtml(
            columnLabel(column),
            items.filter((item) => item.column === column),
            false,
          ),
        );
  const style = [
    ...STYLE_BASE,
    ...choices.filter(([id]) => id !== ALL_TOKEN).map(([id]) => choiceRule(id)),
  ].join("\n");
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${BOARD_HTML_CSP}">`,
    `<meta http-equiv="refresh" content="${BOARD_HTML_REFRESH_SECONDS}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>Open Second Brain board</title>",
    `<style>\n${style}\n</style>`,
    `<script>${BOARD_HTML_SCRIPT}</script>`,
    "</head>",
    "<body>",
    "<header>",
    `<h1>${escapeText(levelTitle(answer["level"]))}</h1>`,
    ...meta,
    `<nav>${choices
      .map(([id, label]) => `<a href="#s-${id}">${escapeText(label)}</a>`)
      .join("")}</nav>`,
    "</header>",
    ...choices.map(([id]) => `<span class="marker" id="s-${id}"></span>`),
    `<main class="board">${sections.join("")}</main>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}
