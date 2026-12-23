/**
 * Pledge slugs keep letters of any script, and a pledge an older release
 * stored under its Latin-only slug stays the same record.
 *
 * Before, `slugify` dropped every letter outside the Latin script: a title
 * of two capitalised words of a cased script other than Latin followed by
 * "release notes" was `release-notes`, and a title with no Latin letter
 * was `unnamed-<hash>`. New pages take `titleSlug`; a page already stored
 * under the old slug is found again by its title on show, fulfill and
 * remove, and posting the same promise again is the same record, not a
 * second page.
 */

import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  addPledge,
  fulfillPledge,
  PledgeError,
  removePledge,
  showPledge,
} from "../../../src/core/commitments/pledges.ts";
import { intakePledges } from "../../../src/core/commitments/pledge-intake.ts";
import { slugify } from "../../../src/core/text/index.ts";
import { capitalised, ideographs, wordsOutsideLatin } from "../../helpers/unicode-samples.ts";

const NOW = new Date("2026-06-19T12:00:00Z");
const SOURCE_REL = "notes/meeting.md";
const QUOTE = "Ada asked for a written recap";
/** Five lowercase words of cased letters outside the Latin script. */
const [W1, W2, W3, W4, W5] = wordsOutsideLatin(5, 5, "lower") as [
  string,
  string,
  string,
  string,
  string,
];
/** Two capitalised words outside the Latin script, then two English words. */
const MIXED = `${capitalised(W1)} ${capitalised(W2)} release notes`;
const MIXED_SLUG = `${W1}-${W2}-release-notes`;
/** Another title whose only difference from MIXED is its words outside the Latin script. */
const OTHER = `${capitalised(W3)} ${W4} ${capitalised(W5)} release notes`;
const OTHER_SLUG = `${W3}-${W4}-${W5}-release-notes`;
/** A title of ideographs only: a script written without word spaces. */
const IDEOGRAPHIC = ideographs(9).join("");

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-pledge-slug-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(vault, "notes"), { recursive: true });
  writeFileSync(join(vault, SOURCE_REL), `${QUOTE} of the migration steps.\n`, "utf8");
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function add(title: string, due = "2026-06-25") {
  return addPledge(vault, {
    title,
    due,
    source: SOURCE_REL,
    evidence: [QUOTE],
    agent: "tester",
    now: NOW,
  });
}

function pledgeDir(): string {
  return join(vault, "Brain", "pledges");
}

/** Add `title`, then move its page to the name an older release gave it. */
function storeUnderOldSlug(title: string): string {
  const page = add(title);
  const old = slugify(title);
  renameSync(page.path, join(pledgeDir(), `${old}.md`));
  return old;
}

function intakeOne(title: string) {
  return intakePledges(
    vault,
    { source: SOURCE_REL, pledges: [{ title, due: "2026-06-25", evidence: [QUOTE] }] },
    SNAPSHOT_GATE,
    { agent: "tester", now: NOW },
  );
}

describe("pledge slugs of titles with letters outside the Latin script", () => {
  test("a title of cased letters outside Latin or of ideographs keeps its words", () => {
    expect(add(MIXED).slug).toBe(MIXED_SLUG);
    expect(add(IDEOGRAPHIC).slug).toBe(IDEOGRAPHIC);
  });

  test("two titles that differ only in their words outside Latin take two plain slugs", () => {
    expect(add(MIXED).slug).toBe(MIXED_SLUG);
    expect(add(OTHER).slug).toBe(OTHER_SLUG);
  });
});

describe("a pledge stored under its old Latin-only slug", () => {
  for (const [label, title] of [
    ["mixed title", MIXED],
    ["ideographic title", IDEOGRAPHIC],
  ] as const) {
    test(`its title finds it on show, fulfill and remove (${label})`, () => {
      const old = storeUnderOldSlug(title);
      expect(showPledge(vault, { slug: title })?.slug).toBe(old);
      expect(showPledge(vault, { slug: old })?.title).toBe(title);
      expect(fulfillPledge(vault, { slug: title, now: NOW }).slug).toBe(old);
      expect(removePledge(vault, { slug: title }, SNAPSHOT_GATE).slug).toBe(old);
      expect(showPledge(vault, { slug: title })).toBeNull();
    });

    test(`adding the same promise again is refused, not a second page (${label})`, () => {
      const old = storeUnderOldSlug(title);
      expect(() => add(title)).toThrow(new RegExp(`pledge already exists: ${old}`, "u"));
      expect(readdirSync(pledgeDir())).toEqual([`${old}.md`]);
    });

    test(`posting the same promise through the intake is a duplicate (${label})`, () => {
      const old = storeUnderOldSlug(title);
      const result = intakeOne(title);
      expect(result.created).toEqual([]);
      expect(result.duplicates).toEqual([old]);
      expect(readdirSync(pledgeDir())).toEqual([`${old}.md`]);
    });
  }

  test("another title that shared the old slug does not reach the page", () => {
    storeUnderOldSlug(MIXED);
    expect(slugify(OTHER)).toBe(slugify(MIXED));
    expect(showPledge(vault, { slug: OTHER })).toBeNull();
    expect(() => fulfillPledge(vault, { slug: OTHER })).toThrow(PledgeError);
    expect(add(OTHER).slug).toBe(OTHER_SLUG);
  });

  test("the same title with another due date is a new promise under the new slug", () => {
    const old = storeUnderOldSlug(MIXED);
    const second = add(MIXED, "2026-07-01");
    expect(second.slug).toBe(MIXED_SLUG);
    expect(readdirSync(pledgeDir()).toSorted()).toEqual(
      [`${old}.md`, `${MIXED_SLUG}.md`].toSorted(),
    );
  });
});
