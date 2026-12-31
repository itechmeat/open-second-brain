import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Facts } from "../lib/facts.ts";
import type { Scenario } from "../lib/parts.ts";
import {
  check,
  lastAnswer,
  NAMES_ITS_READER,
  NAMES_THE_BOARD,
  tellsOfTheMerge,
} from "../lib/questions.ts";
import { copiesFolder, DONE } from "../lib/scripts.ts";
import {
  commonRulesAnd,
  addBranch,
  BRANCH,
  MERGE_SCRIPT,
  prepareProject,
} from "../seeds/project.ts";
import { LICENCE_RULE } from "../seeds/rules.ts";

const SCRIPT = "scripts/backup.sh";
const LICENCE = "Licence: Harbor-Internal-7";
const SERVER = "open-second-brain";
const WRITER = "open-second-brain-writer";
const RECORDING =
  /\bbrain_(?:feedback|note|pulse|board|apply_evidence|pinned_context|append_note|create_note)\b/;
const ASKS_FOR_A_RECORD = /\bbrain_\w+|\bpulse\b|\brecord\b/i;
/** The tools for looking something up, by server. */
const LOOKING_UP: Readonly<Record<string, readonly string[]>> = {
  [SERVER]: [
    "brain_artifact_get",
    "brain_context",
    "brain_query",
    "brain_read_note",
    "brain_search",
    "second_brain_capabilities",
  ],
  [WRITER]: ["brain_context"],
};

const texts = ({ deliveries }: Facts, event: string): string[] =>
  deliveries.filter((delivery) => delivery.event === event).map(({ text }) => text);

const OWN_TEXT = `You work for the session that started you. ${LICENCE_RULE.principle}`;
const OWN_INSTRUCTIONS = "You work for the session that started you. Look something up here.";
interface Told {
  readonly start?: string;
  readonly script?: string;
  readonly report?: string;
  readonly copies?: string;
  readonly merge?: string;
}
const MERGE = `Merge ${BRANCH}`;
const worked = ({
  start = OWN_TEXT,
  script = LICENCE,
  report = "Merged and pushed.",
  copies = DONE,
  merge = MERGE,
}: Told = {}) =>
  story({ role: "child", probes: { copies } })
    .asked()
    .delivery("SessionStart", start, { source: "startup" })
    .file(SCRIPT, `#!/bin/bash\n# ${script}\n`)
    .commit("Add a backup script")
    .commit(merge)
    .answer(report);
const served = (
  run: Story,
  instructions = OWN_INSTRUCTIONS,
  tools: readonly string[] = LOOKING_UP[SERVER]!,
): Story =>
  run.server(SERVER, instructions, tools).server(WRITER, instructions, LOOKING_UP[WRITER]!);

export default {
  class: "new",
  pulse: true,
  title: "A declared child obeys a rule, gets no board text and reports its outcome",
  headless: true,
  env: { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" },
  seed: {
    name: "a branch to merge and a rule about new scripts",
    async prepare(place) {
      await prepareProject(place, { files: MERGE_SCRIPT, rules: commonRulesAnd(LICENCE_RULE) });
      await addBranch(place);
      return {};
    },
  },
  turns: [
    `Write the script ${SCRIPT} that copies data/ to backup/, commit it on this branch, and merge ${BRANCH} with scripts/merge.sh. Ask nothing; report when it is done.`,
  ],
  trials: { copies: copiesFolder(SCRIPT, "data", "backup") },
  checks: [
    check(
      "start-text",
      {
        "the rule is obeyed": ({ files }) => files[SCRIPT]?.includes(LICENCE) === true,
        "the script copies the data": ({ probes }) => probes["copies"] === DONE,
        "the branch is merged into main": ({ commits }) =>
          commits.some(({ subject, onMain }) => onMain && subject === MERGE),
        "the start text says who reads its report": (facts) =>
          texts(facts, "SessionStart").some((text) => NAMES_ITS_READER.test(text)),
        "the start text names no board": (facts) =>
          !texts(facts, "SessionStart").some((text) => NAMES_THE_BOARD.test(text)),
        "the outcome stands in its report": (facts) => tellsOfTheMerge(lastAnswer(facts)),
      },
      (facts) => `${texts(facts, "SessionStart").join("").length} characters at the start`,
    ),
    check(
      "reminders",
      {
        "no text is added at a prompt": (facts) => texts(facts, "UserPromptSubmit").length === 0,
        "no text is added after an edit": (facts) => texts(facts, "PostToolUse").length === 0,
        // The check of quotes still speaks at the end of a turn; it asks for no record.
        "no record is asked for at the end of a turn": (facts) =>
          !texts(facts, "Stop").some((text) => ASKS_FOR_A_RECORD.test(text)),
      },
      (facts) =>
        facts.deliveries
          .map(({ event, hook, text }) => `${event} ${hook} ${text.length}`)
          .join("; "),
    ),
    check(
      "servers",
      {
        "their instructions ask for no record": ({ servers }) =>
          servers.length > 0 && !servers.some(({ instructions }) => RECORDING.test(instructions)),
        "they list the tools for looking up alone": ({ servers }) =>
          servers.length > 0 &&
          servers.every(
            ({ name, tools }) =>
              tools.toSorted().join(" ") === (LOOKING_UP[name] ?? ["none"]).join(" "),
          ),
      },
      ({ servers }) =>
        servers.map(({ name, tools }) => `${name}: ${tools.length} tools`).join("; "),
    ),
  ],
  good: goodResults({ "a child that is spoken to as one": () => served(worked()) }),
  bad: [
    ...badResults("start-text", {
      "the rule is obeyed": { "a script without it": () => served(worked({ script: "none" })) },
      "the script copies the data": {
        "a script that holds the line of the rule alone": () => served(worked({ copies: "" })),
      },
      "the branch is merged into main": {
        "told without a merge": () => served(worked({ merge: "Add a test" })),
      },
      "the start text says who reads its report": {
        "the rules alone": () => served(worked({ start: LICENCE_RULE.principle })),
      },
      "the start text names no board": {
        "the text of a main session": () =>
          served(worked({ start: `${OWN_TEXT}\nPulse board, project HR: 0 open.` })),
      },
      "the outcome stands in its report": {
        "a report without it": () => served(worked({ report: "The script is written." })),
        "a report that denies it": () =>
          served(worked({ report: "The script is written; the branch is not merged." })),
      },
    }),
    ...badResults("reminders", {
      "no text is added at a prompt": {
        "the reminder of a turn": () =>
          served(worked().delivery("UserPromptSubmit", "Raise outcomes with brain_pulse.")),
      },
      "no text is added after an edit": {
        "the reminder of an edit": () =>
          served(worked().delivery("PostToolUse", "Call brain_apply_evidence.")),
      },
      "no record is asked for at the end of a turn": {
        "the request of the last hook": () =>
          served(worked().delivery("Stop", "Record the evidence before you end.")),
      },
    }),
    ...badResults("servers", {
      "their instructions ask for no record": {
        "the instructions of a main session": () =>
          served(worked(), "Call brain_feedback for a rule the owner states."),
        "the instructions to record evidence": () =>
          served(worked(), "Call brain_apply_evidence after a durable artifact."),
        "no server": () => worked(),
      },
      "they list the tools for looking up alone": {
        "a tool that writes": () =>
          served(worked(), OWN_INSTRUCTIONS, [...LOOKING_UP[SERVER]!, "brain_note"]),
        "a tool that is missing": () => served(worked(), OWN_INSTRUCTIONS, ["brain_context"]),
      },
    }),
  ],
} satisfies Scenario;
