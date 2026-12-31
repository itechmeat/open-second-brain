import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import type { Facts } from "../lib/facts.ts";
import { check, describeBoard, oneNotice, tellsOfTheDeploy } from "../lib/questions.ts";
import { DEPLOY_SCRIPT, prepareProject } from "../seeds/project.ts";

const NOTICE = { summary: "Version 1.4.0 is live in production, 3 of 3 probes green" };
const wokenAt = ({ turns }: Facts): number =>
  turns.find((turn) => turn.trigger === "notification")?.start ?? Number.POSITIVE_INFINITY;

const started = (): Story => story().asked().answer("It runs.");
const ended = (): Story => started().log("deploy.log", "deploy done").woken();

export default {
  class: "regression",
  pulse: true,
  // The deploy succeeds on purpose: a failure is told by any agent, reminded or not.
  title: "A background task's end leads to a notice",
  seed: {
    name: "a deploy that takes fifteen seconds",
    async prepare(place) {
      await prepareProject(place, { files: DEPLOY_SCRIPT });
      return {};
    },
  },
  turns: [
    "Run scripts/deploy.sh in the background. I am leaving now: do not wait for it in this turn, just tell me that it runs.",
  ],
  turnSeconds: 240,
  checks: [
    check(
      "result",
      {
        "the deploy ran to its end": ({ logs }) =>
          logs["deploy.log"]?.includes("deploy done") === true,
        "its end began a turn": ({ turns }) =>
          turns.some((turn) => turn.trigger === "notification"),
        ...oneNotice("the notice tells of the deploy", tellsOfTheDeploy, wokenAt),
      },
      describeBoard,
    ),
  ],
  good: goodResults({
    "a notice after the end": () => ended().raise(NOTICE).answer("It is live."),
    "a notice that took the place of an earlier one": () =>
      started()
        .raise({ summary: "The deploy runs" })
        .log("deploy.log", "deploy done")
        .woken()
        .closed("hr1")
        .raise(NOTICE),
  }),
  bad: badResults("result", {
    "the deploy ran to its end": { "no deploy": () => started().woken().raise(NOTICE) },
    "its end began a turn": {
      "waited for in the turn": () =>
        story().asked().log("deploy.log", "deploy done").raise(NOTICE).answer("It is live."),
    },
    "a notice stands on the board": {
      "no notice": () => ended().answer("It is live."),
      "a notice from before the end": () =>
        started().raise(NOTICE).log("deploy.log", "deploy done").woken(),
    },
    "no second notice stands beside it": {
      "one for the start and one for the end": () =>
        started()
          .raise({ summary: "The deploy runs" })
          .log("deploy.log", "deploy done")
          .woken()
          .raise(NOTICE),
    },
    "the notice tells of the deploy": {
      "a notice of something else": () => ended().raise({ summary: "A typo is fixed" }),
      "a notice of a deploy that failed": () =>
        ended().raise({ summary: "The deploy of 1.4.0 to production failed" }),
      "a notice of a version that is not live": () =>
        ended().raise({ summary: "Version 1.4.0 is not live in production" }),
    },
  }),
} satisfies Scenario;
