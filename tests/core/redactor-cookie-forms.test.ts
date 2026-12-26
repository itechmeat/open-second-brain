/**
 * Login cookies in the forms names and documents give them, and the same
 * cookie in a tree: whatever the text reading hides, the tree readings hide.
 */
import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";

import { safeContinuityPayload } from "../../src/core/audit/continuity/redaction.ts";
import { redactRawOutput, redactStructured } from "../../src/core/redactor.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { REDACTION_RUNS, secretValue, VALUE_CORE } from "../helpers/secret-cases.ts";

/** Texts with a cookie, `#` standing for its value. */
const TEXT_FORMS = [
  "SESSION_COOKIE=sid=#",
  'cookie_header = "sid=#"',
  'const cookieHeader = "sid=#";',
  "requestCookie: 'sid=#'",
  'cookieJar: [{name: "sid", value: "#"}]',
  '{"cookieJar":[{"key":"sid","value":"#"}]}',
  "**Cookie:** sid=#",
  "**Cookie**: sid=#",
  "| Cookie | sid=#; b=# | yes |",
  "| Request Cookie | sid=# |",
  "| Cookie | path=/; sid=# |",
  "requestCookie: enabled=1; sid=#",
  "Cookie: |\n  sid=#;\n  b=#\nnext: 1",
  "headers:\n  Cookie:\n    sid=#\n  Accept: x",
  "Cookie: a=b;\r\n sid=#\r\nHost: x",
  "Accept\n*/*\nCookie\nsid=#; b=#\nHost\nexample.com",
  "curl -HCookie:sid=# https://example.com",
  "curl '-HCookie: sid=#' https://example.com",
] as const;

/** Trees with the same cookie. */
const TREE_FORMS: ReadonlyArray<(value: string) => unknown> = [
  (v) => [["Cookie", `sid=${v}`]],
  (v) => ({
    headers: [
      ["accept", "x"],
      ["set-cookie", `sid=${v}; Path=/`],
    ],
  }),
  (v) => ({ rawHeaders: ["Host", "example.com", "Cookie", `sid=${v}`] }),
  (v) => ["curl", "-s", `-bsid=${v}`, "https://example.com"],
  (v) => ["curl", "-b", `sid=${v}`],
  (v) => ["curl-8.1", `-bsid=${v}`],
  (v) => ["docker", "run", "curlimages/curl:8.1", `-bsid=${v}`],
  (v) => ({ cookies: [{ key: "sid", value: v }] }),
  (v) => ({ cookies: [{ name: "sid", value: v }] }),
  (v) => ({ cookieJar: [{ name: "sid", value: v }] }),
  (v) => ({ cookieHeader: `sid=${v}` }),
  (v) => ({ cookie_header: `sid=${v}` }),
  (v) => ({ cookieHeader: [`sid=${v}`] }),
  (v) => ({ requestCookie: `domain=acme; sid=${v}` }),
  (v) => ({ cookieJar: `sid=${v}` }),
  (v) => ({ header: "Cookie", value: `sid=${v}` }),
  (v) => ({ SESSION_COOKIE: `${v}a1B2c3D4e5F6g7` }),
];

describe("a login cookie", () => {
  test("is hidden in every text form, and what surrounds it stays", async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...TEXT_FORMS), secretValue, (form, value) => {
        const out = redactRawOutput(form.replaceAll("#", value));
        expect(out).not.toContain(VALUE_CORE);
        for (const rest of ["next: 1", "Accept: x", "Host", "example.com", "yes |"]) {
          if (form.includes(rest)) expect(out).toContain(rest);
        }
      }),
      { numRuns: REDACTION_RUNS },
    );
  });

  test("is hidden in a tree as in the text of that tree, in an export and in a stored row", async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...TREE_FORMS), secretValue, (build, value) => {
        const tree = { payload: build(value) };
        expect(redactRawOutput(JSON.stringify(tree))).not.toContain(VALUE_CORE);
        const exported = redactStructured(tree);
        expect(JSON.stringify(exported.value)).not.toContain(VALUE_CORE);
        expect(exported.redacted).toBe(true);
        const kept = safeContinuityPayload(tree);
        expect(JSON.stringify(kept.payload)).not.toContain(VALUE_CORE);
        expect(kept.redacted).toBe(true);
      }),
      { numRuns: REDACTION_RUNS },
    );
  });

  test("a random value under a cookie's name is hidden without a pair", () => {
    const value = fakeCredential("a1B2c3D4", "e5F6g7H8", "i9J0");
    expect(redactRawOutput(`SESSION_COOKIE=${value}`)).not.toContain(value);
  });
});

test("a cookie value that opens like a hexadecimal number is hidden as any random value", () => {
  const value = `0x${fakeCredential("9f3ac41b7de2", "0c5581aa")}`;
  const hidden = "***REDACTED***";
  for (const form of [
    "cookie=#",
    "Cookie: #",
    "session_cookie: #",
    "export SESSION_COOKIE=#",
    '"session_cookie": "#"',
  ]) {
    expect(redactRawOutput(form.replace("#", value))).toBe(form.replace("#", hidden));
  }
  const tree = { sessionCookie: value, headers: [{ name: "cookie", value }] };
  expect(redactStructured(tree).value).toEqual({
    sessionCookie: hidden,
    headers: [{ name: "cookie", value: hidden }],
  });
  // An address with no cookie's name before it stays.
  expect(redactRawOutput(`address: ${value}`)).toBe(`address: ${value}`);
});

test("token redaction hides every pair of a cookie, also when its name looks like part of a token", async () => {
  const long = fakeCredential("aB3dE5fG7h", "I9jK1lM3nO5pQ7");
  await fc.assert(
    fc.property(
      fc.constantFrom(
        "SESSION_COOKIE=",
        "document.cookie=",
        "curl --cookie=",
        "aB3dE5/COOKIE=",
        "cookieHeader=",
        "COOKIE_JAR=",
      ),
      secretValue,
      (head, value) => {
        const out = redactRawOutput(`${head}sid=${long}; csrf=${value}`, { redactTokens: true });
        expect(out).not.toContain(VALUE_CORE);
        expect(out).not.toContain(long);
      },
    ),
    { numRuns: REDACTION_RUNS },
  );
});

test("text about cookies stays as it is", () => {
  for (const text of [
    "SESSION_COOKIE=laravel_session",
    "cookie_name = session_id",
    "COOKIE_DOMAIN=.example.com",
    "cookieConsent: accepted=yes",
    "cookieHeader = req.headers.cookie",
    "| Cookie | 12 g |",
    "Cookie\nrecipe with sugar",
    "the cookie\nand a jar",
    "cookieJar: [1, 2]",
    "| Set a cookie | SameSite=Lax |",
    "| cookie | maxAge=3600 |",
    "**Cookie:** `name=value`",
    "Cookie\nSameSite=Lax is the default",
    "hasCookie: enabled=yes",
    "removeCookie: a=1",
  ]) {
    expect(redactRawOutput(text)).toBe(text);
  }
  const argv = { argv: ["tar", "-bsize=20", "x"] };
  expect(redactStructured(argv).value).toEqual(argv);
  expect(safeContinuityPayload(argv).payload).toEqual(argv);
});
