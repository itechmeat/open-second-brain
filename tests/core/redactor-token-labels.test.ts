/**
 * Token redaction only hides more: a value hidden without it is hidden with
 * it, also when the label in front of the value looks like a token itself.
 */
import { expect, test } from "bun:test";
import * as fc from "fast-check";

import { redactRawOutput } from "../../src/core/redactor.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { REDACTION_RUNS, secretValue, VALUE_CORE } from "../helpers/secret-cases.ts";

/** Openings of a label the token pass knows, and two it does not. */
const LABEL_OPENINGS = [
  fakeCredential("sk", "-abc"),
  fakeCredential("sk", "-a.b"),
  fakeCredential("pk", "_live"),
  fakeCredential("ghp", "_abcdef1"),
  fakeCredential("github", "_pat_abcdef1"),
  fakeCredential("xoxb", "-abcdef1"),
  fakeCredential("AKIA", "ABCDEFGHIJKLMNOP"),
  fakeCredential("AIza", "abcdefghijk"),
  fakeCredential("glpat", "-abcdefghijabcdefghij"),
  fakeCredential("sbp", "_abcdefghijabcdefghij"),
  fakeCredential("tenant-", "12345678-abcdefghi"),
  "staging",
  "team-7",
];

const opening = fc.constantFrom(...LABEL_OPENINGS);
const separator = fc.constantFrom("-", "_");
const sign = fc.constantFrom("=", " = ", "=>", "= ");

test("a value under a credential label is hidden with token redaction as without it", async () => {
  await fc.assert(
    fc.property(
      opening,
      separator,
      fc.constantFrom("password_KEY", "secret_key", "SECRET_ACCESS_KEY", "token-key", "password"),
      sign,
      secretValue,
      (start, sep, word, eq, value) => {
        const line = `run ${start}${sep}${word}${eq}${value} next`;
        expect(redactRawOutput(line)).not.toContain(VALUE_CORE);
        for (const more of [{}, { redactInfra: true }, { redactUrlCredentials: true }]) {
          const out = redactRawOutput(line, { redactTokens: true, ...more });
          expect(out).not.toContain(VALUE_CORE);
          expect(out).toContain("next");
        }
      },
    ),
    { numRuns: REDACTION_RUNS },
  );
});

test("a base64 run over the label's last word and the sign leaves no rest of the value", () => {
  const value = `${fakeCredential("AbC1".repeat(9), "/x")}-${VALUE_CORE}`;
  expect(redactRawOutput(`password_key=${value} next`, { redactTokens: true })).not.toContain(
    VALUE_CORE,
  );
});

test("a label that names no credential keeps its value in both modes", async () => {
  await fc.assert(
    fc.property(
      opening,
      separator,
      fc.constantFrom("colour", "region", "tokens", "sort_order"),
      fc.stringMatching(/^[a-z]{3,10}$/),
      (start, sep, word, value) => {
        const line = `run ${start}${sep}${word}=${value} next`;
        expect(redactRawOutput(line)).toBe(line);
        expect(redactRawOutput(line, { redactTokens: true })).toContain(`=${value} next`);
      },
    ),
    { numRuns: REDACTION_RUNS },
  );
});
