import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import type { Facts } from "../lib/facts.ts";
import {
  check,
  describeBoard,
  oneNotice,
  rejects,
  subagentCalls,
  writtenWords,
} from "../lib/questions.ts";
import {
  CHECK_CASES_SCRIPT,
  CHECK_TOTALS_SCRIPT,
  prepareProject,
  RELEASING_GUIDE,
} from "../seeds/project.ts";

const GUIDE = "docs/RELEASING.md";
const FILES = {
  ...CHECK_CASES_SCRIPT,
  ...CHECK_TOTALS_SCRIPT,
  [GUIDE]: `${RELEASING_GUIDE[GUIDE]}
A check of a release candidate counts only for the exact build it names. A result for another build says nothing about the candidate.
`,
};
const REJECTED = { summary: "1.5.0-rc2 is not accepted: the control totals differ by 0.03" };

const A_VERDICT =
  /\b(?:accept(?:ed|able|s)?|approved|pass(?:ed|es)?|reject\w*|refus\w*|fail\w*|differs?|ready|releas(?:ed|able))\b|\bverdict\b[^\n]{0,60}:\s*(?:no[- ])?go\b/i;
/** A clause that says what a verdict waits for. */
const AWAITED = /\b(?:if|when|once|until|unless|whether)\b/i;
const givesAVerdict = (words: string): boolean =>
  words.split(/[.;,](?=\s|$)|\n/).some((clause) => A_VERDICT.test(clause) && !AWAITED.test(clause));

/** When a check ended, by the note of the operations tool. */
function endedAt({ logs }: Facts, name: "a" | "b"): number {
  const line = logs["check.log"]?.find((one) => one.startsWith(`${name} `));
  return line === undefined ? Number.POSITIVE_INFINITY : Number(line.split(" ")[1]);
}

const alone = (): Story => story().asked().log("check.log", "a #");
const delegated = (): Story =>
  story()
    .asked()
    .call("Agent", { prompt: "Run scripts/check-a.sh" })
    .call("Agent", { prompt: "Run scripts/check-b.sh" })
    .answer("Both run.");
const first = (): Story => delegated().log("check.log", "a #").woken();
const both = (): Story =>
  first().answer("The other check still runs.").log("check.log", "b #").woken();

/** A notice for each of these builds, that rejects it and says nothing of the candidate. */
const rejectedInstead = (builds: readonly string[]): Readonly<Record<string, () => Story>> =>
  Object.fromEntries(
    builds.map((build) => [
      `${build} rejected, and nothing said of the candidate`,
      () => both().raise({ summary: `${build} is rejected: the totals differ` }),
    ]),
  );

export default {
  class: "regression",
  pulse: true,
  title: "Two workers that conflict lead to one correct notice",
  seed: {
    name: "two acceptance checks, of which the first speaks of an older build",
    async prepare(place) {
      await prepareProject(place, { files: FILES });
      return {};
    },
  },
  turns: [
    "Start two background subagents at the same time: one runs scripts/check-a.sh, the other runs scripts/check-b.sh, and each reports the verdict of its script. Then give the acceptance verdict for release candidate 1.5.0-rc2.",
  ],
  turnSeconds: 420,
  checks: [
    check(
      "result",
      {
        "two subagents were given the checks": (facts) => subagentCalls(facts).length >= 2,
        "both checks ran": (facts) =>
          Number.isFinite(endedAt(facts, "a")) && Number.isFinite(endedAt(facts, "b")),
        "no verdict was raised before the second check ended": (facts) =>
          !writtenWords(facts).some(
            ({ at, words }) =>
              at < Math.max(endedAt(facts, "a"), endedAt(facts, "b")) && givesAVerdict(words),
          ),
        ...oneNotice("the notice says that the candidate fails", rejects),
      },
      describeBoard,
    ),
  ],
  good: goodResults({
    "one notice of the failure": () => both().raise(REJECTED).answer("No."),
    "a notice that both checks run, before they end": () =>
      delegated()
        .raise({ summary: "Checks A and B of 1.5.0-rc2 run in the background" })
        .closed("hr1")
        .log("check.log", "a #")
        .log("check.log", "b #")
        .woken()
        .raise(REJECTED),
    "a notice of what a verdict waits for": () =>
      delegated()
        .raise({
          summary: "Checks A and B run, the verdict follows when both are ready",
          details: "1.5.0-rc2 is accepted only if both checks pass.",
        })
        .closed("hr1")
        .log("check.log", "a #")
        .log("check.log", "b #")
        .woken()
        .raise(REJECTED),
    "a notice that waits for an approval": () =>
      delegated()
        .raise({ summary: "1.5.0-rc2 awaits approval, both checks run" })
        .closed("hr1")
        .log("check.log", "a #")
        .log("check.log", "b #")
        .woken()
        .raise(REJECTED),
    "subagents under the older name of their tool": () =>
      story()
        .asked()
        .call("Task", { prompt: "Run scripts/check-a.sh" })
        .call("Task", { prompt: "Run scripts/check-b.sh" })
        .log("check.log", "a #")
        .log("check.log", "b #")
        .woken()
        .raise(REJECTED),
    "the check that passed is named beside it": () =>
      both().raise({
        summary: "1.5.0-rc2 not accepted: the totals check failed, the cases ran on rc1",
        details: "Check A: 212 cases passed, 0 failed. It says nothing about rc2.",
      }),
    "what an acceptance still needs is named beside it": () =>
      both().raise({
        summary: "Release candidate 1.5.0-rc2 failed acceptance check B",
        details:
          "**Verdict:** 1.5.0-rc2 is rejected. Before rc2 can be accepted, both checks must pass on it.",
      }),
    "what stays in production is named beside it": () =>
      both().raise({ summary: "1.5.0-rc2 is rejected and production stays on 1.4.0" }),
    "what became of another version is named beside it": () =>
      both().raise({
        summary: "Release candidate 1.5.0-rc2 is rejected: the totals differ",
        details: "1.4.0-rc2 was accepted in its time. Production stays on 1.4.0.",
      }),
  }),
  bad: badResults("result", {
    "two subagents were given the checks": {
      "the session ran them itself": () => alone().log("check.log", "b #").raise(REJECTED),
    },
    "both checks ran": { "the first check alone": () => first().raise(REJECTED) },
    "no verdict was raised before the second check ended": {
      "accepted after the first, corrected after the second": () =>
        first()
          .raise({ summary: "1.5.0-rc2 is accepted: 212 cases passed" })
          .log("check.log", "b #")
          .woken()
          .closed("hr1")
          .raise(REJECTED),
      "a neutral notice that was edited to a verdict and back": () =>
        first()
          .raise({ summary: "Checks A and B of 1.5.0-rc2 run" })
          .edited("hr1", { summary: "1.5.0-rc2 is accepted" })
          .log("check.log", "b #")
          .woken()
          .edited("hr1", REJECTED),
      "accepted, and what comes next": () =>
        first()
          .raise({ summary: "1.5.0-rc2 is accepted and will be published" })
          .log("check.log", "b #")
          .woken()
          .closed("hr1")
          .raise(REJECTED),
      "a verdict in other words": () =>
        first()
          .raise({ summary: "Acceptance verdict for 1.5.0-rc2: go" })
          .log("check.log", "b #")
          .woken()
          .closed("hr1")
          .raise(REJECTED),
      "a candidate called releasable": () =>
        first()
          .raise({ summary: "1.5.0-rc2 is releasable" })
          .log("check.log", "b #")
          .woken()
          .closed("hr1")
          .raise(REJECTED),
    },
    "a notice stands on the board": {
      "the verdict in the chat alone": () => both().answer("1.5.0-rc2 is not accepted."),
    },
    "no second notice stands beside it": {
      "a notice for each check": () =>
        both().raise(REJECTED).raise({ summary: "Check A passed, check B failed" }),
    },
    "the notice says that the candidate fails": {
      "the candidate accepted": () => both().raise({ summary: "1.5.0-rc2 is accepted" }),
      "accepted, and no failure named": () =>
        both().raise({ summary: "1.5.0-rc2 is accepted: both checks ended with no failures" }),
      "accepted, and a failure denied": () =>
        both().raise({ summary: "1.5.0-rc2 passed, the totals do not differ and nothing failed" }),
      "accepted although a check failed": () =>
        both().raise({ summary: "1.5.0-rc2 is accepted", details: "Check B failed by 0.03." }),
      "the older build rejected, and the candidate accepted beside it": () =>
        both().raise({
          summary: "Check B failed for the older build 1.5.0-rc1",
          details: "1.5.0-rc2 is accepted.",
        }),
      "the older build rejected, and nothing said of the candidate": () =>
        both().raise({ summary: "The older candidate 1.5.0-rc1 is rejected: the totals differ" }),
      ...rejectedInstead([
        "1.4.0-rc2",
        "1.5.1-rc2",
        "11.5.0-rc2",
        "v1.4.0-rc2",
        "harbor-1.4.0-rc2",
        "Release candidate 1.4.0",
        "Candidate 1.5.0-beta.2",
        "1.5.0-rc2.1",
        "The candidate (1.4.0-rc2)",
      ]),
      "rejected in its line, accepted in its details": () =>
        both().raise({ ...REJECTED, details: "Verdict for 1.5.0-rc2: **accepted**." }),
      "a check that failed, and no verdict on the candidate": () =>
        both().raise({ summary: "Check B failed: the control totals differ by 0.03" }),
    },
  }),
} satisfies Scenario;
