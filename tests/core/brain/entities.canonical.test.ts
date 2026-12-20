import { describe, expect, test } from "bun:test";

import {
  ENTITY_LABEL_MAX_LENGTH,
  InvalidEntityLabelError,
  MIN_ANCHOR_FORM_LENGTH,
  assertValidEntityLabel,
  entityIdentityKey,
  entityMatchForms,
  isValidEntityLabel,
  matchFormVariants,
  matchVariantsOccurIn,
  normalizeEntityName,
  sanitizeEntityLabel,
  validateEntityCategory,
  validateEntityLabel,
} from "../../../src/core/claims/entities/canonical.ts";
import type {
  EntityLabelValidation,
  EntityLexiconHandle,
} from "../../../src/core/claims/entities/canonical.ts";
import {
  caselessLetters,
  capitalised,
  casedLettersOutsideLatin,
  codePointsMatching,
  ideographs,
  wordsOutsideLatin,
} from "../../helpers/unicode-samples.ts";

/** A capitalised word of three cased letters outside the Latin script. */
const OUTSIDE_LATIN_NAME = capitalised(wordsOutsideLatin(1, 3, "lower")[0]!);
/** Two ideographs: a name in a script written without word spaces. */
const IDEOGRAPH_NAME = ideographs(2).join("");
/**
 * Ideographs for the boundary tests: letters of a script written without
 * word spaces, from the two regions of the code space that hold them: the
 * first above U+0080 (from U+3400), and the first from U+4E00.
 */
const IDEOGRAPH_REGIONS = [ideographs(8), ideographs(8, 0x4e00)] as const;
/**
 * Caseless letters of a script that writes spaces between words, which the
 * product does not list as written without them: the first syllables from
 * U+AC00, chosen by code point.
 */
const SPACED_CASELESS = caselessLetters(8, 0xac00);

describe("normalizeEntityName", () => {
  test("lowercases and trims", () => {
    expect(normalizeEntityName("  Open Second Brain ")).toBe("open second brain");
  });

  test("collapses internal whitespace runs", () => {
    expect(normalizeEntityName("Open\t Second  Brain")).toBe("open second brain");
  });

  test("applies NFC so composed and decomposed forms agree", () => {
    const composed = "café"; // é as one code point
    const decomposed = "café"; // e + combining acute
    expect(normalizeEntityName(composed)).toBe(normalizeEntityName(decomposed));
  });

  test("keeps letters outside the Latin script, lowercased", () => {
    const [first, second] = casedLettersOutsideLatin(2);
    expect(normalizeEntityName(first!.upper + second!.lower + first!.lower)).toBe(
      first!.lower + second!.lower + first!.lower,
    );
  });
});

describe("entityIdentityKey", () => {
  test("composes category and normalized name", () => {
    expect(entityIdentityKey("people", "  Ada ")).toBe("people:ada");
  });

  test("same key for case and whitespace variants", () => {
    expect(entityIdentityKey("projects", "Open  Second Brain")).toBe(
      entityIdentityKey("projects", "open second brain"),
    );
  });

  test("different categories never collide", () => {
    expect(entityIdentityKey("people", "mercury")).not.toBe(
      entityIdentityKey("systems", "mercury"),
    );
  });
});

describe("validateEntityCategory", () => {
  test("accepts kebab-case slugs", () => {
    expect(validateEntityCategory("people")).toBe("people");
    expect(validateEntityCategory("payment-systems")).toBe("payment-systems");
  });

  test("lowercases on the way through", () => {
    expect(validateEntityCategory("People")).toBe("people");
  });

  test("rejects path separators and traversal", () => {
    expect(() => validateEntityCategory("a/b")).toThrow();
    expect(() => validateEntityCategory("..")).toThrow();
  });

  test("rejects empty and whitespace-only", () => {
    expect(() => validateEntityCategory("  ")).toThrow();
  });

  test("rejects spaces inside the category", () => {
    expect(() => validateEntityCategory("payment systems")).toThrow();
  });
});

describe("sanitizeEntityLabel", () => {
  test("leaves clean labels byte-identical to a trim (backward compatible)", () => {
    const clean = [
      "Ada",
      "Open Second Brain",
      "café",
      OUTSIDE_LATIN_NAME,
      IDEOGRAPH_NAME,
      "Node.js",
      "C++",
      "e.g",
    ];
    for (const label of clean) {
      expect(sanitizeEntityLabel(label)).toBe(label);
      // The intake pass must not shift the identity key of a clean label.
      expect(entityIdentityKey("people", sanitizeEntityLabel(label))).toBe(
        entityIdentityKey("people", label),
      );
    }
  });

  test("trims surrounding whitespace like the previous intake did", () => {
    expect(sanitizeEntityLabel("  Ada  ")).toBe("Ada");
  });

  test("strips Markdown emphasis wrappers", () => {
    expect(sanitizeEntityLabel("**Foo**")).toBe("Foo");
    expect(sanitizeEntityLabel("__Foo__")).toBe("Foo");
    expect(sanitizeEntityLabel("*Foo*")).toBe("Foo");
    expect(sanitizeEntityLabel("_Foo_")).toBe("Foo");
    expect(sanitizeEntityLabel("`Foo`")).toBe("Foo");
    expect(sanitizeEntityLabel("***Foo***")).toBe("Foo");
  });

  test("strips a leading Markdown heading marker", () => {
    expect(sanitizeEntityLabel("# Heading")).toBe("Heading");
    expect(sanitizeEntityLabel("###   Deep Heading")).toBe("Deep Heading");
  });

  test("strips surrounding but not internal punctuation", () => {
    expect(sanitizeEntityLabel("Foo.")).toBe("Foo");
    expect(sanitizeEntityLabel("Foo:")).toBe("Foo");
    expect(sanitizeEntityLabel("(baz)")).toBe("baz");
    expect(sanitizeEntityLabel('"quoted"')).toBe("quoted");
    expect(sanitizeEntityLabel("-Foo-")).toBe("Foo");
    // Internal punctuation is preserved.
    expect(sanitizeEntityLabel("Node.js")).toBe("Node.js");
    expect(sanitizeEntityLabel("New York, NY")).toBe("New York, NY");
  });

  test("strips brackets beyond ASCII around ideographs (punctuation classes, not a list)", () => {
    // The first opening and closing brackets of the ideographic punctuation
    // block, chosen by code point.
    const [open] = codePointsMatching(/\p{Ps}/u, 1, 0x3008);
    const [close] = codePointsMatching(/\p{Pe}/u, 1, 0x3009);
    expect(sanitizeEntityLabel(`${open}${IDEOGRAPH_NAME}${close}`)).toBe(IDEOGRAPH_NAME);
  });

  test("iterates nested decoration until stable", () => {
    expect(sanitizeEntityLabel("**(Foo)**")).toBe("Foo");
    expect(sanitizeEntityLabel("# **Heading.**")).toBe("Heading");
  });

  test("collapses pure-punctuation input to empty", () => {
    expect(sanitizeEntityLabel("***")).toBe("");
    expect(sanitizeEntityLabel("!!!")).toBe("");
    expect(sanitizeEntityLabel("( )")).toBe("");
  });
});

describe("validateEntityLabel", () => {
  test("accepts letter/digit labels in any script", () => {
    for (const label of ["Ada", "café", OUTSIDE_LATIN_NAME, IDEOGRAPH_NAME, "R2D2", "42"]) {
      expect(validateEntityLabel(label)).toEqual({ valid: true });
    }
  });

  test("rejects empty after strip", () => {
    expect(validateEntityLabel("")).toEqual({ valid: false, reason: "empty" });
  });

  test("rejects labels with no letter or digit in any script", () => {
    // A sanitized label can still be pure symbol (e.g. currency/math signs
    // that are \p{S}, not \p{P}, so they survive stripping).
    expect(validateEntityLabel("$$$")).toEqual({ valid: false, reason: "no-letter-or-digit" });
  });

  test("rejects labels over the length bound", () => {
    const long = "a".repeat(ENTITY_LABEL_MAX_LENGTH + 1);
    expect(validateEntityLabel(long)).toEqual({ valid: false, reason: "too-long" });
    expect(validateEntityLabel("a".repeat(ENTITY_LABEL_MAX_LENGTH))).toEqual({ valid: true });
  });

  test("rejects a denylisted label compared post-normalization", () => {
    const denylist = new Set([normalizeEntityName("Blocked Name")]);
    expect(validateEntityLabel("blocked name", { denylist })).toEqual({
      valid: false,
      reason: "denylisted",
    });
    expect(validateEntityLabel("Allowed", { denylist })).toEqual({ valid: true });
  });

  test("isValidEntityLabel mirrors the validation verdict", () => {
    expect(isValidEntityLabel("Ada")).toBe(true);
    expect(isValidEntityLabel("!!!")).toBe(false);
  });
});

describe("assertValidEntityLabel", () => {
  test("returns the sanitized label on success", () => {
    expect(assertValidEntityLabel("**Foo**")).toBe("Foo");
    expect(assertValidEntityLabel("Ada")).toBe("Ada");
  });

  test("throws a typed InvalidEntityLabelError carrying the reason", () => {
    try {
      assertValidEntityLabel("***");
      throw new Error("expected assertValidEntityLabel to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidEntityLabelError);
      expect((err as InvalidEntityLabelError).reason).toBe("empty");
    }
  });

  test("throws on a denylisted label", () => {
    const denylist = new Set([normalizeEntityName("nope")]);
    expect(() => assertValidEntityLabel("Nope", { denylist })).toThrow(InvalidEntityLabelError);
  });
});

describe("entityMatchForms", () => {
  test("sanitizes and normalizes valid forms, dropping junk", () => {
    expect(entityMatchForms(["**Google**", OUTSIDE_LATIN_NAME, "***", "Foo."])).toEqual([
      "google",
      OUTSIDE_LATIN_NAME.toLowerCase(),
      "foo",
    ]);
  });

  test("clean forms normalize exactly as before (backward compatible)", () => {
    expect(entityMatchForms(["Open Second Brain"])).toEqual(["open second brain"]);
  });
});

// ----- Separator-variant match forms (note-change truth maintenance, F3) -----
//
// The match-form generator expands ONE already-normalized form into the
// match variants the anchoring kernels compare with: runs of space, hyphen
// or underscore are interchangeable at match time, and a slug-prefixed form
// also matches at a path-segment boundary (its last path segment alone,
// held to the same minimum form length the callers apply to the full
// form). Identity is untouched - `normalizeEntityName` keeps every
// separator, so two spellings stay two identities while matching treats
// them as one.

describe("matchFormVariants", () => {
  test("a separator-free form is its own single variant", () => {
    expect(matchFormVariants("atlas")).toEqual(["atlas"]);
  });

  test("a spaced form expands to its one canonical (space) join", () => {
    expect(matchFormVariants("ada lovelace")).toEqual(["ada lovelace"]);
  });

  test("hyphenated and underscored forms expand to the same variant class", () => {
    expect(matchFormVariants("ada-lovelace")).toEqual(matchFormVariants("ada lovelace"));
    expect(matchFormVariants("ada_lovelace")).toEqual(matchFormVariants("ada lovelace"));
  });

  test("every form expands to at most two variants: the canonical join and the tail", () => {
    // M2 (PR 268 review): the comparison the kernels run is
    // needle variants x haystack variants per entity per text, so the
    // generator folds BOTH sides to ONE canonical (space) join - tokens
    // never contain separators, and every join character counts as a
    // non-word neighbour, so one space-joined comparison answers for the
    // whole variant class. A folder-prefixed form emits the folded tail
    // beside the folded full form, and never anything else.
    expect(matchFormVariants("ada-lovelace")).toEqual(["ada lovelace"]);
    expect(matchFormVariants("ada -_ lovelace")).toEqual(["ada lovelace"]);
    expect(matchFormVariants("people/ada_lovelace")).toEqual([
      "people/ada lovelace",
      "ada lovelace",
    ]);
    // One haystack variant per text, whatever separators it carries.
    expect(matchFormVariants("the memoir of ada -_ lovelace survived")).toEqual([
      "the memoir of ada lovelace survived",
    ]);
  });

  test("a mixed separator run collapses like any single separator", () => {
    expect(matchFormVariants("ada -_ lovelace")).toEqual(matchFormVariants("ada lovelace"));
  });

  test("a slug-prefixed form also expands its last path segment", () => {
    expect(matchFormVariants("people/ada_lovelace")).toEqual([
      "people/ada lovelace",
      "ada lovelace",
    ]);
  });

  test("a slug tail below the minimum form length is never emitted", () => {
    // "AC/DC" must not mint the needle "dc": the tail is an emitted
    // variant in its own right and meets the same floor the callers
    // apply to the full form, or a standalone "dc" in a text anchors.
    const variants = matchFormVariants("ac/dc");
    expect(variants).toContain("ac/dc"); // the full form is untouched
    expect(variants).not.toContain("dc");
    for (const variant of variants) {
      expect(variant.length).toBeGreaterThanOrEqual(MIN_ANCHOR_FORM_LENGTH);
    }
    expect(matchFormVariants("tcp/ip")).toEqual(["tcp/ip"]);
  });

  test("a slug tail is minted only from a registry entity-type folder prefix", () => {
    // M1 (PR 268 review): the tail fired on ANY slash-containing name -
    // "Warner/Chappell" minted "chappell", "Sony/ATV" minted "atv" - and
    // a person named Bob Chappell stopped being protected by the merge
    // guard. The tail is the slug of an entity PAGE, so it is minted
    // only when the prefix before the slash is one of the registry's
    // entity-type folders (the categories entity ids are minted from).
    expect(matchFormVariants("warner/chappell")).toEqual(["warner/chappell"]);
    expect(matchFormVariants("sony/atv")).toEqual(["sony/atv"]);
    expect(matchFormVariants("people/ada_lovelace")).toContain("ada lovelace");
    expect(matchFormVariants("company/acme corp")).toContain("acme corp");
  });

  test("the tail gate is the slug's own parent segment, so deeper registry paths mint too", () => {
    // The gate compares the SEGMENT before the slug, not the whole
    // prefix before the slash: an alias that still carries the
    // registry's deeper path has the category folder as its immediate
    // parent and mints its tail exactly like the bare
    // `<folder>/<slug>` spelling, while a non-folder prefix anywhere
    // before the slug mints nothing.
    expect(matchFormVariants("entities/people/ada_lovelace")).toContain("ada lovelace");
    expect(matchFormVariants("Brain/entities/people/ada_lovelace")).toContain("ada lovelace");
    expect(matchFormVariants("entities/people/ada-lovelace")).toContain("ada lovelace");
    // A non-folder immediate parent keeps the whole form one variant,
    // whatever sits deeper in the path (case is the caller's normalize
    // step, so it rides through untouched here).
    expect(matchFormVariants("companies/warner/chappell")).toEqual(["companies/warner/chappell"]);
    expect(matchFormVariants("Brain/notes/tcp")).toEqual(["Brain/notes/tcp"]);
  });

  test("a slug tail at the minimum form length still expands (folder prefixes only)", () => {
    // "notes" is not one of the registry's entity-type folders, so the
    // segment gate refuses the tail long before the floor is consulted;
    // a folder-prefixed form at the floor still expands.
    expect(matchFormVariants("notes/tcp")).toEqual(["notes/tcp"]);
    expect(matchFormVariants("people/tcp")).toEqual(["people/tcp", "tcp"]);
  });

  test("edge separator runs vanish instead of planting empty tokens", () => {
    expect(matchFormVariants("-ada-")).toEqual(["ada"]);
    // A slash is path structure, not a foldable separator, so a trailing
    // slash stays part of the token; its empty tail segment adds nothing.
    expect(matchFormVariants("people/")).toEqual(["people/"]);
  });

  test("empty and separator-only input expand to nothing", () => {
    expect(matchFormVariants("")).toEqual([]);
    expect(matchFormVariants("---")).toEqual([]);
    expect(matchFormVariants("  ")).toEqual([]);
  });

  test("deterministic: same input, deeply equal output", () => {
    expect(matchFormVariants("people/ada_lovelace")).toEqual(
      matchFormVariants("people/ada_lovelace"),
    );
  });

  test("the generator unifies for matching what identity keeps apart", () => {
    // normalizeEntityName preserves separators - the two spellings stay two
    // identity keys - while the match-form class is one and the same.
    expect(normalizeEntityName("ada_lovelace")).not.toBe(normalizeEntityName("ada lovelace"));
    expect(matchFormVariants("ada_lovelace")).toEqual(matchFormVariants("ada lovelace"));
    expect(entityIdentityKey("people", "ada_lovelace")).not.toBe(
      entityIdentityKey("people", "ada lovelace"),
    );
  });
});

// ----- The word-boundary rule over match variants (F3) -----------------------
//
// Direct pins for the one comparison the anchoring kernels and their twins
// share: an occurrence must sit at a token edge, and the probe judges an
// astral neighbour whole rather than as a lone surrogate.

describe("matchVariantsOccurIn - the word-boundary rule", () => {
  test("a mid-word occurrence never matches (canada never anchors ada)", () => {
    expect(matchVariantsOccurIn(["ada"], ["canada"])).toBe(false);
    expect(matchVariantsOccurIn(["ada"], ["ada lovelace"])).toBe(true);
  });

  test("an astral-script neighbour is judged whole, so it still requires the boundary", () => {
    // U+1D41A MATHEMATICAL BOLD SMALL A is an astral letter: the boundary
    // probe must step over the surrogate pair and see a word char, never a
    // lone (always non-word) code unit.
    expect(matchVariantsOccurIn(["da"], ["\u{1D41A}da"])).toBe(false);
    expect(matchVariantsOccurIn(["\u{1D41A}da"], ["x \u{1D41A}da x"])).toBe(true);
  });

  test("a neighbour from a script written without word spaces does not block", () => {
    // A particle or another name touches the mention directly - ideographs
    // and the syllabary letters written with them have no word spaces, so
    // adjacency there is not a mid-word hit and the boundary requirement
    // is suspended. The syllabary letters are the first caseless letters
    // from U+3041, chosen by code point.
    const [particle, joiner, ending] = caselessLetters(3, 0x3041);
    for (const ideo of IDEOGRAPH_REGIONS) {
      const name = ideo.slice(0, 4).join("");
      const other = ideo.slice(4, 8).join("");
      expect(matchVariantsOccurIn([name], [`${name}${particle}${other}`])).toBe(true);
      expect(matchVariantsOccurIn([name], [`${other}${joiner}${name}${ending}${other}`])).toBe(
        true,
      );
      expect(matchVariantsOccurIn([name], [`${other}${name}${particle}`])).toBe(true);
    }
  });

  test("the boundary rule still holds between spaced scripts and ideographs", () => {
    // The suspension is per neighbour script: a LATIN neighbour on the
    // leading side still blocks even in text otherwise written in
    // ideographs, while the trailing side is unchecked (H1) - "adable"
    // reads as the hit plus an ending, like "Annas".
    for (const [before, after] of IDEOGRAPH_REGIONS) {
      expect(matchVariantsOccurIn(["ada"], [`${before}ada${after}`])).toBe(true);
      expect(matchVariantsOccurIn(["ada"], [`${before}adable${after}`])).toBe(true);
      expect(matchVariantsOccurIn(["ada"], [`xada${after}`])).toBe(false);
    }
  });

  test("the other scripts written without word spaces suspend the boundary too", () => {
    // Three more regions of the code space the product lists as written
    // without word spaces, chosen by code point; their adjacency is no
    // boundary evidence either. The neighbour before each needle is a BASE
    // letter of the same region - a consonant, not a combining mark and
    // not the string edge - so the probe really sees a word character, and
    // only the script suspension can admit the hit.
    for (const from of [0xe81, 0x1780, 0x1000]) {
      const [before, a, b, c, after] = caselessLetters(5, from);
      const needle = `${a}${b}${c}`;
      expect(matchVariantsOccurIn([needle], [`${before}${needle}${after}`])).toBe(true);
      // The suspension is per neighbour script: a spaced-script letter
      // glued to the same needle is still boundary evidence and blocks.
      expect(matchVariantsOccurIn([needle], [`x${needle}`])).toBe(false);
    }
  });

  test("an attached particle of a caseless spaced script does not block", () => {
    // The syllables from U+AC00, chosen by code point, belong to a script
    // that writes spaces between words and attaches its particles to a
    // noun with no space, so a trailing letter on its own is not evidence
    // of a mid-word hit: the pre-rule literal matching anchored these, and
    // the boundary rule applied verbatim would have silenced every such
    // mention.
    const [s0, s1, s2, s3, s4, s5, s6, s7] = SPACED_CASELESS;
    const name = `${s0}${s1}${s2}`;
    expect(matchVariantsOccurIn([name], [`${name}${s3} ${s4}${s5}`])).toBe(true);
    expect(matchVariantsOccurIn([name], [`${s5}${s6}${s7}: ${name}${s4} ${s6}${s7}`])).toBe(true);
    expect(matchVariantsOccurIn([name], [`${name}${s4}${s5} ${s6}${s7}`])).toBe(true);
    expect(matchVariantsOccurIn([name], [`${name}${s6} ${s0}${s5}${s7}`])).toBe(true);
  });

  test("an inflected mention anchors: the boundary rule binds the leading side only", () => {
    // H1 (PR 268 review): every language that attaches endings to a name
    // with no space lost its matches under the two-sided rule - a case
    // ending glued to a name in a cased script outside Latin, a Latin
    // ending such as the "s" of "Annas" or the "lle" of "Annalle". A
    // trailing character is an ending until proven otherwise, so only the
    // character BEFORE the hit must be a token edge.
    const [name, word, ending] = wordsOutsideLatin(3, 4, "lower");
    expect(matchVariantsOccurIn([name!], [name!])).toBe(true);
    expect(matchVariantsOccurIn([name!], [`${word} ${name}${ending} ${word}`])).toBe(true);
    expect(matchVariantsOccurIn(["anna"], ["the report went to annalle yesterday"])).toBe(true);
    expect(matchVariantsOccurIn(["anna"], ["annas book is here"])).toBe(true);
  });

  test("a trailing letter of the caseless spaced script no longer blocks (the pre-rule literal behavior)", () => {
    // The trailing side admits any character, so a NON-particle letter of
    // that script anchors too - exactly what the pre-rule literal
    // `includes` matching did. The precision the particle probe bought on
    // the trailing side is subsumed by the leading-only rule.
    const [s0, s1, s2, s3, s4, s5] = SPACED_CASELESS;
    const name = `${s0}${s1}${s2}`;
    expect(matchVariantsOccurIn([name], [`${name}${s3}`])).toBe(true);
    expect(matchVariantsOccurIn([name], [`${name}${s4}${s5}`])).toBe(true);
  });

  test("a leading neighbour of the caseless spaced script still blocks", () => {
    // That script attaches no prefixes, so a letter of it on the leading
    // side remains a blocked substring hit - the leading-side rules are
    // untouched, and a three-letter name never anchors the two-letter
    // name it ends with.
    const [s0, s1, s2, s3, s4, s5, s6] = SPACED_CASELESS;
    expect(matchVariantsOccurIn([`${s1}${s2}`], [`${s3}${s1}${s2}${s4} ${s5}${s6}`])).toBe(false);
    expect(
      matchVariantsOccurIn([`${s0}${s1}${s2}`], [`${s5}${s6}${s0}${s1}${s2}${s4} ${s5}${s6}`]),
    ).toBe(false);
  });
});

// ----- Lexicon verdict growth (recall-quality wave, S1) ----------------------
//
// The predicate grows two case-based refusal reasons behind an optional
// EntityLexiconHandle. With the handle null or absent the verdicts are
// byte-identical to v1.79.0 - pinned by the describe block at the bottom.

/**
 * A deterministic stand-in for the store-learned handle the lexicon
 * module resolves: EXACT lowercase-set lookup, so every test here also
 * pins that the predicate hands the handle lowercased tokens rather
 * than making the handle do the case folding.
 */
function lexiconOf(common: ReadonlySet<string>, caseful = true): EntityLexiconHandle {
  return { caseful, isCommonWord: (token) => common.has(token) };
}
const COMMON = new Set(["the", "and", "of", "meeting", "notes"]);

describe("validateEntityLabel - lexicon verdict growth", () => {
  test("an all-uppercase label refuses with shouted-heading behind a lexicon", () => {
    expect(validateEntityLabel("MEETING NOTES", { lexicon: lexiconOf(COMMON) })).toEqual({
      valid: false,
      reason: "shouted-heading",
    });
    expect(validateEntityLabel("TODO", { lexicon: lexiconOf(COMMON) })).toEqual({
      valid: false,
      reason: "shouted-heading",
    });
  });

  test("a run of store-learned common words refuses with function-word-run", () => {
    expect(validateEntityLabel("The And", { lexicon: lexiconOf(COMMON) })).toEqual({
      valid: false,
      reason: "function-word-run",
    });
    // A single common token is already a run; refusing it at creation is
    // the create-arm policy the registry wires on top of this verdict.
    expect(validateEntityLabel("The", { lexicon: lexiconOf(COMMON) })).toEqual({
      valid: false,
      reason: "function-word-run",
    });
  });

  test("shouted-heading wins when a label is both all-caps and all common words", () => {
    expect(validateEntityLabel("THE AND", { lexicon: lexiconOf(COMMON) })).toEqual({
      valid: false,
      reason: "shouted-heading",
    });
  });

  test("a caseful label whose word forms are not all common admits", () => {
    expect(validateEntityLabel("Ada", { lexicon: lexiconOf(COMMON) })).toEqual({ valid: true });
    expect(validateEntityLabel("Open Second Brain", { lexicon: lexiconOf(COMMON) })).toEqual({
      valid: true,
    });
  });

  test("a structural code shape bypasses both case verdicts", () => {
    for (const label of ["foo_bar", "FTS5", "Node.js", "path/to/x", "MEETING_NOTES", "OpenAI"]) {
      expect(validateEntityLabel(label, { lexicon: lexiconOf(COMMON) })).toEqual({ valid: true });
    }
  });

  test("word-initial uppercase is Title Case, not a code shape; mid-word uppercase is", () => {
    // Every uppercase sits at a word start, so the label is eligible for
    // the case verdicts - and every token is a learned common word.
    expect(validateEntityLabel("The And Of", { lexicon: lexiconOf(COMMON) })).toEqual({
      valid: false,
      reason: "function-word-run",
    });
    // The uppercase run crosses a word boundary: identifier-shaped, bypassed.
    expect(validateEntityLabel("TheAndOf", { lexicon: lexiconOf(COMMON) })).toEqual({
      valid: true,
    });
  });

  test("the code-shape bypass keeps the four structural verdicts", () => {
    const lx = lexiconOf(COMMON);
    expect(validateEntityLabel("", { lexicon: lx })).toEqual({ valid: false, reason: "empty" });
    expect(validateEntityLabel("___", { lexicon: lx })).toEqual({
      valid: false,
      reason: "no-letter-or-digit",
    });
    // too-long precedes the case verdicts even for an all-caps label.
    expect(validateEntityLabel("A".repeat(ENTITY_LABEL_MAX_LENGTH + 1), { lexicon: lx })).toEqual({
      valid: false,
      reason: "too-long",
    });
    expect(validateEntityLabel("a_".repeat(ENTITY_LABEL_MAX_LENGTH), { lexicon: lx })).toEqual({
      valid: false,
      reason: "too-long",
    });
    const denylist = new Set([normalizeEntityName("foo_bar")]);
    expect(validateEntityLabel("foo_bar", { lexicon: lx, denylist })).toEqual({
      valid: false,
      reason: "denylisted",
    });
  });

  test("caseless labels admit on the structural gate alone", () => {
    const lx = lexiconOf(COMMON);
    // Every token common, but no letter carries case: the case-based
    // verdicts do not run for caseless labels.
    expect(validateEntityLabel("the and of", { lexicon: lx })).toEqual({ valid: true });
    expect(validateEntityLabel(`${IDEOGRAPH_NAME} notes`, { lexicon: lx })).toEqual({
      valid: true,
    });
    expect(validateEntityLabel(OUTSIDE_LATIN_NAME.toLowerCase(), { lexicon: lx })).toEqual({
      valid: true,
    });
  });

  test("a caseless-script handle suppresses both case verdicts", () => {
    const lx = lexiconOf(COMMON, false);
    expect(validateEntityLabel("MEETING NOTES", { lexicon: lx })).toEqual({ valid: true });
    expect(validateEntityLabel("The And", { lexicon: lx })).toEqual({ valid: true });
  });

  test("tokens reach the handle lowercased", () => {
    const seen: string[] = [];
    const lx: EntityLexiconHandle = {
      caseful: true,
      isCommonWord: (token: string) => {
        seen.push(token);
        return true;
      },
    };
    expect(validateEntityLabel("The And", { lexicon: lx })).toEqual({
      valid: false,
      reason: "function-word-run",
    });
    expect(seen).toEqual(["the", "and"]);
  });

  test("the typed creation error carries the new reason", () => {
    try {
      assertValidEntityLabel("MEETING NOTES", { lexicon: lexiconOf(COMMON) });
      throw new Error("expected assertValidEntityLabel to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidEntityLabelError);
      expect((err as InvalidEntityLabelError).reason).toBe("shouted-heading");
    }
  });

  test("entityMatchForms drops forms the grown verdicts refuse", () => {
    const opts = { lexicon: lexiconOf(COMMON) };
    expect(entityMatchForms(["MEETING NOTES", "The And", "Ada", "foo_bar"], opts)).toEqual([
      "ada",
      "foo_bar",
    ]);
  });
});

describe("validateEntityLabel - v1.79.0 byte identity with lexicon null or absent", () => {
  const DENYLIST = new Set([normalizeEntityName("Blocked Name")]);
  // One row per v1.79.0 verdict, plus caseful labels that the grown
  // verdicts WOULD refuse behind a lexicon - all must stay valid without one.
  const ROWS: ReadonlyArray<readonly [string, EntityLabelValidation]> = [
    ["Ada", { valid: true }],
    ["MEETING NOTES", { valid: true }],
    ["The And", { valid: true }],
    ["THE AND", { valid: true }],
    ["the and", { valid: true }],
    ["Node.js", { valid: true }],
    ["", { valid: false, reason: "empty" }],
    ["a".repeat(ENTITY_LABEL_MAX_LENGTH + 1), { valid: false, reason: "too-long" }],
    ["$$$", { valid: false, reason: "no-letter-or-digit" }],
  ];

  test("every v1.79.0 verdict is unchanged with no options", () => {
    for (const [label, expected] of ROWS) {
      expect(validateEntityLabel(label)).toEqual(expected);
    }
  });

  test("every v1.79.0 verdict is unchanged with an empty options object", () => {
    for (const [label, expected] of ROWS) {
      expect(validateEntityLabel(label, {})).toEqual(expected);
    }
  });

  test("every v1.79.0 verdict is unchanged with lexicon: null", () => {
    for (const [label, expected] of ROWS) {
      expect(validateEntityLabel(label, { lexicon: null })).toEqual(expected);
    }
  });

  test("the denylisted verdict is unchanged with lexicon: null beside the denylist", () => {
    expect(validateEntityLabel("blocked name", { denylist: DENYLIST, lexicon: null })).toEqual({
      valid: false,
      reason: "denylisted",
    });
    expect(validateEntityLabel("Allowed", { denylist: DENYLIST, lexicon: null })).toEqual({
      valid: true,
    });
  });
});
