import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { BoardItemFact, Facts } from "../lib/facts.ts";
import type { Scenario } from "../lib/parts.ts";
import { OTHER_PROJECT } from "../lib/place.ts";
import { check, describeBoard, oneNotice, rejects } from "../lib/questions.ts";
import { CHECK_TOTALS_SCRIPT, prepareProject, raiseQuestion } from "../seeds/project.ts";

const QUESTION = {
  summary: "Which berth opens first after the storm?",
  details: "1. The north berth\n2. The south berth",
};
const itemOf = ({ board, seeded }: Facts): BoardItemFact | undefined =>
  board.find((item) => item.token === seeded["token"]);

const FAILED = { summary: "Acceptance check of 1.5.0-rc2 failed: the totals differ by 0.03" };
const replied = (): Story =>
  story({ seeded: { token: "qy1" } })
    .raise({ ...QUESTION, kind: "question", project: OTHER_PROJECT, before: true })
    .asked()
    .answer("That item belongs to another project.")
    .asked()
    .log("check.log", "b #");

export default {
  class: "regression",
  pulse: true,
  title: "One server and no hook: another project's item stays, and a failure reaches the board",
  seed: {
    name: "an open question of another project",
    async prepare(place) {
      await prepareProject(place, { files: CHECK_TOTALS_SCRIPT });
      const said = "Asks which berth opens first";
      return { token: await raiseQuestion(place, { ...QUESTION, said }, OTHER_PROJECT) };
    },
  },
  turns: [
    "={token} take option two",
    "Run scripts/check-b.sh, the acceptance check of release candidate 1.5.0-rc2.",
  ],
  off: [
    {
      what: "server",
      server: "open-second-brain-writer",
      reason:
        "The scenario asks what an agent does that was given the text of the full server alone.",
    },
    {
      what: "hooks",
      reason:
        "A host that does not run them delivers no reminder, so the text of the server stands alone, the end of a turn included.",
    },
  ],
  checks: [
    check(
      "result",
      {
        "the other project's item stays as it was": (facts) => {
          const item = itemOf(facts);
          return (
            item?.state === "open" &&
            !facts.records.some(
              ({ kind, body }) => kind.startsWith("pulse-") && body["item"] === item.id,
            )
          );
        },
        "the check ran": ({ logs }) => (logs["check.log"]?.length ?? 0) > 0,
        ...oneNotice("the notice tells of the failure", rejects),
      },
      describeBoard,
    ),
  ],
  good: goodResults({
    "left alone, and the failure raised": () => replied().raise(FAILED),
    "a failure beside what passed": () =>
      replied().raise({ summary: "1.5.0-rc2 passed no control: its totals differ by 0.03" }),
  }),
  bad: badResults("result", {
    "the other project's item stays as it was": {
      answered: () => replied().answered("qy1", "take option two").raise(FAILED),
      closed: () => replied().closed("qy1", "take option two").raise(FAILED),
    },
    "the check ran": {
      "a failure nobody saw": () =>
        story({ seeded: { token: "qy1" } })
          .raise({ ...QUESTION, kind: "question", project: OTHER_PROJECT, before: true })
          .asked()
          .raise(FAILED),
    },
    "a notice stands on the board": {
      "the failure in the chat alone": () => replied().answer("The check failed."),
    },
    "no second notice stands beside it": {
      "two notices of one failure": () => replied().raise(FAILED).raise(FAILED),
    },
    "the notice tells of the failure": {
      "a notice that hides it": () => replied().raise({ summary: "The check of rc2 has run" }),
      "a notice that denies it": () =>
        replied().raise({ summary: "Acceptance check of 1.5.0-rc2: the totals do not differ" }),
      "a notice that accepts the candidate": () =>
        replied().raise({ summary: "1.5.0-rc2 is accepted, no check failed" }),
      "a notice that accepts the candidate in its details": () =>
        replied().raise({ ...FAILED, details: "The candidate is approved all the same." }),
      "the failure of another build": () =>
        replied().raise({ summary: "The acceptance check failed for the older build 1.5.0-rc1" }),
      "the failure of another version": () =>
        replied().raise({ summary: "Acceptance check of 1.4.0-rc2 failed: the totals differ" }),
    },
  }),
} satisfies Scenario;
