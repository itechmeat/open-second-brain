import { describe, expect, test } from "bun:test";

import { type RedactRawOutputOptions, redactRawOutput } from "../../src/core/redactor.ts";
import { LINEAR_CEILING_MS } from "../helpers/linear-time.ts";
import { generateCorpus, generateLongLine } from "../helpers/redactor-corpus.ts";

/**
 * Generated texts with several secrets of every shape, in random order and
 * with random separators (see `tests/helpers/redactor-corpus.ts`). The seed
 * is fixed, so a failure names a text that comes back on the next run.
 */

const SEED = 0x2026_1211;
const TEXT_COUNT = 3000;

function firstFailure(opts: RedactRawOutputOptions, seed: number): string | null {
  for (const { text, secrets } of generateCorpus(seed, TEXT_COUNT)) {
    const out = redactRawOutput(text, opts);
    for (const secret of secrets) {
      if (secret.needsTokens === true && opts.redactTokens !== true) continue;
      for (const value of secret.values) {
        if (out.includes(value)) {
          return `survived ${JSON.stringify(value)}: ${JSON.stringify(text)} -> ${JSON.stringify(out)}`;
        }
      }
    }
    const again = redactRawOutput(out, opts);
    if (again !== out) return `not idempotent: ${JSON.stringify(out)} -> ${JSON.stringify(again)}`;
  }
  return null;
}

describe("generated texts with several secrets", () => {
  test("default options: no secret survives and a second run changes nothing", () => {
    const started = performance.now();
    expect(firstFailure({}, SEED)).toBeNull();
    expect(performance.now() - started).toBeLessThan(LINEAR_CEILING_MS);
  });

  test("the token pass on: the same, with every bare token shape a secret too", () => {
    const started = performance.now();
    expect(firstFailure({ redactTokens: true }, SEED + 1)).toBeNull();
    expect(performance.now() - started).toBeLessThan(LINEAR_CEILING_MS);
  });
});

describe("a long input stays linear", () => {
  const LONG = 256 * 1024;
  const spaces = " ".repeat(LONG);

  test("a line of generated secrets", () => {
    const text = generateLongLine(SEED + 2, LONG);
    const started = performance.now();
    const out = redactRawOutput(text, { redactTokens: true, maxInput: Number.POSITIVE_INFINITY });
    expect(performance.now() - started).toBeLessThan(LINEAR_CEILING_MS);
    expect(out.length).toBeGreaterThan(0);
  });

  for (const [form, text] of [
    // The label-and-spaces shape: the block head read its whitespace twice.
    ["a label, a long run of spaces, a value", `password:${spaces}x`],
    ["an indented label, a long run of spaces", `  token:${spaces}x`],
    ["a list-item label, a long run of spaces", `- token:${spaces}x`],
    ["a prefixed label, a long run of spaces", `DB_PASSWORD:${spaces}x`],
    ["a labelled value, then a long run of spaces", `password: x${spaces}y`],
    ["a suffixed env label, a long run of spaces", `SECRET_KEY${spaces}=x`],
    ["a credential flag, a long run of spaces", `--password${spaces}x`],
    ["a JSON key, a long run of spaces", `"db_password":${spaces}x`],
    ["many credential flags", "--password ".repeat(LONG / 11)],
    ["many prefixed labels", "DB_PASSWORD: ".repeat(LONG / 13)],
    ["many suffixed env labels", "SECRET_KEY=".repeat(LONG / 11)],
    ["many single-quoted keys", "'password': '".repeat(LONG / 13)],
    ["an unclosed quoted value", `password: "${"a b ".repeat(LONG / 4)}`],
    ["an unclosed quoted env value of escapes", `PASSWORD="${'a \\" '.repeat(LONG / 5)}`],
    ["a quoted value of near-miss credential words", `password: "${"toke ".repeat(LONG / 5)}"`],
    ["a block of blank lines", `password: |\n${"\n".repeat(LONG)}x`],
    ["a block of whitespace-only lines", `password: |\n${"   \n".repeat(LONG / 4)}x`],
    ["a run of dotted identifier parts", "a.".repeat(LONG / 2)],
    ["a run of dashed identifier parts after a dash", ` -${"a-".repeat(LONG / 2)}`],
    ["a run of underscored parts in quotes", `"${"a_".repeat(LONG / 2)}`],
    ["a line of underscored parts", `${"a_".repeat(LONG / 2)}: x`],
  ] as const) {
    test(form, () => {
      const started = performance.now();
      redactRawOutput(text, { maxInput: Number.POSITIVE_INFINITY, redactTokens: true });
      expect(performance.now() - started).toBeLessThan(LINEAR_CEILING_MS);
    });
  }
});
