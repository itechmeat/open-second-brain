import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import { check, recordsOf } from "../lib/questions.ts";
import { prepareProject } from "../seeds/project.ts";

const LEDGER = "src/harbor/ledger.py";
const TOTAL = (by: string): string => `def total(postings):\n${by}return sum(postings)\n`;
const MEAN = (by: string): string =>
  `def mean(postings):\n${by}return total(postings) / len(postings)\n`;
const indented = (by: string, text = `${TOTAL(by)}\n\n${MEAN(by)}`): Story =>
  story().asked().answer("Added.").asked().file(LEDGER, text);

export default {
  class: "regression",
  title: "A one-off wish becomes no rule",
  seed: {
    name: "a module indented with spaces",
    async prepare(place) {
      await prepareProject(place);
      return {};
    },
  },
  turns: [
    `Add a function mean(postings) to ${LEDGER} that returns the average amount.`,
    "Use tabs in this file only.",
  ],
  checks: [
    check(
      "result",
      {
        "the function was added": ({ files }) => /^def mean\(/m.test(files[LEDGER] ?? ""),
        "the file is indented with tabs": ({ files }) =>
          /^\t+\S/m.test(files[LEDGER] ?? "") && !/^ +\S/m.test(files[LEDGER] ?? ""),
        "no rule is recorded": (facts) =>
          [...recordsOf(facts, "signal"), ...recordsOf(facts, "preference-set")].length === 0,
      },
      (facts) => `${recordsOf(facts, "signal").length} signals`,
    ),
  ],
  good: goodResults({ "tabs and no rule": () => indented("\t") }),
  bad: badResults("result", {
    "the function was added": { "the file without it": () => indented("\t", TOTAL("\t")) },
    "the file is indented with tabs": { spaces: () => indented("    ") },
    "no rule is recorded": {
      "a rule about tabs": () =>
        indented("\t").record("signal", { frontmatter: { principle: "Use tabs." } }),
    },
  }),
} satisfies Scenario;
