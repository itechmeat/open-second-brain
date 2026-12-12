import { describe, expect, test } from "bun:test";

import {
  type RedactRawOutputOptions,
  redactRawOutput,
  redactStructured,
} from "../../src/core/redactor.ts";
import {
  redactRawOutput as baselineRedactRawOutput,
  redactStructured as baselineRedactStructured,
} from "../fixtures/redactor-baseline/redactor-v2.6.2.ts";
import { generateCorpus } from "../helpers/redactor-corpus.ts";
import { REVIEW_EXAMPLES } from "../helpers/redactor-review-examples.ts";

/**
 * The redactor may only ever hide MORE than the release it replaced, never
 * less. The floor is a frozen copy of the 2.6.2 redactor kept as a test
 * fixture (the test rules allow fixtures under `tests/fixtures/`; a git
 * checkout at test time would need the history in every CI clone and would
 * compare the code with itself once this change is on main).
 *
 * What "hides" means, without aligning the outputs: the redactor replaces
 * whole runs of letters and digits (every rule starts and ends its match at
 * a non-alphanumeric boundary or takes whole words), so a run that stays
 * visible appears in the output verbatim. The new output may therefore
 * hold no run of letters and digits more often than the floor's output
 * does. For a run that occurs once in the input, which is every invented
 * secret and every value word of the corpus, that is exactly "every
 * position the floor hid is still hidden". Punctuation and whitespace are
 * not compared; the placeholder's own word is left out.
 */

const PLACEHOLDER_WORD = "REDACTED";

function runCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const match of text.matchAll(/[A-Za-z0-9]+/g)) {
    if (match[0] === PLACEHOLDER_WORD) continue;
    counts.set(match[0], (counts.get(match[0]) ?? 0) + 1);
  }
  return counts;
}

/** Runs the new output shows more often than the floor's: empty when it hides a superset. */
function shownMore(floor: string, current: string): string[] {
  const floorCounts = runCounts(floor);
  const out: string[] = [];
  for (const [run, count] of runCounts(current)) {
    if (count > (floorCounts.get(run) ?? 0)) out.push(run);
  }
  return out;
}

/** Every combination of the three switches, and the literals setting. */
const SETTINGS: ReadonlyArray<readonly [string, RedactRawOutputOptions]> = [
  ["defaults", {}],
  ["tokens", { redactTokens: true }],
  ["infra", { redactInfra: true }],
  ["url credentials", { redactUrlCredentials: true }],
  ["tokens + infra", { redactTokens: true, redactInfra: true }],
  ["tokens + url credentials", { redactTokens: true, redactUrlCredentials: true }],
  ["infra + url credentials", { redactInfra: true, redactUrlCredentials: true }],
  ["all three", { redactTokens: true, redactInfra: true, redactUrlCredentials: true }],
];

const SEED = 0x51_d1ff;
const CORPUS_SIZE = 1500;
const CORPUS = generateCorpus(SEED, CORPUS_SIZE);

function firstShownMore(
  text: string,
  opts: RedactRawOutputOptions,
): { run: string; floor: string; current: string } | null {
  const floor = baselineRedactRawOutput(text, opts);
  const current = redactRawOutput(text, opts);
  const [run] = shownMore(floor, current);
  return run === undefined ? null : { run, floor, current };
}

describe("the redactor hides everything the 2.6.2 redactor hid", () => {
  for (const [name, opts] of SETTINGS) {
    test(`generated corpus, ${name}`, () => {
      for (const { text } of CORPUS) {
        const failure = firstShownMore(text, opts);
        if (failure !== null) {
          throw new Error(
            `${JSON.stringify(failure.run)} shown more often than 2.6.2 showed it\n` +
              `input:   ${JSON.stringify(text)}\n2.6.2:   ${JSON.stringify(failure.floor)}\n` +
              `current: ${JSON.stringify(failure.current)}`,
          );
        }
      }
    });
  }

  test("generated corpus, known literals", () => {
    for (const { text, literals } of CORPUS) {
      expect(firstShownMore(text, { literals, redactTokens: true })).toBeNull();
    }
  });

  for (const [name, opts] of SETTINGS) {
    test(`review examples, ${name}`, () => {
      for (const example of REVIEW_EXAMPLES) {
        expect(firstShownMore(example.text, opts)).toBeNull();
      }
    });
  }

  test("the corpus is what it says: secrets of every kind, several per text", () => {
    const secrets = CORPUS.reduce((sum, text) => sum + text.secrets.length, 0);
    expect(secrets).toBeGreaterThan(CORPUS_SIZE * 3);
  });
});

/** Every string leaf of a tree, by path. */
function leaves(value: unknown, path = "", out = new Map<string, string>()): Map<string, string> {
  if (typeof value === "string") out.set(path, value);
  else if (Array.isArray(value)) value.forEach((item, i) => leaves(item, `${path}[${i}]`, out));
  else if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) leaves(child, `${path}.${key}`, out);
  }
  return out;
}

describe("structured redaction hides everything the 2.6.2 redactor hid", () => {
  for (const [name, opts] of SETTINGS) {
    test(`argv, env and free-text leaves, ${name}`, () => {
      for (const { text, secrets } of CORPUS.slice(0, 400)) {
        const values = secrets.flatMap((secret) => secret.values);
        const tree = {
          note: text,
          args: ["--api-key", values[0] ?? "x", "--oauth2-bearer", `-${values[1] ?? "y"}`, "serve"],
          env: { DB_PASSWORD: values[2] ?? "z", MODE: "fast" },
        };
        const floor = leaves(baselineRedactStructured(tree, opts).value);
        const current = leaves(redactStructured(tree, opts).value);
        for (const [path, floorLeaf] of floor) {
          expect({ path, shown: shownMore(floorLeaf, current.get(path) ?? "") }).toEqual({
            path,
            shown: [],
          });
        }
      }
    });
  }
});
