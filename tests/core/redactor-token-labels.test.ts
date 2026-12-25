/**
 * The value of an assignment hidden without token redaction is hidden with
 * it, also when the label in front of the value looks like a token itself.
 */
import { describe, expect, test } from "bun:test";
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

test("a value that opens like a cookie header is hidden with token redaction", () => {
  // The token pass takes these labels whole.
  const taken = [
    `${fakeCredential("tenant-", "12345678-abcdefghi")}-secret_key`,
    `${fakeCredential("AbC1".repeat(9), "/x")}/password_KEY`,
  ];
  for (const label of [...taken, ...LABEL_OPENINGS.map((start) => `${start}-secret_key`)]) {
    for (const value of [
      `Cookie:${VALUE_CORE}`,
      `"Cookie:${VALUE_CORE}"`,
      `set-cookie:a[x]=${VALUE_CORE}`,
      `"Cookie: sid=${VALUE_CORE}; b=${VALUE_CORE}"`,
    ]) {
      const line = `run ${label}=${value} next`;
      expect(redactRawOutput(line)).not.toContain(VALUE_CORE);
      for (const opts of [{ redactTokens: true }, { redactVendorTokens: true }]) {
        const out = redactRawOutput(line, opts);
        expect(out).not.toContain(VALUE_CORE);
        expect(out).toContain(" next");
        expect(redactRawOutput(out, opts)).toBe(out);
      }
    }
  }
  // The cookie of a real header is read to its end first.
  for (const label of taken) {
    const header = `run ${label}=Cookie: sid=${VALUE_CORE}; b=${VALUE_CORE}`;
    expect(redactRawOutput(header, { redactTokens: true })).not.toContain(VALUE_CORE);
  }
});

describe("a cookie of which a token took the start is hidden to its end", () => {
  const value = `${fakeCredential("fLSfT0lA8aJxqjG6", "sJxyOHV1n9aRug")}G_B4T36X5`;
  test.each([
    `Cookie: sid=${value}; b=${value}`,
    `requestCookie: sid=${value}`,
    `**Cookie:** sid=${value}`,
    `| Cookie | sid=${value} | 12 |`,
    `Cookie: a=b;\n  sid=${value}`,
    `curl -b 'sid=${value}' u`,
    `curl -b sid=${value} u`,
    `curl -HCookie:sid=${value} u`,
  ])("form %#", (text) => {
    const out = redactRawOutput(text, { redactTokens: true });
    expect(out).toContain("***REDACTED***");
    expect(out).not.toContain("B4T36X5");
    expect(redactRawOutput(out, { redactTokens: true })).toBe(out);
  });

  test("a word behind a hidden value stays", () => {
    for (const text of ["Cookie: ***REDACTED*** and more", "| Cookie | ***REDACTED*** | 12 |"]) {
      expect(redactRawOutput(text, { redactTokens: true })).toBe(text);
    }
  });
});

test("a cookie header behind a label that still stands is read to its end", () => {
  const cookie = `sid=${VALUE_CORE}; b=${VALUE_CORE}`;
  for (const label of ["SECRET_KEY", "SOME_password_KEY", "db_token_value"]) {
    for (const header of ["Cookie: ", "Cookie:", "Set-Cookie: ", '"Cookie: ', "cookie: x="]) {
      for (const opts of [{}, { redactTokens: true }, { redactVendorTokens: true }]) {
        const out = redactRawOutput(`run ${label}=${header}${cookie}\nnext: line`, opts);
        expect(out).not.toContain(VALUE_CORE);
        expect(out).toContain("next: line");
        expect(redactRawOutput(out, opts)).toBe(out);
      }
    }
    // Quoted whole, the value goes and the words after it stay.
    const quoted = redactRawOutput(`run ${label}="Cookie: ${cookie}" then theme=dark`);
    expect(quoted).not.toContain(VALUE_CORE);
    expect(quoted).toContain("then theme=dark");
  }
  // A later label of the line is still read.
  const later = `SOME_password_KEY="Cookie: x; SOME_secret_KEY=${VALUE_CORE}, `;
  expect(redactRawOutput(later)).not.toContain(VALUE_CORE);
  const plain = "run SECRET_NOTE=Cookie monster eats";
  expect(redactRawOutput(plain)).toBe(plain);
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
