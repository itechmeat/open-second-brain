/**
 * The deterministic check of a rule about the person
 * (`rule-subject.ts`), against the ways round it and the false refusals
 * a review found: the personal-project facet, text normalisation, the
 * owner's sentence, the scope and the owner's own words in the later
 * check; dates, plain words in backticks, the owner's own site, short
 * project names.
 */
import { describe, expect, test } from "bun:test";

import {
  holdsOwnerSentence,
  misfiledPersonRules,
  personRuleProblem,
  type RuleSubject,
} from "../../../src/core/brain/rule-subject.ts";

const PROJECTS = ["Beta Shop", "open-second-brain", "ui", "Go"];

describe("ways round the check", () => {
  test("the personal-project facet does not let a known project through without the owner's words", () => {
    expect(
      personRuleProblem(["In Beta Shop, always ship on Fridays."], "personal-project", PROJECTS),
    ).toContain("Beta Shop");
    // The owner's own sentence naming it lets it stand.
    expect(
      personRuleProblem(["Runs Beta Shop as a hobby."], "personal-project", PROJECTS, {
        ownerSentence: "I run Beta Shop as my hobby on weekends",
      }),
    ).toBe(null);
  });

  test.each([
    ["Works on Beta\u200B Shop in the evenings.", "Beta Shop"],
    ["Works on Beta\u00ADShop and more.", "Beta Shop"],
    ["Keep open second brain notes short.", "open-second-brain"],
    ["Keep open_second_brain notes short.", "open-second-brain"],
  ])("normalised text still names the project: %s", (text, project) => {
    expect(personRuleProblem([text], "working-style", PROJECTS)).toContain(project);
  });

  test.each([
    ["Open https://\nexample.org/guide first.", "a link"],
    ["Keep notes under /home/me/\nnotes always.", "a path"],
    ["Open https\u200B://example.org first.", "a link"],
  ])(
    "a link or path broken by a line or an invisible character is still found: %j",
    (text, what) => {
      expect(personRuleProblem([text], "working-style", [])).toBe(`it holds ${what}`);
    },
  );

  test("a made-up sentence in raw is not the owner's sentence", () => {
    const principle = "Answer in short sentences without preamble.";
    expect(holdsOwnerSentence("lorem ipsum dolor sit", principle)).toBe(false);
    expect(holdsOwnerSentence(principle, principle)).toBe(false);
    expect(holdsOwnerSentence("please keep answers short, no preamble", principle)).toBe(true);
  });

  test("the later check reads the scope too, and never holds back the owner's own words", () => {
    const subject = (preference: string): RuleSubject =>
      ({
        preference,
        about: "person",
        facet: "working-style",
        project: null,
        authority: "agent",
        agent: "agent-a",
        recordId: `rec-${preference}`,
        quarantine: null,
      }) as unknown as RuleSubject;
    const subjects = new Map([
      ["pref-scope", subject("pref-scope")],
      ["pref-owner", subject("pref-owner")],
    ]);
    const found = misfiledPersonRules(
      subjects,
      new Map([
        ["pref-scope", { principle: "Write plainly.", scope: "Beta Shop", ownerWords: false }],
        ["pref-owner", { principle: "Works on Beta Shop at night.", scope: "", ownerWords: true }],
      ]),
      PROJECTS,
    );
    expect(found.map((f) => f.preference)).toEqual(["pref-scope"]);
  });
});

describe("honest rules about the person are not refused", () => {
  test.each([
    "Born on 01.05.1990, celebrates quietly.",
    "Since 12.12.2026 prefers written updates.",
    "Use `plain words` instead of jargon.",
    "Goes for a run before work, ui or no ui.",
    "Likes to go hiking on weekends.",
  ])("%s", (text) => {
    expect(personRuleProblem([text], "working-style", PROJECTS)).toBe(null);
  });

  test("an identity rule may give the owner's own site or profile", () => {
    expect(personRuleProblem(["My site is https://example.org"], "identity", PROJECTS)).toBe(null);
    expect(personRuleProblem(["My profile: github.com/someone"], "identity", PROJECTS)).toBe(null);
    // A repository is still machine text.
    expect(
      personRuleProblem(["Code at github.com/someone/repo.git"], "identity", PROJECTS),
    ).not.toBe(null);
    // And a link is machine text in any other facet.
    expect(personRuleProblem(["Read https://example.org"], "tone", PROJECTS)).not.toBe(null);
  });

  test("a command line in backticks is still refused", () => {
    expect(personRuleProblem(["Run `git push --force` never."], "working-style", [])).not.toBe(
      null,
    );
    expect(personRuleProblem(["Start with `bun test` always."], "working-style", [])).not.toBe(
      null,
    );
  });

  test("a short project name counts only written as the project writes it", () => {
    expect(personRuleProblem(["Works on Go services."], "working-style", PROJECTS)).toContain("Go");
    expect(personRuleProblem(["Works on the UI team."], "working-style", ["UI"])).toContain("UI");
  });
});
