import { describe, expect, test } from "bun:test";

import { redactRawOutput } from "../../src/core/redactor.ts";
import { expectLinear, LINEAR_TEST_TIMEOUT_MS } from "../helpers/linear-time.ts";
import { Draw } from "../helpers/redactor-corpus.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";

/**
 * Where a quoted value ends. A value ends at its real closing quote: one
 * that is not escaped (a backslash before it, or a quote doubling it) and
 * that no quote follows directly (`'it''s'` is one value; `'it'"s"` is one
 * shell word). No bound on how far a reading looks decides that end: a
 * closed value longer than any bound is still read to its closing quote,
 * and what follows that quote (the next JSON entry, the closing brace)
 * stays, so a JSON line stays JSON. A value is unfinished only when no real
 * closing quote stands on its line.
 *
 * Every text is assembled at run time from a label, a sign and a value, so
 * no source line holds a credential-shaped literal.
 */

const WHOLE = { maxInput: Number.POSITIVE_INFINITY } as const;

/** Past the longest reading that checks a value for labels inside it. */
const LONG_RUN = "lorem ipsum ".repeat(400);

interface Family {
  readonly name: string;
  /** The text of an entry with `value` (quotes included) as its value. */
  readonly entry: (value: string) => string;
  /** A JSON object around the entry, when the family is JSON. */
  readonly json?: (value: string) => string;
}

const FAMILIES: readonly Family[] = [
  { name: "an env assignment", entry: (v) => fakeCredential("PASSWORD", "=", v) },
  { name: "a prefixed env assignment", entry: (v) => fakeCredential("DB_PASSWORD", "=", v) },
  { name: "a suffixed env assignment", entry: (v) => fakeCredential("SECRET_KEY", "=", v) },
  { name: "a credential flag", entry: (v) => fakeCredential("--password", " ", v) },
  { name: "a colon label", entry: (v) => fakeCredential("password", ": ", v) },
  { name: "a prefixed colon label", entry: (v) => fakeCredential("DB_PASSWORD", ": ", v) },
  {
    name: "a JSON key",
    entry: (v) => fakeCredential('"password"', ": ", v),
    json: (v) => `{${fakeCredential('"password"', ": ", v)}, "other": "kept"}`,
  },
  {
    name: "a prefixed JSON key",
    entry: (v) => fakeCredential('"db_password"', ": ", v),
    json: (v) => `{${fakeCredential('"db_password"', ": ", v)}, "other": "kept"}`,
  },
  { name: "a single-quoted key", entry: (v) => fakeCredential("'password'", ": ", v) },
  { name: "a single-quoted prefixed key", entry: (v) => fakeCredential("'db_password'", ": ", v) },
];

/** A value word no rule reads on its own: letters around digits. */
function word(d: Draw): string {
  return `${d.chars("bcdfghjklm", 3, 5)}${d.chars("0123456789", 2, 3)}${d.chars("npqrstvwxz", 2, 4)}`;
}

describe("a closing quote directly followed by a quote is no end of the value", () => {
  for (const family of FAMILIES) {
    for (const quote of ['"', "'"] as const) {
      test(`${family.name}, a doubled ${quote === '"' ? "double" : "single"} quote`, () => {
        const d = new Draw(family.name.length * 31 + quote.charCodeAt(0));
        const [first, rest] = [word(d), word(d)];
        const text = `${family.entry(`${quote}${first}${quote}${quote}s ${rest}${quote}`)} tail`;
        const out = redactRawOutput(text, WHOLE);
        expect(out).not.toContain(first);
        expect(out).not.toContain(rest);
        expect(redactRawOutput(out, WHOLE)).toBe(out);
      });
    }
  }

  test("a quote of the other kind after a closing quote ends the value: the line after it stays", () => {
    // The `"` after the closing `'` ends the string the assignment stands
    // in. Read as more of the value, it would take the rest of the line.
    const text = `{"note": "${fakeCredential("PASSWORD", "='", "abc7def'")}", "x": 1}`;
    const out = redactRawOutput(text, WHOLE);
    expect(out).not.toContain("abc7def");
    expect(out).toContain('"x": 1}');
  });

  test("the review's Python-literal entry: a doubled single quote inside a prefixed key's value", () => {
    const text = `{${fakeCredential("'db_password'", ": '", "it''s rest7'")}, 'x': 'y'}`;
    const out = redactRawOutput(text, WHOLE);
    expect(out).not.toContain("rest7");
    expect(out).toContain("'x': 'y'");
  });

  test("a single-quoted key whose value never closes, a doubled quote inside", () => {
    const text = `{${fakeCredential("'password'", ": '", "it''s rest7")}\nnext line`;
    const out = redactRawOutput(text, WHOLE);
    expect(out).not.toContain("rest7");
    expect(out).toContain("\nnext line");
  });
});

describe("a closed value longer than any bound is read to its closing quote", () => {
  for (const family of FAMILIES) {
    for (const quote of ['"', "'"] as const) {
      test(`${family.name}, ${quote === '"' ? "double" : "single"} quotes`, () => {
        const d = new Draw(family.name.length * 7 + quote.charCodeAt(0));
        const secret = word(d);
        const text = `${family.entry(`${quote}${LONG_RUN}${secret}${quote}`)} kept7word`;
        const out = redactRawOutput(text, WHOLE);
        expect(out).not.toContain(secret);
        expect(out).not.toContain("lorem");
        expect(out).toContain("kept7word");
        expect(redactRawOutput(out, WHOLE)).toBe(out);
      });
    }

    const json = family.json;
    if (json !== undefined) {
      test(`${family.name}, the review's row: the entries after the value stay JSON`, () => {
        const secret = word(new Draw(family.name.length));
        const out = redactRawOutput(json(`"${"a".repeat(4097)}${secret}"`), WHOLE);
        expect(out).not.toContain(secret);
        expect(JSON.parse(out)).toMatchObject({ other: "kept" });
      });
    }
  }

  test("a value over several lines is hidden on every line", () => {
    const d = new Draw(99);
    const [first, last] = [word(d), word(d)];
    const value = `"${first}\n${"lorem ipsum\n".repeat(300)}${last}"`;
    const out = redactRawOutput(`${fakeCredential("password", ": ", value)}\nnext7line`, WHOLE);
    expect(out).not.toContain(first);
    expect(out).not.toContain(last);
    expect(out).not.toContain("lorem");
    expect(out).toContain("next7line");
  });

  test("a long value that never closes is still hidden to the end of its line", () => {
    for (const family of FAMILIES) {
      const secret = word(new Draw(family.name.length * 3));
      const text = `${family.entry(`"${LONG_RUN}${secret}`)}\nnext7line`;
      const out = redactRawOutput(text, WHOLE);
      expect({ family: family.name, leaked: out.includes(secret) }).toEqual({
        family: family.name,
        leaked: false,
      });
      expect(out).toContain("next7line");
    }
  });
});

/** A generated quoted value, its parts and whether it closes. */
function generatedValue(
  d: Draw,
  quote: '"' | "'",
): { text: string; words: string[]; closed: boolean } {
  const words: string[] = [];
  let body = "";
  const parts = d.int(1, 5);
  for (let i = 0; i < parts; i += 1) {
    const w = word(d);
    words.push(w);
    const joint = d.pick([" ", " ", `${quote}${quote}`, quote === '"' ? '\\"' : "''", " - "]);
    body += i === 0 ? w : `${joint}${w}`;
  }
  if (d.int(0, 3) === 0) body = `${"lorem ipsum ".repeat(d.int(300, 500))}${body}`;
  const closed = d.int(0, 4) !== 0;
  return { text: `${quote}${body}${closed ? quote : ""}`, words, closed };
}

/**
 * Generated values: parts joined by spaces, doubled quotes, escaped quotes
 * and side-by-side quoted parts, of any length up to well past the bound,
 * closed or not, under every label family. No part may survive, a second
 * run changes nothing, and a closed value in a JSON object leaves the
 * object JSON with its other entry kept.
 */
describe("generated quoted values", () => {
  const COUNT = 600;

  test("no part survives, and a second run changes nothing", () => {
    const d = new Draw(0x2026_1212);
    for (let n = 0; n < COUNT; n += 1) {
      const family = d.pick(FAMILIES);
      const quote = d.pick(['"', "'"] as const);
      const v = generatedValue(d, quote);
      const text = `${d.pick(["", "note: ", "run "])}${family.entry(v.text)}${v.closed ? " tail" : ""}\nnext line`;
      const out = redactRawOutput(text, WHOLE);
      for (const w of v.words) {
        if (out.includes(w))
          throw new Error(`survived ${w}: ${JSON.stringify(text)} -> ${JSON.stringify(out)}`);
      }
      expect(out).toContain("next line");
      const again = redactRawOutput(out, WHOLE);
      if (again !== out)
        throw new Error(`not idempotent: ${JSON.stringify(out)} -> ${JSON.stringify(again)}`);
    }
  });

  test("a closed value in a JSON object leaves the object JSON", () => {
    const d = new Draw(0x2026_1213);
    const jsonFamilies = FAMILIES.filter((family) => family.json !== undefined);
    for (let n = 0; n < COUNT; n += 1) {
      const family = d.pick(jsonFamilies);
      const words = Array.from({ length: d.int(1, 4) }, () => word(d));
      const long = d.int(0, 2) === 0 ? "lorem ipsum ".repeat(d.int(300, 500)) : "";
      const body = JSON.stringify(`${long}${words.join(d.pick([" ", "\\", '"', "'", " - "]))}`);
      const out = redactRawOutput(family.json!(body), WHOLE);
      for (const w of words) expect(out).not.toContain(w);
      expect(JSON.parse(out)).toMatchObject({ other: "kept" });
    }
  });
});

/**
 * Each reading is timed at a size and at four times that size in the same
 * process, and the ratio of the best times is bounded (see
 * `tests/helpers/linear-time.ts`): linear work gives about 4, quadratic work
 * about 16, whatever the speed of the machine.
 */
describe("the readings of long values stay linear", () => {
  const SIZE = 64 * 1024;
  const CASES: ReadonlyArray<readonly [string, (n: number) => string, number]> = [
    ["a long closed JSON value", (n) => `{"db_password": "${"a b ".repeat(n / 4)}", "x": 1}`, SIZE],
    ["a long closed env value", (n) => `PASSWORD="${"a b ".repeat(n / 4)}" tail`, SIZE],
    [
      "a long closed value of doubled quotes",
      (n) => `password: '${"a'' ".repeat(n / 4)}' tail`,
      SIZE / 2,
    ],
    [
      "a long closed value of escapes",
      (n) => `"db_password": "${'a\\" '.repeat(n / 5)}" tail`,
      SIZE / 2,
    ],
    // Sized in entries of about 4500 characters each.
    ["many long values", (n) => `{"db_password": "${"a b ".repeat(1100)}", `.repeat(n), 4],
    ["many unclosed long values", (n) => `--password "${"a b ".repeat(1100)}\n`.repeat(n), 2],
    ["a long value across lines", (n) => `password: "${"a b\n".repeat(n / 4)}" tail`, SIZE],
    ["a long unclosed value across lines", (n) => `DB_PASSWORD="${"a b\n".repeat(n / 4)}`, SIZE],
  ];
  for (const [form, build, size] of CASES) {
    test(
      form,
      () => {
        expectLinear(
          build,
          (text) =>
            redactRawOutput(text, { maxInput: Number.POSITIVE_INFINITY, redactTokens: true }),
          size,
        );
      },
      LINEAR_TEST_TIMEOUT_MS,
    );
  }
});
