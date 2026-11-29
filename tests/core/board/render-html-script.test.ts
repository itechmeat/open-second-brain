/**
 * The HTML page's one script (lead ruling on the manual check of
 * 2026-11-28, which changes design D20.3 and D20.4; spec board-html-page
 * "Card text cannot execute or break the page", "An open HTML page keeps
 * itself current"): the page holds exactly one inline script, a fixed
 * constant of the renderer that reloads the page; the policy allows that
 * script by its hash alone, computed here from the text the page holds;
 * the meta refresh stays as the fallback with scripts switched off, with a
 * longer period than the script's. Parsed by Bun's `HTMLRewriter`, never
 * in a browser.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import {
  BOARD_HTML_CSP,
  BOARD_HTML_REFRESH_SECONDS,
  BOARD_HTML_SCRIPT,
  renderBoardHtml,
} from "../../../src/core/board/render-html.ts";
import { attr, byTag, pageAnswer, parsePage, type ParsedPage } from "./fixtures/html.ts";
import { HOSTILE_VALUES } from "./fixtures/hostile-html.ts";

/** The `'sha256-…'` source of `text`, computed here and not taken from the renderer. */
const hashSource = (text: string): string =>
  `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

/** The policy's directives, by name. */
function directives(policy: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of policy.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/u);
    if (name !== undefined && name !== "") out.set(name, sources);
  }
  return out;
}

const policyOf = (page: ParsedPage): string | null =>
  attr(
    byTag(page, "meta").find((node) => attr(node, "http-equiv") === "Content-Security-Policy")!,
    "content",
  );

describe("the page's one script", () => {
  test("the script is a fixed text that reloads the page after a minute and reads nothing of the board, a setting or the request", () => {
    expect(BOARD_HTML_SCRIPT).toBe("setTimeout(function(){location.reload()},60000)");
  });

  test("the page holds exactly one <script, with no attribute, whose text equals the constant; the policy names its hash, the only script source, and the hash matches the text", async () => {
    const html = renderBoardHtml(
      pageAnswer([
        { identity: "c-aaaaaaa1", title: "Plain card", column: "todo", project: "alpha" },
        { identity: "c-bbbbbbb1", title: "Another card", column: "done", project: null },
      ]),
    );
    expect(html.split("<script").length - 1).toBe(1);
    const page = await parsePage(html);
    const scripts = byTag(page, "script");
    expect(scripts).toHaveLength(1);
    expect(scripts[0]!.attrs).toEqual([]);
    expect(scripts[0]!.text).toBe(BOARD_HTML_SCRIPT);
    expect(html).toContain(`<script>${BOARD_HTML_SCRIPT}</script>`);
    // The script comes after the policy, so the policy governs it.
    expect(html.indexOf("<script")).toBeGreaterThan(html.indexOf("Content-Security-Policy"));
    const policy = policyOf(page)!;
    expect(policy).toBe(BOARD_HTML_CSP);
    const parsed = directives(policy);
    expect(parsed.get("script-src")).toEqual([hashSource(scripts[0]!.text)]);
    expect(parsed.get("default-src")).toEqual(["'none'"]);
    expect(parsed.get("style-src")).toEqual(["'unsafe-inline'"]);
    expect(parsed.get("base-uri")).toEqual(["'none'"]);
    expect(parsed.get("form-action")).toEqual(["'none'"]);
    expect([...parsed.keys()]).toEqual([
      "default-src",
      "script-src",
      "style-src",
      "base-uri",
      "form-action",
    ]);
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy.match(/'unsafe-inline'/gu)).toHaveLength(1);
    expect(policy).toBe(
      `default-src 'none'; script-src ${hashSource(BOARD_HTML_SCRIPT)}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`,
    );
  });

  test("the meta refresh is the fallback with scripts switched off: two minutes, longer than the script's minute", async () => {
    const page = await parsePage(renderBoardHtml(pageAnswer([])));
    const refresh = byTag(page, "meta").filter((node) => attr(node, "http-equiv") === "refresh");
    expect(refresh.map((node) => attr(node, "content"))).toEqual(["120"]);
    expect(BOARD_HTML_REFRESH_SECONDS).toBe(120);
    const scriptMs = Number(/,(\d+)\)$/u.exec(BOARD_HTML_SCRIPT)![1]);
    expect(scriptMs).toBe(60_000);
    expect(BOARD_HTML_REFRESH_SECONDS * 1000).toBeGreaterThan(scriptMs);
  });

  test.each(HOSTILE_VALUES)(
    "%s in a title, a project name, a Waiting condition and the health line adds no script: one script, the constant, and the same policy",
    async (_name, value) => {
      const html = renderBoardHtml(
        pageAnswer(
          [
            {
              identity: "c-hhhhhhh1",
              title: value,
              column: "waiting",
              project: value,
              waitingFor: value,
            },
          ],
          { health: { line: `health ${value}` } },
        ),
      );
      expect(html.split("<script").length - 1).toBe(1);
      const page = await parsePage(html);
      expect(byTag(page, "script").map((node) => node.text)).toEqual([BOARD_HTML_SCRIPT]);
      expect(policyOf(page)).toBe(BOARD_HTML_CSP);
      for (const node of page.nodes) {
        for (const [name] of node.attrs) {
          expect(name.startsWith("on")).toBe(false);
          expect(name).not.toBe("src");
        }
      }
    },
  );
});
