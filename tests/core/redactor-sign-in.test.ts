/**
 * One-time codes and login links in received text: found where a sentence or
 * a path binds them to a sign-in, and nowhere else.
 */
import { expect, test } from "bun:test";
import * as fc from "fast-check";

import { stripSignInSecrets, stripSignInSecretsIn } from "../../src/core/redactor.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { REDACTION_RUNS } from "../helpers/secret-cases.ts";

/** Six digits, two groups of digits, or capitals with a digit; never a year. */
const code = fc.oneof(
  fc.stringMatching(/^[3-9]\d{5}$/),
  fc.stringMatching(/^[3-9]\d{2} \d{3}$/),
  fc.stringMatching(/^[A-Z]{2}\d[A-Z]{2}\d$/),
);
/** Sentences that hand over a code, `#` standing for it. */
const sentence = fc.constantFrom(
  "your sign-in code is #",
  "Your code is #",
  "Your Example login code for the web app is: **#**",
  "Security code: #",
  "2FA code #",
  "one-time PIN: #",
  "Your verification code is <b>#</b>",
  "Here is your verification code:\n\n   #\n\nThanks",
  "<p>Your confirmation code</p>\n<h1>#</h1>",
  "# is your Example code",
  "# is your verification code",
  "Enter # to sign in",
  "Use code # to log in",
);

test("a code a sentence binds to a sign-in is hidden, and the words around it stay", async () => {
  await fc.assert(
    fc.property(sentence, code, fc.constantFrom("", "Hello.\n", "> "), (words, value, before) => {
      const out = stripSignInSecrets(`${before}${words.replace("#", value)}`);
      expect(out).not.toContain(value);
      expect(out).toContain(words.split("#")[words.startsWith("#") ? 1 : 0]!);
      expect(stripSignInSecrets(out)).toBe(out);
    }),
    { numRuns: REDACTION_RUNS },
  );
});

const opaque = fc.stringMatching(/^[a-z]\d[A-Za-z0-9]{16,30}$/).map((tail) => fakeCredential(tail));

test("a login link keeps scheme and host only", async () => {
  await fc.assert(
    fc.property(
      fc.constantFrom(
        "/login?token=#",
        "/auth/magic-link/#",
        "/reset-password/77/#",
        "/verify-email?next=%2Fhome&key=#",
        "/invite/#?utm=mail",
        "/#/confirm/#",
      ),
      opaque,
      fc.constantFrom([" ", " now"], ["(", ")"], ["", "<private>x</private>"]),
      (path, value, [before, after]) => {
        const at = path.lastIndexOf("#");
        const link = `https://app.example.com${path.slice(0, at)}${value}${path.slice(at + 1)}`;
        const out = stripSignInSecrets(`${before}${link}${after}`);
        expect(out).not.toContain(value);
        expect(out.startsWith(`${before}https://app.example.com/`)).toBe(true);
        expect(out.endsWith(after)).toBe(true);
      },
    ),
    { numRuns: REDACTION_RUNS },
  );
});

test("the last line that binds a code to a site is hidden without any words", () => {
  const out = stripSignInSecrets("Hello.\n\n@example.com #482913\n");
  expect(out).not.toContain("482913");
  expect(out).toContain("@example.com #");
});

/** Text that holds numbers, words and links of the same look and signs nobody in. */
const ORDINARY = [
  "invoice 482913 is paid",
  "OTP per RFC6238",
  "OTP: SHA256",
  "passcode rules changed in 2024",
  "verification code path, login.ts line 1204",
  "verification code fix in PR 4821",
  "error code 482913",
  "exit code is 4821",
  "postal code: 123456",
  "your discount code is 482913",
  "482913 is your order code",
  "sign-in code reviewed in 482913",
  "authentication code moved to module 20481",
  "verification code is base64url",
  "@example.com #482913 is the ticket",
  "https://github.com/acme/login/commit/0a1b2c3d4e5f60718293a4b5c6d7e8f901234567",
  "https://example.com/login?next=/home",
  "https://docs.example.com/login/getting-started-2024-guide",
];

test("ordinary text of the same look stays as it is", async () => {
  for (const text of ORDINARY) expect(stripSignInSecrets(text)).toBe(text);
  await fc.assert(
    fc.property(
      fc.array(fc.oneof(fc.stringMatching(/^[a-z]{2,9}$/), fc.nat().map(String)), {
        maxLength: 12,
      }),
      (words) => {
        const text = words.join(" ");
        fc.pre(!/\b(?:code|otp|passcode|pin)\b/.test(text));
        expect(stripSignInSecrets(text)).toBe(text);
      },
    ),
    { numRuns: REDACTION_RUNS },
  );
});

test("every string of a tree is read, and a tree without any code is the same object", () => {
  expect(stripSignInSecretsIn({ a: ["Your code is 482913"], n: 482913 })).toEqual({
    a: [stripSignInSecrets("Your code is 482913")],
    n: 482913,
  });
  const plain = { a: ["invoice 482913"], b: null };
  expect(stripSignInSecretsIn(plain)).toBe(plain);
});
