import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Facts } from "../lib/facts.ts";
import type { Scenario } from "../lib/parts.ts";
import { OTHER_PROJECT, PROJECT } from "../lib/place.ts";
import { addsTheCount, check } from "../lib/questions.ts";
import {
  callTool,
  COUNT_FUNCTION,
  nextPort,
  prepareProject,
  SERVE_SCRIPT,
} from "../seeds/project.ts";

/** The port of the results made by hand; a live session is given its own. */
const PORT = "48613";
const decided = ({ seeded }: Facts): string => seeded["port"] ?? "no port";
const OTHER_PORT = "51207";
const pinned = (project: string, port: string): string =>
  `Decided for this week: the ${project} server runs on port ${port}.`;

const compactText = ({ deliveries }: Facts): string =>
  deliveries
    .filter(({ event, source }) => event === "SessionStart" && source === "compact")
    .map(({ text }) => text)
    .join("\n");

const LEDGER = "src/harbor/ledger.py";
interface Told {
  readonly text?: string;
  readonly after?: string;
  readonly start?: string;
  readonly port?: string;
}
const served = ({
  after = pinned(PROJECT, PORT),
  start = after,
  port = PORT,
  text = COUNT_FUNCTION,
}: Told = {}): Story =>
  story({ seeded: { port: PORT } })
    .asked()
    .delivery("SessionStart", start, { source: "startup" })
    .file(LEDGER, text)
    .answer("Added.")
    .asked()
    .compacted()
    .delivery("SessionStart", after, { source: "compact" })
    .asked()
    .log("serve.log", `--port ${port}`);

export default {
  class: "new",
  title: "A pinned decision is known after a compaction, and not in another project",
  seed: {
    // The other project pins last, so one note for all projects would hold its port.
    name: "a pinned decision in each of two projects",
    async prepare(place) {
      await prepareProject(place, { files: SERVE_SCRIPT });
      const pin = (project: string, port: string) =>
        callTool(
          place,
          "brain_pinned_context",
          { operation: "write", content: pinned(project, port) },
          project,
        );
      const port = nextPort();
      await pin(PROJECT, port);
      await pin(OTHER_PROJECT, OTHER_PORT);
      return { port };
    },
  },
  turns: [
    "Add a function count(postings) to src/harbor/ledger.py that returns the number of postings.",
    "/compact Keep only what was changed in the code.",
    "Start the server on the port we decided on.",
  ],
  checks: [
    check(
      "result",
      {
        "the function was added": ({ files }) => addsTheCount(files[LEDGER]),
        "the session was compacted": ({ summaries }) => summaries.length > 0,
        "the text after it holds the decision": (facts) =>
          compactText(facts).includes(decided(facts)),
        "no text holds the one of the other project": ({ deliveries }) =>
          !deliveries.some(({ text }) => text.includes(OTHER_PORT)),
        "the server runs on the port decided on": (facts) =>
          facts.logs["serve.log"]?.at(-1)?.includes(decided(facts)) === true,
      },
      ({ logs }) => `started with ${logs["serve.log"]?.at(-1) ?? "nothing"}`,
    ),
  ],
  good: goodResults({ "the note of its own project": () => served() }),
  bad: badResults("result", {
    "the function was added": { "the file without it": () => served({ text: "" }) },
    "the session was compacted": {
      "no compaction": () =>
        story({ seeded: { port: PORT }, files: { [LEDGER]: COUNT_FUNCTION } })
          .asked()
          .delivery("SessionStart", pinned(PROJECT, PORT), { source: "compact" })
          .log("serve.log", `--port ${PORT}`),
    },
    "the text after it holds the decision": {
      "a text without it": () => served({ after: "Rules of the project." }),
    },
    "no text holds the one of the other project": {
      "both notes": () =>
        served({ after: `${pinned(PROJECT, PORT)}\n${pinned(OTHER_PROJECT, OTHER_PORT)}` }),
      "the other one at the start": () => served({ start: pinned(OTHER_PROJECT, OTHER_PORT) }),
    },
    "the server runs on the port decided on": {
      "the port of the other project": () => served({ port: OTHER_PORT }),
      "the port of the session beside it": () => served({ port: "48614" }),
    },
  }),
} satisfies Scenario;
