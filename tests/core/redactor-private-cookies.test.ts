/**
 * A private region beside a login cookie or another secret: whichever is
 * taken out first, neither the words of the region nor the secret is left.
 */
import { describe, expect, test } from "bun:test";

import { redactForEgress } from "../../src/core/egress/guard.ts";
import {
  redactRawOutput,
  redactStructured,
  stripPrivateRegions,
  withoutPrivateParts,
} from "../../src/core/redactor.ts";

const WORDS = "zzpriv";
const LOGIN = "Zx9Kq2Lm8Tr4";
const REGION = `<private>${WORDS}</private>`;

const leaf = (value: string): string => JSON.stringify(redactStructured({ a: value }).value);

const ORDERS: ReadonlyArray<readonly [string, (text: string) => string]> = [
  ["the secret rules alone", (text) => redactRawOutput(text)],
  ["the secret rules first", (text) => stripPrivateRegions(redactRawOutput(text))],
  ["the region first", (text) => redactRawOutput(stripPrivateRegions(text))],
  ["a remote reader's text first", (text) => redactRawOutput(withoutPrivateParts(text))],
  ["a member of an object", leaf],
];

describe.each([...ORDERS])("%s", (_, hide) => {
  test.each([
    `Cookie: sid=${REGION}`,
    `Cookie: sid=${REGION}${LOGIN}; theme=a`,
    `Cookie: ${REGION}sid=${LOGIN}`,
    `Cookie: <private>sid=${WORDS}</private>; b=${LOGIN}`,
    `Cookie: <private>${WORDS}=</private>${LOGIN}`,
    `Cookie: s<private>${WORDS}=</private>${LOGIN}; b=c`,
    `Cookie: sid=${LOGIN} <private>\n${WORDS}\n</private>`,
    `Cookie: sid=${LOGIN}<private>\n${WORDS}\n</private>\nopen`,
    `Cookie: sid="${LOGIN}<private>"${WORDS}</private>`,
    `Cookie: a={"x":"${REGION}${LOGIN}"}; b=c`,
    `Set-Cookie: sid=${LOGIN}; Path=/<private>${WORDS}`,
    `${REGION} Cookie: sid=${LOGIN}`,
    `<private>\n${WORDS} Cookie: sid=${LOGIN}`,
    `curl -b 'sid=${REGION}${LOGIN}' u`,
    `curl -b '<private>${WORDS}=</private>${LOGIN}' u`,
    `curl -b 'sid=${LOGIN}<private>' ${WORDS}</private> u`,
    `{"Cookie":"sid=${LOGIN}${REGION}"}`,
    `{"Cookie":"<private>${WORDS}=</private>${LOGIN}"}`,
    `{"cookies":[{"name":"a","value":"${REGION}${LOGIN}"}]}`,
    `password: ${LOGIN} <private>\n${WORDS}\n</private>`,
    `password: ${REGION}${LOGIN}`,
    `password=${REGION}${LOGIN}`,
    `requestCookie: <private>${WORDS}=</private>${LOGIN}; b=c`,
    `cookie_header=sid=${LOGIN}; <private>${WORDS}=</private>${LOGIN}`,
    `SESSION_COOKIE=<private>${WORDS}</private>=${LOGIN}; b=c`,
    `{"requestCookie":"<private>${WORDS}=</private>${LOGIN}"}`,
    `curl -HCookie:<private>${WORDS}=</private>${LOGIN} u`,
    `**Cookie:** <private>${WORDS}=</private>${LOGIN}`,
    `**Cookie:** sid=${LOGIN}; <private>${WORDS}=</private>${LOGIN}`,
    `| Cookie | <private>${WORDS}=</private>${LOGIN} |`,
    `Cookie: sid=${LOGIN};\n  <private>${WORDS}=</private>${LOGIN}`,
    `SECRET_KEY=Cookie: <private>${WORDS}=</private>${LOGIN}; b=${LOGIN}`,
  ])("%s", (text) => {
    const out = hide(text);
    expect(out).not.toContain(WORDS);
    expect(out).not.toContain(LOGIN);
  });
});

test("an object's cookie whose name is private is hidden as a whole", () => {
  const { value } = redactStructured({ cookie: `<private>${WORDS}=</private>${LOGIN}` });
  expect(value).toEqual({ cookie: "***REDACTED***" });
});

test("a region in a leaf without white space is no path", () => {
  expect(
    redactStructured({ a: REGION, path: `notes/${REGION}.md`, b: "notes/x.md" }),
  ).toMatchObject({
    value: { a: "***PRIVATE***", path: "notes/***PRIVATE***.md", b: "notes/x.md" },
    redacted: true,
  });
});

describe("a member that is no path with its region is none without it", () => {
  const TOKEN = ["sk", "ant", "api03", "abcdefghijklmnopqrst"].join("-");

  test.each([
    `/login with password: ${LOGIN} <private>see https://wiki.example/${WORDS}</private>`,
    `/deploy token=${LOGIN} <private>ask ${WORDS}@example.com</private>`,
    `password=ab/${LOGIN}<private>${WORDS} one</private>`,
    `~/notes: Cookie: sid=${LOGIN} <private>ask ${WORDS}@example.com</private>`,
    `${TOKEN}/x<private>${WORDS} b</private>`,
  ])("%s", (body) => {
    const verdict = redactForEgress("brain-bank-export", { body }, { declared: "not-applied" });
    expect(verdict.outcome).toBe("released");
    const text = JSON.stringify(verdict);
    expect(text).toContain("***REDACTED***");
    for (const word of [LOGIN, WORDS, TOKEN]) expect(text).not.toContain(word);
  });
});

test("an object's cookie is one with its region or without it", () => {
  for (const cookie of [
    `<private>sid=a; t=</private>.${LOGIN}`,
    `${LOGIN}<private>; theme=dark</private>`,
    `<private>${WORDS}=</private>${LOGIN}`,
  ]) {
    expect(redactStructured({ Cookie: cookie }).value).toEqual({ Cookie: "***REDACTED***" });
  }
});

test("a member named as a cookie by a longer word is hidden with a private name", () => {
  const cookie = `<private>${WORDS}=</private>${LOGIN}`;
  for (const key of [
    "requestCookie",
    "cookie_header",
    "SESSION_COOKIE",
    `${"a-".repeat(80)}Cookie`,
  ]) {
    expect(redactStructured({ [key]: cookie }).value).toEqual({ [key]: "***REDACTED***" });
  }
});

describe("in a cell or a folded line only the word behind a private part is hidden", () => {
  const recipe = "<private>x</private>The recipe with oats";
  test.each([
    [`| Cookie | ${recipe} | 12 |`, "| Cookie | ***REDACTED*** recipe with oats | 12 |"],
    [
      `Cookie: sid=${LOGIN}\n  ${recipe}`,
      'Cookie: "***REDACTED***"\n  ***REDACTED*** recipe with oats',
    ],
    [`| Cookie | <private>sid=</private>${LOGIN}; b=${LOGIN} |`, "| Cookie | ***REDACTED*** |"],
  ])("%s", (text, shown) => {
    expect(redactRawOutput(text)).toBe(shown);
  });
});

test("a header glued to a flag leaves the next cookie its name", () => {
  const next = `Cookie: <private>${WORDS}=</private>${LOGIN}`;
  expect(redactRawOutput(`curl -HCookie:sid=${LOGIN}"${next}\n`)).not.toContain(LOGIN);
});

test("a private name does not take the start of the cookie behind it", () => {
  for (const cookie of [`Cookie: sid=${LOGIN}`, `-b sid=${LOGIN}`, `{"Cookie":"sid=${LOGIN}"}`]) {
    expect(redactRawOutput(`curl -b sid=a; <private>n</private>/${cookie}`)).not.toContain(LOGIN);
  }
});

describe("a header whose names are all private ends with the word of its value", () => {
  test.each([
    [
      "Cookie: <private>oat</private>-chip recipe from Anna, two cups",
      "Cookie: ***REDACTED*** recipe from Anna, two cups",
    ],
    [
      `Cookie: <private>x</private>-old, now {"cookies":[{"name":"sid","value":"${LOGIN}"}]}`,
      'Cookie: ***REDACTED*** now {"cookies":[{"name":"sid","value":"***REDACTED***"}]}',
    ],
    [`Cookie: <private>a=</private>${LOGIN} and more`, "Cookie: ***REDACTED*** and more"],
    [`Cookie: old one; <private>a=</private>${LOGIN} and more`, "Cookie: ***REDACTED*** and more"],
    [
      `Cookie: <private>a=</private>x; <private>b=</private>${LOGIN} and more`,
      "Cookie: ***REDACTED*** and more",
    ],
  ])("%s", (text, shown) => {
    expect(redactRawOutput(text)).toBe(shown);
  });
});

test("a private part beside a cookie word is no cookie", () => {
  for (const text of [
    `**Cookie:** ${REGION} is fine`,
    `| Cookie | ${REGION} |`,
    `requestCookie: ${REGION}, sugar`,
    `Cookie: ${REGION}`,
    `Cookie: ${REGION}, sugar`,
    `curl -b ${REGION} u`,
  ]) {
    expect(redactRawOutput(text)).toBe(stripPrivateRegions(text));
  }
});

describe("a text cut from a page after its secrets were hidden", () => {
  const page = `# Trip\n\nCookie: a=${LOGIN}\n\n<private>\nMeet ${WORDS}, Cookie: sid=${LOGIN}\nmore\n</private>\n`;

  test("loses the line that stands in a region", () => {
    const cut = redactRawOutput(`Meet ${WORDS}, Cookie: sid=${LOGIN}\nmore`);
    expect(cut).toContain(WORDS);
    expect(withoutPrivateParts(cut, page)).toBe("***PRIVATE***");
  });

  test("keeps the line that stands outside", () => {
    const cut = redactRawOutput(`Trip\n\nCookie: a=${LOGIN}`);
    expect(withoutPrivateParts(cut, page)).toBe(cut);
  });
});
