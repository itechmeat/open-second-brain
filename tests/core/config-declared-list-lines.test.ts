/**
 * The owner's list of words to hide in a configuration edited by hand: on
 * whatever lines it stands, it is read or named as damaged, no write drops it,
 * and no other key is read or written in another way because of it.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import * as fc from "fast-check";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  declaredListSource,
  discoverConfig,
  setConfigJsonValue,
  setConfigValue,
} from "../../src/core/config.ts";
import { declaredForExport } from "../../src/core/egress/guard.ts";
import { DECLARED_PATTERNS_SETTING, parseSimpleYaml } from "../../src/core/paths/index.ts";
import { readDeclaredList } from "../../src/core/redactor.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const KEY = DECLARED_PATTERNS_SETTING;
const folder = mkdtempSync(join(tmpdir(), "o2b-list-lines-"));
const config = join(folder, "config.yaml");
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** The file as the parser alone and the writer of one more key leave it. */
const written = (data: Readonly<Record<string, string>>): string =>
  Object.entries({ ...data, added: "1" })
    .map(([key, value]) => `${key}: "${value}"\n`)
    .join("");

/** A list that holds the word acme, in forms that are no list of JSON. */
const DAMAGED: ReadonlyArray<readonly [string, string]> = [
  ["items", `${KEY}:\n  - "acme"\n  - north`],
  ["items under the key itself", `${KEY}:\n- acme\n- north`],
  ["items behind an empty value and a remark", `${KEY}: ""\n\n# mine\n- acme`],
  [
    "entries with fields",
    `${KEY}:\n  - pattern: acme\n    except:\n      - acme-docs\n  - pattern: b`,
  ],
  ["a word further in", `${KEY}:\n  acme`],
  ["a text of several lines", `${KEY}: |\n  acme\n  north`],
  ["a space ahead of the colon", `${KEY} :\n  - acme`],
  ["the key again, empty", `${KEY}:\n  - acme\nother: "x"\n${KEY}:`],
  ["the key again with an empty list", `${KEY}: [{"pattern":"acme"}]\n${KEY}: []`],
  ["a bracket that never ends", `${KEY}: [\n  "acme",`],
  ["words at the depth of the key", `${KEY}:\n"acme"\nnorth`],
  ["words behind a comma", `${KEY}:\nacme, north`],
  ["dashes without a space", `${KEY}:\n-acme\n-north`],
  ["another sign for an item", `${KEY}:\n* acme`],
  ["one entry as fields", `${KEY}:\n  pattern: acme`],
  ["words in brackets without quotes", `${KEY}: [\nacme,\nnorth\n]`],
  ["a word behind a mark of a document", `${KEY}:\n--- acme`],
  ["a key in quotes", `"${KEY}":\n  - acme`],
  ["fields in quotes", `${KEY}:\n  "pattern": "acme"`],
  ["a list below an empty one", `${KEY}: []\n[{"pattern":"acme"}]`],
  ["an item below a finished list", `${KEY}: [{"pattern":"acme"}]\n- north`],
];
const READABLE: ReadonlyArray<readonly [string, string]> = [
  ["on the line below", `${KEY}:\n  [{"pattern":"acme"}]`],
  ["over several lines", `${KEY}: [\n  {\n    "pattern": "acme",\n    "except": []\n  }\n]`],
  ["at the beginning of its lines", `${KEY}:\n[\n{"pattern": "acme"}\n]`],
  ["on one line", `${KEY}: "[{"pattern":"acme"}]"`],
  ["ahead of a key in quotes", `${KEY}: [{"pattern":"acme"}]\n"other": x`],
  ["ahead of a key like a field", `${KEY}: [{"pattern":"acme"}]\npattern: x`],
];

/** The lines of the forms above that are keys of their own. */
const isKeyBeside = (line: string): boolean => /^"?other"?:|^pattern: x$/.test(line);

/** Words a form holds, of which no write may drop one. */
const wordsOf = (text: string): string[] => text.match(/acme(?:-docs)?|north/g) ?? [];

const put = (list: string, end = "\n"): void =>
  writeFileSync(config, `first: "1"\n${list}\nlast: "2"\n`.replaceAll("\n", end));

describe("a list on lines of its own", () => {
  test.each([...DAMAGED])("%s: named as damaged, and kept by a write", (_name, list) => {
    for (const end of ["\n", "\r\n"]) {
      put(list, end);
      for (let write = 0; write < 3; write += 1) {
        const { text } = declaredListSource(config);
        expect(wordsOf(text!)).toEqual(wordsOf(list));
        expect(readDeclaredList(text).findings).toEqual([{ entry: 0, problem: "not_a_list" }]);
        expect(declaredForExport(declaredListSource(config)).notice()).toContain("is no list");
        expect(discoverConfig(config).data).toMatchObject({ first: "1", last: "2" });
        if (write === 0) setConfigValue("added", "1", config);
        else setConfigJsonValue("more", ["x"], config);
      }
    }
  });

  test.each([...READABLE])("a list of JSON %s counts", (_name, list) => {
    for (const end of ["\n", "\r\n"]) {
      put(list, end);
      for (let write = 0; write < 2; write += 1) {
        const { rules, findings } = readDeclaredList(declaredListSource(config).text);
        expect([rules.length, findings.length]).toEqual([1, 0]);
        expect(discoverConfig(config).data).toMatchObject({ first: "1", last: "2" });
        setConfigValue("added", "1", config);
      }
    }
  });

  test.each([
    ["nothing", ""],
    ["another key", 'other: "x"\n'],
    ["another key further in", '  other: "x"\n'],
    ["the end of a document", "---\n"],
    ["a remark that was a list", '#  - "acme"\n'],
  ])("an empty value with %s below it is no list and no damage", (_name, below) => {
    for (const value of ["", '""', "''"]) {
      writeFileSync(config, `${KEY}: ${value}\n${below}`);
      expect(declaredListSource(config).text).toBe("");
      expect(declaredForExport(declaredListSource(config)).notice()).toBe("");
    }
  });
});

describe("every other key", () => {
  const line = fc.oneof(
    fc
      .tuple(
        fc.constantFrom("", "  ", "\t"),
        fc.constantFrom("vault", "zone", "agent name", "$x", "zone"),
        fc.constantFrom(":", " :", ": "),
        fc.constantFrom("", "a", '"b c"', "''", "[1, 2]", '["x"]', "a: b", "# c", KEY),
      )
      .map((parts) => parts.join("")),
    fc.constantFrom("", "  ", "# note", `# ${KEY}: x`, "---", "- a", "  - b: c", "word", "  word"),
  );
  const lines = fc.array(line, { maxLength: 8 });
  const end = fc.constantFrom("\n", "\r\n");

  test("a file without the list is read and written as the parser alone does it", () => {
    fc.assert(
      fc.property(lines, end, (before, eol) => {
        const text = before.join(eol) + eol;
        writeFileSync(config, text);
        const alone = parseSimpleYaml(text);
        expect(Object.entries(discoverConfig(config).data)).toEqual(Object.entries(alone));
        setConfigValue("added", "1", config);
        expect(readFileSync(config, "utf8")).toBe(written(alone));
      }),
      { numRuns: 400 },
    );
  });

  test("beside a list each keeps its value", () => {
    const list = fc.constantFrom(...DAMAGED, ...READABLE).map(([, text]) => text);
    const keyed = lines.map((all) => all.filter((one) => /^\s*[a-z$][^:]*:/.test(one)));
    fc.assert(
      fc.property(keyed, list, keyed, end, (before, middle, after, eol) => {
        const own = parseSimpleYaml([...before, ...after].join("\n"));
        const held = parseSimpleYaml(middle.split("\n").filter(isKeyBeside).join("\n"));
        writeFileSync(config, [...before, ...middle.split("\n"), ...after].join(eol) + eol);
        const { [KEY]: value, ...others } = discoverConfig(config).data;
        expect(value).toContain("acme");
        expect(others).toEqual({ ...own, ...held });
      }),
      { numRuns: 400 },
    );
  });
});

test("whatever lines stand below the key, a write drops no word of them and none is passed over", () => {
  const word = fc.constantFrom("acme", "north", '"acme"', "'north'", "acme,", "x acme");
  const sign = fc.constantFrom("", "- ", "-", "* ", "+ ", "[", "{", "]", "} ", "| ", "? ", "1. ");
  const depth = fc.constantFrom("", "  ", "\t");
  const below = fc.array(
    fc.tuple(depth, sign, word).map((parts) => parts.join("")),
    {
      minLength: 1,
      maxLength: 6,
    },
  );
  const value = fc.constantFrom("", '""', "[", "|", ">", "[]", '["x"]');
  fc.assert(
    fc.property(value, below, fc.boolean(), (first, rows, remark) => {
      const body = remark ? ["# note", "", ...rows] : rows;
      writeFileSync(config, [`${KEY}: ${first}`, ...body, 'last: "2"', ""].join("\n"));
      for (let write = 0; write < 3; write += 1) {
        const { text } = declaredListSource(config);
        expect(wordsOf(text!)).toEqual(wordsOf(rows.join("\n")));
        const { rules, findings } = readDeclaredList(text);
        expect(rules.length + findings.length).toBeGreaterThan(0);
        expect(discoverConfig(config).data["last"]).toBe("2");
        setConfigValue("added", "1", config);
      }
    }),
    { numRuns: 600 },
  );
});

describe("the commands that write the configuration", () => {
  const env = { OPEN_SECOND_BRAIN_CONFIG: config };
  const vault = join(folder, "vault");
  const COMMANDS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
    ["init", ["init", "--vault", vault, "--timezone", "UTC"]],
    ["brain doctor", ["brain", "doctor", "--vault", vault]],
    ["brain settings list", ["brain", "settings", "list", "--vault", vault]],
    ["install", ["install", "--target", "codex", "--apply", "--vault", vault]],
    ["brain redaction add", ["brain", "redaction", "add", "zeta"]],
    ["brain redaction remove", ["brain", "redaction", "remove", "1"]],
  ];

  test("none of them drops the list, and each reader still names it", async () => {
    mkdirSync(join(vault, "Brain"), { recursive: true });
    put(`${KEY}:\n  - "acme"\n  - "north"`);
    for (const [name, argv] of COMMANDS) {
      // oxlint-disable-next-line no-await-in-loop -- one after another over one file
      const done = await runCli([...argv], { env });
      const text = readFileSync(config, "utf8");
      expect(text, name).toContain("acme");
      expect(text, name).toContain("north");
      if (name.includes("redaction")) expect(done.returncode, name).toBe(1);
      expect(readDeclaredList(declaredListSource(config).text).findings, name).toHaveLength(1);
    }
    // The file was written anew, so the list was carried over and not just left alone.
    expect(discoverConfig(config).data).toMatchObject({ timezone: "UTC" });
    const doctor = await runCli(["brain", "doctor", "--vault", vault, "--json"], { env });
    expect(doctor.stdout).toContain("redaction-pattern-unusable");
    expect(doctor.stdout).not.toContain("acme");
  });
});
