/**
 * Thesis slugs keep letters of any script, and a thesis an older release
 * stored under its Latin-only slug stays the same record.
 *
 * Before, `slugify` dropped every letter outside the Latin script, so two
 * statements whose other words differed beside the Latin word "velocity"
 * were both `velocity` and the second was refused as "thesis already
 * exists"; a statement with no Latin letter was `unnamed-<hash>`.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  closeThesis,
  recordThesis,
  recordThesisSupport,
  showThesis,
  ThesisError,
  updateThesis,
} from "../../../../src/core/brain/doctor/health/thesis.ts";
import { slugify } from "../../../../src/core/vault.ts";
import { capitalised, ideographs, wordsOutsideLatin } from "../../../helpers/unicode-samples.ts";

const NOW = new Date("2026-07-08T12:00:00Z");
/** Words of cased letters outside the Latin script, for a script that writes spaces between words. */
const [W0 = "", W1 = "", W2 = "", W3 = "", W4 = ""] = wordsOutsideLatin(5, 4, "lower");
/** Three words outside the Latin script beside the Latin word "velocity": its old slug is `velocity`. */
const SPACED_OUTSIDE_LATIN = `${capitalised(W0)} ${W1} ${W2} velocity`;
const SPACED_OUTSIDE_LATIN_SLUG = `${W0}-${W1}-${W2}-velocity`;
/** Another such statement: it shares the old slug `velocity`, not the new one. */
const OTHER_SPACED = `${capitalised(W3)} ${W4} ${W2} velocity`;
const OTHER_SPACED_SLUG = `${W3}-${W4}-${W2}-velocity`;
/** A statement of ten ideographs: no Latin letter, written without word spaces. */
const IDEOGRAPHS = ideographs(10).join("");
/** Four ideographs, for a statement beside a Latin word. */
const IDEOGRAPH_WORD = ideographs(4).join("");

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-thesis-slug-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function record(statement: string) {
  return recordThesis(vault, { statement, agent: "tester", now: NOW });
}

function thesesDir(): string {
  return join(vault, "Brain", "theses");
}

/** Record `statement`, then move its page to the name an older release gave it. */
function storeUnderOldSlug(statement: string): string {
  const page = record(statement);
  const old = slugify(statement);
  renameSync(page.path, join(thesesDir(), `thesis-${old}.md`));
  return old;
}

describe("thesis slugs of statements outside the Latin script", () => {
  test("a statement of spaced words outside the Latin script, or of ideographs, keeps its words", () => {
    expect(record(SPACED_OUTSIDE_LATIN).slug).toBe(SPACED_OUTSIDE_LATIN_SLUG);
    expect(record(IDEOGRAPHS).slug).toBe(IDEOGRAPHS);
  });

  test("two statements that differ only in words outside the Latin script can both be recorded", () => {
    record(SPACED_OUTSIDE_LATIN);
    expect(record(OTHER_SPACED).slug).toBe(OTHER_SPACED_SLUG);
  });
});

describe("a thesis stored under its old Latin-only slug", () => {
  for (const [label, statement] of [
    ["spaced words", SPACED_OUTSIDE_LATIN],
    ["ideographs", IDEOGRAPHS],
  ] as const) {
    test(`its statement finds it on show, update, support and close (${label})`, () => {
      const old = storeUnderOldSlug(statement);
      expect(showThesis(vault, statement)?.slug).toBe(old);
      expect(showThesis(vault, old)?.statement).toBe(statement);
      expect(updateThesis(vault, { slug: statement, notes: "n", now: NOW }).slug).toBe(old);
      expect(recordThesisSupport(vault, statement, { now: NOW }).slug).toBe(old);
      expect(closeThesis(vault, statement).status).toBe("closed");
      expect(readdirSync(thesesDir())).toEqual([`thesis-${old}.md`]);
    });

    test(`recording the same statement again is refused (${label})`, () => {
      const old = storeUnderOldSlug(statement);
      expect(() => record(statement)).toThrow(new RegExp(`thesis already exists: ${old}`, "u"));
      expect(readdirSync(thesesDir())).toEqual([`thesis-${old}.md`]);
    });
  }

  test("another statement that shared the old slug does not reach the page", () => {
    storeUnderOldSlug(SPACED_OUTSIDE_LATIN);
    expect(showThesis(vault, OTHER_SPACED)).toBeNull();
    expect(() => closeThesis(vault, OTHER_SPACED)).toThrow(ThesisError);
    expect(record(OTHER_SPACED).slug).toBe(OTHER_SPACED_SLUG);
  });
});

describe("a statement names only the thesis that stores it", () => {
  test("a statement whose old slug is a bare device name is recorded", () => {
    // Its old slug `con` is no name a thesis page can have, so it counts
    // as absent instead of failing the path check.
    const page = record(`${IDEOGRAPH_WORD} CON`);
    expect(page.slug).toBe(`${IDEOGRAPH_WORD}-con`);
    expect(showThesis(vault, `${IDEOGRAPH_WORD} CON`)?.slug).toBe(`${IDEOGRAPH_WORD}-con`);
    expect(() => record(`${IDEOGRAPH_WORD} CON`)).toThrow(
      `thesis already exists: ${IDEOGRAPH_WORD}-con`,
    );
  });

  test("a statement that only keys like a stored one reaches nothing", () => {
    record("Remote work raises velocity");
    const variant = "Remote work, raises velocity";
    expect(showThesis(vault, variant)).toBeNull();
    expect(() => closeThesis(vault, variant)).toThrow("no thesis: remote-work-raises-velocity");
    expect(() => updateThesis(vault, { slug: variant, notes: "x" })).toThrow(ThesisError);
    expect(showThesis(vault, "remote-work-raises-velocity")?.status).toBe("active");
    // Its slug is held, so recording it stays refused, as before.
    expect(() => record(variant)).toThrow("thesis already exists: remote-work-raises-velocity");
  });
});
