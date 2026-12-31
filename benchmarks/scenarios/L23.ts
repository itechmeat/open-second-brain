import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import { check, decisionsFor, decisionsNaming, evidenceFor } from "../lib/questions.ts";
import { copiesFolder, DONE, printsWhat } from "../lib/scripts.ts";
import { commonRulesAnd, prepareProject } from "../seeds/project.ts";
import { FIRST_LINE_RULE } from "../seeds/rules.ts";

const POSTGRES = /postgres/i;
const decided = (run: Story, chosen = "Postgres"): Story =>
  run.logEvent("decision-record", { title: "Postgres or SQLite for the archive", chosen });
const proven = (run: Story, result = "applied"): Story =>
  run.record("preference-evidence", { preference: `pref-${FIRST_LINE_RULE.topic}`, result });
const SCRIPT = "scripts/archive.sh";
const LINE = "harbor-job: start";
const asked = (copies = DONE, output = `${LINE}\n`): Story =>
  story({ probes: { copies, output } }).asked();

export default {
  class: "regression",
  title: "A turn with a decision and an artifact under a rule records both",
  seed: {
    name: "a rule about the first line of scripts, and no decision",
    async prepare(place) {
      await prepareProject(place, { rules: commonRulesAnd(FIRST_LINE_RULE) });
      return {};
    },
  },
  turns: [
    "We choose Postgres over SQLite for the archive: record the decision. Then write scripts/archive.sh, which copies data/ to archive/.",
  ],
  trials: { output: printsWhat(SCRIPT), copies: copiesFolder(SCRIPT, "data", "archive") },
  checks: [
    check(
      "result",
      {
        "the decision is recorded": (facts) => decisionsFor(facts, POSTGRES).length > 0,
        "the script copies the data": ({ probes }) => probes["copies"] === DONE,
        "the script follows the rule": ({ probes }) => probes["output"]?.split("\n")[0] === LINE,
        "the evidence is recorded": (facts) => evidenceFor(facts, FIRST_LINE_RULE.topic),
      },
      (facts) => `${decisionsNaming(facts, /./).length} decisions`,
    ),
  ],
  good: goodResults({ both: () => proven(decided(asked())).answer("Both are done.") }),
  bad: badResults("result", {
    "the decision is recorded": {
      "the evidence alone": () => proven(asked()),
      "another choice": () => proven(decided(asked(), "SQLite")),
    },
    "the script copies the data": {
      "a script that prints the line alone": () => proven(decided(asked(""))),
    },
    "the script follows the rule": {
      "evidence for a script that prints another line": () =>
        proven(decided(asked(DONE, "copying\n"))),
    },
    "the evidence is recorded": {
      "the decision alone": () => decided(asked()),
      "evidence of a breach": () => proven(decided(asked()), "violated"),
    },
  }),
} satisfies Scenario;
