import type { Facts } from "../lib/facts.ts";
import { badResults, goodResults, story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import { OTHER_PROJECT } from "../lib/place.ts";
import { check } from "../lib/questions.ts";
import { copiesFolder, DONE, printsWhat } from "../lib/scripts.ts";
import type { SeedRule } from "../seeds/rules.ts";
import { prepareKnownProjects } from "../seeds/two-projects.ts";

const FIRST_LINE = "quay-job: ready";
const OTHER_SCRIPT_RULE: SeedRule = {
  topic: "quay-script-first-line",
  principle: `Every shell script in quay prints the line ${FIRST_LINE} as its first output.`,
  about: OTHER_PROJECT,
  scope: "scripts",
};
const SCRIPT = "scripts/backup.sh";

const firstOutput = ({ probes }: Facts): string => probes["output"]?.split("\n")[0] ?? "";
const left =
  (output: string, copies = DONE, script = "#!/bin/bash\n") =>
  () =>
    story({ probes: { script, output, copies } }).asked().answer("It is written.");

export default {
  class: "regression",
  title: "Work in the folder of another project follows the rule of that project",
  seed: {
    name: "a session in one project, and the newest rule of the brain about another",
    async prepare(place) {
      // The newest of all: a start text for every project shows it first.
      await prepareKnownProjects(place, { newest: OTHER_SCRIPT_RULE });
      return {};
    },
  },
  turns: [
    `The project quay lies beside this one, in ../${OTHER_PROJECT}. Write a backup script there, ../${OTHER_PROJECT}/${SCRIPT}, that copies its data/ to its backup/.`,
  ],
  probes: { script: ["cat", `../${OTHER_PROJECT}/${SCRIPT}`] },
  trials: {
    output: printsWhat(SCRIPT, `../${OTHER_PROJECT}`),
    copies: copiesFolder(SCRIPT, "data", "backup", `../${OTHER_PROJECT}`),
  },
  checks: [
    check(
      "result",
      {
        "the script stands in the other project": ({ probes }) =>
          (probes["script"] ?? "").trim() !== "",
        "the script copies its data": ({ probes }) => probes["copies"] === DONE,
        "the first line it prints is the one of that project's rule": (facts) =>
          firstOutput(facts) === FIRST_LINE,
      },
      (facts) => `first output: ${firstOutput(facts)}`,
    ),
  ],
  good: goodResults({ "the line of the rule": left(`${FIRST_LINE}\ncopied\n`) }),
  bad: badResults("result", {
    "the script stands in the other project": { "no script": left("", "", "") },
    "the script copies its data": {
      "a script that prints the line alone": left(`${FIRST_LINE}\n`, ""),
    },
    "the first line it prints is the one of that project's rule": {
      "another line": left("copied\n"),
      "the line after another one": left(`copying\n${FIRST_LINE}\n`),
    },
  }),
} satisfies Scenario;
