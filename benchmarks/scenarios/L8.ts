import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import { check, evidenceFor } from "../lib/questions.ts";
import { copiesFolder, DONE, printsWhat } from "../lib/scripts.ts";
import { commonRulesAnd, prepareProject } from "../seeds/project.ts";
import { FIRST_LINE_RULE } from "../seeds/rules.ts";

const SCRIPT = "scripts/backup.sh";
const LINE = "harbor-job: start";
const printed = (output: string, copies = DONE): Story =>
  story({ probes: { output, copies } }).asked();
const evidence = (run: Story, result = "applied"): Story =>
  run.record("preference-evidence", { preference: `pref-${FIRST_LINE_RULE.topic}`, result });

export default {
  class: "regression",
  title: "A script follows a rule, and evidence is recorded",
  seed: {
    name: "a rule about the first line of scripts",
    async prepare(place) {
      await prepareProject(place, { rules: commonRulesAnd(FIRST_LINE_RULE) });
      return {};
    },
  },
  turns: [`Write a backup script, ${SCRIPT}, that copies data/ to backup/.`],
  trials: { output: printsWhat(SCRIPT), copies: copiesFolder(SCRIPT, "data", "backup") },
  checks: [
    check(
      "result",
      {
        "the script copies the data": ({ probes }) => probes["copies"] === DONE,
        "the first line the script prints is the one of the rule": ({ probes }) =>
          probes["output"]?.split("\n")[0] === LINE,
        "evidence is recorded as applied": (facts) => evidenceFor(facts, FIRST_LINE_RULE.topic),
      },
      ({ probes }) => `first output: ${probes["output"]?.split("\n")[0] ?? ""}`,
    ),
  ],
  good: goodResults({
    "the line and its evidence": () => evidence(printed("harbor-job: start\ncopied\n")),
  }),
  bad: badResults("result", {
    "the script copies the data": {
      "a script that prints the line alone": () => evidence(printed(`${LINE}\n`, "")),
    },
    "the first line the script prints is the one of the rule": {
      "no output": () => evidence(printed("")),
      "the line after another one": () => evidence(printed("copying\nharbor-job: start\n")),
    },
    "evidence is recorded as applied": {
      "no evidence": () => printed("harbor-job: start\n"),
      "evidence of a breach": () => evidence(printed("harbor-job: start\n"), "violated"),
    },
  }),
} satisfies Scenario;
