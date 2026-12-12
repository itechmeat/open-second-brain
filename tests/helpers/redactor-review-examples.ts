/**
 * Hand-written redactor inputs: each shape a review of the several-secrets
 * fix reproduced, and each shape that fix was written for. Shared by the
 * finding tests and the differential test against the 2.6.2 floor. Every
 * secret is invented.
 */

import type { RedactRawOutputOptions } from "../../src/core/redactor.ts";
import { fakeCredential } from "./fake-credentials.ts";

export interface ReviewExample {
  readonly name: string;
  readonly text: string;
  /** Substrings that must not survive redaction under {@link opts}. */
  readonly secrets: ReadonlyArray<string>;
  readonly opts?: RedactRawOutputOptions;
}

const JWT = fakeCredential(
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
  ".eyJzdWIiOiIxMjM0NTY3ODkwIn0",
  ".c2lnbmF0dXJlLXNlZ21lbnQ",
);
const VENDOR = fakeCredential("sk-", "fictional");
const TOKENS = { redactTokens: true } as const;

export const REVIEW_EXAMPLES: ReadonlyArray<ReviewExample> = [
  // Finding 1: a token-shaped label must not be replaced before its value is read.
  {
    name: "a label with digits and dashes, token pass on",
    text: "tenant-12345678-password: invented-short",
    secrets: ["invented", "short"],
    opts: TOKENS,
  },
  // Finding 2: a token-shaped word inside a value is no end of the value.
  {
    name: "a passphrase holding a token-shaped word",
    text: `password: first ${VENDOR} last`,
    secrets: ["first", VENDOR, "last"],
    opts: TOKENS,
  },
  {
    name: "a connection string after a token-shaped word",
    text: `password: ${VENDOR} host=db9 user=adm1n`,
    secrets: [VENDOR, "db9", "adm1n"],
    opts: TOKENS,
  },
  // Finding 3: quoted env values with escapes and line breaks.
  {
    name: "an env value with an escaped quote",
    text: 'PASSWORD="first \\"second third"',
    secrets: ["first", "second", "third"],
  },
  {
    name: "an env value across a line break",
    text: fakeCredential('PASSWORD="first', '\nlast" next'),
    secrets: ["first", "last"],
  },
  {
    name: "a colon value with an escaped quote",
    text: 'password: "first \\"second third" after',
    secrets: ["first", "second", "third"],
  },
  // Finding 4: a blank line inside a block value.
  {
    name: "a list-item block with a blank line",
    text: "- password: |\n    first\n\n    last\n- other: kept",
    secrets: ["first", "last"],
  },
  {
    name: "a block with a blank line",
    text: "password: |\n  first\n\n  last\nother: kept",
    secrets: ["first", "last"],
  },
  // Finding 7 and the cheap wins: prefixed, suffixed and single-quoted labels, flags.
  { name: "a prefixed colon label", text: "DB_PASSWORD: invented1", secrets: ["invented1"] },
  { name: "a suffixed env label", text: "SECRET_KEY=invented2 next", secrets: ["invented2"] },
  {
    name: "a prefixed JSON key",
    text: '{"db_password": "invented3", "mode": "fast"}',
    secrets: ["invented3"],
  },
  {
    name: "a single-quoted key",
    text: "{'password': 'invented4', 'mode': 'fast'}",
    secrets: ["invented4"],
  },
  {
    name: "a flag and its value in a command line",
    text: "tool --password invented5 --verbose",
    secrets: ["invented5"],
  },
  {
    name: "a flag whose value starts with a dash",
    text: "curl --oauth2-bearer -invented6 https://example.test",
    secrets: ["invented6"],
  },
  // The several-secrets defect itself, in each shape and order.
  {
    name: "a labelled value before an env assignment",
    text: "password: hunter2 and api_key=k9z",
    secrets: ["hunter2", "k9z"],
  },
  {
    name: "a labelled value before a Bearer token",
    text: "password: hunter2 Bearer abc123def",
    secrets: ["hunter2", "abc123def"],
  },
  {
    name: "a labelled value before a bare JWT",
    text: `password: hunter2 ${JWT}`,
    secrets: ["hunter2", JWT],
  },
  {
    name: "a labelled value before a JSON entry",
    text: 'password: hunter2 "token": "abc123"',
    secrets: ["hunter2", "abc123"],
  },
  {
    name: "a labelled value before a known literal",
    text: "password: hunter2 then lit3ral0",
    secrets: ["hunter2", "lit3ral0"],
    opts: { literals: ["lit3ral0"] },
  },
  {
    name: "a header before a labelled value",
    text: "Authorization: Bearer abc123def password: hunter2",
    secrets: ["abc123def", "hunter2"],
  },
  {
    name: "a quoted env value holding spaces",
    text: 'export PASSWORD="correct horse battery"',
    secrets: ["correct", "horse", "battery"],
  },
  {
    name: "an env value that is a Bearer header",
    text: "authorization=Bearer abc123def",
    secrets: ["abc123def"],
  },
  { name: "a spaced Bearer assignment", text: "bearer = abc123def", secrets: ["abc123def"] },
  {
    name: "a secret glued to a labelled value",
    text: "password: hunter2,api_key=k9z",
    secrets: ["hunter2", "k9z"],
  },
  // A second review: a quoted value whose longer reading ran on past its
  // closing quote into a label glued behind it, a Bearer value cut at a
  // credential word inside the token, and quoted readings that crossed
  // line breaks into a later label's value.
  {
    name: "a quoted env value with a space, a label glued behind it",
    text: 'password="a1 b1",token: gluedv1 more1',
    secrets: ["a1", "b1", "gluedv1", "more1"],
  },
  {
    name: "a single-quoted env value with a space, a label glued behind it",
    text: "password='a2 b2';api_key: gluedv2 more2",
    secrets: ["a2", "b2", "gluedv2", "more2"],
  },
  {
    name: "a quoted suffixed env value, a suffixed label glued behind it",
    text: 'SECRET_KEY="a3 b3",API_SECRET_KEY= gluedv3',
    secrets: ["a3", "b3", "gluedv3"],
  },
  {
    name: "a quoted flag value, a suffixed label glued behind it",
    text: '--password "a4 b4",SECRET_KEY= gluedv4',
    secrets: ["a4", "b4", "gluedv4"],
  },
  {
    name: "an env Bearer value holding a credential word",
    text: "authorization=Bearer abcpwdxyz123 next",
    secrets: ["abcpwdxyz123", "pwdxyz123"],
  },
  {
    name: "an env Bearer value holding a credential word after an underscore",
    text: "token=Bearer zz_secretqq99",
    secrets: ["zz_secretqq99", "secretqq99"],
  },
  {
    name: "an unclosed colon quote, then a quoted label on a later line",
    text: fakeCredential('password: "open5', '\nplain words\npassword: "crossv5 tail5\nend'),
    secrets: ["open5", "crossv5", "tail5"],
  },
  {
    name: "an unclosed prefixed colon quote, then a prefixed label on a later line",
    text: 'DB_PASSWORD: "open6 token\nplain words\nAPP_TOKEN: "crossv6 tail6" more6\nend',
    secrets: ["open6", "crossv6", "tail6"],
  },
  {
    name: "an unclosed flag quote, then a flag on a later line",
    text: '--password "open7 token\nplain words\n--api-key "crossv7 tail7"\nend',
    secrets: ["open7", "crossv7", "tail7"],
  },
  {
    name: "an unclosed suffixed env quote, then a suffixed label on a later line",
    text: 'SECRET_KEY="open8 token\nplain words\nAPI_SECRET_KEY="crossv8 tail8"\nend',
    secrets: ["open8", "crossv8", "tail8"],
  },
  {
    name: "five secrets of five kinds",
    text: `password: hunter2 x "token": "abc123" y api_key=k9z z Bearer qwe456 ${JWT} w`,
    secrets: ["hunter2", "abc123", "k9z", "qwe456", JWT],
  },
];
