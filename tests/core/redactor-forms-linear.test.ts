/**
 * Inputs built against the readings of colour codes, share links, sign-in
 * text, cookie names and settings tables. Each is timed at 256 KiB and at
 * 1 MiB (`expectLinear`): linear work gives about 4, quadratic work about 16.
 */
import { describe, expect, test } from "bun:test";

import { safeContinuityPayload } from "../../src/core/audit/continuity/redaction.ts";
import {
  redactRawOutput,
  stripPrivateAndSignIn,
  stripSignInSecrets,
  stripSignInSecretsIn,
} from "../../src/core/redactor.ts";
import {
  hideTableCredentials,
  visibleTableText,
} from "../../src/core/sources/ingest/table-note.ts";
import { expectLinear, LINEAR_TEST_TIMEOUT_MS } from "../helpers/linear-time.ts";

const SMALLER_INPUT = 256 * 1024;

const repeated = (part: string) => (size: number) =>
  part.repeat(Math.max(1, Math.floor(size / part.length)));

type Row = readonly [name: string, build: (size: number) => string];

const REDACTOR_ROWS: ReadonlyArray<Row> = [
  ["colour codes without a credential", repeated("\u001b[1;32mx ")],
  ["colour codes that never end", repeated("\u001b[1;1;1;1;")],
  ["one endless colour code", (n) => `\u001b[${repeated("1;")(n)}`],
  ["colour codes at the start of a line", repeated("\u001b[1m")],
  ["token-shaped labels", repeated("sk-a-password_key=x ")],
  ["share hosts without a key", repeated("send.bitwarden.com/#%2F%2F%2F%2F")],
  ["share links that start again in the query", repeated("share.1password.com/s?")],
  ["cut share links that go on", repeated("pass.proton.***REDACTED***%")],
  ["cut paths of share links", repeated("pass.proton.me/secure-***REDACTED***?a%")],
  ["share links with an encoded query", repeated("share.1password.com/s%3F")],
  ["cookie names that run on", repeated("cookie-")],
  ["cookie names with no separator", repeated("cookie")],
  ["cookie lines with no value", repeated("Cookie\n")],
  ["cookie lines that go on", (n) => `Cookie: a=b${repeated("\n a=b")(n)}`],
  ["cookie cells", repeated("Cookie|")],
  ["cookie cells with a pair", repeated("| Cookie | a=b ")],
  ["cookie names in token runs", repeated("aB3dE5fG7hI9jK1lM3nO5pQ7/COOKIE= ")],
  ["cookie lists that never close", repeated("cookieJar:[")],
  ["glued header flags", repeated("-HCookie:")],
  ["cookie names with an open quote", repeated("requestCookie:'")],
  ["bold cookies", repeated("**Cookie:** a=")],
  ["addresses after a scheme", repeated("Bearer a://b:")],
  ["hidden schemes with no host", repeated("***REDACTED***://b:")],
  ["hidden schemes with a quote in the name", repeated("***REDACTED***://b'c")],
  ["one endless address after a scheme", (n) => `Bearer a://${repeated("b@")(n)}`],
];

const SIGN_IN_ROWS: ReadonlyArray<Row> = [
  ["phrases without a code", repeated("your code is ")],
  ["phrases on lines of their own", repeated("verification code\n")],
  ["codes without a phrase", repeated("482913 is your ")],
  ["tags that never close", repeated("otp <")],
  ["marks after a phrase", repeated("otp (((((((( ")],
  ["login paths", repeated("https://example.com/login/")],
  ["one endless login path", (n) => `https://example.com${repeated("/login")(n)}`],
  ["site lines", repeated("@example.com #482913\n")],
  ["blank lines", repeated("\n\n\n ")],
  ["phrases with a line to enter", repeated("your code\nenter ")],
  ["names inside a phrase", repeated("your a ")],
  ["one endless random link value", (n) => `https://example.com/login/${repeated("a1B")(n)}`],
  ["escaped slashes", (n) => `https:\\/\\/example.com${repeated("\\/login")(n)}`],
  ["escaped marks", (n) => `https://example.com/login?token=${repeated("\\_")(n)}`],
  ["marks before a sign", (n) => `https://example.com/login?token=a1b2${repeated("!")(n)}=`],
  ["marks behind a value", (n) => `https://example.com/login?token=a1${repeated(",b")(n)}`],
  ["marks in every piece", (n) => `https://example.com/login${repeated("?token=,a")(n)}`],
  ["hosts that never bind a code", repeated("@a.b.c.d.e.f.g.h #")],
  ["names in brackets", repeated("otp (OTP) ")],
  ["login links with a value", repeated("https://a.b/login?token=abc123 ")],
];

/** Texts with private regions: each region, link and cell is passed once. */
const PRIVATE_ROWS: ReadonlyArray<Row> = [
  ["regions and links", repeated("<private>otp</private> https://a.b/login?token=abc123\n")],
  ["regions that never close", repeated("<private>otp\n")],
  ["regions in cells", repeated('"<private>otp</private>\n482913",b\n')],
  ["regions over cells", repeated("<private>a,b\n</private>,")],
];

const TABLE_ROWS: ReadonlyArray<Row> = [
  ["a table on one line", repeated("password,")],
  [
    "rows of distinct names",
    (n) => Array.from({ length: n / 16 }, (_, i) => `item${i},v${i}`).join("\n"),
  ],
  ["a quote that never closes", (n) => `a,"${repeated("x\n")(n)}`],
  ["rows before a quote that never closes", (n) => `a,b\n${repeated('"x\n",y\n')(n)}z,"`],
  ["slashes under a key", (n) => `name,value\nopenai_key,a1${repeated("/")(n)}`],
  ["digits and letters in a first value", (n) => `api_key,a1b${repeated("-")(n)}`],
  ["login links in cells", repeated("https://example.com/login,")],
];

const ROW_ROWS: ReadonlyArray<Row> = [
  ["a name of capitals", repeated("A")],
  ["a name of humps", repeated("aB")],
  ["a name of parts", repeated("a-")],
];

const GROUPS: ReadonlyArray<readonly [string, ReadonlyArray<Row>, (text: string) => unknown]> = [
  [
    "redactor",
    REDACTOR_ROWS,
    (text) => redactRawOutput(text, { redactTokens: true, maxInput: Infinity }),
  ],
  ["sign-in strip", SIGN_IN_ROWS, stripSignInSecrets],
  ["private and sign-in strip", PRIVATE_ROWS, stripPrivateAndSignIn],
  ["private parts of a table", PRIVATE_ROWS, (text) => visibleTableText("a.csv", text)],
  [
    "stored row",
    ROW_ROWS,
    (name) =>
      safeContinuityPayload({ rows: [{ name, value: 1 }, { [name]: 1 }, { [name]: ["a"] }] }),
  ],
  ["settings table", TABLE_ROWS, (text) => hideTableCredentials("a.csv", text)],
];

test(
  "a nested value stays linear",
  () => {
    const nested = (levels: number): unknown => {
      let value: unknown = "otp";
      for (let level = 0; level < levels; level++) value = [value];
      return value;
    };
    expectLinear(nested, (value) => void stripSignInSecretsIn(value), 16_000);
  },
  LINEAR_TEST_TIMEOUT_MS,
);

for (const [group, rows, work] of GROUPS) {
  describe(`${group}: a hostile input stays linear`, () => {
    for (const [name, build] of rows) {
      test(
        name,
        () => {
          expect(
            expectLinear(build, (text) => void work(text), SMALLER_INPUT).ratio,
          ).toBeGreaterThan(0);
        },
        LINEAR_TEST_TIMEOUT_MS,
      );
    }
  });
}
