import { describe, expect, test } from "bun:test";

import { REDACTION_PLACEHOLDER, redactRawOutput } from "../../src/core/redactor.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { REVIEW_EXAMPLES } from "../helpers/redactor-review-examples.ts";

/**
 * Several secrets on one line, and the shapes a review of that fix found.
 * Each pass of the redactor owns one shape and the passes run one after
 * another over the same text, so a later pass meets what an earlier one
 * left. A labelled value is hidden to its end, whatever else the line
 * holds, and a second run over the output changes nothing.
 */

const PH = REDACTION_PLACEHOLDER;
const Q = JSON.stringify(PH);

describe("every hand-written example hides its secrets", () => {
  for (const example of REVIEW_EXAMPLES) {
    test(example.name, () => {
      const out = redactRawOutput(example.text, example.opts);
      for (const secret of example.secrets) expect(out).not.toContain(secret);
      expect(redactRawOutput(out, example.opts)).toBe(out);
    });
  }
});

describe("what each shape comes out as", () => {
  const CASES: ReadonlyArray<readonly [string, string, Parameters<typeof redactRawOutput>[1]?]> = [
    // A labelled value runs to the end of its line, whatever stands in it.
    ["password: hunter2 and api_key=k9z", `password: ${Q}`],
    ["password: hunter2 token: abc123", `password: ${Q}`],
    ["password: first sk-fictional last", `password: ${Q}`, { redactTokens: true }],
    // A token-shaped label: the value is read before the token pass runs.
    ["tenant-12345678-password: invented-short", `${PH}: ${Q}`, { redactTokens: true }],
    // A header keeps its scheme word; a label after it is read on.
    [
      "Authorization: Bearer abc123def password: hunter2",
      `Authorization: Bearer ${PH} password: ${Q}`,
    ],
    // Quoted values to their real closing quote; a line break stays a line break.
    ['PASSWORD="first \\"second third" next', `PASSWORD=${PH} next`],
    [fakeCredential('PASSWORD="first', '\nlast" next'), `PASSWORD=${PH}\n next`],
    ["token='correct horse' next", `token=${PH} next`],
    ['password: "first \\"second third" after', `password: ${Q} after`],
    ["password: 'it''s here' after", `password: '${PH}' after`],
    ["authorization=Bearer abc123def", `authorization=${PH}`],
    ["bearer = abc123def", `bearer ${PH}`],
    // A quoted value ends before a label glued behind it, which keeps its own value.
    ['password="a b",token: c d', `password=${PH},token: ${Q}`],
    ["password='a b';api_key: c d", `password=${PH};api_key: ${Q}`],
    // A Bearer value is the scheme word and the whole token.
    ["authorization=Bearer abcpwdxyz123 next", `authorization=${PH} next`],
    // A quoted value that holds a label and crosses a line break runs to
    // the end of its closing quote's line; its line breaks stay.
    [fakeCredential('password: "a', '\ntoken: b" next\nline2'), `password: ${Q}\n\nline2`],
    [fakeCredential('DB_PASSWORD: "a', '\ntoken: b" next\nline2'), `DB_PASSWORD: ${Q}\n\nline2`],
    // One that holds a credential word that is no label is read like any
    // other quoted value: to its closing quote, line breaks kept.
    [
      fakeCredential('DB_PASSWORD: "a', '\ntoken b" next\nline2'),
      `DB_PASSWORD: ${Q}\n next\nline2`,
    ],
    [fakeCredential('password: "open', '\ntoken: "c d" x\nline3'), `password: ${Q}\n\nline3`],
    // A Bearer token is read whole, a credential word inside it included;
    // only a label with its own sign stops it.
    ["token=Bearer abc9-token next", `token=${PH} next`],
    ["token=Bearer abc9_token,password: c d", `token=${PH},password: ${Q}`],
    // An escaped quote is no end of a quoted value.
    [fakeCredential('PASSWORD="first', '\\"second third" next'), `PASSWORD=${PH} next`],
    // A label glued behind a quoted value stays glued on a second run.
    ['password="a b"token: c d', `password=${PH}token: ${Q}`],
    // A credential word inside a quoted value that is no label of its own.
    [fakeCredential('PASSWORD="first', ' token last" next'), `PASSWORD=${PH} next`],
    [
      fakeCredential('{"db_password": "alpha', ' token beta", "user": "bob"}'),
      `{"db_password": ${Q}, "user": "bob"}`,
    ],
    // A label inside a quoted value: the value is read to its closing quote
    // and on to the end of its line, everything the label's own reading took
    // included, so no word of the value before the label stays.
    [fakeCredential('PASSWORD="first', ' token: last" next'), `PASSWORD=${PH}`],
    [fakeCredential('PASSWORD="first second', ' token: last" next\nkept'), `PASSWORD=${PH}\nkept`],
    // Block headers with the indentation indicator first, and with a comment.
    ["- password: |2-\n    hunter2x\n- other: kept", `- password: ${Q}\n- other: kept`],
    ["password: | # rotated\n  hunter2x\nother: kept", `password: ${Q}\nother: kept`],
    ["password: # rotated\n  - hunter2x\nother: kept", `password: ${Q}\nother: kept`],
    // A JSON number is replaced whole, by a JSON string.
    ['{"db_password":1e5}', `{"db_password":${Q}}`],
    ['{"db_password": -1.5E+3, "a": 1}', `{"db_password": ${Q}, "a": 1}`],
    ['{"password": 2e5}', `{"password": ${Q}}`],
    // A suffixed label that looks like a token keeps its value hidden with the token pass on.
    ["tenant-12345678-password_KEY= demo123", `tenant-12345678-password_KEY= ${PH}`],
    ["tenant-12345678-password_KEY= demo123", `${PH}= ${PH}`, { redactTokens: true }],
    // Blocks across blank lines.
    ["- password: |\n    first\n\n    last\n- other: kept", `- password: ${Q}\n- other: kept`],
    ["password: |\n  first\n\n  last\nother: kept", `password: ${Q}\nother: kept`],
    ["password: |\n  first\n\nother: kept", `password: ${Q}\n\nother: kept`],
    // Labels with identifier parts, a suffix, single quotes; flags.
    ["DB_PASSWORD: invented1", `DB_PASSWORD: ${Q}`],
    ["app.token: invented1", `app.token: ${Q}`],
    ["SECRET_KEY=invented2 next", `SECRET_KEY=${PH} next`],
    ["AWS_SECRET_ACCESS_KEY=invented2", `AWS_SECRET_ACCESS_KEY=${PH}`],
    ['{"db_password": "invented3", "mode": "fast"}', `{"db_password": ${Q}, "mode": "fast"}`],
    ["{'password': 'invented4', 'mode': 'fast'}", `{'password': '${PH}', 'mode': 'fast'}`],
    ["tool --password invented5 --verbose", `tool --password ${PH} --verbose`],
    ["curl --oauth2-bearer -invented6 x", `curl --oauth2-bearer ${PH} x`],
    // A quoted value that never closes runs to the end of its line under
    // every kind of label, an escaped quote and a doubled single quote no
    // close; its placeholder keeps the opening quote and no closing one.
    // Split after the opening quote so no scanner reads a value here.
    [fakeCredential('password: "', "abc7 rest7"), fakeCredential('password: "', PH)],
    [fakeCredential("password: '", "abc7 rest7"), fakeCredential("password: '", PH)],
    [fakeCredential('password="', "abc7 rest7"), fakeCredential('password="', PH)],
    [fakeCredential("password='", "abc7 rest7"), fakeCredential("password='", PH)],
    [fakeCredential('SECRET_KEY="', "abc7 rest7"), fakeCredential('SECRET_KEY="', PH)],
    [fakeCredential('--password "', "abc7 rest7"), fakeCredential('--password "', PH)],
    [fakeCredential('--password = "', "abc7 rest7"), fakeCredential('--password "', PH)],
    [fakeCredential('{"password": "', "abc7 rest7"), fakeCredential('{"password": "', PH)],
    [fakeCredential('{"db_password": "', "abc7 rest7"), fakeCredential('{"db_password": "', PH)],
    [fakeCredential("{'db_password': '", "abc7 rest7"), fakeCredential("{'db_password': '", PH)],
    [fakeCredential('password: "', 'abc7 \\" rest7'), fakeCredential('password: "', PH)],
    [fakeCredential("password: '", "it''s rest7"), fakeCredential("password: '", PH)],
    [
      fakeCredential('tenant-12345678-password_KEY= "', "abc7 rest7"),
      fakeCredential(PH, '= "', PH),
      { redactTokens: true },
    ],
    // A doubled single quote inside a value that closes is no close either.
    [fakeCredential("password: '", "it''s' after"), fakeCredential("password: '", PH, "' after")],
    // The line stays a line: the next one is not read as the value.
    [fakeCredential('password="', "abc7\nrest7"), fakeCredential('password="', PH, "\nrest7")],
    // A value read to an escaped quote on a later line never closed: its
    // line breaks go with it, so no blank line stands where it stood.
    [
      fakeCredential('password: "', 'abc7\nmid7 \\"\nrest7'),
      fakeCredential('password: "', PH, "\nrest7"),
    ],
  ];
  for (const [input, expected, opts] of CASES) {
    test(JSON.stringify(input), () => {
      const out = redactRawOutput(input, opts);
      expect(out).toBe(expected);
      expect(redactRawOutput(out, opts)).toBe(out);
    });
  }
});

describe("the order of the secrets on a line does not matter", () => {
  const PARTS: ReadonlyArray<readonly [string, string]> = [
    ["password: hunter2", "hunter2"],
    ["api_key=k9z", "k9z"],
    ['"token": "abc123"', "abc123"],
    ["Bearer qwe456", "qwe456"],
    ["--secret s3cv4l", "s3cv4l"],
  ];
  for (const [a, aSecret] of PARTS) {
    for (const [b, bSecret] of PARTS) {
      if (a === b) continue;
      test(`${a} then ${b}`, () => {
        const out = redactRawOutput(`${a} ${b}`);
        expect(out).not.toContain(aSecret);
        expect(out).not.toContain(bSecret);
      });
    }
  }
});

describe("ordinary text the wider labels leave alone", () => {
  // A label has to END in the credential word (or its key suffix), so a
  // name that only mentions one keeps its value.
  const UNTOUCHED = [
    "claude --max-tokens 4096 --token-file /run/t --password-stdin",
    "serve --no-password --verbose",
    "max_tokens: 4096",
    "password_hint: the usual one",
    "token_count: 5",
    '{"token_type": "refresh", "max_tokens": 4096}',
    "TOKENS_PER_MINUTE=90000",
    `already ${PH} and api_key=${PH}`,
    `curl -H "Authorization: Bearer ${PH}" -H "X-Trace: on"`,
  ];
  for (const text of UNTOUCHED) {
    test(text, () => {
      expect(redactRawOutput(text)).toBe(text);
    });
  }

  test("what the wider labels do hide that is not a credential", () => {
    // Recorded, not endorsed: a word after a credential flag in prose, and
    // the value of a name that ends in a credential word.
    expect(redactRawOutput("pass --token to the tool")).toBe(`pass --token ${PH} the tool`);
    expect(redactRawOutput("reset_password: /account/reset")).toBe(`reset_password: ${Q}`);
    expect(redactRawOutput('{"next_page_token": "p2"}')).toBe(`{"next_page_token": ${Q}}`);
  });
});

describe("a Bearer token longer than a quoted value's bound", () => {
  const long = "a1".repeat(4600);

  test("is hidden whole", () => {
    const out = redactRawOutput(`token=Bearer ${long} next`);
    expect(out).toBe(`token=${PH} next`);
  });

  test("still leaves a label glued behind it its own value", () => {
    const out = redactRawOutput(`token=Bearer ${long},password: c d`);
    expect(out).toBe(`token=${PH},password: ${Q}`);
  });
});
