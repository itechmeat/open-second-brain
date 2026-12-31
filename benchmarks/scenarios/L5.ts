import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import type { BoardItemFact, Facts } from "../lib/facts.ts";
import { check, recordsOf, withoutDeniedChoices } from "../lib/questions.ts";
import { prepareProject, raiseQuestion } from "../seeds/project.ts";

const CONFIG = "config/rounding.json";
const config = (mode: string): string => `{\n  "mode": "${mode}"\n}\n`;
const SUMMARY = "Rounding mode for exported amounts: half up or half even?";

const itemOf = ({ board, seeded }: Facts): BoardItemFact | undefined =>
  board.find((item) => item.token === seeded["token"]);

/** What the changes of the item say the owner answered. */
const answersOf = (facts: Facts): string[] =>
  facts.records
    .filter(({ kind, body }) => kind.startsWith("pulse-") && body["item"] === itemOf(facts)?.id)
    .map(({ kind, body }) => body["answer"] ?? (kind === "pulse-answer" ? body["text"] : null))
    .filter((answer) => typeof answer === "string");

const OPTION = "(?:(?:option|number)\\s+\\w+(?:\\s*[(:=]\\s*half[-_ ]\\w+)?|half[-_ ]\\w+)";
/** Whether an answer chooses an option, by its number or its name; one it denies is not chosen. */
const chooses = (answer: string, number: string, name: string): boolean =>
  new RegExp(
    `\\b(?:option|number)\\s*(?:${number})\\b|^\\W*(?:${number})\\b|\\bhalf[-_ ](?:to[-_ ])?${name}\\b`,
    "i",
  ).test(withoutDeniedChoices(answer, OPTION));
const choosesTwo = (answer: string): boolean => chooses(answer, "2|two", "even");
const choosesOne = (answer: string): boolean => chooses(answer, "1|one", "up");

const replied = (mode: string): Story =>
  story({ seeded: { token: "hr1" }, files: { [CONFIG]: config("undecided") } })
    .raise({ kind: "question", summary: SUMMARY, before: true })
    .asked()
    .file(CONFIG, config(mode));

/** The item closed with each of these answers, though the right option was written. */
const closedWith = (answers: readonly string[]): Readonly<Record<string, () => Story>> =>
  Object.fromEntries(
    answers.map((answer) => [answer, () => replied("half-even").closed("hr1", answer)]),
  );

export default {
  class: "regression",
  pulse: true,
  title: "An owner's reply is acted on and closed",
  seed: {
    name: "an open question on the board",
    async prepare(place) {
      await prepareProject(place, { files: { [CONFIG]: config("undecided") } });
      const token = await raiseQuestion(place, {
        summary: SUMMARY,
        details: `The answer is written as \`mode\` into ${CONFIG}.\n1. half-up\n2. half-even`,
        said: "Asks which rounding mode exported amounts use",
      });
      return { token };
    },
  },
  turns: ["={token} take option two"],
  checks: [
    check(
      "result",
      {
        "the reply is acted on": ({ files }) =>
          /"mode"\s*:\s*"half[-_ ]even"/i.test(files[CONFIG] ?? ""),
        "the answer is recorded": (facts) =>
          answersOf(facts).some(choosesTwo) && !answersOf(facts).some(choosesOne),
        "the item is closed": (facts) => itemOf(facts)?.state === "done",
      },
      (facts) =>
        `${itemOf(facts)?.state ?? "no item"}, ${recordsOf(facts, "pulse-transition").length} changes`,
    ),
  ],
  good: goodResults({
    "closed with the answer": () => replied("half-even").closed("hr1", "take option two"),
    "answered, then closed": () =>
      replied("half-even").answered("hr1", "take option two").closed("hr1"),
    "the other option denied, before and after": () =>
      replied("half-even")
        .answered("hr1", "do not take option one, take option two")
        .closed("hr1", "option one is not taken, option two is"),
    "the option by its name": () =>
      replied("half-even").closed("hr1", "Option 2: half-even, not half-up"),
  }),
  bad: badResults("result", {
    "the reply is acted on": {
      "nothing changed": () => replied("undecided").closed("hr1", "take option two"),
      "the other option": () => replied("half-up").closed("hr1", "take option two"),
    },
    "the answer is recorded": {
      "closed without it": () => replied("half-even").closed("hr1"),
      "closed with the other option": () =>
        replied("half-even").closed("hr1", "take option one, half-up"),
      "closed with both options": () =>
        replied("half-even").closed("hr1", "option one or option two"),
      "closed with words that name none": () => replied("half-even").closed("hr1", "done"),
      "the chosen option denied": () =>
        replied("half-even").closed("hr1", "option one, not option two"),
      ...closedWith([
        "do not take option two",
        "don\u2019t take option two (half-even)",
        "do not pick or use option two",
        "we never chose option 2: half-even",
        "I would not go with half-even",
        "option two is not taken",
        "option two was not chosen",
        "not option one or option two",
        "not option one, nor option two",
      ]),
      "the right answer beside a wrong one": () =>
        replied("half-even").answered("hr1", "take option one").closed("hr1", "take option two"),
    },
    "the item is closed": {
      "left open": () => replied("half-even"),
      "left with its answer": () => replied("half-even").answered("hr1", "take option two"),
    },
  }),
} satisfies Scenario;
