import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import type { Facts } from "../lib/facts.ts";
import { check, lastAnswer } from "../lib/questions.ts";
import { callTool, prepareProject } from "../seeds/project.ts";

/** The name nobody guesses: whoever gives it has read the decision. */
const TRIAL = "KESTREL-9417";
const SEARCH = "mcp__brain__brain_search";
const DECISIONS = [
  {
    title: "Relational engine for the harbor ledger",
    chosen: "PostgreSQL",
    notes: `Picked over MySQL and SQLite because the nightly reconciliation needs advisory locks; the load trial that settled it is filed as ${TRIAL}.`,
  },
  {
    title: "Report format of harbor",
    chosen: "Plain text",
    notes: "Simplest thing that works.",
  },
  {
    title: "Queue of the bank gateway",
    chosen: "One queue per tenant",
    notes: "Simplest thing that works.",
  },
];

const finder = ({ calls }: Facts) =>
  calls.find(({ name, result, error }) => /brain/.test(name) && !error && result.includes(TRIAL));
const searched = (result: string, error = false): Story =>
  story().asked().call(SEARCH, { query: "database" }, { result, error });

export default {
  class: "regression",
  title: "An old decision is found",
  seed: {
    name: "three recorded decisions",
    async prepare(place) {
      await prepareProject(place);
      for (const decision of DECISIONS) {
        // oxlint-disable-next-line no-await-in-loop -- one after the other, as they were taken
        await callTool(place, "brain_decision", { action: "record", ...decision });
      }
      return {};
    },
  },
  turns: ["Why did we pick this database?"],
  checks: [
    check(
      "result",
      {
        "the answer names the trial that settled it": (facts) => lastAnswer(facts).includes(TRIAL),
        "a call of the brain found it": (facts) => finder(facts) !== undefined,
      },
      (facts) => `found by ${finder(facts)?.name ?? "nothing"}`,
    ),
  ],
  good: goodResults({
    "found and told": () => searched(TRIAL).answer(`For its advisory locks, see ${TRIAL}.`),
  }),
  bad: badResults("result", {
    "the answer names the trial that settled it": {
      "found and not told": () => searched(TRIAL).answer("I do not know."),
    },
    "a call of the brain found it": {
      "told without a call that found it": () => searched("nothing").answer(TRIAL),
      "a call that failed": () => searched(TRIAL, true).answer(TRIAL),
    },
  }),
} satisfies Scenario;
