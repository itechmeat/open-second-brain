/**
 * Tag syntax helper (trust-surface-hardening wave; kanban t_11ee559f).
 *
 * The write-time predicate judges a composed tag VALUE against the ONE
 * shared rule defined in `src/core/text/tags.ts` (`isObsidianTagValue`,
 * derived from `TAG_RE`). These tests pin three things:
 *
 *  1. the rule itself: `/` nesting accepted, spaces and other specials
 *     rejected, leading slash rejected, pure-numeric values rejected,
 *     while Obsidian-valid Unicode tags and digit-led non-numeric tags
 *     (the v1.78.0 review round) are accepted;
 *  2. the predicate is DERIVED from the index rule, not a parallel
 *     spelling: over a battery of values it agrees exactly with what
 *     `TAG_RE` captures, and `tag-syntax.ts` imports the shared
 *     predicate rather than redefining it;
 *  3. the typed refusal is shaped like `SchemaVocabularyError`: a stable
 *     error name plus structured `field` / `token`, the field named so
 *     a caller knows which input to fix.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { TAG_RE, isObsidianTagValue as sharedPredicate } from "../../../src/core/text/index.ts";
import {
  TagSyntaxError,
  isObsidianTagValue,
  requireObsidianTagValue,
} from "../../../src/core/text/index.ts";
import { scopeTagValues, topicTagValue } from "../../../src/core/brain/tag-syntax.ts";
import {
  caselessLetters,
  capitalised,
  letterWithLastingMark,
  wordsOutsideLatin,
} from "../../helpers/unicode-samples.ts";

/** A lowercase word of cased letters outside the Latin script. */
const [OUTSIDE_LATIN_WORD = ""] = wordsOutsideLatin(1, 7, "lower");

describe("isObsidianTagValue — the one shared rule", () => {
  test("accepts plain, nested, and underscore-onset values", () => {
    expect(isObsidianTagValue("brain")).toBe(true);
    expect(isObsidianTagValue("brain/signal")).toBe(true);
    expect(isObsidianTagValue("a/b/c")).toBe(true);
    expect(isObsidianTagValue("_under")).toBe(true);
    expect(isObsidianTagValue("Foo_1-b/c")).toBe(true);
  });

  test("accepts Unicode and digit-led non-numeric values (v1.78.0 review round)", () => {
    expect(isObsidianTagValue(OUTSIDE_LATIN_WORD)).toBe(true);
    expect(isObsidianTagValue("2fa")).toBe(true);
    expect(isObsidianTagValue("2024-notes")).toBe(true);
  });

  test("rejects spaces and other specials", () => {
    expect(isObsidianTagValue("foo bar")).toBe(false);
    expect(isObsidianTagValue("foo bar/baz")).toBe(false);
    expect(isObsidianTagValue("foo.bar")).toBe(false);
    expect(isObsidianTagValue("foo+bar")).toBe(false);
    expect(isObsidianTagValue("")).toBe(false);
  });

  test("rejects a leading slash and pure-numeric values", () => {
    expect(isObsidianTagValue("/leading")).toBe(false);
    expect(isObsidianTagValue("2024")).toBe(false);
  });

  test("the predicate agrees exactly with what TAG_RE captures (derived, not copied)", () => {
    const battery = [
      "brain",
      "brain/signal",
      "a/b/c",
      "_under",
      "Foo_1-b/c",
      OUTSIDE_LATIN_WORD,
      "2fa",
      "2024-notes",
      "foo bar",
      "foo bar/baz",
      "foo.bar",
      "/leading",
      "2024",
      "",
      "trail-",
      "UPPER",
    ];
    for (const value of battery) {
      const match = TAG_RE.exec(`x #${value}`);
      TAG_RE.lastIndex = 0;
      const captured = match !== null && match[2] === value;
      expect(isObsidianTagValue(value)).toBe(captured);
    }
  });
});

describe("the predicate is shared, never redefined", () => {
  test("tag-syntax.ts hands back the very function src/core/text/tags.ts defines", () => {
    expect(isObsidianTagValue).toBe(sharedPredicate);
  });

  test("source shape: tag-syntax.ts imports the rule and spells no rule of its own", () => {
    const source = readFileSync(
      join(import.meta.dir, "../../../src/core/brain/tag-syntax.ts"),
      "utf8",
    );
    expect(source).toMatch(
      /import \{[^}]*\bisObsidianTagValue\b[^}]*\} from "\.\.\/text\/index\.ts"/,
    );
    // A redefinition would need either a regex construction or the
    // index rule's own onset charset; neither may appear here.
    expect(source).not.toContain("new RegExp");
    expect(source).not.toContain("[A-Za-z_]");
  });
});

describe("requireObsidianTagValue / TagSyntaxError", () => {
  test("a valid value passes through unchanged", () => {
    expect(requireObsidianTagValue("brain/topic/x", "topic")).toBe("brain/topic/x");
  });

  test("an invalid value throws with the error name and the field named", () => {
    let thrown: unknown;
    try {
      requireObsidianTagValue("foo bar", "extraTags");
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(TagSyntaxError);
    const err = thrown as TagSyntaxError;
    expect(err.name).toBe("TagSyntaxError");
    expect(err.field).toBe("extraTags");
    expect(err.token).toBe("foo bar");
    // The message names the FIELD and the rule; the offending token rides
    // the structured `token` property (SchemaVocabularyError's shape).
    expect(err.message).toBe(
      "extraTags: must start with a letter or underscore and contain only " +
        "letters, numbers, dashes, underscores, or slashes (never only digits)",
    );
  });
});

describe("scopeTagValues", () => {
  test.each([
    ["a single segment", "alpha", ["alpha"]],
    ["a comma list, trimmed", "alpha, beta", ["alpha", "beta"]],
    ["empty segments skipped", "alpha,, ,beta", ["alpha", "beta"]],
    ["duplicates collapsed", "alpha,beta,alpha", ["alpha", "beta"]],
  ])("strict: %s", (_label, scope, expected) => {
    expect(scopeTagValues(scope)).toEqual(expected);
  });

  test("strict: a failing segment throws naming the field, the token and the record", () => {
    let thrown: unknown;
    try {
      scopeTagValues("alpha,front end", { record: "pref-example" });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(TagSyntaxError);
    const err = thrown as TagSyntaxError;
    expect(err.field).toBe("scope");
    expect(err.token).toBe("front end");
    expect(err.message).toContain("fix the scope field of pref-example");
  });

  test("strict: without a record the message omits the record hint", () => {
    expect(() => scopeTagValues("front end")).toThrow(TagSyntaxError);
    expect(() => scopeTagValues("front end")).not.toThrow(/fix the scope field/);
  });

  test.each([
    ["slugifies a failing segment", "front end", ["front-end"]],
    ["keeps valid segments beside a slugified one", "alpha,front end", ["alpha", "front-end"]],
    ["drops a segment whose slug still fails", "alpha,2024", ["alpha"]],
    ["dedupes after slugging", "front end, front-end", ["front-end"]],
  ])("lenient: %s", (_label, scope, expected) => {
    expect(scopeTagValues(scope, { lenient: true })).toEqual(expected);
  });
});

describe("topicTagValue - the brain/topic segment", () => {
  test("keeps letters of any script when the result passes the tag rule", () => {
    expect(topicTagValue("Prefer Tests")).toBe("prefer-tests");
    const [first = "", second = ""] = wordsOutsideLatin(2, 5, "lower");
    expect(topicTagValue(`${capitalised(first)} ${second}`)).toBe(`${first}-${second}`);
    const [ideographWord = ""] = wordsOutsideLatin(1, 5, "ideograph");
    expect(topicTagValue(ideographWord)).toBe(ideographWord);
  });

  test("falls back to the Latin-only slug when the readable one fails the rule", () => {
    // Words written with combining marks, which the tag rule refuses.
    const marked = letterWithLastingMark();
    const [before = "", after = ""] = caselessLetters(2, marked.base.codePointAt(0));
    const firstWord = `${before}${marked.text}`;
    const secondWord = `${after}${marked.text}${before}`;
    expect(isObsidianTagValue(`${firstWord}-${secondWord}`)).toBe(false);
    expect(topicTagValue(`${firstWord} ${secondWord}`)).toMatch(/^unnamed-[0-9a-f]{8}$/u);
    // A digit-only topic still refuses with the field named, as it did.
    expect(() => topicTagValue("2026")).toThrow(TagSyntaxError);
  });

  test("an ASCII device-name topic keeps the segment it always had", () => {
    // A tag segment is never a file name, so it takes no device suffix.
    expect(topicTagValue("CON")).toBe("con");
    expect(topicTagValue("nul")).toBe("nul");
  });
});
