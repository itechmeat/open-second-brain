/**
 * `hideCredentials`: a text the product received, with its credentials,
 * one-time codes and login links hidden and everything else in its place.
 */
import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";

import { hideCredentials, redactRawOutput } from "../../src/core/redactor.ts";
import { FAKE_VENDOR_KEY, fakeCredential } from "../helpers/fake-credentials.ts";

const SECRET = fakeCredential("hunter", "2-Qx81");
const HIDDEN = "***REDACTED***";

describe("a private region keeps its tags and its place", () => {
  test("credentials inside it are hidden, the rest of it is not", () => {
    expect(hideCredentials(`a <private>note, key ${FAKE_VENDOR_KEY} here</private> b`)).toBe(
      `a <private>note, key ${HIDDEN} here</private> b`,
    );
    expect(hideCredentials(`<private>\ntoken=${SECRET}\nfix the port\n</private>\nend`)).toBe(
      `<private>\ntoken=${HIDDEN}\nfix the port\n</private>\nend`,
    );
  });

  test("a label in front of a region has its value in it", () => {
    for (const label of [
      "password=",
      "password: ",
      "api_key = ",
      "Authorization: Bearer ",
      '{"password":"',
      "token:\n",
      "--password ",
    ]) {
      for (const text of [
        `${label}<private>${SECRET}</private> b`,
        `${label}<private>\n${SECRET}\n</private>`,
        `<private>${label}</private>${SECRET} b`,
        `${label}<private>${SECRET}`,
      ]) {
        const hidden = hideCredentials(text);
        expect(hidden).not.toContain(SECRET);
        expect(hidden).toContain("<private>");
      }
    }
  });

  test("a value the tag cut in two is hidden on both sides", () => {
    const hidden = hideCredentials(`password=${SECRET}<private>${SECRET}</private>`);
    expect(hidden).toBe(`password=${HIDDEN}<private>${HIDDEN}</private>`);
  });

  test("a cut value is hidden on both sides, whatever its label and its second half begin with", () => {
    for (const label of ["password=", "password: ", "--token "]) {
      for (const second of [SECRET, `_${SECRET}`, `-${SECRET}`, `/+${SECRET}`, `==${SECRET}`]) {
        for (const text of [
          `${label}${SECRET}<private>${second}</private>`,
          `<private>${label}${SECRET}</private>${second}`,
        ]) {
          expect([text, hideCredentials(text).includes(SECRET)]).toEqual([text, false]);
        }
      }
    }
  });

  test("an open quote runs on over every tag until it closes", () => {
    for (const quote of ['"', "'"]) {
      for (const text of [
        `password=${quote}correct <private>horse</private> battery staple${quote} fix the port`,
        `password=${quote}<private>correct horse</private> battery staple${quote} fix the port`,
        `password=${quote}correct <private>horse</private> and <private>battery</private> staple${quote} fix the port`,
      ]) {
        const hidden = hideCredentials(text);
        expect(hidden).not.toMatch(/correct|horse|battery|staple/);
        expect(hidden.endsWith(" fix the port")).toBe(true);
      }
    }
  });

  test("a quoted value that was closed in front of the tag does not run on", () => {
    const hidden = hideCredentials(`password: "${SECRET}"<private>note</private>`);
    expect(hidden).toBe(`password: "${HIDDEN}"<private>note</private>`);
    // The other form loses its quotes: what stands right behind it goes as well, no more.
    expect(hideCredentials(`password="${SECRET}"<private>note this</private>`)).toBe(
      `password=${HIDDEN}<private>${HIDDEN} this</private>`,
    );
  });

  test("a value that reaches to the end of its line does so over the tags of a region in it", () => {
    for (const text of [
      "password: correct horse<private>battery staple</private>",
      "password: correct <private>horse</private>",
      "password: correct <private>horse</private> battery <private>staple</private> correct",
      "password: correct<private>horse battery",
    ]) {
      const hidden = hideCredentials(`${text}\nuse tabs`);
      expect([text, hidden.replace(/correct|horse|battery|staple/, "")]).toEqual([text, hidden]);
      expect(hidden.endsWith("\nuse tabs")).toBe(true);
    }
    // Neither the next line nor what follows a region the value began and ended in.
    expect(hideCredentials(`password: ${SECRET}\n<private>use tabs</private>`)).toBe(
      `password: "${HIDDEN}"\n<private>use tabs</private>`,
    );
    expect(hideCredentials(`<private>password: ${SECRET}</private> use tabs`)).toBe(
      `<private>password: "${HIDDEN}"</private> use tabs`,
    );
  });

  test("a value that ends with its region or block does not go on in the next region", () => {
    for (const tag of ["private", "bash-stdout"]) {
      const text = `<${tag}>password: ${SECRET}</${tag}> <private>keep this</private> use tabs`;
      expect(hideCredentials(text)).toBe(
        `<${tag}>password: "${HIDDEN}"</${tag}> <private>keep this</private> use tabs`,
      );
    }
  });

  test("the time does not grow with the square of a run of white space", () => {
    const from = performance.now();
    hideCredentials(`use${" ".repeat(200_000)}tabs`);
    expect(performance.now() - from).toBeLessThan(2000);
  });

  test("the second half of a cut value is hidden in any script", () => {
    expect(hideCredentials("password=caf<private>\u00e9\u00e8</private>")).toBe(
      `password=${HIDDEN}<private>${HIDDEN}</private>`,
    );
  });

  test("what follows a region that ends in a credential stays", () => {
    const link = "https://mine.example/a";
    expect(hideCredentials(`<private>token=${SECRET}</private>, then ${link}`)).toBe(
      `<private>token=${HIDDEN}</private>, then ${link}`,
    );
  });
});

describe("no rule reads across the tag of a host block", () => {
  test("a label at the end of a block takes neither the closing tag nor the next line", () => {
    const text = "<system-reminder>\npassword: </system-reminder>\nuse tabs";
    expect(hideCredentials(text)).toBe(text);
  });

  test("a credential in a tag is hidden, in one cut at the end too", () => {
    expect(hideCredentials(`<private password=${SECRET}>x</private>`)).not.toContain(SECRET);
    expect(hideCredentials(`<untrusted_source origin="a" token=${SECRET}`)).not.toContain(SECRET);
  });
});

test("an unfinished tag stays a tag when what follows it is hidden", () => {
  const text = `password=<system-reminder<b>${SECRET}\nmore`;
  expect(hideCredentials(text)).toMatch(/^password=<system-reminder</);
});

test("a one-time code and a login link go, a marker around a hidden value stays whole", () => {
  expect(hideCredentials("Your verification code is 483920.")).toBe(
    `Your verification code is ${HIDDEN}.`,
  );
  expect(hideCredentials("your code is <private>483920</private>")).toBe(
    `your code is <private>${HIDDEN}</private>`,
  );
  expect(
    hideCredentials("open https://app.example/magic-link/Ab12Cd34Ef56Gh78Ij90 now"),
  ).not.toContain("Ab12Cd34Ef56Gh78Ij90");
  expect(
    hideCredentials('@o2b feedback positive topic=keys principle="Rotate the token: monthly"'),
  ).toBe(`@o2b feedback positive topic=keys principle="Rotate the token: ${HIDDEN}"`);
});

test("a text longer than the redactor's window loses nothing and is read to its end", () => {
  const text = `${"fix the port\n".repeat(90_000)}token=${SECRET}`;
  const hidden = hideCredentials(text);
  expect(text.length).toBeGreaterThan(1024 * 1024);
  expect(hidden).toBe(text.replace(SECRET, HIDDEN));
});

const credential = fc
  .stringMatching(/^[a-z]{4}[A-Z]{3}[0-9]{4}[a-zA-Z0-9]{8,20}$/)
  .filter((value) => !/^(?:true|null)/i.test(value));

test("a labelled credential is hidden wherever it stands, and the rest is not", async () => {
  let inRegion = 0;
  await fc.assert(
    fc.property(
      credential,
      fc.constantFrom("password=", "api_key: ", "Authorization: Bearer ", "secret = ", "--token "),
      fc.constantFrom(
        ["", ""],
        ["<private>", "</private>"],
        ["<system-reminder>\n", "\n</system-reminder>"],
      ),
      fc.constantFrom("", "fix the port\n", "see https://mine.example/a\n"),
      (value, label, [open, close], before) => {
        if (open === "<private>") inRegion++;
        const hidden = hideCredentials(`${before}${open}${label}${value}${close}\nuse tabs`);
        expect(hidden).not.toContain(value);
        expect(hidden.startsWith(`${before}${open}`)).toBe(true);
        expect(hidden.endsWith(`${close}\nuse tabs`)).toBe(true);
      },
    ),
    { numRuns: 1000 },
  );
  expect(inRegion).toBeGreaterThan(100);
});

test("a text without tags hides at least what the common redactor hides", async () => {
  let secrets = 0;
  const word = fc.oneof(
    credential,
    fc.constantFrom("password=", "token: ", "\n", " ", '"', "mine", "secret: |\n  ", ", "),
  );
  await fc.assert(
    fc.property(fc.array(word, { maxLength: 8 }), (words) => {
      const text = words.join("");
      const common = redactRawOutput(text);
      if (common !== text) secrets++;
      const hidden = hideCredentials(text);
      // White space at the end can carry an open quote over a line that no label names.
      const compared = redactRawOutput(text.trimEnd());
      for (const value of words) {
        if (value.length > 14 && !compared.includes(value)) expect(hidden).not.toContain(value);
      }
      if (common === text && !text.includes(HIDDEN)) expect(hidden).toBe(text);
    }),
    { numRuns: 5000 },
  );
  expect(secrets).toBeGreaterThan(500);
});
