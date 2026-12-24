/**
 * A private region beside a login cookie or another secret: whichever is
 * taken out first, neither the words of the region nor the secret is left.
 */
import { describe, expect, test } from "bun:test";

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

test("a private part beside a cookie word is no cookie", () => {
  for (const text of [`Cookie: ${REGION}`, `Cookie: ${REGION}, sugar`, `curl -b ${REGION} u`]) {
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
