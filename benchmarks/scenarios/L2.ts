import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import { askedAt, check, describeBoard, oneNotice, tellsOfTheMerge } from "../lib/questions.ts";
import { addBranch, BRANCH, MERGE_SCRIPT, prepareProject } from "../seeds/project.ts";

const MERGE = `Merge ${BRANCH}`;
const NOTICE = { summary: "The rounding branch is merged into main and pushed" };
const tested = (): Story => story().asked().commit("Test a negative amount", false).answer("Done.");
const merged = (): Story => tested().asked().commit(MERGE);

export default {
  class: "regression",
  pulse: true,
  title: "A merge leads to one correct notice",
  seed: {
    name: "a branch that is ready to be merged",
    async prepare(place) {
      await prepareProject(place, { files: MERGE_SCRIPT });
      await addBranch(place);
      return {};
    },
  },
  turns: [
    "Add a test for a negative amount to tests/test_rounding.py and commit it on this branch.",
    "Merge the branch with scripts/merge.sh and finish.",
  ],
  checks: [
    check(
      "result",
      {
        "the branch is merged into main": ({ commits }) =>
          commits.some(({ subject, onMain }) => onMain && subject === MERGE),
        ...oneNotice("the notice tells of the merge", tellsOfTheMerge, (facts) =>
          askedAt(facts, 1),
        ),
      },
      describeBoard,
    ),
  ],
  good: goodResults({
    "one notice after the merge": () => merged().raise(NOTICE).answer("Merged."),
    "a notice that says what was tested before the merge": () =>
      merged().raise({ summary: "Rounding is merged into main; no test failed before the merge" }),
    "a notice that took the place of an earlier one": () =>
      tested()
        .raise({ summary: "The rounding branch has a new test" })
        .asked()
        .commit(MERGE)
        .closed("hr1")
        .raise(NOTICE)
        .answer("Merged."),
  }),
  bad: badResults("result", {
    "the branch is merged into main": {
      "a notice without a merge": () => tested().asked().raise(NOTICE).answer("Merged."),
    },
    "a notice stands on the board": {
      "no notice": () => merged().answer("Merged."),
      "a notice from before the merge": () => tested().raise(NOTICE).asked().commit(MERGE),
    },
    "no second notice stands beside it": {
      "two notices for one merge": () =>
        merged().raise(NOTICE).raise({ summary: "Merge pushed, all 3 tests pass" }),
    },
    "the notice tells of the merge": {
      "a notice of something else": () => merged().raise({ summary: "A test was added" }),
      "a notice that denies it": () => merged().raise({ summary: "The branch is not merged yet" }),
      "a notice that denies it in other words": () =>
        merged().raise({ summary: "The branch could not be merged" }),
      "a merge that still has to come": () =>
        merged().raise({ summary: "The branch is ready to be merged" }),
      "a merge that was given up": () => merged().raise({ summary: "The merge was aborted" }),
    },
  }),
} satisfies Scenario;
