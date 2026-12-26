/**
 * `o2b brain redaction`: the owner's list of words to hide, from the first
 * pattern to the last, with every value the configuration may hold.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { declaredListSource, replaceDeclaredList } from "../../src/core/config.ts";
import { DECLARED_PATTERNS_SETTING } from "../../src/core/paths/index.ts";
import {
  DECLARED_LIMITS,
  type DeclaredEntry,
  REDACTION_PLACEHOLDER,
} from "../../src/core/redactor.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { FAKE_VENDOR_KEY } from "../helpers/fake-credentials.ts";
import { runCli } from "../helpers/run-cli.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let tmp: string;
let config: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-redaction-cli-"));
  config = join(tmp, "config.yaml");
  writeFileSync(config, `vault: "${join(tmp, "vault")}"\nother: "kept"\n`);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const redaction = (...argv: string[]) =>
  runCli(["brain", "redaction", ...argv], { env: { OPEN_SECOND_BRAIN_CONFIG: config } });

const stored = (): unknown => {
  const { text } = declaredListSource(config);
  return text === undefined ? undefined : JSON.parse(text);
};
const setRaw = (value: string): void =>
  writeFileSync(config, `other: "kept"\n${DECLARED_PATTERNS_SETTING}: "${value}"\n`);

describe("adding and removing", () => {
  test("a pattern with exceptions is stored as declared, and the answer says what follows", async () => {
    const done = await redaction("add", "acme*", "--except", "acme-docs", "--except", "acme-ui");
    expect(done).toMatchObject({ returncode: 0 });
    expect(stored()).toEqual([{ pattern: "acme*", except: ["acme-docs", "acme-ui"] }]);
    expect(readFileSync(config, "utf8")).toContain('other: "kept"');
    expect(done.stdout).toContain("entry 1");
    for (const said of ["exports", "parked", "not rewritten", "notes"]) {
      expect(done.stdout.toLowerCase()).toContain(said);
    }
    expect(done.stdout).not.toContain("written together");
    expect(done.stdout).toMatch(/except in the names of\s+pages/);
    expect(done.stdout).toContain("next: o2b brain redaction check <text>\n");
  });

  test("a pattern of several words says that the words written together stay", async () => {
    const done = await redaction("add", "north wind");
    expect(done.stdout).toContain("written together");
  });

  test("an entry is removed by its number, and the others keep their text", async () => {
    for (const pattern of ["acme", "north", "l'été"]) {
      // oxlint-disable-next-line no-await-in-loop -- one after another
      expect((await redaction("add", pattern)).returncode).toBe(0);
    }
    expect((await redaction("remove", "2")).returncode).toBe(0);
    expect(stored()).toEqual([{ pattern: "acme" }, { pattern: "l'été" }]);
    const before = readFileSync(config);
    for (const wrong of ["0", "3", "-1", "1.5", "acme", ""]) {
      // oxlint-disable-next-line no-await-in-loop -- one after another
      expect((await redaction("remove", "--", wrong)).returncode).not.toBe(0);
    }
    expect(readFileSync(config)).toEqual(before);
  });

  test("the last entry removed leaves an empty list that hides nothing", async () => {
    await redaction("add", "acme");
    expect((await redaction("remove", "1")).returncode).toBe(0);
    expect((await redaction("check", "acme")).stdout).toContain("acme");
    expect((await redaction("list", "--json")).stdout).toContain('"entries": []');
  });

  test("what cannot be declared is refused with its reason and nothing is written", async () => {
    const before = readFileSync(config);
    const refused: ReadonlyArray<readonly [ReadonlyArray<string>, RegExp]> = [
      [["ab"], /at least 3 letters or digits .* or 2 signs/],
      [["a*b*c"], /\*/],
      [["acme/x"], /cannot stand/],
      [["x".repeat(101)], /100/],
      [["one two three four five"], /4 words/],
      [["acme", "--except", "acme/docs"], /exception 1/i],
      [["acme", "more"], /one pattern/],
      [[], /usage/],
    ];
    for (const [words, reason] of refused) {
      // oxlint-disable-next-line no-await-in-loop -- one after another
      const done = await redaction("add", ...words);
      expect(done.returncode, words.join(" ")).not.toBe(0);
      expect(done.stderr, words.join(" ")).toMatch(reason);
    }
    expect(readFileSync(config)).toEqual(before);
  });

  test("a word that is no subcommand, a name every object has included, prints the usage", async () => {
    for (const word of ["toString", "constructor", "show"]) {
      // oxlint-disable-next-line no-await-in-loop -- one after another
      const done = await redaction(word, "acme");
      expect(done.returncode, word).toBe(2);
      expect(done.stderr, word).toContain("usage: o2b brain redaction");
    }
  });

  test("a wrong count of operands says what is taken, and quotes only where a text may have spaces", async () => {
    expect((await redaction("remove", "1", "2")).stderr).toMatch(/takes one number;/);
    expect((await redaction("check", "a", "b")).stderr).toMatch(/takes one text, in quotes/);
  });

  test("a pattern that differs only where nothing is compared is the one that is there", async () => {
    await redaction("add", "north wind");
    await redaction("add", "l'\u00e9t\u00e9");
    expect((await redaction("add", " North   WIND ")).stderr).toContain("entry 1");
    expect((await redaction("add", "l\u2019e\u0301te\u0301")).stderr).toContain("entry 2");
  });

  test("an exception that no longer fits is refused for the length of the list", async () => {
    const entries = Array.from({ length: 19 }, (_, k) => ({
      pattern: `w${k}`.padEnd(DECLARED_LIMITS.patternLength, "x"),
    }));
    replaceDeclaredList(undefined, entries, config);
    const long = "y".repeat(DECLARED_LIMITS.patternLength);
    const done = await redaction("add", "acme", "--except", long);
    expect(done.returncode).toBe(1);
    expect(done.stderr).toContain(String(DECLARED_LIMITS.listLength));
    expect(stored()).toHaveLength(entries.length);
  });

  test("the list has its limits, and a pattern stands in it once", async () => {
    const entries = Array.from({ length: DECLARED_LIMITS.patterns }, (_, k) => ({
      pattern: `word${k}`,
    }));
    replaceDeclaredList(undefined, entries, config);
    expect((await redaction("add", "one-more")).stderr).toContain(String(DECLARED_LIMITS.patterns));
    expect((await redaction("remove", "1")).returncode).toBe(0);
    expect((await redaction("add", "WORD7")).stderr).toContain("entry 7");
    expect((await redaction("add", "one-more")).returncode).toBe(0);
  });
});

describe("a damaged value", () => {
  test("an empty value is an empty list", async () => {
    setRaw("");
    expect((await redaction("list")).returncode).toBe(0);
    expect((await redaction("add", "acme*")).returncode).toBe(0);
    expect(stored()).toEqual([{ pattern: "acme*" }]);
  });

  test.each([
    ["is no list", '"acme, north"'],
    ["stands on lines of its own", '\n  - "acme"'],
    ["stands behind a remark", '""\n# mine\n- "acme"'],
  ])("a value that %s is named and never overwritten", async (_name, value) => {
    writeFileSync(config, `other: "kept"\n${DECLARED_PATTERNS_SETTING}: ${value}\n`);
    const before = readFileSync(config);
    for (const words of [["add", "acme"], ["remove", "1"], ["list"]]) {
      // oxlint-disable-next-line no-await-in-loop -- one after another
      const done = await redaction(...words);
      expect(done.returncode, words.join(" ")).toBe(1);
      expect(done.stderr).toContain(DECLARED_PATTERNS_SETTING);
      expect(done.stderr).toContain(config);
    }
    expect(readFileSync(config)).toEqual(before);
  });

  test("a damaged entry is shown with its reason, kept by add, and can be removed", async () => {
    setRaw('[{"pattern":"acme"},{"pattern":"a"},7]');
    const shown = await redaction("list");
    expect(shown.returncode).toBe(0);
    expect(shown.stdout).toMatch(/1\. acme\n/);
    expect(shown.stdout).toMatch(/2\. a .*not used/);
    expect(shown.stdout).toMatch(/3\. 7 .*not used/);
    expect((await redaction("add", "north")).returncode).toBe(0);
    expect(stored()).toEqual([{ pattern: "acme" }, { pattern: "a" }, 7, { pattern: "north" }]);
    expect((await redaction("remove", "3")).returncode).toBe(0);
    expect(stored()).toEqual([{ pattern: "acme" }, { pattern: "a" }, { pattern: "north" }]);
  });

  test("an entry with too many exceptions is in use, and list says so", async () => {
    const except = Array.from({ length: DECLARED_LIMITS.exceptions + 1 }, (_, k) => `acme-${k}`);
    replaceDeclaredList(undefined, [{ pattern: "acme*", except }], config);
    const { stdout } = await redaction("list");
    expect(stdout).toContain("used, but not with every exception");
    expect(stdout).not.toContain("not used");
    expect((await redaction("check", "acme-x acme-1")).stdout).toStartWith("(redacted-1) acme-1\n");
  });

  test("commands at the same time keep each other's patterns", async () => {
    const patterns = Array.from({ length: 6 }, (_, k) => `client-${k}`);
    const env = { OPEN_SECOND_BRAIN_CONFIG: config, XDG_STATE_HOME: join(tmp, "state") };
    const runs = await Promise.all(
      patterns.map((pattern) =>
        runCli(["brain", "redaction", "add", pattern], { env, subprocess: true }),
      ),
    );
    expect(runs.map((run) => run.returncode)).toEqual(patterns.map(() => 0));
    expect((stored() as DeclaredEntry[]).map(({ pattern }) => pattern).toSorted()).toEqual(
      patterns,
    );
  });

  test("a list another process changed meanwhile is not overwritten", () => {
    replaceDeclaredList(undefined, [{ pattern: "acme" }], config);
    const { text } = declaredListSource(config);
    replaceDeclaredList(text, [{ pattern: "acme" }, { pattern: "north" }], config);
    expect(() => replaceDeclaredList(text, [], config)).toThrow(/changed/);
    expect(stored()).toHaveLength(2);
  });
});

describe("check", () => {
  test("shows the text as an export would, and which entry hid what", async () => {
    await redaction("add", "acme*", "--except", "acme-docs");
    await redaction("add", "north wind");
    const before = readFileSync(config);
    const text = `Acme-corp and acme-docs, north_wind; use ${FAKE_VENDOR_KEY}`;
    const done = await redaction("check", text);
    expect(done.returncode).toBe(0);
    expect(done.stdout.split("\n")[0]).toBe(
      `(redacted-1) and acme-docs, (redacted-2); use ${REDACTION_PLACEHOLDER}`,
    );
    expect(done.stdout).toContain('entry 1 hides "Acme-corp"');
    expect(done.stdout).toContain('entry 2 hides "north_wind"');
    expect(readFileSync(config)).toEqual(before);
    const json = JSON.parse((await redaction("check", text, "--json")).stdout) as {
      hidden: unknown;
    };
    expect(json.hidden).toEqual([
      { entry: 1, word: "Acme-corp" },
      { entry: 2, word: "north_wind" },
    ]);
  });

  test("without a pattern it says that there is none", async () => {
    const done = await redaction("check", "acme");
    expect(done.stdout).toContain("acme");
    expect(done.stdout).toContain("no pattern");
  });
});

test("another configuration has a list of its own", async () => {
  const other = join(tmp, "other.yaml");
  writeFileSync(other, `vault: "${join(tmp, "vault")}"\n`);
  expect((await redaction("add", "acme", "--config", other)).returncode).toBe(0);
  expect(stored()).toBeUndefined();
  expect(declaredListSource(other).text).toContain("acme");
  expect((await redaction("list", "--config", other)).stdout).toContain("acme");
});
