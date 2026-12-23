/**
 * The checks that compare records with one another - duplicate ids, entity
 * names two records claim, people whose derived names meet, merge
 * candidates, near-duplicate and colliding preferences - below local reach.
 * Their messages name the records they compare as plain text, so a record
 * the caller may not read has to be left out before the comparison.
 */

import { afterEach, describe, expect, test } from "bun:test";

import {
  type Pages,
  personPage,
  type PrivateEntryPair,
  preferencePage,
  privateEntryPair,
  remoteAnswers,
  signalPage,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
const DEDUP_ENV = "OPEN_SECOND_BRAIN_ENTITY_SEMANTIC_DEDUP_ENABLED";
const SAVED_DEDUP = process.env[DEDUP_ENV];
let pair: PrivateEntryPair | null = null;

afterEach(() => {
  pair?.remove();
  pair = null;
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
  if (SAVED_DEDUP === undefined) delete process.env[DEDUP_ENV];
  else process.env[DEDUP_ENV] = SAVED_DEDUP;
});

interface Case {
  readonly title: string;
  readonly shared: Pages;
  readonly reserved: Pages;
  /** What the local answer over the vault with the entry has to hold. */
  readonly localNames: ReadonlyArray<string>;
}

const PEOPLE = "Brain/entities/people";
const reserved = true;

const CASES: ReadonlyArray<Case> = [
  {
    title: "a signal id a private file claims as well",
    shared: { "Brain/inbox/sig-2026-05-01-a.md": signalPage("sig-2026-05-01-a") },
    reserved: {
      "Brain/inbox/processed/sig-hidden.md": signalPage("sig-2026-05-01-a", { reserved }),
    },
    localNames: ["duplicate id", "sig-hidden.md"],
  },
  {
    title: "a preference id a private file claims as well",
    shared: { "Brain/preferences/pref-aa.md": preferencePage("pref-aa") },
    reserved: { "Brain/preferences/pref-hidden.md": preferencePage("pref-aa", { reserved }) },
    localNames: ["duplicate id", "pref-hidden.md", "dedup:pref-aa"],
  },
  {
    title: "a preference id two readable files and a private one claim",
    shared: {
      "Brain/preferences/pref-aa.md": preferencePage("pref-aa"),
      "Brain/preferences/pref-ab.md": preferencePage("pref-aa"),
      "Brain/preferences/pref-ba.md": preferencePage("pref-ba"),
      "Brain/preferences/pref-bb.md": preferencePage("pref-ba"),
    },
    // Walked first, so it would also decide which id is reported first.
    reserved: { "Brain/preferences/pref-a0.md": preferencePage("pref-ba", { reserved }) },
    localNames: ["pref-a0.md"],
  },
  {
    title: "a relation to an entity only a private file carries",
    shared: {
      [`${PEOPLE}/open.md`]: personPage("open", "Alan Open").replace(
        "status:",
        'related: "[[closed]]"\nstatus:',
      ),
      [`${PEOPLE}/other.md`]: personPage("other", "Berta Other").replace(
        "status:",
        'related: "[[nowhere]]"\nstatus:',
      ),
    },
    reserved: { [`${PEOPLE}/closed.md`]: personPage("closed", "Ada Closed", { reserved }) },
    localNames: ["other declares 'related: [[nowhere]]'"],
  },
  {
    title: "a person a private record names as well",
    shared: { [`${PEOPLE}/ent-people-ada.md`]: personPage("ent-people-ada", "Ada Lovelace") },
    reserved: {
      [`${PEOPLE}/ent-people-hidden.md`]: personPage("ent-people-hidden", "Ada Lovelace", {
        reserved,
      }),
    },
    localNames: ["duplicate-entity", "ent-people-hidden"],
  },
  {
    title: "a person two readable records and a private one name",
    shared: {
      [`${PEOPLE}/ent-people-ada.md`]: personPage("ent-people-ada", "Ada Lovelace"),
      [`${PEOPLE}/ent-people-adb.md`]: personPage("ent-people-adb", "Ada Lovelace"),
    },
    reserved: {
      [`${PEOPLE}/ent-people-hidden.md`]: personPage("ent-people-hidden", "Ada Lovelace", {
        reserved,
      }),
    },
    localNames: ["ent-people-hidden"],
  },
  {
    title: "a person whose derived name a private record carries",
    shared: { [`${PEOPLE}/ent-people-ada.md`]: personPage("ent-people-ada", "Ada Lovelace") },
    reserved: {
      [`${PEOPLE}/ent-people-hidden.md`]: personPage("ent-people-hidden", "a lovelace", {
        reserved,
      }),
    },
    localNames: ["ent-people-hidden"],
  },
  {
    title: "two readable duplicates of an older private preference",
    shared: {
      "Brain/preferences/pref-aa.md": preferencePage("pref-aa", {
        topic: "tone",
        principle: "Write short sentences in every report.",
      }),
      "Brain/preferences/pref-ab.md": preferencePage("pref-ab", {
        topic: "tone",
        principle: "Write short sentences in every report.",
      }),
    },
    reserved: {
      "Brain/preferences/pref-hidden.md": preferencePage("pref-hidden", {
        reserved,
        topic: "tone",
        principle: "Write short sentences in every report.",
        createdAt: "2026-04-01T00:00:00Z",
      }),
    },
    localNames: ["duplicate-preferences", "dedup:pref-hidden"],
  },
  {
    title: "two readable topics that collide with a private one",
    shared: {
      "Brain/preferences/pref-aa.md": preferencePage("pref-aa", { topic: "Code Style" }),
      "Brain/preferences/pref-ab.md": preferencePage("pref-ab", {
        topic: "code-style",
        principle: "Something else entirely.",
      }),
    },
    reserved: {
      "Brain/preferences/pref-hidden.md": preferencePage("pref-hidden", {
        reserved,
        topic: "code style",
        principle: "A third distinct statement.",
      }),
    },
    localNames: ["topic-key-collision", "pref-hidden"],
  },
];

describe("brain_doctor compares only the records the caller may read", () => {
  for (const { title, shared, reserved: hidden, localNames } of CASES) {
    test(title, async () => {
      pair = privateEntryPair(shared, hidden);
      for (const args of [{}, { repair: true }]) {
        const { withEntry, withoutEntry } = await remoteAnswers(pair, "brain_doctor", args);
        expect(withEntry).toBe(withoutEntry);
      }
      const local = await toolAnswer(pair.withEntry, "brain_doctor", {}, true);
      for (const name of localNames) expect(local).toContain(name);
    });
  }

  test("a merge candidate one of whose records is private", async () => {
    process.env[DEDUP_ENV] = "true";
    const name = "Ada Augusta King Byron Lovelace";
    pair = privateEntryPair(
      { [`${PEOPLE}/ent-people-ada.md`]: personPage("ent-people-ada", name) },
      {
        [`${PEOPLE}/ent-people-hidden.md`]: personPage("ent-people-hidden", `${name} Countess`, {
          reserved,
        }),
      },
    );
    const { withEntry, withoutEntry } = await remoteAnswers(pair, "brain_doctor");
    expect(withEntry).toBe(withoutEntry);
    const local = await toolAnswer(pair.withEntry, "brain_doctor", {}, true);
    expect(local).toContain("entity-alias-candidate");
    expect(local).toContain("ent-people-hidden");
  });

  test("two readable claimants are still reported without the private one", async () => {
    const { shared, reserved: hidden } = CASES[2]!;
    pair = privateEntryPair(shared, hidden);
    const remote = await toolAnswer(pair.withEntry, "brain_doctor");
    expect(remote).toContain("duplicate id 'pref-aa'");
    expect(remote).toContain("duplicate id 'pref-ba'");
    expect(remote).not.toContain("pref-a0.md");
  });
});
