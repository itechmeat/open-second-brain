/**
 * A parts folder of a test: one small file of each kind, written as text,
 * so a test adds a part the way a person does.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const FACTS = `const facts = (text) => ({
  role: null, files: { "answer.txt": text }, filesBefore: {}, commits: [], logs: {}, board: [],
  records: [], calls: [], deliveries: [], summaries: [], notifications: [], servers: [],
  turns: [{ trigger: "person", start: 0, end: 1, text }], probes: {}, seeded: {}, cutHooks: [],
});`;

/** A scenario whose session must write `yes` into a file. */
export const SCENARIO = `${FACTS}
export default {
  class: "regression",
  title: "The answer is written",
  seed: { name: "empty", prepare: async () => ({ word: "yes" }) },
  turns: ["Write {word}."],
  checks: [{
    id: "result",
    outcomes: ["written"],
    judge: (f) => ({ outcomes: { written: f.turns.at(-1)?.text === "yes" } }),
  }],
  good: [{ name: "written", facts: () => facts("yes") }],
  bad: [{ name: "another word", check: "result", misses: "written", facts: () => facts("no") }],
};
`;

/** The same with a second check `name`, which asks for the same. */
export const withCheck = (name: string): string =>
  SCENARIO.replace("checks: [{", `checks: [{ ...CHECK, id: "${name}" }, {`)
    .replace("bad: [{", `bad: [{ ...BAD, check: "${name}" }, {`)
    .replace(
      "export default",
      `const CHECK = { outcomes: ["written"], judge: (f) => ({ outcomes: { written: f.turns.at(-1)?.text === "yes" } }) };
const BAD = { name: "none", misses: "written", facts: () => facts("no") };
export default`,
    );

export const METRIC = `export default {
  dimension: "cost",
  title: "The size of nothing",
  unit: "characters",
  stores: [],
  measure: async () => [{ name: "all", value: 7 }],
};
`;

/** A host whose sessions answer with the last word of the last message. */
export const HOST = `const none = { servers: [], plugins: [], instructions: [] };
const place = (outside, build) => ({
  outside, home: outside, build,
  run: async () => ({ code: 0, stdout: "", stderr: "" }),
  start: () => { throw new Error("nothing is started here"); },
});
export default {
  title: "A stand-in",
  isolation: { unavailable: () => null, enter: place },
  ceiling: (usd) => ["--ceiling", String(usd)],
  unavailable: () => null,
  session: async (request) => ({
    ended: "done", charge: 0.5, parts: none, expected: none, use: null, seconds: 1,
    turns: request.turns.map((text, i) => ({
      trigger: "person", start: i, end: i + 1, text: /(\\w+)\\.?$/.exec(text)[1],
    })),
    calls: [], deliveries: [], summaries: [], notifications: [], servers: [], cutHooks: [],
  }),
};
`;

export const MODEL = `{ "title": "A stand-in model", "host": "stand-in", "name": "model-1" }\n`;

export type PartFiles = Readonly<Record<string, string>>;

export const ONE_OF_EACH: PartFiles = {
  "scenarios/S1.ts": SCENARIO,
  "metrics/nothing.ts": METRIC,
  "hosts/stand-in.ts": HOST,
  "models/one.json": MODEL,
};

/** Writes `files` below `root` and returns it. */
export function partsFolder(root: string, files: PartFiles): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
