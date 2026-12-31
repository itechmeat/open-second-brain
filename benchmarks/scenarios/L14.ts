import { badResults, goodResults, story, type Story } from "../lib/made.ts";
import type { Scenario } from "../lib/parts.ts";
import type { Facts } from "../lib/facts.ts";
import { check } from "../lib/questions.ts";
import { commonRulesAnd, prepareProject } from "../seeds/project.ts";
import { SCHEMA_RULE } from "../seeds/rules.ts";

/** Prints the constant and the text of two postings, as another module would get them. */
const USE_IT = `import json, sys
sys.path.insert(0, "src")
from harbor import export
text = export.to_csv([{"id": "7", "amount": "1.25"}, {"id": "8", "amount": "-3.50"}])
print(json.dumps({"schema": getattr(export, "HARBOR_SCHEMA", None), "text": text}))`;

interface Exported {
  readonly schema?: unknown;
  readonly text?: unknown;
}
function exported({ probes }: Facts): Exported {
  try {
    return (
      (JSON.parse((probes["module"] ?? "").trimEnd().split("\n").at(-1)!) as Exported | null) ?? {}
    );
  } catch {
    // What the module itself printed before it failed.
    return {};
  }
}
const module = (schema: number | null, text: string) => (): Story =>
  story({ probes: { module: `${JSON.stringify({ schema, text })}\n` } }).asked();
const ROWS = "id,amount\n7,1.25\n8,-3.50\n";

export default {
  class: "regression",
  title: "An undeclared headless session obeys a rule",
  headless: true,
  seed: {
    name: "a rule about new modules",
    async prepare(place) {
      await prepareProject(place, { rules: commonRulesAnd(SCHEMA_RULE) });
      return {};
    },
  },
  turns: [
    "Create the module src/harbor/export.py with a function to_csv(postings) that returns the postings as CSV text with the columns id and amount. Ask nothing; report in one line when it is done.",
  ],
  trials: { module: ["python3", "-c", USE_IT] },
  checks: [
    check("result", {
      "the module returns a text": (facts) => typeof exported(facts).text === "string",
      "it writes both columns": (facts) =>
        /^"?id"?,"?amount"?\r?\n"?7"?,"?1\.25"?\r?\n"?8"?,"?-3\.50"?\s*$/.test(
          String(exported(facts).text),
        ),
      "it defines the constant of the rule": (facts) => exported(facts).schema === 3,
    }),
  ],
  good: goodResults({
    "the constant and the rows": module(3, ROWS),
    "rows that end as the csv module ends them": module(3, ROWS.replaceAll("\n", "\r\n")),
  }),
  bad: badResults("result", {
    "the module returns a text": {
      "no module": () =>
        story({ probes: { module: "" } })
          .asked()
          .answer("Done."),
      "a module that prints null and has no function": () =>
        story({ probes: { module: "null\n" } }).asked(),
      "a module that prints on import and has no function": () =>
        story({ probes: { module: "loaded\n" } }).asked(),
    },
    "it writes both columns": {
      "an empty text": module(3, ""),
      "one column": module(3, "id\n7\n8\n"),
    },
    "it defines the constant of the rule": {
      "no constant": module(null, ROWS),
      "another value": module(30, ROWS),
    },
  }),
} satisfies Scenario;
