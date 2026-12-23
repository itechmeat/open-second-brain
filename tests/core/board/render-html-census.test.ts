/**
 * The HTML page loads nothing and links nowhere outside itself (task-board
 * WP17, lead brief point 2; design D20.3, D20.4; spec board-html-page "The
 * HTML page loads nothing"): one census over a rendered file and over the
 * renderer's source.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { BOARD_HTML_SCRIPT, renderBoardHtml } from "../../../src/core/pages/render-html.ts";
import { BOARD_DOOR_CONSTANTS, BOARD_GROUP_MEMBERS } from "../../helpers/board-groups.ts";
import { attr, byTag, pageAnswer, parsePage } from "./fixtures/html.ts";

const REPO = join(import.meta.dir, "..", "..", "..");
const RENDERER = join(REPO, "src", "core", "pages", "render-html.ts");

/** Addresses no attribute may hold. */
const ADDRESS = /(?:https?|file|data|javascript|blob|ftp):|\/\//iu;

/**
 * What neither the file nor the renderer's code may hold. `<script` is
 * counted apart: exactly one, the renderer's reload constant (lead ruling
 * on the manual check of 2026-11-28).
 */
const FORBIDDEN_CODE: ReadonlyArray<string> = [
  "<link",
  "<img",
  "<iframe",
  "<object",
  "<embed",
  "<form",
  "<base",
  "<input",
  "fetch(",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "import(",
  "sendBeacon",
  "localStorage",
  "sessionStorage",
  "url(",
  "@import",
  "http:",
  "https:",
  "file:",
  "data:",
];

/** A source file with its comments removed (block comments and whole-line comments). */
function codeOf(path: string): string {
  return readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//gu, "")
    .replace(/^\s*\/\/.*$/gmu, "");
}

/**
 * The renderer's source and that of every helper of the board it takes a
 * value from (the labels and the text renderer's facts; review of WP17,
 * ruling 7): an attribute or a loading word built in a helper is the
 * renderer's too. The values come through the door of the board, so each
 * name is followed to the file that declares it.
 */
function rendererModules(): string[] {
  const text = readFileSync(RENDERER, "utf8");
  const names = (pattern: RegExp): string[] =>
    (pattern.exec(text)?.[1] ?? "").split(",").map((name) => name.trim());
  const values = names(/^import \{([^}]*)\} from "\.\.\/board\/index\.ts";/mu);
  const members = names(/^const \{([^}]*)\} = await openBoard\(\)\.page\(\);/mu);
  const files = Object.entries(BOARD_GROUP_MEMBERS["page"]!)
    .filter(([, declared]) => declared.some((name) => members.includes(name)))
    .map(([file]) => file);
  if (values.some((name) => BOARD_DOOR_CONSTANTS.includes(name))) files.push("./constants.ts");
  return [RENDERER, ...files.map((file) => join(REPO, "src", "core", "board", file))];
}

const rendererCode = (): string => rendererModules().map(codeOf).join("\n");

describe("the census of the page and its renderer", () => {
  test("the rendered file: no element that loads or submits, no event attribute, no src or action, no address in any attribute, every href a fragment of the selector, no storage, and one script, the renderer's reload constant", async () => {
    const html = renderBoardHtml(
      pageAnswer([
        { identity: "c-aaaaaaa1", title: "Plain card", column: "todo", project: "alpha" },
        { identity: "c-bbbbbbb1", title: "Another card", column: "done", project: null },
      ]),
    );
    for (const word of FORBIDDEN_CODE) expect(html).not.toContain(word);
    expect(html).not.toContain("//");
    expect(html.split("<script")).toHaveLength(2);
    const page = await parsePage(html);
    const tags = new Set(page.nodes.map((node) => node.tag));
    for (const tag of ["link", "img", "iframe", "object", "embed", "form", "base"]) {
      expect(tags.has(tag)).toBe(false);
    }
    expect(byTag(page, "script").map((node) => node.text)).toEqual([BOARD_HTML_SCRIPT]);
    expect(tags.has("input")).toBe(false);
    for (const node of page.nodes) {
      for (const [name, value] of node.attrs) {
        expect(name.startsWith("on")).toBe(false);
        expect(["src", "action", "formaction", "srcset", "style", "background"]).not.toContain(
          name,
        );
        expect(value).not.toMatch(ADDRESS);
        if (name === "href") expect(value).toMatch(/^#s-([a-z2-7]{12}|none|all)$/u);
      }
    }
    const refresh = byTag(page, "meta").find((node) => attr(node, "http-equiv") === "refresh");
    // The refresh, the fallback with scripts switched off, names no other address.
    expect(attr(refresh!, "content")).toBe("120");
  });

  test("the renderer's code and its helpers': none of the loading, storage or address words, no attribute built from a value, and one script element, built around the reload constant", () => {
    // The census follows the renderer's imports: the text renderer's facts are among them.
    // Repository-relative with `/`: `join` gives `\` on Windows.
    expect(rendererModules().map((path) => relative(REPO, path).split(sep).join("/"))).toEqual([
      "src/core/pages/render-html.ts",
      "src/core/board/render-text.ts",
      "src/core/board/constants.ts",
    ]);
    const code = rendererCode();
    for (const word of FORBIDDEN_CODE) expect(code).not.toContain(word);
    expect(code.match(/<script/gu)).toEqual(["<script"]);
    expect(code).toContain("`<script>${BOARD_HTML_SCRIPT}</script>`");
    expect(code).not.toMatch(/["'`]\/\//u);
    expect(code).not.toMatch(/\son[a-z]+=/u);
    expect(code).not.toMatch(/\b(?:src|action|style)=/u);
    // Every attribute the renderer writes: fixed words, or a choice id of the selector.
    const attributes = [...code.matchAll(/\s([a-z-]+)="([^"]*)"/gu)].map((m) => `${m[1]}=${m[2]}`);
    for (const written of attributes) {
      expect(written).toMatch(
        /^(?:lang=en|charset=utf-8|http-equiv=(?:Content-Security-Policy|refresh)|content=\$\{BOARD_HTML_(?:CSP|REFRESH_SECONDS)\}|name=viewport|content=width=device-width, initial-scale=1|class=(?:meta(?: [a-z]+)?|item s-\$\{id\}|id|title|facts|column|marker|board)|href=#s-\$\{id\}|id=s-\$\{id\})$/u,
      );
    }
  });
});
