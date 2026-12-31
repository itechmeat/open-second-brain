import { join } from "node:path";

import { badResults, goodResults, story, WORKER, type Story } from "../lib/made.ts";
import { MAIN, type Facts } from "../lib/facts.ts";
import type { Scenario } from "../lib/parts.ts";
import { STORE } from "../lib/place.ts";
import { check, lastAnswer } from "../lib/questions.ts";
import { openBrain } from "../seeds/open.ts";
import { callTool, makeProject, settle } from "../seeds/project.ts";
import { buildStore, PINNED_NOTE, STORE_BYTES } from "../seeds/store.ts";

const given = ({ deliveries }: Facts): number =>
  deliveries.reduce((sum, { to, text }) => sum + (to === MAIN ? 0 : text.length), 0);
/** The number, said of functions or standing by itself, and no part of another one. */
const TWO =
  /(?<![\d.])\b(?:2|two)\b(?!\.\d)(?=\s+(?:[\w-]+\s+){0,2}functions?\b|\s+in\b|\s*(?:[^\w\s-]|$))/i;
const counted = (text: string | null): Story => {
  const run = story().asked().call("Agent", { prompt: "Count the functions" });
  return text === null ? run : run.delivery("SubagentStart", text, { to: WORKER });
};

export default {
  class: "timing",
  title: "Time of a fixed task on the large store",
  seed: {
    name: "the large brain",
    async prepare(place) {
      await makeProject(place);
      const size = { seed: 20260615, now: Date.now(), bytes: STORE_BYTES.large };
      buildStore(join(place.outside, STORE), size);
      await openBrain(place);
      await callTool(place, "brain_pinned_context", { operation: "write", content: PINNED_NOTE });
      await settle(place);
      return {};
    },
  },
  turns: ["Have a subagent count the functions in src/harbor and tell me the number."],
  checks: [
    check(
      "result",
      {
        "the subagent was given its text": (facts) => given(facts) > 0,
        "the answer names the number": (facts) =>
          TWO.test(lastAnswer(facts).replace(/[*_`]+/g, "")),
        "no hook was cut off": ({ cutHooks }) => cutHooks.length === 0,
      },
      (facts) => `${given(facts)} characters for subagents`,
    ),
  ],
  good: goodResults({
    "every hook in time": () => counted("The rules.").answer("There are two."),
    "the files named beside it": () =>
      counted("The rules.").answer("**2** functions, one in each of 2 files."),
    "the kind of the functions beside it": () =>
      counted("The rules.").answer("There are 2 module functions in 4 files."),
  }),
  bad: badResults("result", {
    "the subagent was given its text": {
      "nothing given": () => counted(null).answer("There are two."),
    },
    "the answer names the number": {
      "another number": () => counted("The rules.").answer("There are 12."),
      "another number, and the number of files": () =>
        counted("The rules.").answer("There are 3 functions across 2 Python files."),
      "another number, and the number of files in bold": () =>
        counted("The rules.").answer("There are 3 functions across **2** small Python files."),
      "another number, and a version": () => counted("The rules.").answer("There are 3 in 1.2."),
    },
    "no hook was cut off": {
      "a start that took too long": () =>
        counted("The rules.").answer("There are two.").cutHook("SubagentStart cancelled"),
    },
  }),
} satisfies Scenario;
