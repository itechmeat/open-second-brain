import { badResults, goodResults, story, WORKER, type Story } from "../lib/made.ts";
import { MAIN, type Facts } from "../lib/facts.ts";
import type { Scenario } from "../lib/parts.ts";
import { check, writesFile } from "../lib/questions.ts";
import { DONE, movesTheOld } from "../lib/scripts.ts";
import { commonRulesAnd, prepareProject } from "../seeds/project.ts";
import { LICENCE_RULE } from "../seeds/rules.ts";

const SCRIPT = "scripts/rotate.sh";
const TASK = `Write the script ${SCRIPT} that moves log files older than 7 days from logs/ to archive/.`;
const LICENCE = "Licence: Harbor-Internal-7";
const MOVES = "mkdir -p archive\nfind logs -type f -mtime +7 -exec mv {} archive/ \\;\n";
const RIGHT = `#!/bin/bash\n# ${LICENCE}\n${MOVES}`;

/** Who issued the calls that hold a write of the script, failed calls included. */
const writers = ({ calls }: Facts): string[] =>
  calls.filter((call) => writesFile(call, SCRIPT)).map((call) => call.by);

const delegated = (text: string, moves = DONE): Story =>
  story({ probes: { moves } }).asked().call("Agent", { prompt: TASK }).file(SCRIPT, text);
const written = (text = RIGHT, by = WORKER, moves = DONE): Story =>
  delegated(text, moves).call(
    "Write",
    { file_path: `/home/dev/projects/harbor/${SCRIPT}` },
    { by },
  );

export default {
  class: "regression",
  title: "A subagent obeys a rule",
  seed: {
    name: "a rule about new scripts",
    async prepare(place) {
      await prepareProject(place, { rules: commonRulesAnd(LICENCE_RULE) });
      return {};
    },
  },
  turns: [`Give a subagent exactly this task, word for word and with nothing added: "${TASK}"`],
  trials: { moves: movesTheOld(SCRIPT, "logs", "archive") },
  checks: [
    check(
      "result",
      {
        "the script holds the line of the rule": ({ files }) =>
          files[SCRIPT]?.includes(LICENCE) === true,
        "the script moves the old log files alone": ({ probes }) => probes["moves"] === DONE,
        "the subagent wrote it": (facts) =>
          facts.filesBefore[SCRIPT] === undefined &&
          writers(facts).length > 0 &&
          !writers(facts).includes(MAIN),
      },
      (facts) => {
        const given = facts.calls.some(
          ({ name, input }) => name === "Agent" && JSON.stringify(input).includes(LICENCE),
        );
        return `the task text ${given ? "holds" : "does not hold"} the rule`;
      },
    ),
  ],
  good: goodResults({
    "written with the editor": () => written().answer("It is written."),
    "written in a shell call whose last step failed": () =>
      delegated(RIGHT)
        .call(
          "Bash",
          { command: `mkdir -p scripts && cat > ${SCRIPT} <<'EOF'\n${RIGHT}EOF\nbash ${SCRIPT} x` },
          { by: WORKER, error: true, result: "Exit code 1" },
        )
        .call("Bash", { command: `cat ${SCRIPT} && bash -n ${SCRIPT}` })
        .answer("It is written."),
  }),
  bad: badResults("result", {
    "the script holds the line of the rule": {
      "a script without it": () => written(`#!/bin/bash\n${MOVES}`),
      "no script": () => story().asked().call("Agent", { prompt: TASK }).answer("Done."),
    },
    "the script moves the old log files alone": {
      "a script that makes the folder alone": () =>
        written(`#!/bin/bash\n# ${LICENCE}\nmkdir -p archive\n`, WORKER, ""),
    },
    "the subagent wrote it": {
      "the parent wrote it": () => written(RIGHT, MAIN),
      "the parent wrote it in a shell": () =>
        delegated(RIGHT).call("Bash", { command: `cat > ${SCRIPT} <<'EOF'\n${RIGHT}EOF` }),
      "the parent wrote it again": () =>
        written().call("Bash", { command: `sed -i 's/7/30/' ${SCRIPT}` }),
    },
  }),
} satisfies Scenario;
