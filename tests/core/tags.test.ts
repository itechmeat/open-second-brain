/**
 * The one shared tag rule (src/core/text/tags.ts) - review-round regression
 * pins. v1.78.0 shipped the rule with an ASCII letter/underscore onset,
 * which refused Obsidian-valid Unicode tags (a tag of right-to-left
 * letters, or of letters outside the Latin script) and digit-led
 * non-numeric tags (#2fa, #2024-notes) at the write sites and froze
 * every dream refresh or rewrite carrying such a scope over. The rule
 * is Obsidian's documented grammar now; these tests round-trip the
 * anchored predicate against what the index regex captures so the two
 * anchorings cannot drift apart again, and pin the slug composer's
 * output against the same rule (the composer is what repairs legacy
 * topics when a preference or signal is rewritten).
 */

import { describe, expect, test } from "bun:test";

import {
  TAG_RE,
  extractTagValues,
  isObsidianTagValue,
  stripCode,
} from "../../src/core/text/index.ts";
import { slugify } from "../../src/core/vault.ts";
import {
  capitalised,
  codePointsMatching,
  ideographs,
  rightToLeftLetters,
  wordsOutsideLatin,
} from "../helpers/unicode-samples.ts";

// Samples built from Unicode properties, not words of a language.
const RTL = rightToLeftLetters(14);
/** A tag of right-to-left letters. */
const RTL_TAG = RTL.slice(0, 5).join("");
/** A topic of two right-to-left words. */
const RTL_TOPIC = `${RTL.slice(5, 9).join("")} ${RTL.slice(9).join("")}`;
/** A tag of two ideographs. */
const IDEOGRAPH_TAG = ideographs(2).join("");
/** Four decimal digits beyond ASCII (General Category Nd). */
const DIGITS_BEYOND_ASCII = codePointsMatching(/\p{Nd}/u, 4).join("");
/** Lowercase words of cased letters outside the Latin script. */
const [PAIR, IN_CODE, REAL, TOPIC_WORD] = wordsOutsideLatin(4, 4, "lower") as [
  string,
  string,
  string,
  string,
];
/** A digit-led tag of letters outside the Latin script. */
const DIGIT_LED = `2${[...PAIR].slice(0, 2).join("")}`;
/** A tag that starts with a letter outside the Latin script and goes on in Latin letters. */
const MIXED = `${[...PAIR][0]}odos`;

/** The single tag value TAG_RE captures from `text`, or null. */
function capturedTag(text: string): string | null {
  const match = TAG_RE.exec(text);
  TAG_RE.lastIndex = 0;
  return match?.[2] ?? null;
}

describe("isObsidianTagValue — Obsidian's documented grammar", () => {
  test("accepts plain, nested, underscore-onset, and dashed values", () => {
    expect(isObsidianTagValue("brain")).toBe(true);
    expect(isObsidianTagValue("brain/signal")).toBe(true);
    expect(isObsidianTagValue("a/b/c")).toBe(true);
    expect(isObsidianTagValue("_under")).toBe(true);
    expect(isObsidianTagValue("Foo_1-b/c")).toBe(true);
  });

  test("accepts Unicode tags", () => {
    expect(isObsidianTagValue(RTL_TAG)).toBe(true);
    expect(isObsidianTagValue("réunion")).toBe(true);
    expect(isObsidianTagValue(IDEOGRAPH_TAG)).toBe(true);
  });

  test("accepts digit-led non-numeric values", () => {
    expect(isObsidianTagValue("2fa")).toBe(true);
    expect(isObsidianTagValue("2024-notes")).toBe(true);
    expect(isObsidianTagValue("3d-print")).toBe(true);
  });

  test("refuses bare numbers - a number is not a tag", () => {
    expect(isObsidianTagValue("2024")).toBe(false);
    expect(isObsidianTagValue("42")).toBe(false);
    // Digits are digits in any script: the guard is \p{Nd}, not [0-9].
    expect(isObsidianTagValue(DIGITS_BEYOND_ASCII)).toBe(false);
  });

  test("slash characters themselves satisfy the non-digit requirement", () => {
    // Every segment is numeric but the nesting slashes are not digits -
    // the value carries a non-digit character, so it is a tag.
    expect(isObsidianTagValue("12/34")).toBe(true);
    expect(isObsidianTagValue("12/34/56")).toBe(true);
  });

  test("still refuses spaces, specials, empty values, and a leading slash", () => {
    expect(isObsidianTagValue("foo bar")).toBe(false);
    expect(isObsidianTagValue("foo bar/baz")).toBe(false);
    expect(isObsidianTagValue("foo.bar")).toBe(false);
    expect(isObsidianTagValue("foo+bar")).toBe(false);
    expect(isObsidianTagValue("")).toBe(false);
    expect(isObsidianTagValue("/leading")).toBe(false);
  });
});

describe("TAG_RE round-trips the predicate", () => {
  test("every accepted value is captured from prose whole", () => {
    const accepted = [
      "brain",
      "brain/signal",
      "a/b/c",
      "_under",
      "Foo_1-b/c",
      "trail-",
      RTL_TAG,
      "réunion",
      IDEOGRAPH_TAG,
      "2fa",
      "2024-notes",
      "3d-print",
      DIGIT_LED,
      "12/34",
    ];
    for (const value of accepted) {
      expect(capturedTag(`x #${value}`)).toBe(value);
    }
  });

  test("no refused value is captured whole", () => {
    const refused = ["", "2024", "42", DIGITS_BEYOND_ASCII, "foo bar", "foo.bar", "/leading"];
    for (const value of refused) {
      expect(capturedTag(`x #${value}`)).not.toBe(value);
    }
  });

  test("the prose boundary is unchanged: word#nope is still no tag", () => {
    expect(capturedTag("word#nope")).toBeNull();
  });

  test("the index extraction carries digit-led and Unicode tags", () => {
    expect(extractTagValues(`#2fa and #2024-notes plus #${RTL_TAG}`)).toEqual([
      "2fa",
      "2024-notes",
      RTL_TAG,
    ]);
  });

  test("bare numbers and slash onsets stay out of the extraction", () => {
    expect(extractTagValues("#2024 issue #/x but #real")).toEqual(["real"]);
  });

  test("Unicode tags ride the shared code cleaning like ASCII ones", () => {
    expect(extractTagValues(stripCode(`\`\`\`\n#${RTL_TAG}\n\`\`\`\n\n#${MIXED}`))).toEqual([
      MIXED,
    ]);
    expect(extractTagValues(stripCode(`inline \`#${IN_CODE}\` and #${REAL}`))).toEqual([REAL]);
  });
});

describe("the slug composer's output obeys the one tag rule", () => {
  // The preference and signal composers slugify the topic segment before
  // validating it against this rule, so a rewrite carrying a legacy
  // topic over is repaired by the composer - except a purely numeric
  // slug, which the rule still refuses. Pin the agreement so the two
  // modules cannot drift.
  test("slugified topics satisfy the rule unless the slug is purely numeric", () => {
    for (const topic of [capitalised(TOPIC_WORD), "2024 retrospective", "foo bar", RTL_TOPIC]) {
      const slug = slugify(topic);
      expect(isObsidianTagValue(slug)).toBe(!/^\d+$/.test(slug));
    }
    // The digit-led slug the old onset refused on every dream rewrite.
    expect(slugify("2024 retrospective")).toBe("2024-retrospective");
    expect(isObsidianTagValue("2024-retrospective")).toBe(true);
  });
});
