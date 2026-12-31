/**
 * Which rules a receiver gets (change lighter-faster-context, design D13):
 * the pure choice. A rule is left out for a certain reason only; everything
 * in doubt is delivered.
 */
import { describe, expect, test } from "bun:test";

import {
  openRules,
  type PersonFacet,
  type ProjectTable,
  type RuleReader,
  type RuleSubject,
} from "../../../src/core/rules/index.ts";

const { chooseRules } = await openRules().groups("choice");

const subject = (about: Partial<RuleSubject>): RuleSubject => ({
  about: "environment",
  facet: null,
  project: null,
  recordId: "r",
  authority: "agent",
  agent: "a",
  quarantine: null,
  ...about,
});
const ofProject = (project: string): RuleSubject => subject({ about: "project", project });
const ofPerson = (facet: PersonFacet, quarantine: string | null = null): RuleSubject =>
  subject({ about: "person", facet, quarantine });

const TABLE: ProjectTable = {
  projects: new Map([
    ["alpha", new Set(["alpha", "shop"])],
    ["beta", new Set(["beta", "till"])],
    ["gamma", new Set(["gamma", "ledger"])],
    ["delta", new Set(["delta", "ledger"])],
  ]),
  complete: true,
};
const SUBJECTS: ReadonlyMap<string, RuleSubject> = new Map([
  ["by-key", ofProject("alpha")],
  ["by-name", ofProject("Shop")],
  ["other-key", ofProject("beta")],
  ["other-name", ofProject("Till")],
  ["unknown", ofProject("ghost")],
  ["no-letters", ofProject("---")],
  ["two-projects", ofProject("ledger")],
  ["environment", subject({})],
  ["identity", ofPerson("identity")],
  ["tone", ofPerson("tone")],
  ["personal", ofPerson("personal-project")],
  ["working", ofPerson("working-style")],
  ["held-back", ofPerson("tone", "it names the project beta")],
]);
/** One rule no subject names, beside those above. */
const IDS = ["no-subject", ...SUBJECTS.keys()];

const choose = (reader: Partial<RuleReader> = {}, table: ProjectTable = TABLE) => {
  const choice = chooseRules(IDS, SUBJECTS, table, {
    project: "alpha",
    receiver: "main",
    ...reader,
  });
  // Every rule stands in exactly one list, in the order given.
  const all = [...choice.delivered, ...choice.otherProject, ...choice.role];
  expect(all.toSorted()).toEqual(IDS.toSorted());
  for (const list of [choice.delivered, choice.otherProject, choice.role]) {
    expect(list).toEqual(IDS.filter((id) => list.includes(id)));
  }
  return choice;
};

describe("by project", () => {
  test("this project's rules come by its key and by its display name, a known other one's do not", () => {
    const { delivered, otherProject, role } = choose();
    expect(otherProject).toEqual(["other-key", "other-name"]);
    expect(role).toEqual([]);
    expect(delivered).toContain("by-key");
    expect(delivered).toContain("by-name");
  });

  test("a rule without a subject, with an unknown name or a name of two projects is delivered", () => {
    const { delivered } = choose({ project: "beta" });
    for (const id of ["no-subject", "unknown", "no-letters", "two-projects", "environment"]) {
      expect(delivered).toContain(id);
    }
  });

  test("a project no record names gets its own rules and those of no other", () => {
    const { delivered, otherProject } = choose({ project: "ghost" });
    expect(delivered).toContain("unknown");
    expect(otherProject).toEqual(["by-key", "by-name", "other-key", "other-name"]);
  });

  test("a session whose key is another project's display name gets no rule of that one's key", () => {
    const { delivered, otherProject } = choose({ project: "shop" });
    expect(otherProject).toEqual(["by-key", "other-key", "other-name"]);
    // Filed under the name itself, it may be about either.
    expect(delivered).toContain("by-name");
  });

  test("outside every project the rules of each known one are left out", () => {
    expect(choose({ project: null }).otherProject).toEqual([
      "by-key",
      "by-name",
      "other-key",
      "other-name",
    ]);
  });

  test("a session whose project is not known gets the rules of all", () => {
    expect(choose({ project: undefined }).delivered).toEqual(IDS);
  });
});

describe("by receiver", () => {
  test.each(["subagent", "child"] as const)(
    "a %s gets no rule on identity, tone or personal projects, and how the owner works",
    (receiver) => {
      const { delivered, otherProject, role } = choose({ receiver });
      expect(role).toEqual(["identity", "tone", "personal"]);
      expect(otherProject).toEqual(["other-key", "other-name"]);
      expect(delivered).toContain("working");
      // Whether it is about the owner at all is in doubt.
      expect(delivered).toContain("held-back");
    },
  );
});

test("one record that could not be read delivers every rule to every receiver", () => {
  for (const receiver of ["main", "subagent", "child"] as const) {
    for (const project of ["alpha", null]) {
      expect(choose({ receiver, project }, { ...TABLE, complete: false }).delivered).toEqual(IDS);
    }
  }
});
