/**
 * `brain_hygiene` below local reach. A finding over several pages, or one
 * that quotes what they say, is built from the pages the caller may read:
 * one private member neither adds itself to the finding nor makes the
 * finding about the readable ones disappear, and a claim taken from a
 * private page is not quoted.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  notePage,
  type Pages,
  type PrivateEntryPair,
  preferencePage,
  privateEntryPair,
  remoteAnswers,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
let pair: PrivateEntryPair | null = null;

afterEach(() => {
  pair?.remove();
  pair = null;
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

const reserved = true;
const principle = "Write short sentences in every weekly report.";
const claim = (value: string, source: string, day: string): string =>
  `${JSON.stringify({
    v: 1,
    ts: `2026-05-${day}T00:00:00Z`,
    agent: "tester",
    entity: "launch",
    aspect: "date",
    value,
    valueKind: "text",
    source,
  })}\n`;

interface Case {
  readonly detector: string;
  readonly title: string;
  readonly shared: Pages;
  readonly reserved: Pages;
  /** Findings of the detector a remote caller still gets. */
  readonly remoteFindings: number;
  /** What the local answer over the vault with the entry has to hold. */
  readonly localNames: ReadonlyArray<string>;
}

/** A page derived from `source`, whose recorded content is not what the source holds. */
const derivedPage = (source: string, fields = ""): string =>
  `---\n${fields}source_paths: ["${source}"]\nsource_hashes: ["${"0".repeat(64)}"]\n---\n\nDerived.\n`;

const CASES: ReadonlyArray<Case> = [
  {
    detector: "freshness",
    title: "a changed private source of a readable derived page",
    shared: { "Notes/derived.md": derivedPage("Notes/hidden.md") },
    reserved: { "Notes/hidden.md": notePage("Changed.", { reserved }) },
    remoteFindings: 1,
    localNames: ["1 changed, 0 missing source(s)"],
  },
  {
    detector: "freshness",
    title: "a stale private page whose name holds a character that ends a reference",
    shared: { "Notes/a.md": notePage("One.") },
    reserved: { "Notes/C# derived.md": derivedPage("Notes/a.md", "visibility: [private]\n") },
    remoteFindings: 0,
    localNames: ["Notes/C# derived.md"],
  },
  {
    detector: "dedup",
    title: "a private file with the id of a readable preference",
    shared: { "Brain/preferences/pref-aa.md": preferencePage("pref-aa") },
    reserved: { "Brain/preferences/pref-hidden.md": preferencePage("pref-aa", { reserved }) },
    remoteFindings: 0,
    localNames: ["Near-duplicate preferences pref-aa and pref-aa"],
  },
  {
    detector: "dedup",
    title: "private near-duplicates that would fill the list",
    shared: {
      "Brain/preferences/pref-ya.md": preferencePage("pref-ya", { topic: "tone", principle }),
      "Brain/preferences/pref-yb.md": preferencePage("pref-yb", { topic: "tone", principle }),
    },
    reserved: Object.fromEntries(
      Array.from({ length: 12 }, (_, n) => [
        `Brain/preferences/pref-hidden-${n}.md`,
        preferencePage(`pref-hidden-${n}`, { reserved, topic: "tone", principle }),
      ]),
    ),
    remoteFindings: 1,
    localNames: ["pref-hidden-0"],
  },
  {
    detector: "slug-collisions",
    title: "a private note beside two of one slug",
    shared: { "Notes/plan.md": notePage("One."), "Notes/plan-2.md": notePage("Two.") },
    reserved: { "Notes/plan-3.md": notePage("Three.", { reserved }) },
    remoteFindings: 1,
    localNames: ["Notes/plan-3.md"],
  },
  {
    detector: "slug-collisions",
    title: "a private note whose name holds a character that ends a reference",
    shared: { "Notes/C# plan.md": notePage("One."), "Notes/C# plan-2.md": notePage("Two.") },
    reserved: { "Notes/C# plan-3.md": notePage("Three.", { reserved }) },
    remoteFindings: 1,
    localNames: ["Notes/C# plan-3.md"],
  },
  {
    detector: "tags",
    title: "a private note of such a name that spells a tag its own way",
    shared: { "Notes/a.md": notePage("#Launch"), "Notes/b.md": notePage("#launch") },
    reserved: { "Notes/C# hidden.md": notePage("#LAUNCH", { reserved }) },
    remoteFindings: 1,
    localNames: ["#LAUNCH"],
  },
  {
    detector: "frontmatter-tags",
    title: "a private note of such a name with the malformed tag of a readable one",
    shared: { "Notes/a.md": '---\ntags: ["two words"]\n---\n\nText.\n' },
    reserved: {
      "Notes/C# hidden.md": '---\nvisibility: [private]\ntags: ["two words"]\n---\n\nText.\n',
    },
    remoteFindings: 1,
    localNames: ["Notes/C# hidden.md"],
  },
  {
    detector: "usefulness",
    title: "an unused private file with the id of a readable preference",
    shared: { "Brain/preferences/pref-aa.md": preferencePage("pref-aa") },
    reserved: {
      "Brain/preferences/pref-hidden.md": preferencePage("pref-aa", { reserved }).replace(
        "_applied_count: 1",
        "_applied_count: 0",
      ),
    },
    remoteFindings: 0,
    localNames: ["Preference pref-aa has no recall"],
  },
  {
    detector: "tags",
    title: "a private note that spells a tag its own way",
    shared: { "Notes/a.md": notePage("#Launch"), "Notes/b.md": notePage("#launch") },
    reserved: { "Notes/hidden.md": notePage("#LAUNCH", { reserved }) },
    remoteFindings: 1,
    localNames: ["#LAUNCH"],
  },
  {
    detector: "frontmatter-tags",
    title: "a private note with the malformed tag of a readable one",
    shared: { "Notes/a.md": '---\ntags: ["two words"]\n---\n\nText.\n' },
    reserved: {
      "Notes/hidden.md": '---\nvisibility: [private]\ntags: ["two words"]\n---\n\nText.\n',
    },
    remoteFindings: 1,
    localNames: ["Notes/hidden.md"],
  },
  {
    detector: "conflicts",
    title: "a claim taken from a private note",
    shared: {
      "Notes/a.md": notePage("Launch in May."),
      "Brain/truth/claims.device-a.jsonl": claim("may", "[[Notes/a]]", "01"),
    },
    reserved: {
      "Notes/hidden.md": notePage("Launch in July.", { reserved }),
      "Brain/truth/claims.device-b.jsonl": claim("reserved-july", "[[Notes/hidden]]", "02"),
    },
    remoteFindings: 0,
    localNames: ["reserved-july"],
  },
];

describe("brain_hygiene builds a finding from the pages the caller may read", () => {
  for (const { detector, title, shared, reserved: hidden, remoteFindings, localNames } of CASES) {
    test(`${detector}: ${title}`, async () => {
      pair = privateEntryPair(shared, hidden);
      const args = { mode: "scan", detectors: [detector] };
      const { withEntry, withoutEntry } = await remoteAnswers(pair, "brain_hygiene", args);
      // A freshness id is a digest over the absolute path of the page, which
      // differs between the two vaults.
      const masked = (answer: string): string => answer.replace(/"freshness:[0-9a-f]+"/g, '"<ID>"');
      expect(masked(withEntry)).toBe(masked(withoutEntry));
      expect(JSON.parse(withEntry).findings).toHaveLength(remoteFindings);
      const local = await toolAnswer(pair.withEntry, "brain_hygiene", args, true);
      for (const name of localNames) expect(local).toContain(name);
    });
  }

  test.each([
    ["tags", "#hidden-tag"],
    ["frontmatter-tags", "two words"],
  ])("%s: a file that is no text is not there", async (detector, tag) => {
    pair = privateEntryPair({ "Notes/a.md": notePage("#open") }, {});
    const text = '---\ntags: ["two words"]\n---\n\n#hidden-tag ';
    writeFileSync(
      join(pair.withEntry.vault, "VAULT.md"),
      Buffer.concat([Buffer.from(text), Buffer.from([0xe9, 0x0a])]),
    );
    const args = { mode: "scan", detectors: [detector] };
    const { withEntry, withoutEntry } = await remoteAnswers(pair, "brain_hygiene", args);
    expect(withEntry).toBe(withoutEntry);
    const local = await toolAnswer(pair.withEntry, "brain_hygiene", args, true);
    expect(local).toContain(tag);
    expect(local).toContain("VAULT.md");
  });

  test("a collision keeps the folder and the shared beginning of the names", async () => {
    const signal = (id: string): string => notePage(id);
    pair = privateEntryPair(
      {
        "Brain/reports/src-plan-one.md": signal("One."),
        "Brain/reports/src-plan-one-2.md": signal("Two."),
      },
      { "Notes/hidden.md": notePage("Hidden.", { reserved }) },
    );
    const args = { mode: "scan", detectors: ["slug-collisions"] };
    const evidence = (answer: string): unknown =>
      JSON.parse(answer).findings.map((each: { evidence: unknown }) => each.evidence);
    const local = evidence(await toolAnswer(pair.withEntry, "brain_hygiene", args, true));
    expect(local).toMatchObject([{ stem: "src-plan-one", directory: "Brain/reports" }]);
    expect(evidence(await toolAnswer(pair.withEntry, "brain_hygiene", args, false))).toEqual(local);
  });
});
