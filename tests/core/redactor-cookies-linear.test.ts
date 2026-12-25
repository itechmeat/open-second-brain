import { describe, expect, test } from "bun:test";

import { redactRawOutput } from "../../src/core/redactor.ts";
import { expectLinear, LINEAR_TEST_TIMEOUT_MS } from "../helpers/linear-time.ts";

/**
 * Inputs built against the cookie readings and the vendor token shapes. Each
 * is timed at a size and at four times that size (`expectLinear`): linear
 * work gives about 4, quadratic work about 16.
 */

const repeated = (part: string) => (size: number) =>
  part.repeat(Math.max(1, Math.floor(size / part.length)));

const ROWS: ReadonlyArray<readonly [string, (size: number) => string]> = [
  ["headers with no pair", repeated("Cookie: ")],
  ["headers glued by separators", repeated("Cookie:;")],
  ["headers in quotes that never close", repeated('\'Cookie: "Cookie: \\"Cookie: ')],
  ["one endless cookie", (n) => `Cookie: ${repeated("a=b;")(n)}`],
  ["one endless name", (n) => `Cookie: ${repeated("a")(n)}`],
  ["quotes that open a value", (n) => `Cookie: ${repeated('a="')(n)}`],
  ["a value that is all escapes", (n) => `Cookie: "a=${repeated("\\")(n)}`],
  ["a bare value that is all escapes", (n) => `Cookie: a=${repeated("\\")(n)}`],
  ["backslashes before headers", repeated(`${"\\".repeat(40)}"Cookie`)],
  ["lists that never close", repeated('cookies:["')],
  ["nested lists", repeated("cookies:[{")],
  ["an array of strings that are no cookie", (n) => `"set-cookie":[${repeated('"x",')(n)}`],
  ["values before a name", repeated('"value":"')],
  ["flags with no value", (n) => `curl ${repeated("-b ")(n)}`],
  ["flags in quotes that never close", (n) => `curl ${repeated("-b 'x -b \"x ")(n)}`],
  ["flags behind words", (n) => `curl ${repeated("a a -b ")(n)}`],
  ["flags behind another program", (n) => `curl ${repeated("docker run a a a a a a -b ")(n)}`],
  ["one long run behind another program", (n) => `curl ${repeated("tar a a a a a ")(n)}-b`],
  ["flags behind separators", (n) => `curl ${repeated("| a -b ")(n)}`],
  ["objects that never close", (n) => `Cookie: ${repeated("a={")(n)}`],
  ["objects that never close behind a key", (n) => `Cookie: ${repeated('a={"b":')(n)}`],
  ["flags behind white space", (n) => `curl ${repeated(`a${" ".repeat(60)}-b `)(n)}`],
  ["sentences", repeated("cookie: a=b c ")],
  ["entries of plain words", (n) => `cookies:[${repeated('{"value":"a b c d e f g h i j"},')(n)}`],
  ["glued flags", (n) => `curl ${repeated(".-b")(n)}`],
  ["a run of switches", (n) => `curl -${repeated("s")(n)}`],
  ["quoted pieces of one argument", (n) => `curl -b 'a='${repeated("\"b\"'c'")(n)}`],
  ["headers whose name is private", repeated("Cookie: <private>a=</private>b ")],
  ["one header of private names", (n) => `Cookie: ${repeated("<private>a=</private>b; ")(n)}`],
  ["table cells whose name is private", repeated("| Cookie | <private>a=</private>b ")],
  ["bold headers whose name is private", repeated("**Cookie:** <private>a=</private>b; ")],
  [
    "long names before a private one",
    repeated(`requestCookie: ${"a".repeat(250)}<private>b</private> `),
  ],
  [
    "folded lines of private names",
    (n) => `Cookie: a=b;${repeated("\n  <private>a=</private>b;")(n)}`,
  ],
  [
    "glued headers of private names",
    (n) => `curl ${repeated("-HCookie:<private>a=</private>b ")(n)}`,
  ],
  ["names a token took", (n) => `Cookie: ${repeated("***REDACTED***_b; ")(n)}`],
  ["long names before a hidden one", repeated(`Cookie: ${"a".repeat(250)}***REDACTED***_b `)],
  ["share links without a key", repeated("https://send.bitwarden.com/#aaaa***REDACTED")],
  ["share links with a cut address", repeated("https://pass.proton.***REDACTED***aaaa")],
  ["digits and colons", repeated("123456:")],
  ["dotted token parts", repeated("dp.st.ab.")],
];

describe("a long input built against the cookie readings stays linear", () => {
  for (const [name, build] of ROWS) {
    test(
      name,
      () => {
        const measured = expectLinear(
          build,
          (text) => void redactRawOutput(text, { redactTokens: true }),
          8 * 1024,
        );
        expect(measured.ratio).toBeGreaterThan(0);
      },
      LINEAR_TEST_TIMEOUT_MS,
    );
  }
});
