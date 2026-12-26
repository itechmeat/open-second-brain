/**
 * A frontmatter key that nearly says `visibility`, or nearly names one of the
 * informal keys and holds a closing value. Such a page is open to every reader
 * while its author believes it closed, so the write is refused by name.
 *
 * The expected answer of the property is computed here from the words of the
 * rule, with a plain recursive count of edits, and not with the function the
 * product uses.
 */

import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";

import {
  misspelledVisibilityKey,
  PRIVACY_DENY_MARKER_VALUES,
  PRIVACY_MARKER_KEYS,
} from "../../src/core/paths/index.ts";
import type { FrontmatterMap } from "../../src/core/text/index.ts";
import { codePointsMatching } from "../helpers/unicode-samples.ts";

const RUNS = 2000;
const VISIBILITY = "visibility";
/** How a slip of two edits begins. */
const VISIBILITY_BEGINNINGS = ["vis", "viz", "vsi"];
const OPEN_VALUE = "by bus";

/** The key a map of one entry misses, or null. */
function missed(key: string, value: FrontmatterMap[string] = "private"): string | null {
  const found = misspelledVisibilityKey({ [key]: value });
  if (found !== null) expect(found.key).toBe(key);
  return found?.meant ?? null;
}

/** The fewest letters added, left out, replaced or swapped with a neighbour between two words. */
function edits(left: string, right: string): number {
  const known = new Map<string, number>();
  const between = (l: number, r: number): number => {
    if (l === 0 || r === 0) return l + r;
    const at = `${l}/${r}`;
    const before = known.get(at);
    if (before !== undefined) return before;
    const ways = [
      between(l - 1, r) + 1,
      between(l, r - 1) + 1,
      between(l - 1, r - 1) + (left[l - 1] === right[r - 1] ? 0 : 1),
    ];
    if (l > 1 && r > 1 && left[l - 1] === right[r - 2] && left[l - 2] === right[r - 1]) {
      ways.push(between(l - 2, r - 2) + 1);
    }
    const fewest = Math.min(...ways);
    known.set(at, fewest);
    return fewest;
  };
  return between(left.length, right.length);
}

/** The rule in its own words. */
function expected(key: string, closes: boolean): string | null {
  const word = key.toLowerCase();
  const away = edits(word, VISIBILITY);
  const slip = VISIBILITY_BEGINNINGS.some((letters) => word.startsWith(letters));
  if (away === 1 || (away === 2 && slip)) return VISIBILITY;
  if (!closes || PRIVACY_MARKER_KEYS.includes(word)) return null;
  return PRIVACY_MARKER_KEYS.find((known) => edits(word, known) === 1) ?? null;
}

type Edit = { readonly kind: "add" | "drop" | "replace" | "swap"; at: number; letter: string };

function edited(word: string, { kind, at, letter }: Edit): string {
  const place = word.length === 0 ? 0 : at % word.length;
  const before = word.slice(0, place);
  const after = word.slice(place + 1);
  switch (kind) {
    case "add":
      return before + letter + word.slice(place);
    case "drop":
      return before + after;
    case "replace":
      return before + letter + after;
    case "swap":
      return before + after.slice(0, 1) + word.slice(place, place + 1) + after.slice(1);
  }
}

const anEdit: fc.Arbitrary<Edit> = fc.record({
  kind: fc.constantFrom("add" as const, "drop" as const, "replace" as const, "swap" as const),
  at: fc.nat({ max: 40 }),
  letter: fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz_-0"),
});

const aCase = fc.func(fc.boolean());

/** Known keys with up to four edits, ordinary words, and any short word. */
const aKey = fc
  .oneof(
    fc
      .tuple(
        fc.constantFrom(VISIBILITY, ...PRIVACY_MARKER_KEYS),
        fc.array(anEdit, { minLength: 0, maxLength: 4 }),
      )
      .map(([word, changes]) => changes.reduce(edited, word)),
    fc.constantFrom("visible", "visibles", "visibility_scope", "viability", "disability"),
    fc.constantFrom("visablity", "vizability", "vsibilty", "usability"),
    fc.constantFrom("usability", "divisibility", "invisibility", "title", "tags", "status", "id"),
    fc.stringMatching(/^[a-z_]{1,14}$/),
  )
  .filter((key) => key !== "");

describe("the table of misspelled keys", () => {
  test("a key one edit from visibility is refused, whatever its value", () => {
    for (const key of ["visibilty", "visiblity", "isibility", "visibilityy", "vsibility"]) {
      for (const value of ["private", "public", "", ["team"], 3, true]) {
        expect([key, missed(key, value as FrontmatterMap[string])]).toEqual([key, VISIBILITY]);
      }
    }
  });

  test("a key two edits away is refused when it begins as visibility does", () => {
    for (const key of ["visiblty", "visibiltiy", "visibillityy", "visibilities"]) {
      const near = edits(key, VISIBILITY) <= 2;
      expect([key, missed(key)]).toEqual([key, near ? VISIBILITY : null]);
    }
    expect(missed("visiblty")).toBe(VISIBILITY);
    for (const key of ["visablity", "vizability", "vsibilty", "visbilty"]) {
      expect([key, edits(key, VISIBILITY), missed(key)]).toEqual([key, 2, VISIBILITY]);
    }
    // Two edits, but another beginning: a word of its own.
    expect([edits("viability", VISIBILITY), missed("viability")]).toEqual([2, null]);
  });

  test("ordinary words are accepted", () => {
    const words = ["visible", "visibles", "visibility_scope", "viability", "disability"];
    for (const key of [...words, "usability", "divisibility", "invisibility", "title", "tags"]) {
      expect([key, missed(key)]).toEqual([key, null]);
    }
  });

  test("the exact keys are accepted in any case of their letters and with spaces around them", () => {
    for (const key of [VISIBILITY, ...PRIVACY_MARKER_KEYS]) {
      const capital = key[0]!.toUpperCase() + key.slice(1);
      for (const spelled of [key, key.toUpperCase(), capital, ` ${key} `]) {
        expect([spelled, missed(spelled)]).toEqual([spelled, null]);
      }
    }
  });

  test("the case of letters does not count in a misspelled key", () => {
    expect(missed("Visiblity")).toBe(VISIBILITY);
    expect(missed("VISIBLITY")).toBe(VISIBILITY);
    expect(missed("Sensitvity", "Confidential")).toBe("sensitivity");
  });

  test("a near miss of an informal key counts only with a value that closes a page", () => {
    const near = { acces: "access", confidentialty: "confidentiality", sensitvity: "sensitivity" };
    for (const [key, meant] of Object.entries(near)) {
      for (const value of PRIVACY_DENY_MARKER_VALUES) {
        expect(missed(key, value)).toBe(meant);
        expect(missed(key, ["team", ` ${value.toUpperCase()} `])).toBe(meant);
      }
      for (const value of [OPEN_VALUE, "", [], ["team"], 1, false]) {
        expect(missed(key, value as FrontmatterMap[string])).toBeNull();
      }
    }
    // Two edits are not measured against an informal key.
    expect(missed("accs")).toBeNull();
    expect(missed("sensitvty")).toBeNull();
  });

  test("an accented letter in place of a plain one is one edit, composed or not", () => {
    expect(missed("visibilité")).toBe(VISIBILITY);
    expect(missed("visibilité".normalize("NFD"))).toBe(VISIBILITY);
    expect(missed("sensitivité")).toBe("sensitivity");
    expect(missed("sensitivité".normalize("NFD"))).toBe("sensitivity");
    expect(missed("médiation")).toBeNull();
  });

  test("a letter of two UTF-16 units and a letter whose mark survives composition are one letter", () => {
    const [wide] = codePointsMatching(/\p{L}/u, 1, 0x10000);
    const [mark] = codePointsMatching(/\p{Mn}/u, 1, 0x0300 + 0x20);
    const marked = `x${mark}`;
    expect(wide!.length).toBe(2);
    expect(marked.normalize("NFC").length).toBe(2);
    for (const letter of [wide!, marked]) {
      expect(missed(`sensitivit${letter}`)).toBe("sensitivity");
      expect(missed(`${letter}isibility`)).toBe(VISIBILITY);
      expect(missed(`${letter}${letter}sibility`)).toBeNull();
    }
  });

  test("the finding names the written key, the one it misses, and the first of several", () => {
    const found = misspelledVisibilityKey({ title: "T", visiblity: "private", acces: "private" });
    expect(found).toMatchObject({ key: "visiblity", meant: VISIBILITY });
    expect(found!.message).toContain('"visiblity"');
    expect(found!.message).toContain('did you mean "visibility"?');
    expect(misspelledVisibilityKey({})).toBeNull();
  });

  test("a misspelled key beside the exact one is still refused", () => {
    expect(misspelledVisibilityKey({ visibility: "private", visiblity: "team" })?.key).toBe(
      "visiblity",
    );
  });

  test("a very long key is judged without measuring it", () => {
    expect(missed("visib".repeat(200_000))).toBeNull();
  });
});

/** The words of the specification, in lower case and with a closing value, on every run. */
const NAMED_WORDS = ["visiblty", "visibles", "visible"].map(
  (key): [string, () => boolean, boolean] => [key, () => false, true],
);

test("for every key and value the answer is the one the words of the rule give", async () => {
  await fc.assert(
    fc.property(aKey, aCase, fc.boolean(), (key, upper, closes) => {
      const spelled = [...key].map((ch) => (upper(ch) ? ch.toUpperCase() : ch)).join("");
      const found = misspelledVisibilityKey({ [spelled]: closes ? "private" : OPEN_VALUE });
      expect([spelled, found?.meant ?? null]).toEqual([spelled, expected(spelled, closes)]);
    }),
    { numRuns: RUNS, examples: NAMED_WORDS },
  );
});
