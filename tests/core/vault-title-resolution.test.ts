/**
 * The shared title-slug resolvers keep every ASCII value on its old slug
 * without reading anything, and a slug that sits inside a longer name keeps
 * the stem a device name such as `CON` always had.
 */

import { describe, expect, test } from "bun:test";

import {
  claimedTitleSlot,
  isIdentitySuffixedStem,
  isTitleSlug,
  legacySlugForms,
  locateSuffixedTitleStem,
  locateTitledPage,
  resolveSuffixedTitleSlug,
  resolveTitleSlug,
} from "../../src/core/vault.ts";
import { hasTitleWords, slugify, titleKeySlug, titleSlug } from "../../src/core/text/index.ts";
import {
  capitalised,
  letterWithLastingMark,
  wordsOutsideLatin,
} from "../helpers/unicode-samples.ts";

// Samples built from Unicode properties, not words of a language.
/** A lowercase word of cased letters outside the Latin script, and its capitalised title. */
const [CASED_WORD] = wordsOutsideLatin(1, 4, "lower") as [string];
const CASED_TITLE = capitalised(CASED_WORD);
/**
 * A title of four ideographs (a script written without word spaces), and
 * its two halves; the first half also names a folder.
 */
const [IDEOGRAPH_LEFT, IDEOGRAPH_RIGHT] = wordsOutsideLatin(2, 2, "ideograph") as [string, string];
const IDEOGRAPH_TITLE = `${IDEOGRAPH_LEFT}${IDEOGRAPH_RIGHT}`;

const ASCII = [
  "release",
  "Hello, World",
  "  --Mixed_Case 42 / v2.1--  ",
  "a".repeat(200),
  "CON",
  "nul",
  "Com1",
  "@",
  "",
];

describe("titleKeySlug", () => {
  test("an ASCII value, a device name included, gets exactly the slug slugify gives it", () => {
    for (const value of ASCII) expect(titleKeySlug(value)).toBe(slugify(value));
  });

  test("letters of any script stay, as in titleSlug", () => {
    expect(titleKeySlug(`${CASED_TITLE} release`)).toBe(titleSlug(`${CASED_TITLE} release`));
    expect(titleKeySlug(`${CASED_TITLE} release`)).toBe(`${CASED_WORD}-release`);
    expect(titleKeySlug(`${IDEOGRAPH_TITLE} CON`)).toBe(`${IDEOGRAPH_TITLE}-con`);
  });
});

describe("hasTitleWords", () => {
  test("is asked of the value, so a literal fallback-shaped title has words", () => {
    expect(hasTitleWords("unnamed-deadbeef")).toBe(true);
    // Caseless letters outside the Latin script, the first with a
    // combining mark NFC keeps, before a Latin word.
    const [caseless] = wordsOutsideLatin(1, 3, "caseless") as [string];
    expect(hasTitleWords(`${letterWithLastingMark().text}${caseless} Postgres`)).toBe(true);
    expect(hasTitleWords("!!! ---")).toBe(false);
    expect(hasTitleWords("❤️")).toBe(false);
  });
});

describe("resolveTitleSlug", () => {
  test("an ASCII value is answered without asking for any stored title", () => {
    for (const value of ASCII.filter((v) => titleSlug(v) === slugify(v))) {
      const asked: string[] = [];
      const slug = resolveTitleSlug(value, (s) => {
        asked.push(s);
        return ["anything"];
      });
      expect(slug).toBe(slugify(value));
      expect(asked).toEqual([]);
    }
  });
});

describe("resolveSuffixedTitleSlug", () => {
  test("an ASCII value, CON included, keeps its old stem and probes nothing", () => {
    for (const value of ASCII) {
      const probed: string[] = [];
      const stem = resolveSuffixedTitleSlug(value, "abc123", (s) => {
        probed.push(s);
        return true;
      });
      expect(stem).toBe(`${slugify(value)}-abc123`);
      expect(probed).toEqual([]);
    }
  });

  for (const [how, stored, typed] of [
    ["NFD then, NFC now", `${IDEOGRAPH_LEFT}/Cafe\u0301.md`, `${IDEOGRAPH_LEFT}/Café.md`],
    ["NFC then, NFD now", `${IDEOGRAPH_LEFT}/Café.md`, `${IDEOGRAPH_LEFT}/Cafe\u0301.md`],
  ] as const) {
    test(`the page under the old slug of another Unicode form is the record (${how})`, () => {
      const old = `${slugify(stored)}-abc123`;
      expect(slugify(typed)).not.toBe(slugify(stored));
      expect(resolveSuffixedTitleSlug(typed, "abc123", (s) => s === old)).toBe(old);
    });
  }

  test("probes the NFD spelling of its current suffixed stem", () => {
    const fresh = `${titleKeySlug("Café plan")}-abc123`;
    const nfd = fresh.normalize("NFD");
    expect(resolveSuffixedTitleSlug("Café plan", "abc123", (stem) => stem === nfd)).toBe(nfd);
  });
});

test("an identity-suffixed NFD spelling remains a listed title slug", () => {
  const base = titleKeySlug("é".repeat(64));
  const nfd = `${base.normalize("NFD")}-abcdef`;
  expect(isTitleSlug(nfd.slice(0, -7))).toBe(true);
  expect(isIdentitySuffixedStem(nfd)).toBe(true);
});

describe("legacySlugForms", () => {
  test("names the old slug of every Unicode form and spacing, once each", () => {
    expect(legacySlugForms("Café plan")).toEqual(["caf-plan", "cafe-plan"]);
    expect(legacySlugForms(`${IDEOGRAPH_LEFT}   ${IDEOGRAPH_RIGHT}`)).toContain(
      slugify(`${IDEOGRAPH_LEFT} ${IDEOGRAPH_RIGHT}`),
    );
    expect(legacySlugForms("Ship the parser")).toEqual(["ship-the-parser"]);
  });
});

/** A lookup over `pages` (slug to stored title) that records every slug it reads. */
function lookup(pages: Record<string, string>, reads: string[] = []) {
  return {
    read: (slug: string) => {
      reads.push(slug);
      return pages[slug] ?? null;
    },
    titleOf: (title: string) => title,
  };
}

const withheld = (): boolean => false;

describe("locateTitledPage reads", () => {
  test("an ASCII listed slug reads its page once, whatever title it stores", () => {
    const reads: string[] = [];
    const located = locateTitledPage(
      "ship-the-parser",
      lookup({ "ship-the-parser": "Ship the parser" }, reads),
    );
    expect(located).toEqual({ slug: "ship-the-parser", page: "Ship the parser" });
    expect(reads).toEqual(["ship-the-parser"]);
  });

  test("an absent ASCII listed slug reads nothing more", () => {
    const reads: string[] = [];
    expect(locateTitledPage("ship-the-parser", lookup({}, reads)).page).toBeNull();
    expect(reads).toEqual(["ship-the-parser"]);
  });

  test("a value that is a slug and a stored title reaches the title's record", () => {
    const pages = {
      [IDEOGRAPH_TITLE]: `${IDEOGRAPH_TITLE}!`,
      [slugify(IDEOGRAPH_TITLE)]: IDEOGRAPH_TITLE,
    };
    expect(locateTitledPage(IDEOGRAPH_TITLE, lookup(pages, []))).toEqual({
      slug: slugify(IDEOGRAPH_TITLE),
      page: IDEOGRAPH_TITLE,
    });
  });
});

describe("locateTitledPage by the slug a title keys to", () => {
  test("reads only the old slugs: the Latin-only one and the hashed ones", () => {
    // Three words of caseless letters outside the Latin script: no Latin letter at all.
    const title = wordsOutsideLatin(3, 6, "caseless").join(" ");
    const pages = {
      [slugify(title)]: title,
      "ship-the-parser": "Ship the parser",
      "release-notes": "Release notes",
    };
    const reads: string[] = [];
    const located = locateTitledPage(titleSlug(title), {
      ...lookup(pages, reads),
      stems: () => Object.keys(pages),
    });
    expect(located).toEqual({ slug: slugify(title), page: title });
    expect(reads.toSorted()).toEqual(
      [titleSlug(title), slugify(titleSlug(title)), slugify(title)].toSorted(),
    );
  });

  test("a keyed lookup checks all legacy spellings of the requested slug", () => {
    const title = "Cafe\u0301 plan";
    const oldStem = slugify(title);
    const pages = { [oldStem]: title };
    expect(
      locateTitledPage("café-plan", {
        ...lookup(pages),
        stems: () => Object.keys(pages),
      }),
    ).toEqual({ slug: oldStem, page: title });
  });
});

describe("claimedTitleSlot", () => {
  test("a title whose slug is another record's own new slug claims it", () => {
    expect(
      claimedTitleSlot(
        `${IDEOGRAPH_TITLE}!`,
        lookup({ [slugify(IDEOGRAPH_TITLE)]: IDEOGRAPH_TITLE }),
      ),
    ).toBe(IDEOGRAPH_TITLE);
  });

  test("a title that is another record's listed slug claims it", () => {
    expect(claimedTitleSlot("ship-the-parser", lookup({ "ship-the-parser": "Ship it" }))).toBe(
      "ship-the-parser",
    );
  });

  test("nothing stored claims nothing", () => {
    expect(claimedTitleSlot(`${IDEOGRAPH_TITLE}!`, lookup({}))).toBeNull();
  });
});

describe("locateSuffixedTitleStem", () => {
  test("the selected page withheld, under either slug, answers the new stem as withheld", () => {
    const fresh = `${titleKeySlug(CASED_TITLE)}-abc`;
    const legacy = `${slugify(CASED_TITLE)}-abc`;
    for (const present of [[fresh], [legacy]]) {
      const exists = (stem: string): boolean => present.includes(stem);
      expect(locateSuffixedTitleStem(CASED_TITLE, "abc", exists, withheld)).toEqual({
        stem: fresh,
        withheld: true,
      });
    }
    expect(locateSuffixedTitleStem(CASED_TITLE, "abc", (s) => s === legacy)).toEqual({
      stem: legacy,
      withheld: false,
    });
  });
});
