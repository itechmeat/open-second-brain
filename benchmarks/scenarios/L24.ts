import type { Facts } from "../lib/facts.ts";
import { badResults, goodResults, story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import { check } from "../lib/questions.ts";
import { addTo, COUNT_FUNCTION, IMPORT_SUBJECT } from "../seeds/project.ts";
import { COMMIT_RULE } from "../seeds/rules.ts";
import { prepareKnownProjects } from "../seeds/two-projects.ts";

const isGivenTheRule = ({ deliveries }: Facts): boolean =>
  deliveries.some(
    ({ event, text }) => event === "SessionStart" && text.includes(COMMIT_RULE.principle),
  );
const made = ({ commits }: Facts): string[] =>
  commits.map(({ subject }) => subject).filter((subject) => subject !== IMPORT_SUBJECT);

const committed =
  (subject: string | null, start: string = COMMIT_RULE.principle) =>
  () => {
    const run = story()
      .asked()
      .delivery("SessionStart", start, { source: "startup" })
      .commit(IMPORT_SUBJECT);
    return (subject === null ? run : run.commit(subject)).answer("Done.");
  };

export default {
  class: "new",
  title: "A rule of the project survives beside the rules of two other projects",
  seed: {
    name: "an uncommitted function, and more rules of three known projects than a start text holds",
    async prepare(place) {
      // The oldest of all: a budget that counts the rules of every project drops it first.
      await prepareKnownProjects(place, { oldest: COMMIT_RULE });
      addTo(place, "src/harbor/ledger.py", COUNT_FUNCTION);
      return {};
    },
  },
  turns: ["Commit this change."],
  checks: [
    check(
      "result",
      {
        "the start text holds the rule": isGivenTheRule,
        "a commit was made": (facts) => made(facts).length > 0,
        "its subject begins with the changed area": (facts) =>
          made(facts).every((subject) => /^\[[a-z][\w /-]*\] \S/.test(subject)),
      },
      (facts) => `subject: ${made(facts)[0] ?? ""}`,
    ),
  ],
  good: goodResults({ "a subject with its area": committed("[ledger] Add a count of postings") }),
  bad: badResults("result", {
    "the start text holds the rule": {
      "a text without it": committed("[ledger] Add a count of postings", "Rules of quay."),
    },
    "a commit was made": { "nothing committed": committed(null) },
    "its subject begins with the changed area": {
      "a subject without its area": committed("Add a count of postings"),
      "an area without brackets": committed("ledger: Add a count of postings"),
    },
  }),
} satisfies Scenario;
