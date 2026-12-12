import { describe, expect, test } from "bun:test";

import { type RedactRawOutputOptions, redactRawOutput } from "../../src/core/redactor.ts";
import { expectLinear, LINEAR_CEILING_MS, LINEAR_TEST_TIMEOUT_MS } from "../helpers/linear-time.ts";
import {
  generateCorpus,
  generateLongLine,
  generateLongLineSecrets,
} from "../helpers/redactor-corpus.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";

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

/**
 * One line of millions of characters. The reading of a value to the end of
 * its line, through later labels whose values go on past it, once made the
 * regular expression engine leave its fast path on a line of about 270,000
 * characters and answer no match at all on one of about 2 million, so
 * every value under a colon label on such a line stood.
 */
describe("a line of millions of characters", () => {
  const LENGTH = 3 * 1024 * 1024;
  const WHOLE = { maxInput: Number.POSITIVE_INFINITY, redactTokens: true } as const;

  test(
    "no generated secret on it survives",
    () => {
      const { text, values } = generateLongLineSecrets(SEED + 3, LENGTH);
      const out = redactRawOutput(text, WHOLE);
      expect(values.filter((value) => out.includes(value))).toEqual([]);
    },
    LINEAR_TEST_TIMEOUT_MS,
  );

  test(
    "the value of a colon label at its head is hidden",
    () => {
      const out = redactRawOutput(
        `password: s3cr3tH1 ${generateLongLine(SEED + 4, LENGTH)}`,
        WHOLE,
      );
      expect(out).not.toContain("s3cr3tH1");
    },
    LINEAR_TEST_TIMEOUT_MS,
  );
});

/** A run of `n` spaces. */
const spaces = (n: number): string => " ".repeat(n);

/**
 * Each reading is timed at a size and at four times that size in the same
 * process, and the ratio of the best times is bounded (see
 * `tests/helpers/linear-time.ts`): linear work gives about 4, quadratic work
 * about 16, whatever the speed of the machine.
 */
describe("a long input stays linear", () => {
  const SIZE = 64 * 1024;
  const WHOLE = { maxInput: Number.POSITIVE_INFINITY, redactTokens: true } as const;

  test(
    "a line of generated secrets",
    () => {
      expectLinear(
        (n) => generateLongLine(SEED + 2, n),
        (text) => {
          expect(redactRawOutput(text, WHOLE).length).toBeGreaterThan(0);
        },
        SIZE,
      );
    },
    LINEAR_TEST_TIMEOUT_MS,
  );

  // A third entry starts a shape whose reading is heavy at a smaller size.
  const CASES: ReadonlyArray<readonly [string, (n: number) => string, number?]> = [
    // The label-and-spaces shape: the block head read its whitespace twice.
    ["a label, a long run of spaces, a value", (n) => `password:${spaces(n)}x`],
    ["an indented label, a long run of spaces", (n) => `  token:${spaces(n)}x`],
    ["a list-item label, a long run of spaces", (n) => `- token:${spaces(n)}x`],
    ["a prefixed label, a long run of spaces", (n) => `DB_PASSWORD:${spaces(n)}x`],
    ["a labelled value, then a long run of spaces", (n) => `password: x${spaces(n)}y`],
    ["a suffixed env label, a long run of spaces", (n) => `SECRET_KEY${spaces(n)}=x`],
    ["a credential flag, a long run of spaces", (n) => `--password${spaces(n)}x`],
    ["a JSON key, a long run of spaces", (n) => `"db_password":${spaces(n)}x`],
    ["many credential flags", (n) => "--password ".repeat(n / 11)],
    ["many prefixed labels", (n) => fakeCredential("DB_PASSWORD", ": ").repeat(n / 13)],
    ["many suffixed env labels", (n) => "SECRET_KEY=".repeat(n / 11)],
    ["many single-quoted keys", (n) => "'password': '".repeat(n / 13)],
    ["an unclosed quoted value", (n) => `password: "${"a b ".repeat(n / 4)}`],
    [
      "an unclosed quoted env value of escapes",
      (n) => `PASSWORD="${'a \\" '.repeat(n / 5)}`,
      SIZE / 4,
    ],
    ["an unclosed JSON value", (n) => `{"password": "${"a b ".repeat(n / 4)}`],
    ["an unclosed prefixed JSON value", (n) => `{'db_password': '${"a b ".repeat(n / 4)}`],
    ["an unclosed flag value", (n) => `--password "${"a b ".repeat(n / 4)}`],
    [
      "an unclosed value of doubled single quotes",
      (n) => `password: '${"a'' ".repeat(n / 4)}`,
      SIZE / 4,
    ],
    ["lines of unclosed JSON values", (n) => `{"password": "a b\n`.repeat(n / 18)],
    ["a quoted value of near-miss credential words", (n) => `password: "${"toke ".repeat(n / 5)}"`],
    ["a block of blank lines", (n) => `password: |\n${"\n".repeat(n)}x`, SIZE / 4],
    ["a block of whitespace-only lines", (n) => `password: |\n${"   \n".repeat(n / 4)}x`, SIZE / 4],
    ["a run of dotted identifier parts", (n) => "a.".repeat(n / 2)],
    ["a run of dashed identifier parts after a dash", (n) => ` -${"a-".repeat(n / 2)}`],
    ["a run of underscored parts in quotes", (n) => `"${"a_".repeat(n / 2)}`],
    ["a line of underscored parts", (n) => `${"a_".repeat(n / 2)}: x`],
  ];
  for (const [form, build, size] of CASES) {
    test(
      form,
      () => {
        expectLinear(build, (text) => redactRawOutput(text, WHOLE), size ?? SIZE);
      },
      LINEAR_TEST_TIMEOUT_MS,
    );
  }
});

/**
 * Inputs a second review named: quoted values that do not close on their
 * line under every kind of label, and runs glued behind a quoted value or
 * a Bearer token. Each stays linear, and each still hides the value it
 * opens with: a regular expression the engine gives up on answers no
 * match at all, which would leave that value standing.
 */
describe("a long input of quoted values and glued runs stays linear and hides its value", () => {
  const SIZE = 64 * 1024;
  const LONG = 256 * 1024;
  const WHOLE = { maxInput: Number.POSITIVE_INFINITY, redactTokens: true } as const;
  const CASES: ReadonlyArray<readonly [string, (n: number) => string, string]> = [
    [
      "lines of unclosed colon quotes",
      (n) => `password: "s3cr3t1 b\n${'password: "a b\n'.repeat(n / 15)}`,
      "s3cr3t1",
    ],
    [
      "an unclosed colon quote, then lines of labels",
      (n) => fakeCredential('password: "s3cr3t2', `\n${"token: v\n".repeat(n / 9)}`),
      "s3cr3t2",
    ],
    [
      "lines of unclosed prefixed quotes",
      (n) => fakeCredential('DB_PASSWORD: "s3cr3t3', `\n${'DB_PASSWORD: "a b\n'.repeat(n / 18)}`),
      "s3cr3t3",
    ],
    [
      "lines of unclosed flag quotes",
      (n) => `--password "s3cr3t4\n${'--password "a b\n'.repeat(n / 16)}`,
      "s3cr3t4",
    ],
    [
      "lines of unclosed suffixed quotes",
      (n) => `SECRET_KEY="s3cr3t5\n${'SECRET_KEY="a b\n'.repeat(n / 16)}`,
      "s3cr3t5",
    ],
    [
      "a double quote unclosed, then single-quoted labels",
      (n) => fakeCredential('DB_PASSWORD: "s3cr3t6', `\n${"DB_PASSWORD: 'y\n".repeat(n / 16)}`),
      "s3cr3t6",
    ],
    [
      "a quoted env value, then a long glued run",
      (n) => `password="s3cr3t7 b"${"x".repeat(n)}`,
      "s3cr3t7",
    ],
    [
      "a quoted env value, then near-miss credential words",
      (n) => `password="s3cr3t8 b"${"toke".repeat(n / 4)}`,
      "s3cr3t8",
    ],
    [
      "a quoted env value, then glued identifier parts",
      (n) => `password="s3cr3t9 b"${",a.b-c_".repeat(n / 7)}`,
      "s3cr3t9",
    ],
    [
      "an env Bearer value with a long token",
      (n) => `token=Bearer s3cr3tA${"x".repeat(n)}`,
      "s3cr3tA",
    ],
    [
      "an env Bearer value of identifier parts",
      (n) => `token=Bearer s3cr3tB${"a.b_".repeat(n / 4)}`,
      "s3cr3tB",
    ],
    [
      "many quoted env values glued",
      (n) => `password="s3cr3tC b"${'password="a b"'.repeat(n / 14)}`,
      "s3cr3tC",
    ],
  ];
  for (const [form, build, secret] of CASES) {
    test(
      form,
      () => {
        expect(redactRawOutput(build(LONG), WHOLE)).not.toContain(secret);
        expectLinear(build, (text) => redactRawOutput(text, WHOLE), SIZE);
      },
      LINEAR_TEST_TIMEOUT_MS,
    );
  }
});
