/**
 * The look of the pulse web page (design D13.9): the README poster's
 * palette as custom properties on the root element, light and dark themes,
 * the accent on the token button, the owner's count, the focus ring, the
 * glyph and the live dot only, system sans-serif, a strong large title, one
 * column under 40rem, a header that is one bar from 56rem and folds below,
 * and nothing loaded from outside the file.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { PULSE_WEB_SHELL_PATH, loadPulseWebShell } from "../../../src/core/pulse/web-page.ts";

interface Rule {
  readonly media: string | null;
  readonly selector: string;
  readonly body: string;
}

/** The style rules of a stylesheet, one level of `@media` included. */
function rulesOf(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  const walk = (block: string, media: string | null): void => {
    let i = 0;
    while (i < block.length) {
      const open = block.indexOf("{", i);
      if (open === -1) return;
      const head = block.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < block.length && depth > 0) {
        if (block[j] === "{") depth += 1;
        else if (block[j] === "}") depth -= 1;
        j += 1;
      }
      const body = block.slice(open + 1, j - 1);
      if (head.startsWith("@media")) walk(body, head);
      else rules.push({ media, selector: head, body });
      i = j;
    }
  };
  walk(text, null);
  return rules;
}

const style = (): string => loadPulseWebShell().style;
const prop = (body: string, name: string): string | undefined =>
  new RegExp(`(?:^|;|\\s)${name}\\s*:\\s*([^;]+)`).exec(body)?.[1]?.trim();

describe("the palette", () => {
  test("the poster's colours are custom properties on the root element", () => {
    const root = rulesOf(style()).find((r) => r.media === null && r.selector === ":root");
    expect(root).toBeDefined();
    expect(prop(root?.body ?? "", "--paper")).toBe("#fbfaf6");
    expect(prop(root?.body ?? "", "--ink")).toBe("#1f1f1f");
    expect(prop(root?.body ?? "", "--accent")).toBe("#cc785c");
    expect(prop(root?.body ?? "", "--border")).toBe("#e6e1d6");
  });

  test("the dark theme redefines paper, ink and border and keeps the accent", () => {
    const dark = rulesOf(style()).filter(
      (r) => r.media?.includes("prefers-color-scheme: dark") === true && r.selector === ":root",
    );
    expect(dark).toHaveLength(1);
    const body = dark[0]?.body ?? "";
    for (const name of ["--paper", "--ink", "--border"]) expect(prop(body, name)).toBeDefined();
    expect(prop(body, "--paper")).not.toBe("#fbfaf6");
    expect([undefined, "#cc785c"]).toContain(prop(body, "--accent"));
  });

  test("the accent marks the token button, the owner's count, the focus ring, the glyph and the live dot only", () => {
    const users = rulesOf(style())
      .filter((r) => r.body.includes("var(--accent)"))
      .map((r) => r.selector);
    expect(users.length).toBeGreaterThan(0);
    for (const selector of users) {
      expect({
        selector,
        allowed: selector
          .split(",")
          .map((part) => part.trim())
          .every((part) =>
            /^((\.items\.answered )?\.token\b.*|\.tally \.is-owner dd|:focus-visible|\.brand svg|\.stream\[data-state="live"\] \.stream-dot(::after)?)$/.test(
              part,
            ),
          ),
      }).toEqual({
        selector,
        allowed: true,
      });
    }
    expect(users).toContain(".token");
    expect(users).toContain(".tally .is-owner dd");
    expect(users).toContain(":focus-visible");
    expect(users).toContain(".brand svg");
    const hex = style().match(/#cc785c/gi) ?? [];
    expect(hex).toHaveLength(1);
  });
});

describe("type and width", () => {
  test("system sans-serif and a strong large title", () => {
    const rules = rulesOf(style());
    const root = rules.find((r) => r.media === null && r.selector === ":root")?.body ?? "";
    expect(prop(root, "--font-text")).toBe('system-ui, -apple-system, "Segoe UI", sans-serif');
    const title = rules.find((r) => r.selector === ".brand")?.body ?? "";
    expect(Number(prop(title, "font-weight"))).toBeGreaterThanOrEqual(700);
    const size = prop(title, "font-size") ?? "";
    const least = /^clamp\(\s*([\d.]+)rem/.exec(size)?.[1] ?? /^([\d.]+)rem$/.exec(size)?.[1];
    expect(Number(least)).toBeGreaterThanOrEqual(2);
  });

  test("one column under 40rem: the work line columns appear only from 40rem", () => {
    const rules = rulesOf(style());
    const columns = rules.filter(
      (r) => /grid-template-columns/.test(r.body) && r.selector.includes("lines-list"),
    );
    expect(columns.length).toBeGreaterThan(0);
    for (const r of columns) expect(r.media).toContain("min-width: 40rem");
    const wideItems = rules.filter(
      (r) => r.selector === ".item" && /grid-template-areas/.test(r.body),
    );
    expect(wideItems.some((r) => r.media?.includes("min-width: 40rem") === true)).toBe(true);
  });
});

describe("the header", () => {
  test("is one bar from 56rem and folds into named rows below it", () => {
    const rules = rulesOf(style());
    const base =
      rules.find((r) => r.media === null && r.selector === ".masthead-inner")?.body ?? "";
    expect(base).toContain('"brand notify"');
    expect(base).toContain('"tally tally"');
    expect(base).toContain('"status status"');
    const wide = rules.find(
      (r) => r.media?.includes("min-width: 56rem") === true && r.selector === ".masthead-inner",
    );
    expect(prop(wide?.body ?? "", "grid-template-areas")).toBe('"brand tally status notify"');
  });

  test("motion runs only where the reader allows it", () => {
    const rules = rulesOf(style());
    const animated = rules.filter(
      (r) =>
        /(^|[;\s])(animation|transition)\s*:/.test(r.body) && !r.selector.startsWith("@keyframes"),
    );
    expect(animated.length).toBeGreaterThan(0);
    for (const r of animated) expect(r.media).toContain("prefers-reduced-motion: no-preference");
  });
});

describe("nothing from outside the file", () => {
  test("no stylesheet link, no font face, no import and no external address", () => {
    const text = readFileSync(PULSE_WEB_SHELL_PATH, "utf8");
    expect(text).not.toMatch(/<link\b/i);
    expect(text).not.toMatch(/@font-face/i);
    expect(text).not.toMatch(/@import/i);
    expect(text).not.toMatch(/url\(/i);
    expect(text).not.toMatch(/https?:/i);
    expect(text).not.toMatch(/\/\/[a-z0-9]/i);
  });

  test("no utility-class framework: class names are the page's own words", () => {
    const text = readFileSync(PULSE_WEB_SHELL_PATH, "utf8");
    const classes = [...text.matchAll(/class="([^"]+)"/g)].flatMap((m) =>
      (m[1] ?? "").split(/\s+/),
    );
    for (const name of classes) expect(/^[a-z][a-z-]*$/.test(name)).toBe(true);
    expect(text).not.toMatch(/@apply/);
  });
});
