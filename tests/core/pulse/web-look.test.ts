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
import { tagsOf, withoutIconData } from "./fixtures/web-head.ts";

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
    // The token's reply sign carries the accent; the token itself has no frame of it.
    expect(users).toContain(".token .token-sign");
    expect(users).toContain(".tally .is-owner dd");
    expect(users).toContain(":focus-visible");
    expect(users).toContain(".brand svg");
    const hex = style().match(/#cc785c/gi) ?? [];
    expect(hex).toHaveLength(1);
  });
});

/** WCAG relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two `#rrggbb` colours. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const KIND_TOKENS = ["--kind-question", "--kind-notice", "--kind-approval", "--kind-action"];

describe("the kind colours (change pulse-project-order, D5a)", () => {
  test("each kind colour is a token of the root element with a light and a dark value, at 3:1 or more against the card", () => {
    const rules = rulesOf(style());
    const light = rules.find((r) => r.media === null && r.selector === ":root")?.body ?? "";
    const dark =
      rules.find(
        (r) => r.media?.includes("prefers-color-scheme: dark") === true && r.selector === ":root",
      )?.body ?? "";
    for (const [body, name] of [
      [light, "light"],
      [dark, "dark"],
    ] as const) {
      const surface = prop(body, "--surface") ?? "";
      for (const token of KIND_TOKENS) {
        const value = prop(body, token) ?? "";
        expect({ name, token, value }).toEqual({
          name,
          token,
          value: expect.stringMatching(/^#[0-9a-f]{6}$/),
        });
        expect({ name, token, ratio: contrast(value, surface) >= 3 }).toEqual({
          name,
          token,
          ratio: true,
        });
      }
    }
    expect(prop(light, "--kind-question")).not.toBe(prop(dark, "--kind-question"));
  });

  test("the kind colours mark the kind icons and the tinted count badges only", () => {
    const users = rulesOf(style()).filter((r) => /var\(--kind-/.test(r.body));
    expect(users.map((r) => r.selector).toSorted()).toEqual([
      ".jump .jump-count.is-notice",
      ".jump .jump-count.is-question",
      ".kind-action",
      ".kind-approval",
      ".kind-notice",
      ".kind-question",
    ]);
  });

  test("the number on a tinted badge is the card's colour, at 4.5:1 in both themes", () => {
    const rules = rulesOf(style());
    const light = rules.find((r) => r.media === null && r.selector === ":root")?.body ?? "";
    const dark =
      rules.find(
        (r) => r.media?.includes("prefers-color-scheme: dark") === true && r.selector === ":root",
      )?.body ?? "";
    for (const selector of [".jump .jump-count.is-question", ".jump .jump-count.is-notice"]) {
      const body = rules.find((r) => r.media === null && r.selector === selector)?.body ?? "";
      expect(prop(body, "color")).toBe("var(--surface)");
      const token = /var\((--kind-[a-z]+)\)/.exec(prop(body, "background") ?? "")?.[1] ?? "";
      for (const theme of [light, dark]) {
        const ratio = contrast(prop(theme, "--surface") ?? "", prop(theme, token) ?? "");
        expect({ selector, ratio: ratio >= 4.5 }).toEqual({ selector, ratio: true });
      }
    }
  });
});

/** The token blocks of the root element: the light theme's, and the dark theme's redefinitions. */
function rootThemes(): { light: string; dark: string } {
  const rules = rulesOf(style());
  return {
    light: rules.find((r) => r.media === null && r.selector === ":root")?.body ?? "",
    dark:
      rules.find(
        (r) => r.media?.includes("prefers-color-scheme: dark") === true && r.selector === ":root",
      )?.body ?? "",
  };
}

describe("the count disc and the blocked chip (acceptance pass, defect 6)", () => {
  test("the disc is orange with a question, blue with notices only, else the neutral disc; never by the blocked state", () => {
    const rules = rulesOf(style());
    const disc = rules.filter((r) => /\.jump-count(?!\))/.test(r.selector));
    expect(disc.map((r) => r.selector).toSorted()).toEqual([
      ".jump .jump-count",
      ".jump .jump-count.is-notice",
      ".jump .jump-count.is-question",
    ]);
    const neutral = disc.find((r) => r.selector === ".jump .jump-count")?.body ?? "";
    expect(prop(neutral, "background")).toBe("var(--count-wash)");
    expect(prop(neutral, "color")).toBe("var(--ink)");
    // The neutral disc in the light theme is the one from before the tint: the accent's wash.
    const { light } = rootThemes();
    expect(prop(light, "--count-wash")).toBe(prop(light, "--accent-wash"));
  });

  test("a blocked chip carries its look on its own edge, at rest and under the pointer", () => {
    const rule = rulesOf(style()).find(
      (r) => r.selector.split(",")[0]?.trim() === ".jump a.is-blocked",
    );
    expect(rule?.media).toBeNull();
    expect(rule?.selector.split(",").map((s) => s.trim())).toEqual([
      ".jump a.is-blocked",
      ".jump a.is-blocked:hover",
    ]);
    expect(prop(rule?.body ?? "", "border-color")).toBe("var(--ink)");
    expect(prop(rule?.body ?? "", "box-shadow")).toBe("inset 0 0 0 1px var(--ink)");
  });

  test("the neutral disc reads in the dark theme: 3:1 against the chip, its number 4.5:1 on it; the number 4.5:1 in the light theme", () => {
    const { light, dark } = rootThemes();
    const token = (body: string, name: string) => prop(body, name) ?? prop(light, name) ?? "";
    const ratios = {
      darkDisc: contrast(token(dark, "--count-wash"), token(dark, "--surface")),
      darkNumber: contrast(token(dark, "--ink"), token(dark, "--count-wash")),
      lightNumber: contrast(token(light, "--ink"), token(light, "--count-wash")),
    };
    expect(ratios.darkDisc).toBeGreaterThanOrEqual(3);
    expect(ratios.darkNumber).toBeGreaterThanOrEqual(4.5);
    expect(ratios.lightNumber).toBeGreaterThanOrEqual(4.5);
    // The measured numbers, for the record of the review.
    expect(ratios.darkDisc.toFixed(2)).toBe("3.06");
    expect(ratios.darkNumber.toFixed(2)).toBe("4.65");
    expect(ratios.lightNumber.toFixed(2)).toBe("14.26");
  });
});

describe("the item's chevron and the footer (acceptance pass, defect 7)", () => {
  test("the chevron stands at the inline end of the row, not at the edge of the text's measure", () => {
    const rules = rulesOf(style());
    const summary = rules.find((r) => r.media === null && r.selector === ".summary")?.body ?? "";
    expect(prop(summary, "flex")).toBe("0 1 auto");
    expect(prop(summary, "max-inline-size")).toBe("78ch");
    const marks = rules.filter((r) => r.selector === ".summary-line > .more-mark");
    // One column on a phone: the end of the summary's line is the row's end.
    const phone = marks.find((r) => r.media === null)?.body ?? "";
    expect(prop(phone, "margin-inline")?.split(/\s+/)[0]).toBe("auto");
    // From 40rem the time column stands beside the text: the chevron goes to the row's own end, at its padding.
    const wide = marks.find((r) => r.media?.includes("min-width: 40rem") === true)?.body ?? "";
    expect(prop(wide, "position")).toBe("absolute");
    expect(prop(wide, "inset-block-start")).toBe("var(--space-3)");
    expect(prop(wide, "inset-inline-end")).toBe("calc(var(--space-3) + 0.2rem)");
    const item = rules.find(
      (r) =>
        r.media?.includes("min-width: 40rem") === true &&
        r.selector === ".item" &&
        /position/.test(r.body),
    );
    expect(prop(item?.body ?? "", "position")).toBe("relative");
    // Every row's time column makes the room, so the times of rows with and without a chevron line up.
    const room =
      rules.find(
        (r) => r.media?.includes("min-width: 40rem") === true && r.selector === ".item > .when",
      )?.body ?? "";
    expect(prop(room, "padding-inline-end")).toBe("1.25rem");
  });

  test("the footer's rule is as wide as the cards, its lines keep their measure, and the example reply never breaks", () => {
    const rules = rulesOf(style());
    const foot = rules.find((r) => r.media === null && r.selector === ".foot")?.body ?? "";
    expect(prop(foot, "border-block-start")).toBe("1px solid var(--border)");
    expect(prop(foot, "max-inline-size")).toBeUndefined();
    expect(prop(rules.find((r) => r.selector === ".foot > p")?.body ?? "", "max-inline-size")).toBe(
      "90ch",
    );
    expect(prop(rules.find((r) => r.selector === ".foot code")?.body ?? "", "white-space")).toBe(
      "nowrap",
    );
  });
});

describe("the token (change pulse-project-order, D5)", () => {
  test("one visual boundary at most: no frame and no shadow, a dashed edge only while the number is changing", () => {
    const rules = rulesOf(style()).filter((r) =>
      r.selector
        .split(",")
        .map((part) => part.trim())
        .some((part) => /^(\.items\.answered )?\.token(?![-\w])/.test(part)),
    );
    expect(rules.length).toBeGreaterThan(3);
    for (const r of rules) {
      expect({ selector: r.selector, shadow: /(^|[;\s])box-shadow\s*:/.test(r.body) }).toEqual({
        selector: r.selector,
        shadow: false,
      });
      const border = prop(r.body, "border");
      if (r.selector === ".token:disabled") expect(border).toBe("1px dashed var(--rule)");
      else
        expect({ selector: r.selector, border: border ?? "0" }).toEqual({
          selector: r.selector,
          border: "0",
        });
    }
    // The keyboard focus ring is the page's one ring, an outline: the token draws no line of its own.
    const focus = rulesOf(style()).find((r) => r.selector === ":focus-visible")?.body ?? "";
    expect(prop(focus, "outline")).toBe("2px solid var(--accent)");
  });
});

describe("the focus ring on tinted rows (second review of pulse-project-order, finding 5)", () => {
  const themes = (): Array<[string, string]> => {
    const rules = rulesOf(style());
    return [
      ["light", rules.find((r) => r.media === null && r.selector === ":root")?.body ?? ""],
      [
        "dark",
        rules.find(
          (r) => r.media?.includes("prefers-color-scheme: dark") === true && r.selector === ":root",
        )?.body ?? "",
      ],
    ];
  };

  test("a tinted item row (blocked, highlighted) draws the ring in a colour of its own", () => {
    const rule = rulesOf(style()).find((r) =>
      /^\.item:is\(\.is-blocked, \.is-highlighted\) :focus-visible$/.test(r.selector),
    );
    expect(rule?.media).toBeNull();
    expect(prop(rule?.body ?? "", "outline-color")).toBe("var(--focus-tinted)");
    // The ring itself is the page's one ring: its width and offset are not changed here.
    expect(prop(rule?.body ?? "", "outline")).toBeUndefined();
  });

  test("the ring reaches 3:1 against the row's own fill in light and dark", () => {
    const all = themes();
    for (const [name, body] of all) {
      // A token the dark theme does not redefine is the root element's, inherited.
      const token = (property: string): string =>
        prop(body, property) ?? prop(all[0]?.[1] ?? "", property) ?? "";
      const ring = token("--focus-tinted");
      expect({ name, ring }).toEqual({ name, ring: expect.stringMatching(/^#[0-9a-f]{6}$/) });
      for (const fill of ["--blocked-wash", "--accent-wash"]) {
        const ratio = contrast(ring, token(fill));
        expect({ name, fill, ratio: ratio >= 3 }).toEqual({ name, fill, ratio: true });
      }
      // On the plain card the ring stays the accent.
      const accent = contrast(token("--accent"), token("--surface"));
      expect({ name, accent: accent >= 3 }).toEqual({ name, accent: true });
    }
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
    const shell = readFileSync(PULSE_WEB_SHELL_PATH, "utf8");
    // The only links are the tab icons, inline images checked decoded in
    // web-head.test.ts, and the manifest and the home screen icon beside the page.
    for (const link of tagsOf(shell, "link")) {
      expect(link["rel"]).toMatch(/^(icon|apple-touch-icon|manifest)$/);
      expect(link["href"]).toMatch(
        /^(?:data:image\/(svg\+xml|png);base64,|manifest\.webmanifest$|apple-touch-icon\.png$)/,
      );
    }
    const text = withoutIconData(shell);
    expect(text).not.toMatch(/rel="stylesheet"/i);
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
