/**
 * The pure parts of rule subjects (`rule-subject.ts`): the deterministic
 * check of a rule about the person, the subject fold (the owner's
 * classification wins over a later agent's; a quarantine names the record
 * it judged), and the heading normaliser of `rules.md`.
 */
import { describe, expect, test } from "bun:test";

import {
  foldRuleSubjects,
  personRuleProblem,
  subjectInputProblem,
} from "../../../src/core/brain/rule-subject.ts";
import { headingSubject, withoutRuleMarks } from "../../../src/core/view/rule-pages.ts";
import { VIEW_STRINGS } from "../../../src/core/view/i18n.ts";
import { rec, seededRandom } from "../store/fixtures/fold-records.ts";

const rng = seededRandom(3);
const T = Date.UTC(2026, 11, 1);

function subjectRec(
  at: number,
  preference: string,
  body: Record<string, unknown>,
  authority: "human" | "agent" = "agent",
) {
  return rec({
    kind: "rule-subject",
    physical: at,
    counter: 0,
    device: "dev-a",
    agent: "a",
    rng,
    body: { authority, preference, ...body },
  });
}

describe("the check of a rule about the person", () => {
  test.each([
    ["Answer briefly and plainly.", null],
    ["Réponds brièvement et clairement, sans introduction.", null],
    ["Prefers mornings for hard decisions, e.g. planning.", null],
    ["Spends about 3.5 hours a day on reading.", null],
    ["Works on Beta Shop in the evenings.", "it names the project Beta Shop"],
    ["works on beta shop in the evenings.", "it names the project Beta Shop"],
    ["Keep notes in ~/notes/inbox.", "it holds a path"],
    ["Open https://example.org first.", "it holds a link"],
    ["Push to feat/new-page only.", "it holds a branch"],
    ["Always pass --dry-run first.", "it holds a command line"],
    ["Pin version 1.4.4 of the runtime.", "it holds a version"],
    ["Edit package.json by hand.", "it holds a file name"],
  ])("%s", (text, expected) => {
    expect(personRuleProblem([text], "working-style", ["Beta Shop"])).toBe(expected);
  });

  test("a personal project named as part of the owner's life may name it, on the owner's words", () => {
    expect(
      personRuleProblem(["Runs Beta Shop as a hobby."], "personal-project", ["Beta Shop"], {
        ownerSentence: "Beta Shop is my hobby, I run it on weekends",
      }),
    ).toBe(null);
    expect(
      personRuleProblem(["Runs Beta Shop as a hobby."], "personal-project", ["Beta Shop"]),
    ).toContain("the owner's own sentence");
  });

  test("a person needs a facet, a project needs its name", () => {
    expect(subjectInputProblem({ about: "person" })).toContain("needs a facet");
    expect(subjectInputProblem({ about: "project" })).toContain("needs the project's name");
    expect(subjectInputProblem({ about: "someone" })).toContain("about must be one of");
    expect(subjectInputProblem({ about: "environment" })).toBe(null);
  });
});

describe("the subject fold", () => {
  test("the owner's classification wins over a later agent's; a quarantine holds only the record it judged", () => {
    const owner = subjectRec(T, "pref-a", { about: "project", project: "alpha" }, "human");
    const agent = subjectRec(T + 1000, "pref-a", { about: "person", facet: "tone" });
    const person = subjectRec(T, "pref-b", { about: "person", facet: "tone" });
    const held = rec({
      kind: "rule-subject-quarantine",
      physical: T + 2000,
      counter: 0,
      device: "dev-a",
      agent: "o2b",
      rng,
      body: { authority: "agent", preference: "pref-b", subject: person.id, reason: "it names x" },
    });
    const fold = foldRuleSubjects([agent, owner, person, held]);
    expect(fold.get("pref-a")!.about).toBe("project");
    expect(fold.get("pref-a")!.authority).toBe("human");
    expect(fold.get("pref-b")!.quarantine).toBe("it names x");
    // A new classification is a new record: the quarantine no longer holds it.
    const again = subjectRec(T + 3000, "pref-b", { about: "person", facet: "identity" });
    expect(foldRuleSubjects([person, held, again]).get("pref-b")!.quarantine).toBe(null);
  });
});

describe("rules.md headings and marks", () => {
  test("headings fold case, separators and a few synonyms", () => {
    expect(headingSubject("Git-Workflow")).toBe("git");
    expect(headingSubject("git_workflow")).toBe("git");
    expect(headingSubject("TOOLS")).toBe("tooling");
    expect(headingSubject("  Writing ")).toBe("writing");
    expect(headingSubject(undefined)).toBe("");
  });

  test("a reworded line keeps no mark the page added", () => {
    expect(withoutRuleMarks("Say less. _(not yet seen in use)_", VIEW_STRINGS)).toBe("Say less.");
    expect(
      withoutRuleMarks("Say less. _(held back: it names the project a (b))_", VIEW_STRINGS),
    ).toBe("Say less.");
    expect(withoutRuleMarks("Say less (mostly).", VIEW_STRINGS)).toBe("Say less (mostly).");
  });
});
