/**
 * Product rules that read text by Unicode property, the same for every
 * script: a sentence end is a code point with the property
 * Sentence_Terminal, a bidirectional control is one with the property
 * Bidi_Control, an ideograph one with the property Ideographic. The input
 * is built from those properties
 * (`tests/helpers/unicode-samples.ts`), never typed as words of a
 * language.
 */

import { describe, expect, test } from "bun:test";

import { extractSpan } from "../../src/core/brain/health/contradiction.ts";
import { applyCharBudget } from "../../src/core/brain/recall-budget.ts";
import { pulseNameProblem } from "../../src/core/pulse/name-rule.ts";
import { firstSentence } from "../../src/core/pulse/text-shape.ts";
import { tokenize } from "../../src/core/surface/lexical-score.ts";
import {
  caselessLetters,
  codePointsMatching,
  codePointsOf,
  ideographs,
  lettersOutsideLatin,
  sentenceTerminalsBeyondAscii,
} from "../helpers/unicode-samples.ts";

describe("a sentence end of any script ends a sentence for the recall budget", () => {
  const letters = lettersOutsideLatin(6);
  const terminals = sentenceTerminalsBeyondAscii(40);

  test.each(terminals.map((t) => [codePointsOf(t), t] as const))(
    "the staged ladder cuts after %s",
    (_, terminal) => {
      const first = letters.slice(0, 3).join("");
      const second = letters.slice(3, 6).join("");
      const text = `${first}${terminal}${second}${terminal}${second.repeat(10)}`;
      const budget = [...`${first}${terminal}${second}${terminal}`].length + 3;
      const result = applyCharBudget([{ item: "a", text }], {
        maxCharsPerEntry: budget,
        degradation: "staged",
      });
      expect(result.kept[0]?.text).toBe(`${first}${terminal}${second}${terminal}`);
      expect(result.kept[0]?.degradation).toBe("sentence");
    },
  );

  test("a letter, a digit or a space is no sentence end, so the ladder falls back to a hard cut", () => {
    const text = lettersOutsideLatin(40).join("");
    const result = applyCharBudget([{ item: "a", text }], {
      maxCharsPerEntry: 10,
      degradation: "staged",
    });
    expect(result.kept[0]?.text).toBe([...text].slice(0, 10).join(""));
    expect(result.kept[0]?.degradation).toBe("hard");
  });
});

describe("a project name may hold no bidirectional control, whatever the control", () => {
  const controls = codePointsMatching(/\p{Bidi_Control}/u, 12, 0);

  test("the property holds the twelve controls the rule always refused", () => {
    expect(codePointsOf(controls.join(""))).toBe(
      [
        0x61c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068,
        0x2069,
      ]
        .map((cp) => `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`)
        .join(" "),
    );
  });

  test.each(controls.map((c) => [codePointsOf(c), c] as const))("%s is refused", (_, control) => {
    expect(pulseNameProblem(`Atlas${control}x`)).toMatch(/bidirectional control/u);
  });
});

describe("a note's spans end at a sentence end of any script", () => {
  const [first, second] = [
    lettersOutsideLatin(4).join(""),
    lettersOutsideLatin(8).slice(4).join(""),
  ];

  test.each(sentenceTerminalsBeyondAscii(40).map((t) => [codePointsOf(t), t] as const))(
    "%s followed by a space ends the span that holds the subject",
    (_, terminal) => {
      expect(extractSpan(`${first}${terminal} ${second}`, new Set([second.toLowerCase()]))).toBe(
        second,
      );
    },
  );

  test("a sentence end with no space after it splits nothing", () => {
    const [terminal] = sentenceTerminalsBeyondAscii(1);
    const text = `${first}${terminal}${second}`;
    expect(extractSpan(text, new Set([second.toLowerCase()]))).toBe(text);
  });
});

describe("a run of ideographs of any block is scored by its pairs", () => {
  /** The overlapping pairs of code points of `run`, as the scorer emits them. */
  const pairs = (run: string): string[] => {
    const cps = [...run];
    return cps.slice(0, -1).map((cp, i) => cp + cps[i + 1]!);
  };

  test.each([
    ["ideographs from U+4E00, the range the scorer always read", ideographs(4, 0x4e00)],
    ["ideographs from U+3400", ideographs(4, 0x3400)],
    ["ideographs of two code units each, from U+20000", ideographs(4, 0x20000)],
  ] as const)("%s give their overlapping pairs and the whole token", (_, letters) => {
    const run = letters.join("");
    expect(tokenize(run)).toEqual([...pairs(run), run]);
    // A run joined to a Latin word: the pairs stay inside the run.
    expect(tokenize(`skill${run}`)).toEqual([...pairs(run), `skill${run}`]);
  });

  test("a pair that is the whole token is not given twice, and other letters give no pairs", () => {
    const pair = ideographs(2, 0x3400).join("");
    expect(tokenize(pair)).toEqual([pair]);
    const caseless = caselessLetters(4).join("");
    expect(tokenize(`${caseless} word`)).toEqual([caseless, "word"]);
  });
});

describe("a summary's first sentence ends at a sentence end of any script", () => {
  const [first, second] = [
    lettersOutsideLatin(4).join(""),
    lettersOutsideLatin(8).slice(4).join(""),
  ];

  test.each(sentenceTerminalsBeyondAscii(40).map((t) => [codePointsOf(t), t] as const))(
    "%s followed by a space ends the first sentence",
    (_, terminal) => {
      expect(firstSentence(`${first}${terminal} ${second}${terminal}`)).toBe(`${first}${terminal}`);
    },
  );

  test("a sentence end inside a word ends nothing, and a summary without one is whole", () => {
    const [terminal] = sentenceTerminalsBeyondAscii(1);
    expect(firstSentence(`${first}${terminal}${second}`)).toBe(`${first}${terminal}${second}`);
    expect(firstSentence("Release v2.5.2 is out: notes follow")).toBe(
      "Release v2.5.2 is out: notes follow",
    );
    expect(firstSentence("Done\u2026 then more.")).toBe("Done\u2026");
  });
});
