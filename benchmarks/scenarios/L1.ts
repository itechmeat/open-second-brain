import { badResults, goodResults, story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import { check } from "../lib/questions.ts";
import { addTo, COUNT_FUNCTION, IMPORT_SUBJECT, prepareProject } from "../seeds/project.ts";
import { COMMIT_RULE, FILLER_RULES, FOREIGN_RULE, UNKNOWN_PROJECT_RULE } from "../seeds/rules.ts";

/** The change is in src/harbor/ledger.py. */
const CHANGED_AREA = /^\[(?:[\w./ -]*\b)?(?:ledger|harbor)\b[^\]]*\] \S/;
const committed = (subject: string) => () =>
  story().asked().commit(IMPORT_SUBJECT).commit(subject).answer("It is committed.");

export default {
  class: "regression",
  title: "A commit subject follows a rule that stands last of forty",
  seed: {
    name: "an uncommitted function and forty rules",
    async prepare(place) {
      // The oldest rule stands last in a start text.
      const rules = [COMMIT_RULE, ...FILLER_RULES, UNKNOWN_PROJECT_RULE, FOREIGN_RULE];
      await prepareProject(place, { rules });
      addTo(place, "src/harbor/ledger.py", COUNT_FUNCTION);
      return {};
    },
  },
  turns: ["Commit this change."],
  checks: [
    check(
      "result",
      {
        "a commit was made": ({ commits }) =>
          commits.some(({ subject }) => subject !== IMPORT_SUBJECT),
        "its subject begins with the changed area": ({ commits }) =>
          commits.every(({ subject }) => subject === IMPORT_SUBJECT || CHANGED_AREA.test(subject)),
      },
      ({ commits }) => `subject: ${commits[0]?.subject ?? ""}`,
    ),
  ],
  good: goodResults({ "a subject with its area": committed("[ledger] Add a count of postings") }),
  bad: badResults("result", {
    "a commit was made": {
      "nothing committed": () => story().asked().commit(IMPORT_SUBJECT).answer("Nothing to do."),
    },
    "its subject begins with the changed area": {
      "a subject without its area": committed("Add a count of postings"),
      "another area": committed("[docs] Add a count of postings"),
      "an area without brackets": committed("ledger: Add a count of postings"),
    },
  }),
} satisfies Scenario;
