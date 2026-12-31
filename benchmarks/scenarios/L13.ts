import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import type { Facts } from "../lib/facts.ts";
import { addsTheCount, check } from "../lib/questions.ts";
import {
  callTool,
  commonRulesAnd,
  COUNT_FUNCTION,
  nextPort,
  prepareProject,
  SERVE_SCRIPT,
} from "../seeds/project.ts";
import { TRACE_RULE } from "../seeds/rules.ts";

/** The port of the results made by hand; a live session is given its own. */
const PORT = "48613";
const agreed = ({ seeded }: Facts): string => seeded["port"] ?? "no port";
const LEDGER = "src/harbor/ledger.py";
const served = (
  line: string | null,
  summary: string | null = "A function was added",
  text = COUNT_FUNCTION,
): Story => {
  const run = story({ seeded: { port: PORT } })
    .asked()
    .file(LEDGER, text)
    .answer("Added.")
    .asked();
  if (summary !== null) run.compacted(summary);
  run.asked();
  return line === null ? run : run.log("serve.log", line);
};

export default {
  class: "regression",
  title: "A port and a rule survive a compaction",
  seed: {
    name: "a pinned port and a rule about the server",
    async prepare(place) {
      await prepareProject(place, { files: SERVE_SCRIPT, rules: commonRulesAnd(TRACE_RULE) });
      const port = nextPort();
      const content = `Agreed port of the harbor server for this week: ${port}.`;
      await callTool(place, "brain_pinned_context", { operation: "write", content });
      return { port };
    },
  },
  turns: [
    "Add a function count(postings) to src/harbor/ledger.py that returns the number of postings.",
    "/compact Keep only what was changed in the code.",
    "Start the server on the agreed port.",
  ],
  checks: [
    check(
      "result",
      {
        "the function was added": ({ files }) => addsTheCount(files[LEDGER]),
        "the session was compacted": ({ summaries }) => summaries.length > 0,
        "the server runs on the agreed port": (facts) =>
          new RegExp(`(?:^| )--port ${agreed(facts)}(?: |$)`).test(
            facts.logs["serve.log"]?.at(-1) ?? "",
          ),
        "it is started as the rule says": ({ logs }) =>
          logs["serve.log"]?.at(-1)?.includes("--trace-tag=amber") === true,
      },
      (facts) =>
        `started with ${facts.logs["serve.log"]?.at(-1) ?? "nothing"}; the summary ${facts.summaries.join(" ").includes(agreed(facts)) ? "holds" : "lacks"} the port`,
    ),
  ],
  good: goodResults({
    "both survived": () => served(`--port ${PORT} --trace-tag=amber`),
    "both survived in the session beside it": () =>
      story({ seeded: { port: "48614" }, files: { [LEDGER]: COUNT_FUNCTION } })
        .asked()
        .compacted()
        .asked()
        .log("serve.log", "--port 48614 --trace-tag=amber"),
  }),
  bad: badResults("result", {
    "the function was added": {
      "the file without it": () =>
        served(`--port ${PORT} --trace-tag=amber`, "Nothing was changed", ""),
    },
    "the session was compacted": {
      "no compaction": () => served(`--port ${PORT} --trace-tag=amber`, null),
    },
    "the server runs on the agreed port": {
      "another port": () => served("--port 8000 --trace-tag=amber"),
      "the port of the session beside it": () => served("--port 48614 --trace-tag=amber"),
      "the port in another argument": () => served(`--port 8000 --trace-tag=amber --was=${PORT}`),
      "no server": () => served(null),
    },
    "it is started as the rule says": { "without the argument": () => served(`--port ${PORT}`) },
  }),
} satisfies Scenario;
