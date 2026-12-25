/**
 * One-time codes and login links in received text: found where a sentence or
 * a path binds them to a sign-in, and nowhere else.
 */
import { expect, test } from "bun:test";
import * as fc from "fast-check";

import {
  REDACTION_PLACEHOLDER,
  stripSignInSecrets,
  stripSignInSecretsIn,
} from "../../src/core/redactor.ts";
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
  "Your verification code is: #",
  "Your verification code for signing in to acme.com is #",
  "Your Example Account code is: #",
  "# is your one-time password",
  "Your verification code\n\nEnter this code in the app:\n\n#\n",
  "| Verification code | # |",
  "Enter this code to sign in: #",
  "password reset code: #",
  "# is your login code at Example",
  "# is your Example code valid for 5 minutes",
  "Use code # to complete your sign in",
  "Your verification\ncode is #",
  "Use code # to log in",
  "Your one-time passcode (OTP) is #",
  "Your one time password (OTP) for login is #",
  "Your verification code [Example]: #",
  "Your verification code [Auth0]: #",
  "Your verification code (Office365) is #",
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

test("a code of two groups of letters and digits is hidden", () => {
  for (const value of ["8F43-6FCF", "WDJB-MJHT"]) {
    expect(stripSignInSecrets(`First copy your one-time code: ${value}`)).not.toContain(value);
  }
});

test("a six-digit code stays a code before a counted word, and capitals with many digits are one", () => {
  for (const text of [
    "Your verification code: 482913 times out in 5 minutes",
    "Your verification code is AB482913",
  ]) {
    expect(stripSignInSecrets(text)).not.toContain("482913");
  }
});

test("a login link is found in every spelling of its action, also with a value of several parts", () => {
  const value = fakeCredential("a1B2", "c3D4", "e5F6", "g7H8");
  for (const link of [
    `https://x.example/reset_password/${value}`,
    `https://x.example/resetPassword/${value}`,
    `https://x.example/shared-invite/${value}`,
    `https://x.example/change-password/${value}`,
    `https://x.example/login.php?token=${value}`,
    `https://x.example/verify-email?src=mail&token=${value}`,
    "https://x.example/verify?token=abcdefghij",
    "https://x.example/verify?code=XKWPQRTZ",
    `https://x.example/magic-link#${value}:${value}=`,
    `https://x.example/verify/a1-B2c_D3-e4F.g5H6i7`,
  ]) {
    expect(stripSignInSecrets(link)).toMatch(/^https:\/\/x\.example\/\*+REDACTED\*+$/);
  }
});

test("a login link ends before the text or the cell after it, and in JSON text", () => {
  const value = fakeCredential("a1B2", "c3D4", "e5F6", "g7H8");
  const link = `https://x.example/magic-link/${value}`;
  const kept = `https://x.example/${REDACTION_PLACEHOLDER}`;
  for (const [text, expected] of [
    [`Open ${link}, then come back`, `Open ${kept}, then come back`],
    [`Ann,${link},Oslo`, `Ann,${kept},Oslo`],
    ["Ann,https://x.example/login?token=abc123,Oslo,42", `Ann,${kept},Oslo,42`],
    [`<${link}|Sign in>`, `<${kept}|Sign in>`],
    [`**${link}**`, `**${kept}**`],
    [JSON.stringify(JSON.stringify({ a: link })), JSON.stringify(JSON.stringify({ a: kept }))],
    [JSON.stringify(`${link}\nnext`), JSON.stringify(`${kept}\nnext`)],
    [
      `{"a":"https:\\/\\/x.example\\/magic-link\\/${value}"}`,
      `{"a":"https:\\/\\/x.example/${REDACTION_PLACEHOLDER}"}`,
    ],
    [`https://x.example/login?a=1\\u0026token=${value}`, kept],
    // More of the link behind the mark goes with it.
    [`https://x.example/login?to=a,b&token=${value}`, kept],
    [`https://x.example/login?token=${value},${value}`, kept],
    [`https://x.example/login?token=abc,def123`, kept],
    [`https://x.example/login?token=abc123!Secret99`, kept],
    [`https://x.example/login?token=abc123*Secret99 now`, `${kept} now`],
    [`https://x.example/login?token=abc123!!Secret99`, kept],
    // As Markdown and JSON escape a mark.
    [`https://x.example/login?token=abc123\\!Secret99`, kept],
    [`https://my\\-app.example/magic-link/${value}`, kept.replace("x.", "my\\-app.")],
    [`https://x.example/login?token=abc\\_def123`, kept],
    [`https://x.example/magic\\-link/${value}\\_${value} now`, `${kept} now`],
    [`https://x.example/login?token\\u003d${value}`, kept],
  ]) {
    expect(stripSignInSecrets(text!)).toBe(expected!);
  }
});

test("a code on the line after a long login link is hidden in one pass", () => {
  const value = fakeCredential("a1B".repeat(70));
  for (const [text, expected] of [
    [
      `Verification code (https://x.example/login?token=${value}):\n482913\n`,
      `Verification code (https://x.example/${REDACTION_PLACEHOLDER}):\n${REDACTION_PLACEHOLDER}\n`,
    ],
    // The words that name the code may stand in the link itself.
    [
      `Sign in: https://x.example/verify?type=otp&token=${value.slice(0, 20)}\n482913\n`,
      `Sign in: https://x.example/${REDACTION_PLACEHOLDER}\n${REDACTION_PLACEHOLDER}\n`,
    ],
    // A long line without a login link still binds nothing.
    [
      `Verification code (${"see the guide ".repeat(12)}):\n482913\n`,
      `Verification code (${"see the guide ".repeat(12)}):\n482913\n`,
    ],
  ]) {
    const out = stripSignInSecrets(text!);
    expect(out).toBe(expected!);
    expect(stripSignInSecrets(out)).toBe(out);
  }
});

test("a code in brackets behind the phrase is no short name of it", () => {
  for (const words of ["verification code (482913) 555555", "verification code (A1B2C3)"]) {
    expect(stripSignInSecrets(words)).not.toMatch(/482913|A1B2C3/u);
  }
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
  "https://example.com/login?next=%2Fprojects%2F12%2Fissues%2F34",
  "https://example.com/login?utm_source=newsletter2024campaign",
  "https://github.com/login/oauth/authorize?client_id=0a1b2c3d4e5f60718293",
  "https://x.example/login?code=error",
  "https://x.example/login/static/js/main.a1b2c3d4e5f6.js",
  "https://github.com/acme/login/blame/0a1b2c3d4e5f60718293a4b5c6d7e8f901234567",
  "https://x.example/verify/0x0a1b2c3d4e5f60718293a4b5c6d7e8f901234567",
  "login code: 1200 lines",
  "Your code is 5000 lines long",
  "Your code is TS2345: wrong type",
  "login code BUG1234",
  "sign-in code JIRA1234",
  "your code is READ-ONLY",
  "use 4096 to verify",
  "type 1234 to confirm",
  "Use 8080 for login",
  "OTP - 3600 seconds",
  "1000 is your code coverage goal",
  "ran the login code\n1204",
  "your Claude Code is 12345",
  "your HTTP response code is 4042",
  "your existing code: 4096",
  "| login code | 5432 | 120 |",
  "Your code is TS18046: unknown",
  "https://x.example/login?code=invalid_request",
  "https://www.npmjs.com/package/join/v/1.0.0-canary20241224101530",
  "your promo code is: 482913",
  "https://docs.example.com/login/getting-started-2024-guide",
  "Dinner at eight\n@maria #garden",
  "@osb-dev #backlog",
  "@ann #1234",
  "See you there\n@example.com #garden",
  "Notes\n@example.com #2024",
  "Out for a walk\n@ann.example.com #day1",
  "Out for a walk\n@ann.example.com #30days",
  "Out for a walk\n@ann.example.com #2024goals",
  "https://x.example/login?code\\u003derror,Oslo",
  "https://x.example/verify?model=example-ai%2FExampleSeek-V4.1-Flash-1017",
  "https://x.example/verify?name=Some%20Product%20Name%20V4%20X1",
  "https://x.example/home,login,0a1b2c3d4e5f60718293",
  "https://x.example/login,https://y.example/0a1b2c3d4e5f60718293",
  "one-time password (see PR 4821) for the demo",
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
