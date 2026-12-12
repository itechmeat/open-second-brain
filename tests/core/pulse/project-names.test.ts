/**
 * The rule of a project's display name (change pulse-project-names,
 * design D1 and D3; spec `pulse-board` "A project has a display name the
 * owner sets", "A display name is one visible line of bounded length"):
 * an entry of `pulse.project_names` split at its first ASCII space, the
 * rule of a name, and the rule of a whole list, one table per rule.
 */
import { describe, expect, test } from "bun:test";

import { PULSE_LINE_BREAK_RE } from "../../../src/core/pulse/constants.ts";
import {
  pulseNameEntryProblem,
  pulseNameProblem,
  pulseNamesValueProblem,
  splitPulseNameEntry,
} from "../../../src/core/pulse/project-names.ts";
import {
  capitalised,
  caselessLetters,
  letterWithLastingMark,
  wordsOutsideLatin,
} from "../../helpers/unicode-samples.ts";

/**
 * Words of cased letters outside the Latin script, and a word that holds a
 * combining mark NFC keeps, built from Unicode properties.
 */
const [work, main] = wordsOutsideLatin(2, 4, "lower");
const MAIN_WORK = `${capitalised(main!)} ${work}`;
const MARKED = `${letterWithLastingMark().text}${caselessLetters(2).join("")}`;

/** Every character of the board's one rule of a line break, found by the rule itself. */
const LINE_BREAKS = Array.from({ length: 0x2030 }, (_, cp) => String.fromCodePoint(cp)).filter(
  (c) => PULSE_LINE_BREAK_RE.test(c),
);

describe("an entry is split at its first ASCII space", () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ["my-app My App", "my-app", "My App"],
    ["my-app My App 2", "my-app", "My App 2"],
    [`${work}-1 ${MAIN_WORK} 2`, `${work}-1`, `${MAIN_WORK} 2`],
    [`${MARKED}-1 Main site`, `${MARKED}-1`, "Main site"],
  ];
  for (const [entry, key, name] of cases) {
    test(`${entry} is the key ${key} and the name ${name}`, () => {
      expect(splitPulseNameEntry(entry)).toEqual({ key, name });
      expect(pulseNameEntryProblem(entry, true)).toBeNull();
    });
  }

  const refused: ReadonlyArray<readonly [string, string]> = [
    ["My-App Shop", "a key in upper case"],
    ["my_app Shop", "a key with an underscore"],
    [`${"a".repeat(65)} Shop`, "a key over 64 code units"],
    ["my-app", "a key alone"],
    ["my-app ", "an empty name"],
  ];
  for (const [entry, why] of refused) {
    test(`${why} is refused as a set`, () => {
      expect(pulseNameEntryProblem(entry, true)).not.toBeNull();
    });
  }

  test("a removal is the key alone", () => {
    expect(pulseNameEntryProblem("my-app", false)).toBeNull();
    expect(pulseNameEntryProblem("My-App", false)).not.toBeNull();
    expect(pulseNameEntryProblem("my-app My App", false)).not.toBeNull();
  });
});

describe("the rule of a whole list", () => {
  const entries = (n: number): string[] =>
    Array.from({ length: n }, (_, i) => `project-${i} Project ${i}`);

  test("1 and 64 entries pass", () => {
    expect(pulseNamesValueProblem(entries(1))).toBeNull();
    expect(pulseNamesValueProblem(entries(64))).toBeNull();
  });

  const refused: ReadonlyArray<readonly [unknown, string]> = [
    ["my-app My App", "a string"],
    [[], "an empty list"],
    [entries(65), "65 entries"],
    [["my-app My App", "my-app Shop"], "one key twice"],
    [["My-App Shop"], "an entry with a key in upper case"],
    [["my_app Shop"], "an entry with an underscore in its key"],
    [["my-app"], "an entry of a key alone"],
  ];
  for (const [value, why] of refused) {
    test(`${why} is refused`, () => {
      expect(pulseNamesValueProblem(value)).not.toBeNull();
    });
  }
});

describe("the rule of a name", () => {
  const passes: ReadonlyArray<readonly [string, string]> = [
    ["x", "one code point"],
    ["😀".repeat(64), "64 code points of two UTF-16 units each"],
    ["n".repeat(64), "64 code points"],
    [`e${"́".repeat(16)}`, "16 combining marks"],
    ["q", "the letters of Outside projects"],
    ["outside", "the word that names Outside projects"],
    ["ma", "another project's letters"],
    ["my-app", "another project's key"],
    ["My App", "another project's name"],
    [MAIN_WORK, "a name in letters outside the Latin script"],
  ];
  for (const [name, why] of passes) {
    test(`${why} passes`, () => {
      expect(pulseNameProblem(name)).toBeNull();
    });
  }

  const refused: ReadonlyArray<readonly [string, string, RegExp]> = [
    ["n".repeat(65), "65 code points", /at most 64 code points/],
    [`e${"́".repeat(17)}`, "17 combining marks", /at most 16 combining marks/],
    ...LINE_BREAKS.map(
      (c) =>
        [
          `My${c}App`,
          `U+${c.codePointAt(0)!.toString(16).padStart(4, "0")}`,
          /one line|control/,
        ] as const,
    ),
    ["My\tApp", "a tab", /control character/],
    ["My\u0085App", "U+0085", /one line/],
    ...[0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e]
      .concat([0x2066, 0x2067, 0x2068, 0x2069])
      .map(
        (cp) =>
          [
            `My${String.fromCodePoint(cp)}App`,
            `U+${cp.toString(16)}`,
            /bidirectional control/,
          ] as const,
      ),
    ["   ", "white space alone", /white space|letter, number/],
    ["", "nothing", /empty/],
    [" My App", "a space at its start", /white space at either end/],
    ["​​", "two zero-width spaces", /letter, number, punctuation mark or symbol/],
    ["́", "one combining mark alone", /letter, number, punctuation mark or symbol/],
  ];
  for (const [name, why, rule] of refused) {
    test(`${why} is refused naming the rule`, () => {
      expect(pulseNameProblem(name)).toMatch(rule);
    });
  }
});
