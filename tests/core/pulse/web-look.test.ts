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

import { PULSE_WEB_SHELL_PATH, loadPulseWebShell } from "../../../src/core/pages/pulse/web-page.ts";
import { tagsOf, withoutIconData } from "./fixtures/web-head.ts";
import { webBoard, webGroup } from "./fixtures/web-boards.ts";
import { elementsOf, runShell } from "./fixtures/web-dom.ts";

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
const html = (): string => readFileSync(PULSE_WEB_SHELL_PATH, "utf8");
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

  test("the kind colours mark the kind icons, the question badge and the news badge only", () => {
    const users = rulesOf(style()).filter((r) => /var\(--kind-/.test(r.body));
    expect(users.map((r) => r.selector).toSorted()).toEqual([
      ".jump .jump-count.is-question",
      ".jump .jump-news",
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
    for (const selector of [".jump .jump-count.is-question", ".jump .jump-news"]) {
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

/** The token blocks of the two themes, each with its name. */
const namedThemes = (): ReadonlyArray<readonly [string, string]> => {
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

describe("the blocker's colour (change pulse-notices, D6)", () => {
  test("it is a token of the root element with a light and a dark value, a red of its own", () => {
    const [[, light], [, dark]] = namedThemes() as [
      readonly [string, string],
      readonly [string, string],
    ];
    for (const body of [light, dark]) {
      expect(prop(body, "--blocking") ?? "").toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(prop(light, "--blocking")).not.toBe(prop(dark, "--blocking"));
    for (const body of [light, dark]) {
      const value = prop(body, "--blocking") ?? "";
      // Red leads: more red than green and blue together would leave an orange or a pink.
      const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(value.slice(i, i + 2), 16));
      expect(r! > g! * 2 && r! > b! * 2).toBe(true);
      for (const kind of KIND_TOKENS) expect(prop(body, kind)).not.toBe(value);
      expect(prop(body, "--accent") ?? "").not.toBe(value);
    }
  });

  test("the icon is at 3:1 or more against the card and against a tinted row, in both themes", () => {
    for (const [name, body] of namedThemes()) {
      const value = prop(body, "--blocking") ?? "";
      for (const ground of ["--surface", "--blocked-wash", "--accent-wash"]) {
        const ratio = contrast(value, prop(body, ground) ?? "");
        expect({ name, ground, enough: ratio >= 3 }).toEqual({ name, ground, enough: true });
      }
    }
  });

  test("the mark inside the shape is the card's colour, at 3:1 or more against the shape", () => {
    const rules = rulesOf(style());
    // The exclamation is drawn with the glyph and the dot of the kind icons.
    expect(prop(rules.find((r) => r.selector === ".kind-glyph")?.body ?? "", "stroke")).toBe(
      "var(--surface)",
    );
    expect(prop(rules.find((r) => r.selector === ".kind-dot")?.body ?? "", "fill")).toBe(
      "var(--surface)",
    );
    const template =
      /<svg id="kind-blocking"[\s\S]*?<\/svg>/.exec(
        readFileSync(PULSE_WEB_SHELL_PATH, "utf8"),
      )?.[0] ?? "";
    expect(template).toContain('class="kind-sign"');
    expect(template).toContain('class="kind-glyph"');
    expect(template).toContain('class="kind-dot"');
    expect(template).not.toMatch(/\b(?:fill|stroke|style)="/);
    for (const [name, body] of namedThemes()) {
      const ratio = contrast(prop(body, "--surface") ?? "", prop(body, "--blocking") ?? "");
      expect({ name, enough: ratio >= 3 }).toEqual({ name, enough: true });
    }
  });

  test("the colour marks the blocker's icon only", () => {
    const users = rulesOf(style()).filter((r) => r.body.includes("var(--blocking)"));
    expect(users.map((r) => [r.media, r.selector, prop(r.body, "color")])).toEqual([
      [null, ".kind-blocking", "var(--blocking)"],
    ]);
    // The shape takes the icon's colour, as the disc of a kind does.
    const sign = rulesOf(style()).find((r) => r.selector === ".kind-sign")?.body ?? "";
    expect(prop(sign, "fill")).toBe("currentColor");
    expect(prop(sign, "stroke")).toBe("currentColor");
    expect(style().match(/--blocking:/g)).toHaveLength(2);
  });
});

/** The body of the rule of `selector` outside every media condition. */
const baseRule = (selector: string): string =>
  rulesOf(style()).find((r) => r.media === null && r.selector === selector)?.body ?? "";

describe("the details as blocks (change pulse-notices, D6)", () => {
  test("the details keep their measure, size and colour", () => {
    const shared = rulesOf(style()).find((r) =>
      r.selector.split(",").some((s) => s.trim() === ".details"),
    );
    expect(prop(shared?.body ?? "", "max-inline-size")).toBe("78ch");
    expect(prop(shared?.body ?? "", "font-size")).toBe("var(--text-sm)");
    expect(prop(shared?.body ?? "", "color")).toBe("var(--muted)");
  });

  test("blocks have a gap between them and the items of a list a smaller one", () => {
    expect(prop(baseRule(".details > * + *"), "margin-block-start")).toBe("0.55rem");
    expect(prop(baseRule(".details li + li"), "margin-block-start")).toBe("0.2rem");
  });

  test("a list is indented inside the measure and shows its markers outside the text", () => {
    const lists = baseRule(".details :is(ol, ul)");
    expect(prop(lists, "padding-inline-start")).toBe("2.25em");
    expect(prop(lists, "list-style-position")).toBe("outside");
    // The author's numbers are text: the ordered list draws no markers of
    // its own, each item is a column for the number and one for the text,
    // and the unordered list keeps its discs.
    expect(prop(baseRule(".details ol"), "list-style")).toBe("none");
    // The column of the numbers is the indent of the ordered list.
    expect(prop(baseRule(".details ol"), "padding-inline-start")).toBe("0");
    // The column holds three digits and the full stop after them.
    expect(prop(baseRule(".details ol > li"), "grid-template-columns")).toBe("4ch minmax(0, 1fr)");
    expect(prop(baseRule(".details ul"), "list-style-type")).toBe("disc");
    // The numbers are one column: figures of one width, set to the end.
    expect(prop(baseRule(".details .num"), "font-variant-numeric")).toBe("tabular-nums");
    expect(prop(baseRule(".details .num"), "text-align")).toBe("end");
  });

  test("a link is told by its underline, never by the accent, and reads on every ground of an item", () => {
    const link = baseRule(".details a");
    expect(prop(link, "text-decoration")).toBe("underline");
    expect(prop(link, "color")).toBe("var(--ink)");
    expect(rulesOf(style()).some((r) => /\.details a:focus/.test(r.selector))).toBe(false);
    expect(prop(baseRule(".details .link-host"), "color")).toBe("var(--faint)");
    for (const [name, body] of namedThemes()) {
      const grounds = ["--surface", "--sunken", "--blocked-wash", "--accent-wash", "--code-wash"];
      for (const ground of grounds) {
        const ratio = contrast(prop(body, "--ink") ?? "", prop(body, ground) ?? "");
        expect({ name, ground, reads: ratio >= 4.5 }).toEqual({ name, ground, reads: true });
      }
      // Inline code keeps the muted colour of its line on the wash of code.
      const code = contrast(prop(body, "--muted") ?? "", prop(body, "--code-wash") ?? "");
      expect({ name, code: code >= 4.5 }).toEqual({ name, code: true });
    }
  });

  test("a table and a code block scroll in their own box, a cell breaks between words only", () => {
    const boxes = rulesOf(style()).find((r) =>
      /^\.details \.table-box,\s*\.details pre$/.test(r.selector),
    );
    expect(prop(boxes?.body ?? "", "overflow-x")).toBe("auto");
    expect(prop(boxes?.body ?? "", "max-inline-size")).toBe("100%");
    expect(prop(baseRule(".details :is(th, td)"), "overflow-wrap")).toBe("break-word");
    expect(prop(baseRule(".details pre"), "overflow-wrap")).toBe("normal");
    // The inner lists step in less than the outer one: four levels fit a phone.
    expect(prop(baseRule(".details li ul"), "padding-inline-start")).toBe("1.15em");
  });

  test("a heading of the details is a strong line of the text's own size", () => {
    expect(prop(baseRule(".details h4"), "font-size")).toBe("inherit");
    expect(prop(baseRule(".details :is(h4, strong, th)"), "color")).toBe("var(--ink)");
  });

  test("no rule of the details sets a fixed width or keeps a long word on one line", () => {
    for (const r of rulesOf(style()).filter((x) => x.selector.includes(".details"))) {
      expect(r.body).not.toMatch(
        /white-space:\s*nowrap|(?:^|[;\s])(?:min-)?(?:inline-size|width):\s*\d/,
      );
    }
    const body =
      rulesOf(style()).find((r) => r.media === null && r.selector === "body")?.body ?? "";
    expect(prop(body, "overflow-wrap")).toBe("anywhere");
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
  test("the disc is orange with a question, the neutral disc otherwise; never by the blocked state", () => {
    const rules = rulesOf(style());
    const disc = rules.filter((r) => /\.jump-count(?!\))/.test(r.selector));
    expect(disc.map((r) => r.selector).toSorted()).toEqual([
      ".jump .jump-count",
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

describe("the marks of the time cell", () => {
  test("two marks one under the other never stand edge to edge: the cell has a row gap in both layouts", () => {
    const rules = rulesOf(style());
    const cell = rules.find((r) => r.media === null && r.selector === ".when")?.body ?? "";
    const [rowGap, columnGap] = (prop(cell, "gap") ?? "").split(/\s+/);
    expect(Number.parseFloat(rowGap ?? "0")).toBeGreaterThan(0);
    expect(Number.parseFloat(columnGap ?? "0")).toBeGreaterThan(0);
    // The line and the gap keep the pitch of the text lines at 1.7.
    expect(
      Number.parseFloat(prop(cell, "line-height") ?? "0") + Number.parseFloat(rowGap ?? "0"),
    ).toBeCloseTo(1.7);
    // The column of the wide layout takes the same gap: it sets none of its own.
    const wide =
      rules.find((r) => r.media?.includes("min-width: 40rem") === true && r.selector === ".when")
        ?.body ?? "";
    expect(prop(wide, "flex-direction")).toBe("column");
    expect(prop(wide, "gap")).toBeUndefined();
    expect(prop(wide, "row-gap")).toBeUndefined();
  });

  test("every mark carries an edge, so the marks of one cell are one size", () => {
    const rules = rulesOf(style());
    const marks = rules.filter((r) => /^\.mark\b/.test(r.selector));
    const base = marks.find((r) => r.selector === ".mark")?.body ?? "";
    expect(prop(base, "border")).toBe("1px solid transparent");
    const kinds = marks.filter((r) => r.selector !== ".mark");
    expect(kinds.length).toBeGreaterThan(0);
    for (const kind of kinds) {
      expect(prop(kind.body, "border-color")).toBeDefined();
      expect(prop(kind.body, "border")).toBeUndefined();
    }
  });

  test("two blocked rows one under the other keep a gap between their edges", () => {
    const pair = rulesOf(style()).find(
      (r) => r.media === null && r.selector === ".item.is-blocked + .item.is-blocked",
    );
    expect(prop(pair?.body ?? "", "margin-block-start")).toBe("var(--space-1)");
  });

  test("a mark is one line: it never wraps inside and never shrinks", () => {
    const base =
      rulesOf(style()).find((r) => r.media === null && r.selector === ".mark")?.body ?? "";
    expect(prop(base, "white-space")).toBe("nowrap");
    expect(prop(base, "flex")).toBe("none");
  });

  test("the time column of the wide layout is as wide as the longest mark", () => {
    // The marks as the script writes them; a deadline is a calendar date of ten characters.
    const labels = [...loadPulseWebShell().script.matchAll(/"mark is-([a-z]+)", "([^"]*)"/g)].map(
      (m) => (m[1] === "due" ? `${m[2] ?? ""}0000-00-00` : (m[2] ?? "")),
    );
    expect(labels).toHaveLength(3);
    const longest = Math.max(...labels.map((label) => label.length));
    const wide = rulesOf(style()).filter((r) => r.media?.includes("min-width: 40rem") === true);
    const cell = wide.find((r) => r.selector === ".item > .when")?.body ?? "";
    expect(prop(cell, "inline-size")).toBe(
      `max(9.5rem, calc(${longest} * (1ch + var(--track-label)) + 0.8rem + 2px + 1.25rem))`,
    );
    // The mark's own padding and edge, as the width counts them.
    const mark = rulesOf(style()).find((r) => r.media === null && r.selector === ".mark")?.body;
    expect(prop(mark ?? "", "padding-inline")).toBe("0.4rem");
    expect(prop(mark ?? "", "border")).toBe("1px solid transparent");
    const row = wide.find((r) => r.selector === ".item" && /grid-template-columns/.test(r.body));
    expect(prop(row?.body ?? "", "grid-template-columns")).toBe(
      "5.5rem minmax(0, 1fr) max-content",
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
    // The script reads one address, to tell the host of a link; it loads nothing.
    expect(text.replace("new URL(address)", "")).not.toMatch(/url\(/i);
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

/*
 * The counters of the header (change pulse-notices, D6; spec `pulse-web`
 * "The counters of the header never leave one alone on a line"): a grid of
 * two columns or of four at every width, never a wrapping row.
 */
describe("the counters of the header (change pulse-notices, D6)", () => {
  const COLUMNS: ReadonlyArray<readonly [string | null, string]> = [
    [null, "repeat(2, minmax(min-content, 1fr))"],
    ["@media (min-width: 40rem)", "repeat(4, minmax(min-content, 1fr))"],
    ["@media (min-width: 56rem)", "repeat(2, minmax(min-content, 1fr))"],
    ["@media (min-width: 75rem)", "repeat(4, minmax(min-content, 1fr))"],
  ];

  test("the counters are a grid under every media condition, two columns or four", () => {
    const rules = rulesOf(style()).filter((r) => r.selector === ".tally");
    expect(rules.map((r) => [r.media, prop(r.body, "grid-template-columns")])).toEqual(
      COLUMNS.map(([media, columns]) => [media, columns]),
    );
    for (const r of rules) expect(prop(r.body, "display")).toBe("grid");
  });

  test("no media condition makes the counters a wrapping flex row", () => {
    for (const r of rulesOf(style()).filter((r) => r.selector === ".tally")) {
      expect({ media: r.media, flex: prop(r.body, "display") === "flex" }).toEqual({
        media: r.media,
        flex: false,
      });
      expect(prop(r.body, "flex-wrap")).toBeUndefined();
    }
  });

  test("every column keeps its own cell: the counters never leave one alone on a line", () => {
    for (const [, columns] of COLUMNS) {
      // `repeat(N, minmax(min-content, 1fr))` is N columns of its own, each
      // at least as wide as its number and the longest word of its label.
      const repeat = /^repeat\((\d+), (.+)\)$/.exec(columns);
      const parts = repeat ? Array.from({ length: Number(repeat[1]) }, () => repeat[2]) : [columns];
      for (const part of parts) expect(part).toBe("minmax(min-content, 1fr)");
    }
  });

  test("the news count takes no accent: its number is the header's plain ink", () => {
    const entry = rulesOf(style()).find((r) => r.selector === ".tally .is-news dd");
    expect(entry?.media).toBeNull();
    expect(prop(entry?.body ?? "", "color")).toBe("var(--mast-ink)");
    expect(entry?.body ?? "").not.toContain("var(--accent)");
  });

  test("a counter's number never breaks across two lines (defects seen on the real board)", () => {
    const number = baseRule(".tally dd");
    // The body's `overflow-wrap: anywhere` is inherited; the number is one line.
    expect(prop(number, "white-space")).toBe("nowrap");
    expect(prop(number, "overflow-wrap")).toBe("normal");
    // The cell is wide enough for a number of four digits at every width
    // of the grid, and the label wraps instead.
    for (const [media] of COLUMNS) {
      const rule = rulesOf(style()).find((r) => r.selector === ".tally" && r.media === media)?.body;
      expect(prop(rule ?? "", "grid-template-columns")).not.toContain("minmax(0");
      expect(prop(rule ?? "", "grid-template-columns")).toContain("minmax(min-content");
    }
    expect(prop(baseRule(".tally dt"), "white-space")).not.toBe("nowrap");
  });

  test("the numbers of the four counters are drawn whole", async () => {
    const b = runShell(html(), {
      board: webBoard([webGroup({ id: "g", name: "open-second-brain", items: [] })], {
        counts: {
          waiting_for_owner: 1234,
          news: 5678,
          blocking_work: 9012,
          closed_recently: 3456,
        },
      }),
    });
    await b.flush();
    // Each counter's number stands as one text, whatever its length.
    const tally = b.document.fakeById.get("tally");
    expect(tally).toBeDefined();
    const numbers = elementsOf(tally!)
      .filter((e) => e.tagName === "dd")
      .map((dd) => dd.textContent);
    expect(numbers).toEqual(["1234", "5678", "9012", "3456"]);
  });
});

/*
 * The seen control (change pulse-notices, D5 and D6; spec `pulse-web` "The
 * seen control is accessible and fits a narrow screen"): its own column at
 * the inline end of a notice's row, a target of 2.75rem, a glyph measured
 * from the custom properties, motion only where the reader allows it.
 */
describe("the seen control (change pulse-notices, D5): a quiet icon button", () => {
  const rem = (value: string | undefined): number => Number.parseFloat(value ?? "NaN");

  test("at rest it is the icon alone: no edge, no fill, the tone of the row's meta text", () => {
    const seen = baseRule(".seen");
    expect(prop(seen, "border")).toBe("0");
    expect(prop(seen, "background")).toBe("transparent");
    expect(prop(seen, "color")).toBe("var(--muted)");
    // The agent's name beside it wears the same tone.
    expect(prop(baseRule(".when .who"), "color")).toBe("var(--muted)");
    // No rule gives it an edge in any state: its states are a fill and the icon's tone.
    const own = rulesOf(style()).filter((r) => /(^|[\s,>])\.seen\b(?!-)/.test(r.selector));
    expect(own.length).toBeGreaterThan(4);
    for (const r of own) {
      const edges = [...r.body.matchAll(/(?:^|[;\s])(border(?:-[a-z-]+)?)\s*:\s*([^;]+)/g)]
        .map((m) => [m[1], (m[2] ?? "").trim()])
        .filter(([name]) => name !== "border-radius");
      for (const [name, value] of edges) {
        expect({ selector: r.selector, name, value }).toEqual({
          selector: r.selector,
          name,
          value: "0",
        });
      }
    }
  });

  test("the shape behind the icon is 2rem and round, and the target is 2.75rem, drawn by the button itself", () => {
    const seen = baseRule(".seen");
    expect(prop(seen, "inline-size")).toBe("2rem");
    expect(prop(seen, "block-size")).toBe("2rem");
    expect(prop(seen, "border-radius")).toBe("50%");
    expect(prop(seen, "position")).toBe("relative");
    const target = baseRule(".seen::after");
    expect(prop(target, "position")).toBe("absolute");
    expect(prop(target, "inset")).toBe("-0.375rem");
    // The target reaches 0.375rem past the shape on every side: 2.75rem, 44 CSS pixels.
    expect(rem(prop(seen, "inline-size")) - 2 * rem(prop(target, "inset"))).toBeGreaterThanOrEqual(
      2.75,
    );
    // The icon is the one item of the button's grid: the spoken name is out of its flow.
    expect(prop(seen, "place-items")).toBe("center");
    expect(prop(baseRule(".seen > .spoken"), "position")).toBe("absolute");
  });

  test("the icon is a check of 1.25rem with the stroke of the page's chevron, in the button's own tone", () => {
    const icon = baseRule(".seen .seen-icon");
    expect(prop(icon, "inline-size")).toBe("1.25rem");
    expect(prop(icon, "block-size")).toBe("1.25rem");
    expect(prop(icon, "color")).toBeUndefined();
    const stroke = baseRule(".seen .seen-icon path");
    expect(prop(stroke, "stroke")).toBe("currentColor");
    expect(prop(stroke, "stroke-width")).toBe("2");
    expect(prop(baseRule(".more-mark"), "border-inline-end")).toBe("2px solid var(--faint)");
    // One stroke and nothing around it: no disc and no box, so it is neither the approval kind's icon nor a ticked checkbox.
    const template =
      /<svg id="seen-icon"[^>]*viewBox="0 0 20 20"[^>]*>([\s\S]*?)<\/svg>/.exec(html())?.[1] ?? "";
    expect(template.match(/<(path|circle|rect)\b/g)).toEqual(["<path"]);
  });

  test("the control stands on the row's first line and makes no row taller", () => {
    const seen = baseRule(".seen");
    // Its margins take it down to the height of the line it stands on.
    expect(prop(seen, "margin-block")).toBe("calc((var(--seen-line) - 2rem) / 2)");
    expect(prop(seen, "--seen-line")).toBe("1.875rem");
    expect(prop(baseRule(".token"), "min-block-size")).toBe("1.875rem");
    const wide = rulesOf(style()).find(
      (r) => r.media === "@media (min-width: 40rem)" && r.selector === ".item.has-seen > .seen",
    );
    expect(prop(wide?.body ?? "", "--seen-line")).toBe("1.45rem");
    // The kind's icon is centred on the same line of 1.45rem.
    expect(prop(baseRule(".kind-icon"), "margin-block-start")).toBe(
      "calc((1.45rem - 1.125rem) / 2)",
    );
    // The column is the icon's width; the shape reaches past it by its own margins.
    expect(prop(seen, "margin-inline")).toBe("-0.375rem");
    expect(rem(prop(seen, "inline-size")) + 2 * rem(prop(seen, "margin-inline"))).toBe(1.25);
  });

  test("a row with the control has a column for it after the time cell, and its chevron stays with the summary", () => {
    const rules = rulesOf(style()).filter((r) => r.selector === ".item.has-seen");
    const phone = rules.find((r) => r.media === null)?.body ?? "";
    expect(prop(phone, "grid-template-columns")).toBe("max-content minmax(0, 1fr) 1.25rem");
    expect(phone).toContain('"token when seen"');
    expect(phone).toContain('"main main main"');
    const wide = rules.find((r) => r.media === "@media (min-width: 40rem)")?.body ?? "";
    expect(prop(wide, "grid-template-columns")).toBe("5.5rem minmax(0, 1fr) max-content 1.25rem");
    expect(wide).toContain('"token main when seen"');
    // The chevron of a notice opens its details and stands at the end of
    // the summary's first line, far from the control that ends the notice.
    const chevron =
      rulesOf(style()).find(
        (r) =>
          r.media === "@media (min-width: 40rem)" &&
          r.selector === ".item.has-seen .summary-line > .more-mark",
      )?.body ?? "";
    expect(prop(chevron, "position")).toBe("static");
    expect(prop(chevron, "margin-inline")).toBe("auto 0.2rem");
    // So the time cell of a notice keeps no room for a chevron: the time and the control are one group.
    const room =
      rulesOf(style()).find(
        (r) => r.media === "@media (min-width: 40rem)" && r.selector === ".item.has-seen > .when",
      )?.body ?? "";
    expect(prop(room, "padding-inline-end")).toBe("0");
    expect(prop(room, "inline-size")).toBe(
      "max(8.25rem, calc(16 * (1ch + var(--track-label)) + 0.8rem + 2px))",
    );
    // An ask's time cell keeps the width and the room the sibling change set.
    const ask =
      rulesOf(style()).find(
        (r) => r.media === "@media (min-width: 40rem)" && r.selector === ".item > .when",
      )?.body ?? "";
    expect(prop(ask, "inline-size")).toBe(
      "max(9.5rem, calc(16 * (1ch + var(--track-label)) + 0.8rem + 2px + 1.25rem))",
    );
  });

  test("the icon reads at 4.5:1 at rest and 3:1 while pending, on the card, on the tinted rows and on its own shape", () => {
    for (const [name, body] of namedThemes()) {
      const token = (property: string): string => prop(body, property) ?? "";
      const fills = ["--surface", "--blocked-wash", "--accent-wash"];
      for (const fill of fills) {
        const rest = contrast(token("--muted"), token(fill));
        expect({ name, fill, rest: rest >= 4.5 }).toEqual({ name, fill, rest: true });
      }
      // Pending: the dimmed icon on the shape that stands behind it, on a plain and on a highlighted row.
      for (const fill of ["--sunken", "--surface"]) {
        const pending = contrast(token("--faint"), token(fill));
        expect({ name, fill, pending: pending >= 3 }).toEqual({ name, fill, pending: true });
      }
      // Under the pointer, at the focus and pressed: the ink on each shape.
      for (const fill of ["--sunken", "--code-wash", "--surface"]) {
        const strong = contrast(token("--ink"), token(fill));
        expect({ name, fill, strong: strong >= 4.5 }).toEqual({ name, fill, strong: true });
      }
    }
    // The colours come from the page's custom properties only.
    expect(prop(baseRule(".seen.is-pending"), "color")).toBe("var(--faint)");
    expect(prop(baseRule(".seen.is-pending"), "background")).toBe("var(--sunken)");
  });

  test("it uses no kind colour and no accent but the focus ring, and its states are a shape and a tone", () => {
    const seen = rulesOf(style()).filter(
      (r) => /seen/i.test(r.selector) && !r.selector.includes(":focus-visible"),
    );
    expect(seen.length).toBeGreaterThan(2);
    for (const r of seen) {
      expect(r.body).not.toMatch(/var\(--kind-/);
      expect(r.body).not.toContain("var(--accent)");
    }
    // The keyboard focus: the shape, the ink and the page's ring (the rule of every control).
    const focus = baseRule(".seen:focus-visible");
    expect(prop(focus, "background")).toBe("var(--sunken)");
    expect(prop(focus, "color")).toBe("var(--ink)");
    expect(prop(focus, "outline")).toBeUndefined();
    expect(prop(baseRule(":focus-visible"), "outline")).toBe("2px solid var(--accent)");
    // Under the pointer the same shape, on pointer devices only; a touch screen always shows the icon.
    const hover = rulesOf(style()).find((r) => r.selector === ".seen:not(.is-pending):hover");
    expect(hover?.media).toBe("@media (hover: hover) and (pointer: fine)");
    expect(prop(hover?.body ?? "", "background")).toBe("var(--sunken)");
    expect(prop(hover?.body ?? "", "color")).toBe("var(--ink)");
    for (const r of rulesOf(style()).filter((x) => /\.seen\b(?!-)/.test(x.selector))) {
      expect(r.body).not.toMatch(/(^|[;\s])(display|visibility|opacity)\s*:\s*(none|hidden|0)\b/);
    }
    // Pressed: one step stronger.
    expect(prop(baseRule(".seen:active"), "background")).toBe("var(--code-wash)");
    // On a highlighted row the shape is the card's colour: the sunken fill is the row's own tone there.
    expect(
      prop(
        baseRule(
          ".item.is-highlighted .seen:focus-visible,\n.item.is-highlighted .seen.is-pending",
        ),
        "background",
      ),
    ).toBe("var(--surface)");
    // The ring on a tinted row is the darker tone of the accent, as on every control there.
    const tinted = rulesOf(style()).find((r) =>
      /^\.item:is\(\.is-blocked, \.is-highlighted\) :focus-visible$/.test(r.selector),
    );
    expect(prop(tinted?.body ?? "", "outline-color")).toBe("var(--focus-tinted)");
  });

  test("the shape of a pending control pulses only where the reader allows motion; with reduced motion it stands still", () => {
    const pulse = rulesOf(style()).filter(
      (r) => r.selector === ".seen.is-pending" && /animation/.test(r.body),
    );
    expect(pulse.map((r) => r.media)).toEqual(["@media (prefers-reduced-motion: no-preference)"]);
    expect(prop(pulse[0]?.body ?? "", "animation")).toContain("seen-wait");
    // The pulse moves the shape's fill and nothing else.
    const frames = /@keyframes seen-wait\s*\{([\s\S]*?)\n\}/.exec(style())?.[1] ?? "";
    expect(frames).toContain("background-color: var(--code-wash)");
    expect(frames).not.toMatch(/transform|translate|scale|rotate|size|inset|margin/);
    // The static state is the base rule: it needs no motion to be told from rest.
    expect(prop(baseRule(".seen.is-pending"), "animation")).toBeUndefined();
  });

  test("every motion of the control and of a notice's row stands where the reader allows it", () => {
    for (const r of rulesOf(style())) {
      if (!/(^|[;\s])(animation|transition)\s*:/.test(r.body)) continue;
      if (!/(^|[,\s])\.seen\b|\.has-seen/.test(r.selector)) continue;
      expect(r.media).toContain("prefers-reduced-motion: no-preference");
    }
    const pendingPulse = rulesOf(style()).find(
      (r) => /\.seen\.is-pending/.test(r.selector) && /animation/.test(r.body),
    );
    if (pendingPulse !== undefined) {
      expect(pendingPulse.media).toContain("prefers-reduced-motion: no-preference");
    }
  });
});

describe("the browser acceptance pass of the notices page", () => {
  /** The rules under the media condition `media` exactly. */
  const under = (media: string | null, selector: string): string =>
    rulesOf(style()).find((r) => r.media === media && r.selector === selector)?.body ?? "";

  test("no rule reaches a summary below a block: a disclosure styles its own summary only", () => {
    // `.news-rest summary` also styled the summary of every notice with
    // details behind the line "N more": grey, shifted, its chevron moved.
    for (const r of rulesOf(style())) {
      for (const part of r.selector.split(",")) {
        expect({ selector: part.trim(), leaks: /[^\s>+~,]\s+summary\b/.test(part) }).toEqual({
          selector: part.trim(),
          leaks: false,
        });
      }
    }
    const line = baseRule(".news-rest > summary");
    expect(prop(line, "color")).toBe("var(--faint)");
    expect(prop(line, "padding-inline")).toBe("var(--space-3)");
    expect(baseRule(".news-rest > summary .more-mark")).toContain("margin-block-start");
    expect(baseRule(".news-rest > summary:active .news-rest-title")).toContain("var(--muted)");
    expect(prop(baseRule(".closed-item > summary"), "display")).toBe("grid");
  });

  test("the chevron of every disclosure turns when it is open, the line N more and the Replaces line too", () => {
    const turned = rulesOf(style()).find((r) => prop(r.body, "rotate") === "45deg");
    expect(turned?.selector.split(",").map((part) => part.trim())).toEqual([
      ".item-more[open] > summary .more-mark",
      ".replaces[open] > summary .more-mark",
      ".news-rest[open] > summary .more-mark",
      ".lines[open] > summary .more-mark",
      ".closed[open] > summary .more-mark",
      ".notice-more[open] > summary .more-mark",
    ]);
  });

  test("the first counter of each line has no padding and no rule before it, two to a line or four", () => {
    const flush = { pad: "0", rule: "0" };
    const read = (body: string) => ({
      pad: prop(body, "padding-inline-start"),
      rule: prop(body, "border-inline-start"),
    });
    const third = ".tally > div:nth-child(odd):not(:first-child)";
    // Two columns: every odd counter starts a line.
    expect(read(baseRule(".tally > div:nth-child(odd)"))).toEqual(flush);
    // Four in a line from 40rem: the third stands after the second.
    expect(read(under("@media (min-width: 40rem)", third))).toEqual({
      pad: "var(--space-3)",
      rule: "1px solid var(--mast-rule)",
    });
    // Two by two inside the bar from 56rem.
    expect(read(under("@media (min-width: 56rem)", third))).toEqual(flush);
    // Four in a line from 75rem.
    expect(read(under("@media (min-width: 75rem)", third))).toEqual({
      pad: "var(--space-4)",
      rule: "1px solid var(--mast-rule)",
    });
    expect(rulesOf(style()).filter((r) => r.selector === ".tally > div:first-child")).toEqual([]);
  });

  test("from 75rem every label of a counter is one line; below it a label may wrap in its cell", () => {
    expect(prop(under("@media (min-width: 75rem)", ".tally dt"), "white-space")).toBe("nowrap");
    const others = rulesOf(style()).filter(
      (r) => r.selector === ".tally dt" && r.media !== "@media (min-width: 75rem)",
    );
    for (const r of others) expect(prop(r.body, "white-space")).toBeUndefined();
  });

  test("between 40rem and 56rem the text of a row keeps at least half of the card", () => {
    const band = "@media (min-width: 40rem) and (max-width: 55.99rem)";
    const text = "minmax(calc(50% + 1.625rem), 1fr)";
    expect(prop(under(band, ".item"), "grid-template-columns")).toBe(
      `5.5rem ${text} minmax(0, max-content)`,
    );
    expect(prop(under(band, ".item.has-seen"), "grid-template-columns")).toBe(
      `5.5rem ${text} minmax(0, max-content) 1.25rem`,
    );
    // Half of the card is half of the row and half of what stands around
    // the row: the row's padding and edge, and the padding and edge of the
    // card's body, twice 1.625rem.
    const wide = "@media (min-width: 40rem)";
    expect(prop(under(wide, ".group-body"), "padding")).toBe("var(--space-3)");
    expect(prop(baseRule(".item"), "padding")).toBe("var(--space-3)");
    expect(prop(baseRule(".item"), "border")).toBe("1px solid transparent");
    expect(prop(baseRule(":root"), "--space-3")).toBe("0.75rem");
    expect(2 * (0.75 + 1 / 16)).toBe(1.625);
    // The time cell gives way: it shrinks with its column and its lines wrap.
    const cell = under(band, ".item > .when");
    expect(prop(cell, "min-inline-size")).toBe("0");
    expect(prop(cell, "max-inline-size")).toBe("100%");
    expect(prop(under(band, ".item > .when > .mark"), "white-space")).toBe("normal");
    // A deadline's date stays whole inside its mark.
    expect(prop(under(band, ".item > .when > .mark > span"), "white-space")).toBe("nowrap");
    // The columns stand closer here.
    expect(prop(under(band, ".item"), "column-gap")).toBe("var(--space-3)");
    // No record text goes into an attribute for a tooltip: the agent's name wraps.
    expect(
      rulesOf(style()).filter((r) => /\.who\b/.test(r.selector) && /ellipsis/.test(r.body)),
    ).toEqual([]);
  });

  test("an ordered item's number is in the faint tone, at 4.5:1 on the card and on the closed tail", () => {
    expect(prop(baseRule(".details .num"), "color")).toBe("var(--faint)");
    for (const [name, body] of namedThemes()) {
      for (const fill of ["--surface", "--sunken"]) {
        const ratio = contrast(prop(body, "--faint") ?? "", prop(body, fill) ?? "");
        expect({ name, fill, reads: ratio >= 4.5 }).toEqual({ name, fill, reads: true });
      }
    }
  });

  test("the failure line starts at the summary text's edge and wears the look of a problem, with no icon", () => {
    const line = baseRule(".seen-fail");
    // The edge of the summary's text: the icon and its gap, as the details stand.
    expect(prop(line, "margin-inline-start")).toBe("calc(1.125rem + 0.55rem)");
    expect(prop(baseRule(".more-body"), "padding-inline-start")).toBe("calc(1.125rem + 0.55rem)");
    // The wash and the ink edge of the page's connection line.
    const problem =
      rulesOf(style()).find((r) => r.media === null && /\.connection\b/.test(r.selector))?.body ??
      "";
    expect(prop(line, "background")).toBe(prop(problem, "background"));
    expect(prop(line, "border-inline-start")).toBe(prop(problem, "border-inline-start"));
    expect(prop(line, "color")).toBe("var(--ink)");
    expect(line).not.toMatch(/content\s*:|background-image|url\(/);
    for (const [name, body] of namedThemes()) {
      const text = contrast(prop(body, "--ink") ?? "", prop(body, "--warn-wash") ?? "");
      expect({ name, text: text >= 4.5 }).toEqual({ name, text: true });
      // The edge is what tells the line from the row: 3:1 against the card.
      const edge = contrast(prop(body, "--ink") ?? "", prop(body, "--surface") ?? "");
      expect({ name, edge: edge >= 3 }).toEqual({ name, edge: true });
    }
  });

  test("the Replaces line is a disclosure like the others, and a predecessor's summary is stronger than its details", () => {
    const line = baseRule(".replaces-summary");
    expect(prop(line, "display")).toBe("flex");
    expect(prop(line, "inline-size")).toBe("fit-content");
    expect(prop(baseRule(".replaces-summary .more-mark"), "margin-block-start")).toBe("0");
    const summary = baseRule(".replaced-summary");
    expect(prop(summary, "color")).toBe("var(--ink)");
    expect(Number(prop(summary, "font-weight"))).toBeGreaterThan(400);
    const shared = rulesOf(style()).find((r) =>
      r.selector.split(",").some((part) => part.trim() === ".details"),
    );
    expect(prop(shared?.body ?? "", "color")).toBe("var(--muted)");
    expect(prop(shared?.body ?? "", "font-weight")).toBeUndefined();
  });

  test("in the closed tail the state is one line and the successor's token keeps its case", () => {
    expect(prop(baseRule(".closed-state"), "white-space")).toBe("nowrap");
    const token = baseRule(".closed-by");
    expect(prop(token, "text-transform")).toBe("none");
    expect(prop(token, "letter-spacing")).toBe("normal");
    // The state's column is wide enough for the words and a token where a replaced notice stands.
    const wide = "@media (min-width: 40rem)";
    expect(prop(under(wide, ".closed-item > summary"), "grid-template-columns")).toBe(
      "4.75rem var(--closed-state, 5.5rem) minmax(0, 1fr) max-content",
    );
    expect(prop(under(wide, ".closed-item.is-replaced"), "--closed-state")).toBe("10rem");
    expect(prop(under(wide, ".closed-list:has(.is-replaced)"), "--closed-state")).toBe("10rem");
    expect(prop(under(wide, ".closed-body"), "margin-inline-start")).toBe(
      "calc(4.75rem + var(--closed-state, 5.5rem) + 2 * var(--space-2))",
    );
  });

  test("below 40rem the row hides the state and the opened item says it first; from 40rem the row says it", () => {
    expect(prop(baseRule(".closed-state"), "display")).toBe("none");
    expect(prop(baseRule(".closed-outcome"), "display")).toBeUndefined();
    const wide = "@media (min-width: 40rem)";
    expect(prop(under(wide, ".closed-state"), "display")).toBe("inline");
    expect(prop(under(wide, ".closed-outcome"), "display")).toBe("none");
    // The line wears the face of the page's small labels.
    const label = rulesOf(style()).find((r) =>
      r.selector.split(",").some((part) => part.trim() === ".closed-state"),
    );
    expect(label?.selector.split(",").map((part) => part.trim())).toContain(".closed-outcome");
  });
});
