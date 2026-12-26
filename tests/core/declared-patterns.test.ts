/**
 * Words the owner declares: what a pattern means, that the list can only hide
 * more than the built-in rules, and what a text costs at most.
 */
import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";

import { redactForEgress } from "../../src/core/egress/guard.ts";
import {
  DECLARED_LIMITS,
  DECLARED_PLACEHOLDER,
  REDACTION_PLACEHOLDER,
  SCAN_TRUNCATED_MARKER,
  type DeclaredEntry,
  type DeclaredList,
  declaredExporter,
  declaredPatternProblem,
  declaredSpans,
  hideDeclaredInRow,
  hideDeclaredInText,
  readDeclaredList,
  redactRawOutput,
  redactStructured,
} from "../../src/core/redactor.ts";
import { FAKE_VENDOR_KEY, fakeCredential } from "../helpers/fake-credentials.ts";
import { codePointsMatching, codePointsWhere } from "../helpers/unicode-samples.ts";

const EXPORT_SCAN = { redactTokens: true, redactUrlCredentials: true } as const;

const listOf = (...entries: ReadonlyArray<string | DeclaredEntry>): DeclaredList => {
  const list = readDeclaredList(
    JSON.stringify(
      entries.map((entry) => (typeof entry === "string" ? { pattern: entry } : entry)),
    ),
  );
  expect(list.findings).toEqual([]);
  return list;
};

const exported = (text: string, ...entries: ReadonlyArray<string | DeclaredEntry>): string =>
  declaredExporter(listOf(...entries))(text).value;

describe("what a pattern matches", () => {
  const HIDDEN: ReadonlyArray<readonly [string, string, string]> = [
    ["acme", "Acme pays", "(redacted-1) pays"],
    ["acme", "_acme_ and __ACME__", "_(redacted-1)_ and __(redacted-2)__"],
    ["acme", "www.acme.com", "www.(redacted-1).com"],
    ["acme", "jane@acme.com", "jane@(redacted-1).com"],
    ["acme", "invoice_acme.pdf", "invoice_(redacted-1).pdf"],
    ["acme*", "acme-billing.md", "(redacted-1).md"],
    ["*acme", "old-acme pays", "(redacted-1) pays"],
    ["*acme*", "xacmey pays", "(redacted-1) pays"],
    ["ac*me", "acorn-me pays", "(redacted-1) pays"],
    ["PRJ-####", "see prj-2041.pdf, not PRJ-20411", "see (redacted-1).pdf, not PRJ-20411"],
    ["*.corp.example", "on db01.corp.example now", "on (redacted-1) now"],
    ["*@acme.com", "to jane@acme.com now", "to (redacted-1) now"],
    ["north wind", "North  Wind", "(redacted-1)"],
    ["north wind", "the North\nWind pays", "the (redacted-1) pays"],
    ["north wind", "see north-wind.md", "see (redacted-1).md"],
    ["north wind", "[[north_wind]]", "[[(redacted-1)]]"],
    ["north wind", `North${" ".repeat(40)}Wind pays`, "(redacted-1) pays"],
    ["north wind", "**North** Wind", "**(redacted-1)"],
    ["o'neil & co", "O\u2019Neil & Co pays", "(redacted-1) pays"],
    ["acme", "a\\nacme\\tb", "a\\n(redacted-1)\\tb"],
    ["*acme", '{"a":"x\\nacme"}', '{"a":"x\\n(redacted-1)"}'],
    ["north", "C:\\clients\\north\\x", "C:\\clients\\(redacted-1)\\x"],
    ["*north", "C:\\clients\\north\\x", "C:\\clients\\(redacted-1)\\x"],
    ["*north*", "C:\\clients\\north\\x", "C:\\clients\\(redacted-1)\\x"],
    ["north wind", '{"a":"the North\\nWind"}', '{"a":"the (redacted-1)"}'],
    ["north wind", '{"a":"North\\r\\n\\tWind"}', '{"a":"(redacted-1)"}'],
    // In the name of a file the word behind a `*` stands in the same run.
    ["*acme corp", "acme-corp-vs-acme.md", "(redacted-1)-vs-acme.md"],
    ["ac*me corp", "acme-corp-vs-acme.md", "(redacted-1)-vs-acme.md"],
    ["acme* corp", "acme-corp.md", "(redacted-1).md"],
    ["acme* corp", "acme-x-corp and acme-y corp", "(redacted-1) and (redacted-2)"],
    ["*acme* corp", "my-acme-x-corp-2 b", "(redacted-1)-2 b"],
    ["*acme corp*", "acme-corps-acme corp", "(redacted-1)"],
    [
      "acme",
      "the marker ***SCAN_TRUNCATED*** at acme",
      "the marker ***SCAN_TRUNCATED*** at (redacted-1)",
    ],
    ["acme", "\u001b[31macme\u001b[0m", "\u001b[31m(redacted-1)\u001b[0m"],
    ["soci\u00e9t\u00e9", "la SOCI\u00c9T\u00c9 paie", "la (redacted-1) paie"],
    ["soci\u00e9t\u00e9", "la socie\u0301te\u0301 paie", "la (redacted-1) paie"],
    // Characters a link or a JSON text writes by their bytes or their number.
    ["acme", "[plan](Notes/Big%20Acme.md)", "[plan](Notes/Big%20(redacted-1).md)"],
    ["acme", "crm.example/?q=about%20acme%2Fx", "crm.example/?q=about%20(redacted-1)%2Fx"],
    ["acme", "a\\u00a0acme", "a\\u00a0(redacted-1)"],
    ["north wind", "x/North%20Wind.md", "x/(redacted-1%29.md"],
    ["north wind", "?q=north+wind", "?q=(redacted-1)"],
    ["soci\u00e9t\u00e9", "Soci%C3%A9t%c3%a9.md", "(redacted-1%29.md"],
    ["soci\u00e9t\u00e9", "soci\\u00e9t\\u00E9 paie", "(redacted-1\\u0029 paie"],
    ["*acme", '{"a":"C:\\\\u00e9-acme"}', '{"a":"C:\\\\(redacted-1)"}'],
    ["4711", "at 5%4711 and 100%", "at 5%(redacted-1) and 100%"],
    ["acme", "%C3%20acme %E9 %", "%C3%20(redacted-1) %E9 %"],
  ];
  for (const [pattern, text, want] of HIDDEN) {
    test(`${pattern} in ${JSON.stringify(text)}`, () => {
      expect(exported(text, pattern)).toBe(want);
    });
  }

  const SHOWN: ReadonlyArray<readonly [string, string]> = [
    ["acme", "acmeish"],
    ["acme", "pharmacme"],
    ["acme", "acme\u0301"],
    ["4471*", "144712"],
    ["north wind", "Go north. Wind comes."],
    ["north wind", '{"dir":"north","wind":5}'],
    ["north wind", "north, wind"],
    ["north wind", "NorthWind"],
    ["prj*", "data:image/png;base64,abc/prjAAAA+prj/xyz="],
  ];
  for (const [pattern, text] of SHOWN) {
    test(`${pattern} not in ${JSON.stringify(text)}`, () => {
      expect(exported(text, pattern)).toBe(text);
    });
  }

  test("a pattern in ideographs is found inside a text without spaces", () => {
    const signs = codePointsMatching(/\p{Ideographic}/u, 40, 0x4e00);
    const name = signs.slice(10, 12).join("");
    const text = signs.join("");
    expect(exported(text, name)).toBe(text.replace(name, "(redacted-1)"));
  });

  test("a letter of two code units is matched and cut whole", () => {
    const letters = codePointsMatching(/\p{Lu}/u, 5, 0x10400).join("");
    expect(exported(`x ${letters} y`, letters.toLowerCase())).toBe("x (redacted-1) y");
  });

  test("a text whose lower case is longer keeps the characters around a match", () => {
    const [grows] = codePointsWhere((letter) => letter.toLowerCase().length > letter.length, 1);
    expect(exported(`${grows}${grows} acme ${grows}`, "acme")).toBe(
      `${grows}${grows} (redacted-1) ${grows}`,
    );
  });
});

test("a letter with a form of its own at the end of a word is one letter", () => {
  const [letter] = codePointsWhere(
    (ch) => `a${ch}`.toLowerCase() !== `a${ch.toLowerCase()}`,
    1,
    0x370,
  );
  const word = `ACM${letter}`;
  for (const pattern of [word, word.toLowerCase(), `acm${letter!.toLowerCase()}`]) {
    for (const text of [word, word.toLowerCase(), `${word} e\u0301`]) {
      expect(exported(text, pattern)).toStartWith("(redacted-1)");
    }
  }
});

test("a letter written in its parts is the letter, whatever its parts are", () => {
  const written = codePointsWhere(
    (ch) =>
      /\p{L}/u.test(ch) &&
      ch.normalize("NFD") !== ch &&
      ch.normalize("NFD").normalize("NFC") === ch,
    12_000,
  );
  const pattern = (ch: string) => `ab${ch}cd`;
  const missed = written.filter((ch) => {
    const text = `x ${pattern(ch).normalize("NFD")} y`;
    return exported(text, pattern(ch)) !== "x (redacted-1) y";
  });
  expect(missed).toEqual([]);
});

describe("exceptions", () => {
  test("an exception frees a match that lies inside its own", () => {
    const entry = { pattern: "acme*", except: ["acme-docs"] };
    expect(exported("Acme acme-billing acme-docs acme-docs.md acme-docs-2", entry)).toBe(
      "(redacted-1) (redacted-2) acme-docs acme-docs.md (redacted-3)",
    );
  });

  test("it frees a word inside a longer one and across several words", () => {
    expect(exported("acme acme-docs", { pattern: "acme", except: ["acme-docs"] })).toBe(
      "(redacted-1) acme-docs",
    );
    expect(exported("acme acme press", { pattern: "acme", except: ["acme press"] })).toBe(
      "(redacted-1) acme press",
    );
  });

  test("it holds for its own pattern only", () => {
    const entries = [{ pattern: "acme*", except: ["acme-docs"] }, { pattern: "*docs" }];
    expect(exported("acme-docs", ...entries)).toBe("(redacted-1)");
  });

  test("no exception shows what a built-in rule hides", () => {
    const line = `password: ${FAKE_VENDOR_KEY} for acme`;
    const scanned = redactRawOutput(line, EXPORT_SCAN);
    expect(scanned).toContain(REDACTION_PLACEHOLDER);
    expect(exported(scanned, { pattern: "acme", except: ["*acme*"] })).toBe(scanned);
  });
});

describe("what cannot be declared", () => {
  const REFUSED: ReadonlyArray<readonly [string, string]> = [
    ["", "empty"],
    ["*", "too_few_fixed"],
    ["ab*", "too_few_fixed"],
    ["####", "too_few_fixed"],
    ["a*b*c", "star_place"],
    ["ac**me", "star_place"],
    ["_acme", "word_start"],
    ["-acme", "word_start"],
    ["*_acme", "word_start"],
    ["*-acme*", "word_start"],
    ["north -old", "word_start"],
    ["north *_wind", "word_start"],
    ["north _", "word_start"],
    ["north *_", "word_start"],
    ["north * wind", "word_start"],
    ["* north", "word_start"],
    ["acme/docs", "character"],
    ["acme.", "character"],
    ["(acme)", "character"],
    ["one two three four five", "too_many_words"],
    ["a".repeat(DECLARED_LIMITS.patternLength + 1), "too_long"],
  ];
  for (const [pattern, problem] of REFUSED) {
    test(`${JSON.stringify(pattern.slice(0, 30))} is ${problem}`, () => {
      expect(declaredPatternProblem(pattern)).toBe(problem as never);
    });
  }

  test("a * in a word with an ideograph, which would take nothing or a part", () => {
    const [first, second] = codePointsMatching(/\p{Ideographic}/u, 2, 0x4e00);
    for (const word of [`${first}${second}*`, `*${first}${second}`, `ac${first}me*`]) {
      expect(declaredPatternProblem(word)).toBe("star_place");
    }
    expect(declaredPatternProblem(`${first}${second} acme*`)).toBeNull();
  });

  test("an exception may be shorter", () => {
    expect(declaredPatternProblem("ab", true)).toBeNull();
    expect(declaredPatternProblem("*b", true)).toBeNull();
    expect(declaredPatternProblem("*", true)).toBe("word_start");
  });
});

/** Pieces that texts and patterns are drawn from, so that they meet often. */
const PIECES = ["acme", "north", "wind", "docs", "PRJ", "2041", "a", "x1"] as const;
const GLUE = [
  " ",
  "-",
  "_",
  ".",
  "@",
  "+",
  "/",
  "\n",
  ", ",
  ": ",
  '"',
  "\\n",
  "",
  "'",
  "\t",
] as const;

const plainText = fc
  .array(fc.tuple(fc.constantFrom(...PIECES), fc.constantFrom(...GLUE)), { maxLength: 14 })
  .map((parts) => parts.flat().join(""));

/** What a built-in rule hides, whatever stands beside it. */
const HIDDEN_VALUE = "7Fq2Lk9ZxP4mWm8RtY6uB3nV5cX1sD0gH";
const credentialText = fc
  .tuple(plainText, fc.constantFrom("password: ", "token=", "Bearer ", "x "), plainText)
  .map(([a, label, b]) => `${a} ${label}${HIDDEN_VALUE} ${b}`);

const pattern = fc
  .tuple(
    fc.array(
      fc.tuple(fc.constantFrom(...PIECES, "####"), fc.constantFrom(" ", "-", ".", "@", "_")),
      { minLength: 1, maxLength: 3 },
    ),
    fc.constantFrom("", "lead", "trail", "between", "later"),
    fc.constantFrom(...PIECES),
  )
  .map(([parts, star, tail]) => {
    const between = star === "between" ? `*${tail}` : "";
    const body = parts
      .map(([piece, joint], k) => (k === 0 ? piece + between : joint + piece))
      .join("");
    const after = star === "later" ? ` *${tail}` : star === "trail" ? "*" : "";
    return `${star === "lead" ? "*" : ""}${body}${after}`;
  });

/** `source` as a regular expression, which finds the same and may take for ever. */
function reference(source: string): RegExp {
  const RUN = "[\\p{L}\\p{M}\\p{N}_-]*";
  const beside = "[\\p{L}\\p{M}\\p{N}]";
  const parts = source.toLowerCase().split(/([ .@])/u);
  const body = parts.map((part) => {
    if (part === " ") return "[*_~`]{0,3}(?:\\s+|[-_+])[*_~`]{0,3}";
    if (part === "." || part === "@") return `[${part}]`;
    return part.replaceAll("#", "\\d").replaceAll("*", RUN) + `(?!${beside})`;
  });
  return new RegExp(`(?<!${beside})${body.join("")}`, "u");
}

const usable = (exception: boolean) =>
  pattern.filter((source) => declaredPatternProblem(source, exception) === null);

const declaredList = fc
  .array(fc.record({ pattern: usable(false), except: fc.array(usable(true), { maxLength: 3 }) }), {
    minLength: 1,
    maxLength: 5,
  })
  .map((entries) => readDeclaredList(JSON.stringify(entries)));

/** Whether `shown` is `text` in which spans were replaced by placeholders. */
function onlyHides(text: string, shown: string): boolean {
  const kept = shown.split(/"?\(redacted(?:-\d+)?\)"?/);
  let at = 0;
  for (const [k, piece] of kept.entries()) {
    const found = k === 0 ? (text.startsWith(piece) ? 0 : -1) : text.indexOf(piece, at);
    if (found < 0) return false;
    at = found + piece.length;
  }
  return kept.at(-1) === "" || text.endsWith(kept.at(-1)!);
}

test("a pattern finds what a regular expression of the same meaning finds", async () => {
  const star = fc.constantFrom(
    "*acme",
    "acme*",
    "*acme*",
    "ac*me",
    "*north",
    "north*",
    "*",
    "acme",
    "wind",
    "x1",
  );
  const starred = fc
    .array(fc.tuple(star, fc.constantFrom(" ", " ", ".", "@")), { minLength: 1, maxLength: 4 })
    .map((parts) => parts.flat().slice(0, -1).join(""))
    .filter((source) => declaredPatternProblem(source) === null);
  const glued = fc
    .array(
      fc.tuple(
        fc.constantFrom("acme", "north", "wind", "x1", "ac", "me"),
        fc.constantFrom("-", "-", "_", " ", ".", "@", "", "/"),
      ),
      { maxLength: 12 },
    )
    .map((parts) => parts.flat().join(""));
  await fc.assert(
    fc.property(starred, glued, (source, text) => {
      const { spans } = declaredSpans(text, listOf(source));
      const found = reference(source).exec(text);
      expect(spans[0]?.from ?? -1).toBe(found?.index ?? -1);
    }),
    { numRuns: 4000 },
  );
});

describe("the list can only hide more", () => {
  test("in an export, for every text and every list", async () => {
    await fc.assert(
      fc.property(fc.oneof(plainText, credentialText), declaredList, (text, list) => {
        const scanned = redactRawOutput(text, EXPORT_SCAN);
        const shown = declaredExporter(list)(scanned).value;
        expect(shown).not.toContain(HIDDEN_VALUE);
        expect(onlyHides(scanned, shown)).toBe(true);
        const count = (value: string) => value.split(REDACTION_PLACEHOLDER).length;
        expect(count(shown)).toBe(count(scanned));
      }),
      { numRuns: 600 },
    );
  });

  test("a row that is stored with the list and then exported hides no less", async () => {
    const token = fc
      .tuple(fc.constantFrom("7Fq2Lk9ZxP", "q4Wm8RtY6u"), fc.constantFrom(...PIECES))
      .map(([head, word]) => ({ head, text: `${head}/${word}/q4Wm8RtY6uB3nV5cX1sD0gH` }));
    await fc.assert(
      fc.property(plainText, token, plainText, declaredList, (a, { head, text }, b, list) => {
        const row = `${a} ${text} ${b}`;
        const plain = redactRawOutput(redactRawOutput(row), EXPORT_SCAN);
        const stored = hideDeclaredInText(redactRawOutput(row), list);
        const shown = declaredExporter(list)(redactRawOutput(stored, EXPORT_SCAN)).value;
        if (!plain.includes(head)) expect(shown).not.toContain(head);
        if (!plain.includes("q4Wm8RtY6uB3")) expect(shown).not.toContain("q4Wm8RtY6uB3");
      }),
      { numRuns: 400 },
    );
  });

  test("placeholders and the note of a cut scan survive every list", async () => {
    const list = listOf("redacted*", "scan*", "private*", "*truncated*");
    const text = `${REDACTION_PLACEHOLDER} ${DECLARED_PLACEHOLDER} (redacted-12)${SCAN_TRUNCATED_MARKER}`;
    expect(declaredExporter(list)(text).value).toBe(text);
    await fc.assert(
      fc.property(plainText, declaredList, (value, declared) => {
        const once = hideDeclaredInText(value, declared);
        const twice = hideDeclaredInText(once, declared);
        expect(twice.split(DECLARED_PLACEHOLDER).length).toBeGreaterThanOrEqual(
          once.split(DECLARED_PLACEHOLDER).length > 1 ? 2 : 1,
        );
        expect(onlyHides(once, twice)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  test("without a list a value is the very same", () => {
    const value = { a: ["acme", { b: 1 }] };
    const none = readDeclaredList(undefined);
    expect(declaredExporter(none)(value).value).toBe(value);
    expect(hideDeclaredInRow(value, none)).toBe(value);
  });
});

describe("what could be parsed stays so", () => {
  const word = fc.constantFrom("acme", "acme corp", "44712", "docs", "true", "a\nit is\torth");
  const list = listOf("acme*", "4471*", "true", "nit", "north", "*s orth");

  test("a page head", () => {
    const heads = [
      "tags: [acme corp, b]",
      'client: "[[acme]]"',
      "acme: 3",
      "n: 44712",
      "ids: [44712, 44713]",
      "note: 44712, 44713 paid",
      "client: 'acme'",
      "map: {id: 44712}",
      "- acme\n- acme-2",
    ];
    for (const head of heads) {
      expect(Bun.YAML.parse(head)).toBeDefined();
      const shown = declaredExporter(list)(head).value;
      expect(shown).toContain("(redacted-1)");
      expect(Bun.YAML.parse(shown)).toBeDefined();
    }
  });

  test("a text that is JSON, exported and stored", async () => {
    const value = fc.oneof(word, fc.integer(), fc.constantFrom(44712, -44712.5, true, null));
    await fc.assert(
      fc.property(
        fc.dictionary(word, fc.oneof(value, fc.array(value, { maxLength: 4 }))),
        fc.constantFrom(0, 2, 40),
        (tree, indent) => {
          const text = JSON.stringify(tree, null, " ".repeat(indent)).replaceAll(
            "\n",
            `\n${" ".repeat(indent)}`,
          );
          const shown = declaredExporter(list)(text).value;
          expect(Object.keys(JSON.parse(shown) as object)).toHaveLength(Object.keys(tree).length);
          expect(() => JSON.parse(hideDeclaredInText(text, list)) as unknown).not.toThrow();
        },
      ),
      { numRuns: 300 },
    );
  });
});

test("a pattern with * ends on a text with ideographs, however they are written", () => {
  const [first, second] = codePointsMatching(/\p{Ideographic}/u, 2, 0x4e00);
  const code = `\\u${first!.charCodeAt(0).toString(16)}`;
  for (const pattern of ["*acme", "*acme*", "acme*", "ac*me"]) {
    for (const sign of [first!, code, encodeURIComponent(first!)]) {
      const text = `${sign} acme ${first}${second} ${sign}`;
      expect(exported(text, pattern)).toBe(text.replace("acme", "(redacted-1)"));
    }
  }
});

test("the letter of an escape begins no word in JSON, whole or a line of it, and does in a path", () => {
  for (const [pattern, text] of [
    ["nit", '{"note":"first line\\nit goes on"}'],
    ["nit", '{"a":1}\n{"note":"first line\\nit goes on"}\n'],
    ["nacme corp", '["\\nacme corp"]'],
    ["*t acme", '["\\t acme"]'],
  ] as const) {
    expect(exported(text, pattern)).toBe(text);
  }
  for (const text of [
    '"C:\\\\north"'.replace("\\\\", "\\"),
    '{"url":"file:///C:%5Cclients%5Cnorth"}',
    '["C:\\u005cnorth"]',
  ]) {
    expect(exported(text, "north")).toBe(text.replace("north", "(redacted-1)"));
  }
  expect(exported('["\\nacme"]', "acme")).toBe('["\\n(redacted-1)"]');
  expect(exported('["C:\\\\north\\\\x"]', "north")).toBe('["C:\\\\(redacted-1)\\\\x"]');
  expect(exported("C:\\clients\\north\\x", "north")).toBe("C:\\clients\\(redacted-1)\\x");
});

test("a word is found behind marks and signs that no word of a pattern begins with", () => {
  for (const [pattern, text] of [
    ["acme", "_acme"],
    ["acme", "--acme"],
    ["*acme", "-_acme"],
    ["north wind", "north _wind_"],
    ["north wind", "north__wind"],
    ["north *wind", "north **_big_wind**"],
    ["acme-*", "acme-one_two"],
    ["PRJ-*", "prj-2041"],
    ["acme_* x-*", "acme_1 x-2"],
  ] as const) {
    const shown = exported(text, pattern);
    expect(shown, text).toContain("(redacted-1)");
    expect(shown, text).not.toMatch(/acme|north|wind|prj|x-2/i);
  }
});

test("a mark behind a quote or an escape leaves the JSON around it alone", () => {
  for (const before of ["", "\\n", "x"]) {
    for (const mark of ["\u0301", "\\u0301"]) {
      const text = `{"a":"${before}${mark}acme","b":"e\u0301"}`;
      const shown = exported(text, "*acme");
      expect(shown).not.toContain("acme");
      expect(() => JSON.parse(shown)).not.toThrow();
    }
  }
});

describe("the cost", () => {
  // The dearest repetitions a search found reach 1.08 times the length of the
  // text times the characters of the list; the specification promises twice.
  const BOUND = 2;
  const compared = (text: string, list: DeclaredList): number => declaredSpans(text, list).compared;

  // A pattern can begin at every word of one long run and end at none of
  // them, which is where a search that forgets costs most.
  const LONG_WORDS = ["acme", "north"] as const;
  const longRun = fc
    .array(fc.tuple(fc.constantFrom(...LONG_WORDS), fc.constantFrom("-", "_")), {
      minLength: 1,
      maxLength: 3,
    })
    .map((parts) => parts.flat().join(""));
  const [sign] = codePointsMatching(/\p{Ideographic}/u, 1, 0x4e00);
  const writtenText = fc
    .array(
      fc.constantFrom(
        "acme",
        sign!,
        "%20",
        "%C3%A9",
        "\\u00e9",
        "\\\\",
        "%",
        "1",
        // White space as JSON writes it: a word may begin at the letter of each.
        "\\n",
        "\\t",
        "\\n\\t",
        " ",
        "_",
        "**",
      ),
      { minLength: 1 },
    )
    .map((parts) => parts.join(""));
  const endless = fc
    .tuple(fc.constantFrom(...LONG_WORDS), fc.constantFrom("*", " *"), fc.constantFrom("x1", "a"))
    .map(([head, star, tail]) => `${head}${star}${tail}`);
  // A word behind a `*` may begin at every `-` of the run.
  const goesOn = fc.constantFrom(
    "acme* x1",
    "*acme x1",
    "*acme* x1",
    "ac*me north x1",
    "acme* north* x1",
    "*acme *north x1",
    "a *acme* *north* x1",
    "north *acme acme.x1",
    "n acme",
    "t acme_*",
    "a* *a_* *1",
  );
  const costly = fc.oneof(usable(false), endless, goesOn);

  test("no more characters are compared than the text times the list", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.record({ pattern: costly, except: fc.array(usable(true), { maxLength: 3 }) }), {
          minLength: 1,
          maxLength: 5,
        }),
        fc.oneof(plainText, longRun, writtenText),
        fc.integer({ min: 1, max: 200 }),
        (entries, text, times) => {
          const long = text.repeat(times);
          const size = entries.reduce(
            (sum, entry) => sum + entry.pattern.length + entry.except.join("").length,
            0,
          );
          const list = readDeclaredList(JSON.stringify(entries));
          expect(compared(long, list)).toBeLessThanOrEqual(BOUND * long.length * size);
        },
      ),
      { numRuns: 400 },
    );
  });

  // Repetitions found by a search for the dearest ones.
  const [ideograph] = codePointsMatching(/\p{Ideographic}/u, 1);
  test.each([
    ["a* *a_* *1", "a_a_______-____----------*-*a-----______"],
    ["a* *a-* *1", "_a_a_a______--a-_--_a----_-__*_*\\na"],
    ["*a_* *a_* *a-* *1", "_**___*______-----_____a_-aa-_____"],
    ["1* a*b", "b___-_-a----------~-1_a_"],
    ["a* a*a", `a_a_a_a_____________-${"_".repeat(48)}1_______________${ideograph}`],
    ["*aaa", "aaaaaaaaaaaaaaaab"],
  ])("%s stays within the bound", (source, unit) => {
    for (const times of [1, 40, 2000]) {
      const text = unit.repeat(times);
      expect(compared(text, listOf(source))).toBeLessThanOrEqual(
        BOUND * text.length * source.length,
      );
    }
  });

  test("a letter that grows in another case costs no more than its place", () => {
    const growing = codePointsWhere(
      (ch) =>
        /\p{L}/u.test(ch) &&
        ch.normalize("NFC") === ch &&
        (ch.toLowerCase().length > ch.length || ch.toUpperCase().length > ch.length),
      40,
    );
    for (const letter of growing) {
      const pattern = `*${letter.repeat(12)}x`;
      const text = letter.repeat(3000);
      expect(compared(text, listOf(pattern))).toBeLessThanOrEqual(
        BOUND * text.length * pattern.length,
      );
    }
  });

  test("a pattern that can begin at every sign of a text without spaces costs no more", () => {
    const [sign] = codePointsMatching(/\p{Ideographic}/u, 1, 0x4e00);
    for (const pattern of [`${sign!.repeat(12)}x`, `${sign!.repeat(12)} *x`]) {
      const text = sign!.repeat(3000);
      expect(compared(text, listOf(pattern))).toBeLessThanOrEqual(
        BOUND * text.length * pattern.length,
      );
    }
  });

  test("white space between two words is read once", () => {
    const began = performance.now();
    const text = `north${" ".repeat(1024 * 1024)}`.repeat(4);
    expect(exported(text, "north wind", "north *east")).toBe(text);
    expect(performance.now() - began).toBeLessThan(20_000);
  }, 60_000);

  test("white space that JSON writes begins a word at each letter and is read once", () => {
    for (const pattern of ["t mobile", "*t mobile", "n brown", "r* brown", "*r mobile"]) {
      for (const sign of ["\\t", "\\n", "\\r", "\\t ", "\\\\t"]) {
        const text = `${sign.repeat(100_000)} x mobile brown _mobile`;
        const began = performance.now();
        expect(compared(text, listOf(pattern))).toBeLessThanOrEqual(
          BOUND * text.length * pattern.length,
        );
        expect(performance.now() - began).toBeLessThan(5_000);
      }
    }
    // The way to find out whether a line is JSON is taken once for a line.
    const lines = `${"\\nit ".repeat(200)}\n`.repeat(500);
    const began = performance.now();
    exported(lines, "nit", "nine");
    expect(performance.now() - began).toBeLessThan(5_000);
  }, 60_000);

  test("a word with * behind a fixed one asks each run once, and the white space behind it", () => {
    for (const [pattern, text] of [
      ["north wind* ltd*", `${"north-wind-".repeat(90_000)} x`],
      ["ab cd* ef*", `${"ab-cd-".repeat(160_000)} x`],
      ["ab cd* ef", `${"ab-cd-".repeat(40_000)}${" ".repeat(240_000)}x`],
      ["*ab cd* ef", `${"ab-cd".repeat(40_000)}${" ".repeat(240_000)}x`],
      ["ab cd*.ef gh", `${"ab-cd-".repeat(40_000)}.ef${" ".repeat(240_000)}x`],
    ] as const) {
      const began = performance.now();
      expect(compared(text, listOf(pattern))).toBeLessThanOrEqual(
        BOUND * text.length * pattern.length,
      );
      expect(performance.now() - began).toBeLessThan(10_000);
    }
  }, 60_000);

  test("the longest list against its own beginnings keeps the bound", () => {
    const near = `${"a-".repeat(48)}ab`;
    const entries = [
      { pattern: `${"a-".repeat(48)}bcd` },
      { pattern: `*${"a-".repeat(40)}bcd` },
      { pattern: `abc*${"-a".repeat(40)}` },
      { pattern: `${"a-".repeat(20)}a.${"a-".repeat(20)}bcd` },
      { pattern: "aaa *bcd" },
      { pattern: "a*.*.*.bcd" },
      { pattern: "a*aa a* bcd" },
      { pattern: "*aaa* *a* aaa* bcd" },
    ];
    const list = listOf(...entries);
    const size = entries.reduce((sum, entry) => sum + entry.pattern.length, 0);
    const length = 1024 * 1024;
    for (const unit of ["a-", "a", near, "aaa-", "a.", "a-a.", "abc-a"]) {
      const text = unit.repeat(Math.ceil(length / unit.length));
      const began = performance.now();
      expect(compared(text, list)).toBeLessThanOrEqual(BOUND * text.length * size);
      // The bound is the count; the time only shows that nothing else grows.
      expect(performance.now() - began).toBeLessThan(20_000);
    }
  }, 120_000);
});

test("a letter in its parts takes no sign before it, and no longer to read in a row", () => {
  const joined = codePointsWhere(
    (ch) =>
      /\p{L}/u.test(ch) &&
      ch.normalize("NFD").length === 2 &&
      ch.normalize("NFD").normalize("NFC") === ch &&
      ch.normalize("NFD").charCodeAt(0) >= 0x300,
    8,
    0x370,
  );
  for (const ch of joined) {
    const word = `${ch}ab`.normalize("NFD");
    expect(exported(`\u2014${word} \u201c${word}`, word)).toBe(
      "\u2014(redacted-1) \u201c(redacted-1)",
    );
  }
  const began = performance.now();
  expect(exported(joined[0]!.normalize("NFD").repeat(200_000), "acme")).not.toContain("redacted");
  expect(performance.now() - began).toBeLessThan(10_000);
}, 60_000);

describe("a tree that leaves", () => {
  const list = listOf("acme*", "4471*");

  test("a page and its links keep one name each, and two pages keep two", () => {
    const { value, hidden } = declaredExporter(list)({
      nodes: [
        { path: "Brain/entities/acme.md", links: ["Brain/entities/acme-2.md"] },
        { path: "Brain/entities/acme-2.md", links: ["Brain/entities/acme.md"] },
      ],
      "Brain/entities/acme.md": { text: "see [[acme]]" },
    });
    expect(hidden).toBe(true);
    expect(value).toEqual({
      nodes: [
        { path: "Brain/entities/(redacted-1).md", links: ["Brain/entities/(redacted-2).md"] },
        { path: "Brain/entities/(redacted-2).md", links: ["Brain/entities/(redacted-1).md"] },
      ],
      "Brain/entities/(redacted-1).md": { text: "see [[(redacted-1)]]" },
    } as never);
  });

  test("an encoded link reads as the name its page got, and no two names become one", () => {
    const list = listOf("*\u00e9t\u00e9*", "north wind");
    const pages = ["soci\u00e9t\u00e9.md", "North Wind.md"];
    const links = pages.map((page) => encodeURIComponent(page));
    const { value } = declaredExporter(list)({ pages, links });
    expect(value.pages).toEqual(["(redacted-1).md", "(redacted-2).md"]);
    expect(value.links.map((link) => decodeURIComponent(link))).toEqual(value.pages);

    const names = [
      ...pages,
      ...links,
      "soci%c3%a9t%c3%a9.md",
      "socie\u0301te\u0301.md",
      "soci\\u00e9t\\u00e9.md",
    ];
    const shown = declaredExporter(list)(names).value;
    expect(new Set(shown).size).toBe(names.length);
    expect(shown.join()).not.toMatch(/soci|north/i);
    // What was exported before is neither hidden nor taken again.
    const again = declaredExporter(list)([...shown, "North Wind"]).value;
    expect(again.slice(0, -1)).toEqual(shown);
    expect(shown.join()).not.toContain(again.at(-1)!.slice(0, -1));
  });

  test("a number that stands in the data already is given to no word", () => {
    const pages = ["acme.md", "(redacted-1).md", "acme-2.md", "(redacted-3).md"];
    const hide = declaredExporter(list);
    expect(hide({ pages, "(redacted-4).md": "acme-3" }).value).toEqual({
      pages: ["(redacted-2).md", "(redacted-1).md", "(redacted-5).md", "(redacted-3).md"],
      "(redacted-4).md": "(redacted-6)",
    } as never);
    // What the same command sends out next keeps the names.
    expect(hide(["acme", "(redacted-2)"]).value).toEqual(["(redacted-2)", "(redacted-2)"]);
  });

  test("a plain name of a field stays and is counted, a whole number is hidden", () => {
    const hide = declaredExporter(list);
    const shown = hide({ acme: 1, "acme corp": 2, client: 44712, n: 144712 });
    expect(shown.fieldNames).toBe(1);
    expect(hide([{ acme: 1 }, { acme: 2 }]).fieldNames).toBe(1);
    expect(shown.value).toEqual({
      acme: 1,
      "(redacted-1) corp": 2,
      client: "(redacted-2)",
      n: 144712,
    } as never);
  });

  test("two spellings never become one and one spelling is the same everywhere", async () => {
    const name = fc.constantFrom("acme", "Acme", "acme-2", "ACME-2", "north", "acme_x", "44712");
    await fc.assert(
      fc.property(fc.array(name, { minLength: 1, maxLength: 12 }), (names) => {
        const pages = names.map((one) => `Brain/${one}.md`);
        const { value } = declaredExporter(list)({ pages, links: pages.toReversed() });
        expect(value.links.toReversed()).toEqual(value.pages);
        for (const [i, a] of pages.entries()) {
          for (const [j, b] of pages.entries()) {
            expect(value.pages[i] === value.pages[j]).toBe(a === b);
          }
        }
      }),
      { numRuns: 200 },
    );
  });
});

describe("a row that is stored", () => {
  const list = listOf("acme*", "4471*");

  test("texts hide the word; names, paths, keys and numbers stay", () => {
    const row = {
      text: "acme pays",
      acme: "for acme",
      page: "acme.md",
      path: "Brain/acme.md",
      dedupe_key: "turn:acme:1",
      dedupeKey: "turn:acme:1",
      sources: ["[[acme]]"],
      moved: "/home/x/acme corp.md",
      files: ["Brain/entities/acme corp.md"],
      count: 44712,
      nested: [{ summary: "acme", tool: "acme" }],
    };
    expect(hideDeclaredInRow(row, list)).toEqual({
      ...row,
      text: "(redacted) pays",
      acme: "for (redacted)",
      nested: [{ summary: "(redacted)", tool: "acme" }],
    });
  });

  test("a field of a few known words keeps a word and hides it in a sentence", () => {
    const row = { action: "acme_import", state: "acme", kind: "/x/acme corp.md", model: "acme-1" };
    expect(hideDeclaredInRow(row, list)).toBe(row);
    expect(hideDeclaredInRow({ next_action: "Invoice acme", role: ["our acme"] }, list)).toEqual({
      next_action: "Invoice (redacted)",
      role: ["our (redacted)"],
    });
  });

  test("an id beside a declared word stays, and a token around one is hidden whole", () => {
    const id = "ctn_20260815120000_a1b2c3d4e5f6a7b8";
    expect(hideDeclaredInText(`Acme: see ${id} for acme`, list)).toBe(
      `(redacted): see ${id} for (redacted)`,
    );
    const token = `${id}-acme-${id}`;
    const hidden = hideDeclaredInText(`before ${token} after acme`, list);
    expect(hidden).toStartWith("before ");
    expect(hidden).toEndWith(" after (redacted)");
    expect(hidden).not.toContain("a1b2c3d4");
  });

  test("a sentence that begins like a path is a text", () => {
    expect(hideDeclaredInRow({ text: "/acme is our client" }, list)).toEqual({
      text: "/(redacted) is our client",
    });
    for (const field of ["principle", "query", "queries", "messages", "summaries"]) {
      expect(hideDeclaredInRow({ [field]: "/acme deploys follow runbook.md" }, list)).toEqual({
        [field]: "/(redacted) deploys follow runbook.md",
      });
    }
  });

  test("the value beside a name is hidden only where the name tells of a credential no more", () => {
    const listed = listOf("acme*");
    const row = { name: "DB_PASSWORD", value: "fine", note: "for acme" };
    expect(hideDeclaredInRow(row, listed)).toEqual({ ...row, note: "for (redacted)" });
    const lost = { name: "ACME_TOKEN_OLD", value: "fine" };
    expect(hideDeclaredInRow(lost, listed)).not.toHaveProperty("value", "fine");
    expect(hideDeclaredInRow({ ...lost, value: null }, listed)).toHaveProperty("value", null);
  });
});

describe("a credential in the name of a field", () => {
  test("a refusal names every place below it by its position", () => {
    const name = fakeCredential("ghp_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8");
    const verdict = redactForEgress(
      "brain-graph-export",
      {
        nodes: { [name]: { path: `x/${name}.md` } },
      },
      { declared: "not-applied" },
    );
    expect(verdict.outcome).toBe("refused_secret_identifier");
    expect(JSON.stringify(verdict)).not.toContain(name);
    expect(
      redactStructured({ nodes: { [name]: { path: `x/${name}.md` } } }).secretIdentifiers,
    ).toEqual(["nodes#0", "nodes#0.path"]);
  });
});
