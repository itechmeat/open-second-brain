import { describe, expect, test } from "bun:test";

import {
  endsWithLabel,
  redactRawOutput,
  scanRawOutput,
  wordAbsentFrom,
} from "../../src/core/redactor.ts";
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

/** `text` for a failure message, its filler runs shortened. */
function shown(text: string): string {
  return JSON.stringify(text.replace(/(?:lorem ipsum[ \n]){4,}/g, "<filler>"));
}

/** A generated quoted value, its parts and whether it closes. */
function generatedValue(
  d: Draw,
  quote: '"' | "'",
): { text: string; words: string[]; closed: boolean } {
  const words: string[] = [];
  let body = "";
  // A value that never closes ends with its line: a line break inside it
  // only where a closing quote follows.
  const closed = d.int(0, 4) !== 0;
  const parts = d.int(1, 5);
  for (let i = 0; i < parts; i += 1) {
    const w = word(d);
    words.push(w);
    const joint = d.pick([
      " ",
      " ",
      `${quote}${quote}`,
      quote === '"' ? '\\"' : "''",
      " - ",
      "\n",
      " atoken: ",
      " x_token= ",
    ]);
    body += i === 0 ? w : `${closed || joint !== "\n" ? joint : " "}${w}`;
  }
  if (d.int(0, 3) === 0) {
    const filler = closed && d.int(0, 1) === 0 ? "lorem ipsum\n" : "lorem ipsum ";
    body = `${filler.repeat(d.int(300, 500))}${body}`;
  }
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
        if (out.includes(w)) throw new Error(`survived ${w}: ${shown(text)} -> ${shown(out)}`);
      }
      expect(out).toContain("next line");
      const again = redactRawOutput(out, WHOLE);
      if (again !== out) throw new Error(`not idempotent: ${shown(out)} -> ${shown(again)}`);
    }
    // Generated work of seconds on a loaded runner: a time-out of its own, above the default.
  }, 30_000);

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
    // Each value is a whole member with a label inside it.
    [
      "many members with a label inside",
      (n) => `{${`"db_password": "a\\" token: b", `.repeat(n / 32)}"x": 1}`,
      SIZE,
    ],
    [
      "many quotes after a member's value",
      (n) => `{"db_password": "a token: b"${' "'.repeat(n / 2)}`,
      SIZE,
    ],
    // What proves a member: the white space before its key, the next key, the closing brace.
    [
      "long white space around a member",
      (n) => `{${" ".repeat(n / 2)}"db_password": "a token: b"${" ".repeat(n / 2)}}`,
      SIZE,
    ],
    [
      "many members whose next key is too long",
      (n) => `{${`"db_password": "a token: b", "${"k".repeat(300)}" `.repeat(n / 340)}}`,
      SIZE,
    ],
    [
      "long white space after a member's closing brace",
      (n) => `{"db_password": "a token: b"}${" ".repeat(n)}x`,
      SIZE,
    ],
    [
      "many quotes after long white space",
      (n) => `${`,${" ".repeat(60)}'db_password': 'a`.repeat(n / 80)}`,
      SIZE,
    ],
    // A value with a label inside that closes on a later line, or never.
    [
      "many values across lines with a label inside",
      (n) => `${`'db_password': "a token: b\n${"x\n".repeat(8)}", `.repeat(n / 48)}`,
      SIZE,
    ],
    [
      "many plain-key values across lines with a label inside",
      (n) => `${`env["password"] = "a token: b\n${"x\n".repeat(8)}" `.repeat(n / 50)}`,
      SIZE,
    ],
    [
      "many unclosed values with a label inside",
      (n) => `${`"db_password": 'a token: b\n`.repeat(n / 28)}`,
      SIZE,
    ],
    // Labels on the line where a value across lines closes, whose own values
    // go on past their lines, or close there.
    [
      "many labels over lines on the closing line of a value",
      (n) => `password: "a token: b\nc"${' api_key="d\ne"'.repeat(n / 12)}\nx`,
      SIZE,
    ],
    [
      "many keys over lines on the closing line of a value",
      (n) => `"password": "a token: b\nc"${', "api_key": "d\ne"'.repeat(n / 20)}\nx`,
      SIZE,
    ],
    [
      "many labels whose value starts on a later line",
      (n) => `"password": "a token: b\nc"${" api_key=\nd".repeat(n / 12)}\nx`,
      SIZE,
    ],
    [
      "a long closing line of labels whose values close on it",
      (n) => `password: "a token: b\nc"${" token: \"x\" --token 'y'".repeat(n / 24)}\nx`,
      SIZE,
    ],
    [
      "a long colon value of credential words and quotes that never close",
      (n) => `password: ${"--token 'x token: \"y ".repeat(n / 24)}\nx`,
      SIZE,
    ],
    // A value in escaped quotes, its escapes read as the inner string's.
    [
      "a long escaped JSON value",
      (n) => `{\\"password\\":\\"${'a\\\\\\"b\\\\n '.repeat(n / 12)}\\", \\"x\\": 1}`,
      SIZE,
    ],
    [
      "a long escaped JSON value that never closes",
      (n) => `\\"password\\":\\"${'a\\\\\\"b\\" '.repeat(n / 10)}`,
      SIZE,
    ],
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

/**
 * A label is a word a later rule reads as one: a credential word with no
 * letter or digit glued in front of it. A credential word glued to a word
 * (`atoken:`) is a word of the value, so the value is read whole.
 */
describe("a word that only looks like a label leaves its value read whole", () => {
  for (const family of FAMILIES) {
    for (const quote of ['"', "'"] as const) {
      test(`${family.name}, ${quote === '"' ? "double" : "single"} quotes`, () => {
        const d = new Draw(family.name.length * 11 + quote.charCodeAt(0));
        const [first, last] = [word(d), word(d)];
        const out = redactRawOutput(
          `${family.entry(`${quote}${first} atoken: ${last}${quote}`)} kept7word`,
          WHOLE,
        );
        expect(out).not.toContain(first);
        expect(out).not.toContain(last);
        expect(out).toContain("kept7word");
        expect(redactRawOutput(out, WHOLE)).toBe(out);
      });
    }
  }

  test("the review's row: a prefixed JSON key keeps its value hidden and the row JSON", () => {
    const d = new Draw(187);
    const [first, last] = [word(d), word(d)];
    const out = redactRawOutput(
      `{${fakeCredential('"db_password"', ": ")}"${first} atoken: ${last}", "other": "kept"}`,
      { maxInput: Number.POSITIVE_INFINITY, redactInfra: true },
    );
    expect(out).not.toContain(first);
    expect(out).not.toContain(last);
    expect(JSON.parse(out)).toMatchObject({ other: "kept" });
  });

  test("a label inside a key's value that no later rule reads is hidden with the value", () => {
    const d = new Draw(188);
    const [first, last] = [word(d), word(d)];
    const out = redactRawOutput(
      `{${fakeCredential("'db_password'", ": ")}'${first} token": ${last}', 'other': 'kept'}`,
      WHOLE,
    );
    expect(out).not.toContain(first);
    expect(out).not.toContain(last);
    expect(out).toContain("'other': 'kept'");
    expect(redactRawOutput(out, WHOLE)).toBe(out);
  });
});

/**
 * A value that crosses a line break is read to its real closing quote
 * however long it is, so no line of it is left standing and the scan does
 * not report a whole scan over a value it left half shown.
 */
describe("a long value across lines is hidden on every line", () => {
  for (const family of FAMILIES) {
    for (const quote of ['"', "'"] as const) {
      test(`${family.name}, ${quote === '"' ? "double" : "single"} quotes`, () => {
        const d = new Draw(family.name.length * 13 + quote.charCodeAt(0));
        const [first, middle, last] = [word(d), word(d), word(d)];
        const value = `${quote}${first} ${LONG_RUN}\n${middle}\n${last}${quote}`;
        const scan = scanRawOutput(`${family.entry(value)}\nnext7line`, WHOLE);
        for (const w of [first, middle, last]) expect(scan.text).not.toContain(w);
        expect(scan.text).not.toContain("lorem");
        expect(scan.text).toContain("next7line");
        expect(scan.truncated).toBe(false);
        expect(redactRawOutput(scan.text, WHOLE)).toBe(scan.text);
      });
    }
  }

  test("a value with a label inside it, over lines, hides its last line too", () => {
    const d = new Draw(272);
    const [first, middle, last] = [word(d), word(d), word(d)];
    for (const long of ["", LONG_RUN]) {
      const value = `"${first} ${long}\n${fakeCredential("token", ": ")}${middle}\n${last} end"`;
      const out = redactRawOutput(`${fakeCredential("PASSWORD", "=", value)}\nnext7line`, WHOLE);
      for (const w of [first, middle, last]) expect(out).not.toContain(w);
      expect(out).toContain("next7line");
      expect(redactRawOutput(out, WHOLE)).toBe(out);
    }
  });
});

/**
 * A shell assignment inside a JSON string: the reading of its value stops
 * at the quote that ends the string, so the row around it stays JSON, and a
 * second run changes nothing.
 */
describe("a value inside a JSON string leaves the string's closing quote", () => {
  const SHELL = FAMILIES.filter((family) =>
    [
      "an env assignment",
      "a prefixed env assignment",
      "a suffixed env assignment",
      "a credential flag",
    ].includes(family.name),
  );
  for (const family of SHELL) {
    test(family.name, () => {
      const d = new Draw(family.name.length * 17);
      const [first, last] = [word(d), word(d)];
      for (const value of [
        `'${first} ${last}'`,
        `'${first} ${last}'x`,
        `'${first} ${LONG_RUN}${last}'`,
      ]) {
        const text = `{"note": "${family.entry(value)}", "other": "kept"}`;
        const out = redactRawOutput(text, {
          maxInput: Number.POSITIVE_INFINITY,
          redactInfra: true,
        });
        expect(out).not.toContain(first);
        expect(out).not.toContain(last);
        expect(JSON.parse(out)).toMatchObject({ other: "kept" });
        expect(redactRawOutput(out, WHOLE)).toBe(out);
      }
    });
  }
});

/**
 * A single-quoted shell value ends at its next single quote, a backslash
 * before it included (POSIX single quotes escape nothing). Its placeholder
 * is a closed one, so nothing reads the text after it as more of the value.
 */
describe("a single-quoted value that ends in a backslash is a closed value", () => {
  for (const [name, label] of [
    ["an env assignment", fakeCredential("PASSWORD", "=")],
    ["a suffixed env assignment", fakeCredential("SECRET_KEY", "=")],
    ["a credential flag", fakeCredential("--password", " ")],
    ["a colon label", fakeCredential("password", ": ")],
  ] as const) {
    test(name, () => {
      const text = `${label}'abc def\\'`;
      const out = redactRawOutput(text, WHOLE);
      expect(out).not.toContain("abc");
      expect(out).not.toContain("def");
      expect(endsWithLabel(text)).toBe(false);
      expect(redactRawOutput(out, WHOLE)).toBe(out);
    });
  }

  test("a JSON key reads a backslash in single quotes as an escape, so the value stays unfinished", () => {
    const text = `${fakeCredential("'db_password'", ": ")}'abc def\\'`;
    expect(redactRawOutput(text, WHOLE)).not.toContain("def");
    expect(endsWithLabel(text)).toBe(true);
  });
});

describe("the label check and the absent word stay linear", () => {
  const SIZE = 64 * 1024;
  const CASES: ReadonlyArray<readonly [string, (n: number) => string]> = [
    ["a run of dashes", (n) => `Done ${"-".repeat(n)}`],
    ["a run of dashes after a flag's word", (n) => `Done --${"-".repeat(n)}password`],
    ["a run of identifier parts", (n) => `Done ${"a-".repeat(n / 2)}`],
    ["a run of credential words", (n) => `Done ${"password".repeat(n / 8)}`],
    ["a run of signs", (n) => `Done password${" :".repeat(n / 2)}`],
  ];
  for (const [form, build] of CASES) {
    test(
      form,
      () => {
        expectLinear(build, (text) => endsWithLabel(text, WHOLE), SIZE);
      },
      LINEAR_TEST_TIMEOUT_MS,
    );
  }

  /**
   * `value` as a text that counts the characters read from it. Only the reads
   * listed here are known; any other fails, so none goes uncounted.
   */
  const countedText = (value: string): { text: string; reads: () => number } => {
    let count = 0;
    const found = (sought: string, from: number): number => {
      const at = value.indexOf(sought, from);
      count += (at === -1 ? value.length : at + sought.length) - from;
      return at;
    };
    const known: Readonly<Record<string | symbol, unknown>> = {
      length: value.length,
      indexOf: (sought: string, from = 0) => found(sought, from),
      includes: (sought: string, from = 0) => found(sought, from) !== -1,
      charCodeAt: (at: number) => {
        count += 1;
        return value.charCodeAt(at);
      },
      slice: (from: number, to: number) => {
        const part = value.slice(from, to);
        count += part.length;
        return part;
      },
    };
    const text = new Proxy(known, {
      get(target, name) {
        if (!Object.hasOwn(target, name)) throw new Error(`a read not counted: ${String(name)}`);
        return target[name];
      },
    }) as unknown as string;
    return { text, reads: () => count };
  };

  /** The stem, then `count` numbered copies of it. */
  const heldCopies = (count: number): string =>
    Array.from({ length: count }, (_, k) => (k === 0 ? "q7held" : `q7held${k - 1}`)).join(" ");

  test(
    "a text that holds the stem and many numbered copies of it",
    () => {
      const text = heldCopies(24_000);
      expect(text.includes(wordAbsentFrom(text, "q7held"))).toBe(false);
      // The characters read are counted, not timed: load cannot change them.
      const reads = (copies: number): number => {
        const counted = countedText(heldCopies(copies));
        wordAbsentFrom(counted.text, "q7held");
        return counted.reads();
      };
      expect(reads(24_000) / reads(1_500)).toBeLessThan(32);
      // Work on what was read is no read of the text. It is timed over a
      // factor of 16, where load and the caches leave linear work (up to about
      // 45) and quadratic work (from about 250) far on either side of the bound.
      expectLinear(heldCopies, (copies) => wordAbsentFrom(copies, "q7held"), 1_500, {
        factor: 16,
        maxSize: 1_500,
        maxRatio: 110,
      });
    },
    LINEAR_TEST_TIMEOUT_MS,
  );

  test("the absent word is the first of stem, stem0, stem1, … the text does not hold", () => {
    const d = new Draw(0x2026_1216);
    for (let n = 0; n < 400; n += 1) {
      const parts: string[] = [];
      for (let k = d.int(0, 12); k > 0; k -= 1) {
        parts.push(
          d.pick([
            "q7",
            "q7held",
            `q7held${d.int(0, 30)}`,
            `q7held${d.int(0, 9)}${d.int(0, 9)}`,
            "held",
            "x",
          ]),
        );
      }
      const text = parts.join(d.pick(["", " ", "-"]));
      let expected = "q7held";
      for (let k = 0; text.includes(expected); k += 1) expected = `q7held${k}`;
      expect(wordAbsentFrom(text, "q7held")).toBe(expected);
    }
  });
});

/**
 * The first hostile review of this round: inputs that left part of a value
 * standing, or changed on a second run. Each is checked once with the
 * default options and once with every option on.
 */
describe("values the review found standing", () => {
  const P = fakeCredential("pass", "word");
  const T = fakeCredential("to", "ken");
  const B = fakeCredential("Bea", "rer");
  const ALL = {
    maxInput: Number.POSITIVE_INFINITY,
    redactTokens: true,
    redactInfra: true,
  } as const;
  const CASES: ReadonlyArray<readonly [string, string, readonly string[]]> = [
    ["a label read as a Bearer token", `Use the ${B} ${T}: abc7rest to call it`, ["abc7rest"]],
    ["a Bearer token with a tilde", `${B} abc~def7rest`, ["def7rest"]],
    ["a Bearer token with a percent escape", `${B} abc%2Fdef7rest`, ["def7rest"]],
    ["an unquoted value after a quoted key", `"${P}": hunter7rest`, ["hunter7rest"]],
    ["an unquoted value after a single-quoted key", `'${P}': hunter7rest`, ["hunter7rest"]],
    ["a quoted key and an equals sign", `"${P}" = "hunter 7rest"`, ["hunter", "7rest"]],
    ["a word that opens like a literal", `"${P}": null7rest`, ["7rest"]],
    ["a word that opens like a number", `"${P}": 12345rest`, ["rest"]],
    ["a prefixed key and a word like a literal", `"db_${P}": true7rest`, ["7rest"]],
    ["an escaped JSON entry", `{\\"${P}\\":\\"abc 7rest\\"}`, ["abc", "7rest"]],
    [
      "an empty assignment before a labelled line",
      `DB_PASSWORD=\nAPI_TOKEN = abc7rest`,
      ["abc7rest"],
    ],
    ["an empty assignment before a colon label", `${P}=\n${T}: zqa7rest`, ["zqa7rest"]],
    ["a flag before a suffixed assignment", `--${P} secret_key= zqa7rest`, ["zqa7rest"]],
  ];
  for (const [name, text, words] of CASES) {
    test(name, () => {
      for (const opts of [WHOLE, ALL]) {
        const out = redactRawOutput(text, opts);
        for (const w of words) expect(out).not.toContain(w);
        expect(redactRawOutput(out, opts)).toBe(out);
      }
    });
  }

  test("an escaped JSON entry stays inside its string", () => {
    const out = redactRawOutput(
      JSON.stringify({ body: JSON.stringify({ [P]: "abc 7rest", k: "v" }) }),
      WHOLE,
    );
    expect(out).not.toContain("7rest");
    expect(JSON.parse(JSON.parse(out).body)).toMatchObject({ k: "v" });
  });

  test("an unfinished value a first run wrote is read the same by a second", () => {
    for (const text of [
      `${T}: "a\nb""\nc\\"d`,
      `${P}="abc\n${T}: `,
      `${P}="abc\n${T}: xyz`,
      `${P}: "a\n""\n7rest\\"`,
    ]) {
      const out = redactRawOutput(text, WHOLE);
      expect(redactRawOutput(out, WHOLE)).toBe(out);
    }
  });

  test(
    "the absent word stays linear for a stem of digits",
    () => {
      expect("1".repeat(64_000).includes(wordAbsentFrom("1".repeat(64_000), "1"))).toBe(false);
      expectLinear(
        (n) => "1".repeat(n),
        (digits) => wordAbsentFrom(digits, "1"),
        16_000,
      );
    },
    LINEAR_TEST_TIMEOUT_MS,
  );
});

/** The second hostile review of this round. */
describe("values the second review found standing", () => {
  const P = fakeCredential("pass", "word");
  const T = fakeCredential("to", "ken");
  const ALL = {
    maxInput: Number.POSITIVE_INFINITY,
    redactTokens: true,
    redactInfra: true,
  } as const;
  const LONG_WORD = "N6pYH0jSBudM5oXG".repeat(1600);

  test("a one-word value however long", () => {
    for (const label of [
      fakeCredential("PASS", "WORD="),
      `--${P} `,
      fakeCredential("SECRET", "_KEY="),
    ]) {
      for (const opts of [WHOLE, ALL]) {
        const out = redactRawOutput(`export ${label}${LONG_WORD} after`, opts);
        expect(out).not.toContain(LONG_WORD.slice(0, 32));
        expect(out).toContain("after");
      }
    }
  });

  const CASES: ReadonlyArray<readonly [string, string, readonly string[]]> = [
    [
      "a colon label glued inside a word value",
      `${P.toUpperCase()}=abc,${T.toUpperCase()}: hunter two7x`,
      ["hunter", "two7x"],
    ],
    ["a flag after a backtick", `run \`--${P} hunter7x\` first`, ["hunter7x"]],
    ["a flag after a colon", `flags:--${P} hunter7x`, ["hunter7x"]],
    ["a flag after a comma", `a,--${P} hunter7x`, ["hunter7x"]],
    ["a subscript key", `config['${P}'] = 'hunter two7x'`, ["hunter", "two7x"]],
    ["a subscript prefixed key", `os.environ["DB_${P.toUpperCase()}"] = "hunter7x"`, ["hunter7x"]],
    ["a hash rocket after a quoted key", `'${P}' => 'hunter two7x'`, ["hunter", "two7x"]],
    ["a hash rocket after a bare key", `${P} => hunter7x`, ["hunter7x"]],
    ["a key in backticks", `UPDATE users SET \`${P}\` = 'two words7x'`, ["two", "words7x"]],
    [
      "an escaped quote in an escaped JSON value",
      JSON.stringify({ body: JSON.stringify({ [P]: 'abc" def7x' }) }),
      ["abc", "def7x"],
    ],
  ];
  for (const [name, text, words] of CASES) {
    test(name, () => {
      for (const opts of [WHOLE, ALL]) {
        const out = redactRawOutput(text, opts);
        for (const w of words) expect(out).not.toContain(w);
        expect(redactRawOutput(out, opts)).toBe(out);
      }
    });
  }

  test("a quoted key whose quoted value holds another label: hidden whole, and a second run changes nothing", () => {
    for (const text of [
      `{"${P}": '${T}: abc'}`,
      `{"${P}": 'hunter two7x ${T}: y'}`,
      `{"db_${P}": "hunter two7x ${T}: 'abc", "user": "bob"}`,
      `"${P}":''"`,
      `'${T}':""'`,
    ]) {
      for (const opts of [WHOLE, ALL]) {
        const out = redactRawOutput(text, opts);
        expect(out).not.toContain("hunter");
        expect(out).not.toContain("two7x");
        expect(redactRawOutput(out, opts)).toBe(out);
      }
    }
  });
});

/** The third hostile review of this round. */
describe("values the third review found standing", () => {
  const P = fakeCredential("pass", "word");
  const T = fakeCredential("to", "ken");
  const ALL = {
    maxInput: Number.POSITIVE_INFINITY,
    redactTokens: true,
    redactInfra: true,
  } as const;
  const CASES: ReadonlyArray<readonly [string, string, readonly string[]]> = [
    ["a flag glued inside a word value", `${T}=abc;--${P} zq7s1`, ["zq7s1"]],
    ["a Bearer scheme glued inside a word value", `api_key=abc;Bearer zq7s1`, ["zq7s1"]],
    ["a flag glued after a flag's value", `--${T} a|--${P} zq7s1`, ["zq7s1"]],
    [
      "an escaped quote, then a label, in a colon value",
      `${P}: "lorem ipsum \\" ${T}: zq7s1" zq7s2 zq7s3`,
      ["zq7s1", "zq7s2", "zq7s3"],
    ],
    [
      "an escaped quote, then a label, in a long env value",
      `${P}="${"lorem ipsum ".repeat(450)}\\" ${T}: zq7s1" zq7s2 zq7s3`,
      ["zq7s1", "zq7s2", "zq7s3"],
    ],
    [
      "an escaped quote, then a label, in a short env value",
      `${P}="lorem ipsum \\" ${T}: zq7s1" zq7s2 zq7s3`,
      ["zq7s1", "zq7s2", "zq7s3"],
    ],
  ];
  for (const [name, text, words] of CASES) {
    test(name, () => {
      for (const opts of [WHOLE, ALL]) {
        const out = redactRawOutput(text, opts);
        for (const w of words) expect(out).not.toContain(w);
        expect(redactRawOutput(out, opts)).toBe(out);
      }
    });
  }

  test("an escaped JSON entry with a bare value reads the same on a second run", () => {
    const out = redactRawOutput(`\\"${P}\\":abc def`, WHOLE);
    expect(out).not.toContain("abc");
    expect(redactRawOutput(out, WHOLE)).toBe(out);
  });

  test("a label that ends with a hash rocket ends its text", () => {
    expect(endsWithLabel(`config api_key =>`, WHOLE)).toBe(true);
  });
});

describe("a JSON value is hidden to its real closing quote, its siblings kept", () => {
  const DB = fakeCredential("db_pass", "word");
  const P = fakeCredential("pass", "word");
  const T = fakeCredential("to", "ken");

  test("a value with an escaped quote and a label inside keeps the next entry, however long", () => {
    for (const filler of ["", "lorem ipsum ".repeat(450)]) {
      for (const layout of [", ", ",\n  "]) {
        const value = `ab\\"cd ${filler}${T}: zq7s1 zq7s2`;
        const text = `{"${DB}": "${value}"${layout}"keep": "sibling"}`;
        const out = redactRawOutput(text, WHOLE);
        for (const w of ["zq7s1", "zq7s2", "cd "]) expect(out).not.toContain(w);
        const row = JSON.parse(out) as Record<string, unknown>;
        expect(row["keep"]).toBe("sibling");
        expect(redactRawOutput(out, WHOLE)).toBe(out);
      }
    }
  });

  test("a JSON entry in a JSON string ends at the quote its own escapes leave unescaped", () => {
    for (const value of ['ab",cd7rest', 'ab"}cd7rest', "ab\\", 'ab\\",cd7rest', 'ab"cd7rest']) {
      const inner = JSON.stringify({ [P]: value, keep: "sib" });
      const text = JSON.stringify({ payload: inner, after: "kept" });
      const out = redactRawOutput(text, WHOLE);
      expect(out).not.toContain("cd7rest");
      const outer = JSON.parse(out) as Record<string, string>;
      expect(outer["after"]).toBe("kept");
      expect(JSON.parse(outer["payload"]!)).toEqual({ [P]: "***REDACTED***", keep: "sib" });
      expect(redactRawOutput(out, WHOLE)).toBe(out);
    }
  });

  test("an escaped JSON value whose close cannot be found is hidden to the end of its line", () => {
    const out = redactRawOutput(`\\"${P}\\":\\"ab\\\\\\",cd7rest\\"x zq7s1\nnext line`, WHOLE);
    for (const w of ["cd7rest", "zq7s1"]) expect(out).not.toContain(w);
    expect(out).toContain("\nnext line");
  });
});

/**
 * A value hidden to its closing quote only when it is a member of an object
 * or a literal: its key follows `{` or a comma, a colon or `=>` follows the
 * key, and the next member's key or the object's closing brace follows the
 * value. In every other place (an assignment, a subscript, a flag, prose) a
 * label inside the value may name what follows the closing quote, so the
 * value stays hidden to the end of its line, as the readings before hid it.
 */
describe("a value with a label inside is read as a member only where it is one", () => {
  const DB = fakeCredential("db_pass", "word");
  const APP = fakeCredential("app.", "to", "ken");
  const T = fakeCredential("to", "ken");
  const P = fakeCredential("pass", "word");

  test("after a subscript or an assignment, the text after the closing quote is hidden", () => {
    const texts = [
      `config['${DB}'] = "a ${T}: zq7first", "zq7second"`,
      `config["${DB}"] = 'a ${T}: zq7first', 'zq7second'`,
      `'${DB}' = "a ${T}: zq7first", "zq7second"`,
      `config["${P}"] = "a ${T}: zq7first", "zq7second"`,
      `env["${P}"] = "a ${T}: zq7first\nzq7third", "zq7second"`,
      `"${P}" = "a ${T}: zq7first\nzq7third" zq7second`,
    ];
    for (const text of texts) {
      const out = redactRawOutput(text, WHOLE);
      for (const w of ["zq7first", "zq7second", "zq7third"]) expect(out).not.toContain(w);
      expect(redactRawOutput(out, WHOLE)).toBe(out);
    }
  });

  /**
   * A key, its sign and the text before them. `member` marks a key that
   * starts a member of an object: after `{` or a comma, a colon or `=>`
   * after it.
   */
  const PLACES: ReadonlyArray<{ readonly member: boolean; readonly at: (key: string) => string }> =
    [
      { member: false, at: (k) => `config['${k}'] = ` },
      { member: false, at: (k) => `env["${k}"] = ` },
      { member: false, at: (k) => `h['${k}'] => ` },
      { member: false, at: (k) => `["${k}"]: ` },
      { member: false, at: (k) => `'${k}' = ` },
      { member: false, at: (k) => `x = "${k}" = ` },
      { member: false, at: (k) => `{"${k}" = ` },
      { member: false, at: (k) => `run --set '${k}': ` },
      { member: false, at: (k) => `run -e "${k}": ` },
      { member: false, at: (k) => `the "${k}": ` },
      { member: false, at: (k) => `see '${k}' => ` },
      { member: false, at: (k) => `note: "${k}": ` },
      { member: true, at: (k) => `{"${k}": ` },
      { member: true, at: (k) => `{"a": 1,\n  '${k}' => ` },
      { member: true, at: (k) => `[1, '${k}': ` },
    ];
  /**
   * What follows the value's closing quote on its line, each `W` a word.
   * `next` marks the next member of an object: a quoted key and its sign.
   */
  const AFTER: ReadonlyArray<{ readonly next: boolean; readonly text: string }> = [
    { next: true, text: `, "W": "W"` },
    { next: true, text: `,\n  'W' => 'W'` },
    { next: false, text: `, "W"` },
    { next: false, text: `, 'W'` },
    { next: false, text: `,"W" W` },
    { next: false, text: `, "W" = "W"` },
    { next: false, text: `} W` },
    { next: false, text: `}, W` },
    { next: false, text: `}, "W"` },
    { next: false, text: `}} W` },
    { next: false, text: `] W` },
    { next: false, text: ` W` },
  ];
  /** A label whose value runs to the end of its line, and labels whose value is one word. */
  const LINE_LABELS: readonly string[] = [`${T}: `, `${fakeCredential("api", "_key")}: `];
  const WORD_LABELS: readonly string[] = [`${P}=`, `${P} = `, `--${P} `];
  const API = fakeCredential("api", "_key");
  /**
   * A second labelled value on the line where the first value closes, each
   * `W` a word of it: quoted and over lines, unquoted, after a flag, a JSON
   * member, and a sign or a value on the next line.
   */
  const SECOND: readonly string[] = [
    ` ${API}="W\nW"`,
    ` ${API}='W\nW\nW'`,
    ` "${API}": "W\nW"`,
    `, '${DB}': 'W\nW'`,
    ` --${T} 'W\nW'`,
    ` --${T} "W\nW"`,
    ` ${T}: "W\nW"`,
    ` ${API}=W`,
    ` ${T}: W W`,
    ` --${T} W`,
    `, "${API}": "W"`,
    `, "${API}": W}`,
    ` ${API}=\nW`,
    ` ${API}\n= W`,
    `, "${API}":\n  "W\nW"`,
    ` ${fakeCredential("Bear", "er")}\n  W`,
    ` ${API}="W\nW" ${T}='W\nW'`,
  ];

  test("in a generated mix of places, the words a label inside the value names are hidden", () => {
    const d = new Draw(420);
    const draw = () => `zq7${d.chars("abcdefghjkmnpqrstuvwxyz", 5, 7)}`;
    // After the value, on the line where it closes: a second label and its
    // value, which stays hidden on every line it stands on, as the rule of
    // its own label hides it. The words in front of the inner label are hidden
    // with the value, and the line after the second value stays.
    for (const place of PLACES) {
      for (const second of SECOND) {
        for (const quote of ['"', "'"]) {
          for (const label of [...LINE_LABELS, ...WORD_LABELS]) {
            const lead = draw();
            const inner = draw();
            const lines = d.int(0, 3) === 0 ? [] : [draw()];
            const words: string[] = [];
            const tail = second.replace(/W/gu, () => {
              const w = draw();
              words.push(w);
              return w;
            });
            const body = `${lead} ${label}${inner}${lines.map((w) => `\n${w}`).join("")}`;
            const text = `${place.at(d.pick([DB, APP, P]))}${quote}${body}${quote}${tail}\nkeep7 line`;
            const out = redactRawOutput(text, WHOLE);
            for (const w of [lead, inner, ...lines, ...words]) {
              expect(out.includes(w) ? text : "").toBe("");
            }
            expect(out.endsWith("\nkeep7 line") ? "" : text).toBe("");
            expect(redactRawOutput(out, WHOLE)).toBe(out);
          }
        }
      }
    }
    for (const place of PLACES) {
      for (const after of AFTER) {
        for (const quote of ['"', "'"]) {
          for (const label of [...LINE_LABELS, ...WORD_LABELS]) {
            const inner = `zq7${d.chars("abcdefghjkmnpqrstuvwxyz", 5, 7)}`;
            // A value may cross lines: its later lines are hidden as well.
            const lines =
              d.int(0, 2) === 0 ? [`zq7${d.chars("abcdefghjkmnpqrstuvwxyz", 5, 7)}`] : [];
            const rest: string[] = [];
            const tail = after.text.replace(/W/gu, () => {
              const w = `zq7${d.chars("abcdefghjkmnpqrstuvwxyz", 5, 7)}`;
              rest.push(w);
              return w;
            });
            const key = d.pick([DB, APP, P]);
            const body = `${d.pick(["a", "x y", ""])} ${label}${inner}${lines.map((w) => `\n${w}`).join("")}`;
            const text = `${place.at(key)}${quote}${body}${quote}${tail}`;
            const out = redactRawOutput(text, WHOLE);
            for (const w of [inner, ...lines]) expect(out.includes(w) ? text : "").toBe("");
            expect(redactRawOutput(out, WHOLE)).toBe(out);
            const line = rest.filter((w) => !tail.slice(0, tail.indexOf(w)).includes("\n"));
            if (place.member && after.next && lines.length === 0) {
              // The next member of an object stays. A value across lines is
              // no JSON string, and is hidden to the end of its closing line.
              for (const w of rest) expect(out.includes(w) ? "" : text).toBe("");
            } else if (LINE_LABELS.includes(label)) {
              // A label's value runs on past the closing quote to the end of its line.
              for (const w of line) expect(out.includes(w) ? text : "").toBe("");
            }
          }
        }
      }
    }
  });

  test("a hash rocket is one sign: the words before a label inside the value stay hidden", () => {
    for (const key of [`"${P}"`, `env["${P}"]`, `'${DB}'`, `h['${APP}']`]) {
      for (const label of [`${T}: `, `--${P} `, `${P}=`]) {
        for (const quote of ['"', "'"]) {
          const text = `${key} => ${quote}zq7lead ${label}zq7inner${quote} after\nkeep7`;
          const out = redactRawOutput(text, WHOLE);
          for (const w of ["zq7lead", "zq7inner"]) expect(out.includes(w) ? text : "").toBe("");
          expect(out.includes(" =>") && out.endsWith("\nkeep7") ? "" : text).toBe("");
          expect(redactRawOutput(out, WHOLE)).toBe(out);
        }
      }
      // A value with no label inside, in either quotes, is the key's value too.
      for (const value of [`'zq7plain'`, `'zq7a b'`, `"zq7a b"`]) {
        const text = `${key} => ${value}, 'x' => 1\nkeep7`;
        const out = redactRawOutput(text, WHOLE);
        expect(out.includes("zq7") ? text : "").toBe("");
        expect(out.includes(" =>") && out.endsWith(", 'x' => 1\nkeep7") ? "" : text).toBe("");
        expect(redactRawOutput(out, WHOLE)).toBe(out);
      }
    }
  });

  test("a member keeps the members after it, on one line and pretty-printed", () => {
    for (const label of [...LINE_LABELS, ...WORD_LABELS]) {
      for (const key of [DB, APP]) {
        for (const lead of ["", '{"n": 1, ']) {
          const value = `a ${label}zq7inner`;
          for (const text of [
            `${lead || "{"}"${key}": "${value}", "note": "kept7"}`,
            `${lead || "{"}"${key}": "${value}"}`,
            `{\n  "${key}": "${value}",\n  "note": "kept7"\n}`,
            `{\n  "${key}": "${value}"\n}`,
          ]) {
            const out = redactRawOutput(text, WHOLE);
            expect(out).not.toContain("zq7inner");
            const row = JSON.parse(out) as Record<string, unknown>;
            expect(row[key]).toBe("***REDACTED***");
            if (text.includes("note")) expect(row["note"]).toBe("kept7");
          }
          const literal = `{'${key}': '${value}', 'note': 'kept7'}`;
          const out = redactRawOutput(literal, WHOLE);
          expect(out).not.toContain("zq7inner");
          expect(out).toContain("'note': 'kept7'");
        }
      }
    }
  });
});

/**
 * A value with a label inside that closes on a later line is hidden to the
 * end of the line it closes on. A second label on that line may own a value
 * that goes on past it: a quoted value that closes on a later line still, or
 * a sign or a value that stands on the next line. That value is hidden on
 * every line it stands on, as the rule of its own label hides it, and the
 * line after it stays.
 */
describe("a label on the closing line of a value across lines keeps its own value hidden", () => {
  const P = fakeCredential("pass", "word");
  const T = fakeCredential("to", "ken");
  const DB = fakeCredential("db_pass", "word");
  const APP = fakeCredential("app.", "to", "ken");
  const API = fakeCredential("api", "_key");
  const BEARER = fakeCredential("Bear", "er");

  test("a second value over lines, a sign or a value on the next line", () => {
    const heads = [
      `"${P}": "a ${T}: zq7first\nzq7second"`,
      `{"${P}": "a ${T}: zq7first\nzq7second"`,
      `config["${P}"] = "a ${T}: zq7first\nzq7second"`,
      `'${DB}': "a ${T}: zq7first\nzq7second"`,
      `config['${APP}'] = 'a ${T}: zq7first\nzq7second'`,
    ];
    const tails = [
      ` ${API}="zq7start\nzq7third"`,
      ` ${API}='zq7start\nzq7third'`,
      ` "${API}": "zq7start\nzq7third"`,
      ` --${T} 'zq7start\nzq7third'`,
      ` ${T}: "zq7start\nzq7third"`,
      ` ${API}=\nzq7third`,
      `, "${API}":\n  "zq7third"`,
      ` ${BEARER}\n  zq7third`,
      ` ${API}\n= zq7third`,
    ];
    for (const head of heads) {
      for (const tail of tails) {
        const text = `${head}${tail}\nkeep7 line`;
        const out = redactRawOutput(text, WHOLE);
        for (const w of text.match(/zq7[a-z]+/gu) ?? []) {
          expect(out.includes(w) ? text : "").toBe("");
        }
        expect(out.endsWith("\nkeep7 line") ? "" : text).toBe("");
        expect(redactRawOutput(out, WHOLE)).toBe(out);
      }
    }
  });
});
