/**
 * A blank value of a flag is refused by name, before anything is read
 * (change boundaries-by-name, D1; spec blank-flag-values).
 *
 * The cases run over every value flag of every command, as the commands
 * declare them (`tests/helpers/blank-flag-table.ts`), through the program's
 * own entry in this process. A flag whose blank value has a meaning is
 * marked where the command declares it; the closed list below holds the
 * marks, and `blank-flag-meanings.test.ts` shows what each of them does.
 */

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import * as fc from "fast-check";

import { BlankValueError, CliError, parseFlags } from "../../src/cli/argparse.ts";
import type { FlagsSchema } from "../../src/cli/argparse.ts";
import { openBlankFlagTable, type BlankFlagTable } from "../helpers/blank-flag-table.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** The flags a blank value of which means something, by command. */
const BOARD_MARKS = ["due", "parent", "project", "topic", "waiting-for"];
const MARKED: Readonly<Record<string, ReadonlyArray<string>>> = {
  search: ["agent-scope"],
  "search query": ["agent-scope"],
  "search expand": ["agent-scope"],
  "search plan": ["agent-scope"],
  "search properties": ["agent-scope"],
  "search comments": ["agent-scope"],
  "brain sgrep": ["agent-scope"],
  "brain writes": ["device"],
  "brain writes list": ["device"],
  "brain writes destinations": ["device"],
  "brain writes revert": ["device"],
};
/** The board has one schema for all its actions. */
const isBoard = (command: string): boolean => /^brain board\b/.test(command);

/** The board's actions that have a use for a blank, by flag; every other one refuses it. */
const BOARD_USES: Readonly<Record<string, ReadonlyArray<string>>> = {
  due: ["edit"],
  parent: ["edit"],
  project: ["edit", "capture", "add"],
  topic: ["edit"],
  "waiting-for": ["edit"],
};

const refusal = (flag: string): string =>
  `--${flag} was given without a value; give it one or leave the flag out`;

/** The two spellings of a blank value, the second of white space only. */
const blankForms = (flag: string): string[][] => [[`--${flag}=`], [`--${flag}`, " \t"]];

let table: BlankFlagTable;
beforeAll(async () => {
  table = await openBlankFlagTable();
});
afterAll(() => table.close());

describe("every value flag of the command table", () => {
  test("the table holds every command: none is left out for want of a schema", () => {
    expect(table.unread).toEqual([]);
    const names = table.commands.map(({ words }) => words.join(" "));
    // The commands of the specification's scenarios, and one of every kind of reader.
    for (const name of ["brain writes", "mcp", "search query", "discipline report"]) {
      expect(names).toContain(name);
    }
    expect(table.commands.flatMap(({ flags }) => flags).length).toBeGreaterThan(2000);
  });

  test("a blank value ends the command with exit code 2, names the flag and changes no byte", async () => {
    const wrong: unknown[] = [];
    const before = table.bytes();
    for (const { words, flags } of table.commands) {
      const command = words.join(" ");
      for (const { name, repeatable, blank } of flags) {
        if (blank) continue;
        const given = repeatable ? [`--${name}`, "one"] : [];
        for (const form of blankForms(name)) {
          // oxlint-disable-next-line no-await-in-loop -- in-process runs take turns
          const { returncode, stderr, stdout } = await table.run([...words, ...given, ...form]);
          const refused = returncode === 2 && stdout === "" && stderr.includes(refusal(name));
          if (!refused) wrong.push({ command, form, returncode, stderr, stdout });
        }
      }
      if (table.bytes() !== before) {
        wrong.push({ command, changed: "a file of the scratch brain" });
        break;
      }
    }
    expect(wrong).toEqual([]);
  });

  test("the flags whose blank value has a meaning are this closed list", () => {
    const marked = table.commands
      .map(({ words, flags }) => ({
        command: words.join(" "),
        flags: flags.filter((f) => f.blank).map((f) => f.name),
      }))
      .filter(({ command, flags }) => flags.length > 0 || command in MARKED || isBoard(command));
    const expected = marked.map(({ command }) => ({
      command,
      flags: [...(isBoard(command) ? BOARD_MARKS : (MARKED[command] ?? []))],
    }));
    expect(marked.map((m) => ({ ...m, flags: m.flags.toSorted() }))).toEqual(expected);
    expect(Object.keys(MARKED).filter((c) => !marked.some((m) => m.command === c))).toEqual([]);
  });

  test("an action of the board that has no use for a marked flag refuses its blank by name", async () => {
    const wrong: unknown[] = [];
    const before = table.bytes();
    const actions = table.commands.map(({ words }) => words.join(" ")).filter(isBoard);
    expect(actions.length).toBeGreaterThan(20);
    for (const command of actions) {
      const action = command.split(" ")[2] ?? "show";
      for (const flag of BOARD_MARKS) {
        if (BOARD_USES[flag]!.includes(action)) continue;
        for (const form of blankForms(flag)) {
          // oxlint-disable-next-line no-await-in-loop -- in-process runs take turns
          const { returncode, stderr } = await table.run([...command.split(" "), ...form]);
          if (returncode !== 2 || !stderr.includes(`--${flag} `)) {
            wrong.push({ command, form, returncode, stderr });
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(table.bytes()).toBe(before);
  });
});

describe("the refusal", () => {
  test("carries no other value of the command line", async () => {
    const neighbour = "value-of-another-flag";
    const args = ["mcp", "--host", neighbour, "--repo", neighbour, "--api-key", ""];
    const { returncode, stderr, stdout } = await table.run(args);
    expect({ returncode, stdout, stderr }).toEqual({
      returncode: 2,
      stdout: "",
      stderr: `error: ${refusal("api-key")}\n`,
    });
  });

  test("has the form of the command's other usage errors under --json", async () => {
    const list = ["brain", "writes", "--json"];
    const blank = await table.run([...list, "--since="]);
    const unknown = await table.run([...list, "--no-such-flag"]);
    expect([blank.stdout, blank.stderr]).toEqual(["", `error: ${refusal("since")}\n`]);
    expect([unknown.stdout, unknown.stderr]).toEqual(["", "error: unknown flag: --no-such-flag\n"]);
    // A command without JSON of its own answers in the envelope of the entry.
    const { returncode, stdout } = await table.run(["index", "--json", "--vault="]);
    expect(returncode).toBe(2);
    expect(JSON.parse(stdout)).toMatchObject({
      ok: false,
      code: 2,
      stderr: `error: ${refusal("vault")}\n`,
    });
  });

  test("reaches --config, which the router reads before the command is known", async () => {
    for (const words of [
      ["search", "status"],
      ["discipline", "report"],
      ["store", "path"],
    ]) {
      for (const form of blankForms("config")) {
        // oxlint-disable-next-line no-await-in-loop -- in-process runs take turns
        const { returncode, stderr } = await table.run([...words, ...form]);
        expect({ words, returncode, stderr: stderr.split("\n")[0] }).toEqual({
          words,
          returncode: 2,
          stderr: `error: ${refusal("config")}`,
        });
      }
    }
  });

  test("the last of several values does not hide a blank one", async () => {
    const args = ["brain", "writes", "--since=", "--since", "2026-01-01"];
    const { returncode, stderr } = await table.run(args);
    expect([returncode, stderr]).toEqual([2, `error: ${refusal("since")}\n`]);
  });
});

describe("an absent flag keeps its default", () => {
  test("the list of writes is printed without --since, and not for a blank --path", async () => {
    const list = await table.run(["brain", "writes"]);
    expect([list.returncode, list.stdout]).toEqual([0, "no recorded note writes\n"]);
    const blank = await table.run(["brain", "writes", "--path", " "]);
    expect([blank.returncode, blank.stdout]).toEqual([2, ""]);
  });

  test("the discipline report takes the vault it is given in either spelling, the configured one without", async () => {
    const report = ["discipline", "report"];
    const disabled = "o2b discipline report: discipline_report disabled in Brain/_brain.yaml\n";
    for (const args of [report, [...report, "--vault", "no-such-vault"]]) {
      // oxlint-disable-next-line no-await-in-loop -- in-process runs take turns
      const { returncode, stderr } = await table.run(args);
      expect([returncode, stderr]).toEqual([0, disabled]);
    }
    const missing = await table.run([...report, "--vault"]);
    expect([missing.returncode, missing.stderr]).toEqual([
      2,
      "error: flag --vault requires a value\n",
    ]);
  });
});

/** A flag of a generated command line: its declared type, its mark and the values it is given. */
interface GivenFlag {
  readonly type: "string" | "string-array";
  readonly blank: boolean;
  readonly default?: string;
  readonly values: ReadonlyArray<{ readonly text: string; readonly inline: boolean }>;
}

const blankText = fc
  .array(fc.constantFrom(" ", "\t", "\n", "\u00a0", "\u3000"), { maxLength: 3 })
  .map((parts) => parts.join(""));
const givenFlag: fc.Arbitrary<GivenFlag> = fc.record(
  {
    type: fc.constantFrom("string" as const, "string-array" as const),
    blank: fc.boolean(),
    default: fc.constant("the default"),
    values: fc.array(
      fc.record({
        text: fc.oneof(blankText, fc.string({ minLength: 1, maxLength: 6 })),
        inline: fc.boolean(),
      }),
      { maxLength: 3 },
    ),
  },
  { requiredKeys: ["type", "blank", "values"] },
);

describe("the parser", () => {
  test("refuses the first unmarked blank, and otherwise hands on every value and every default as given", async () => {
    const flagName = fc.constantFrom("alpha", "beta", "gamma", "delta");
    await fc.assert(
      fc.property(fc.dictionary(flagName, givenFlag, { noNullPrototype: true }), (given) => {
        const schema: FlagsSchema = Object.fromEntries(
          Object.entries(given).map(([name, flag]) => [
            name,
            {
              type: flag.type,
              ...(flag.default !== undefined ? { default: flag.default } : {}),
              ...(flag.blank ? { blank: true as const } : {}),
            },
          ]),
        );
        const uses = Object.entries(given).flatMap(([name, flag]) =>
          flag.values.map((value) => ({ name, blank: flag.blank, ...value })),
        );
        const argv = uses.flatMap(({ name, text, inline }) =>
          inline ? [`--${name}=${text}`] : [`--${name}`, text],
        );
        const refused = uses.find(({ text, blank }) => !blank && text.trim() === "");
        if (refused !== undefined) {
          expect(() => parseFlags(argv, schema)).toThrow(new BlankValueError(refused.name));
          return;
        }
        const { flags } = parseFlags(argv, schema);
        for (const [name, flag] of Object.entries(given)) {
          const texts = flag.values.map(({ text }) => text);
          const absent = flag.type === "string" ? flag.default : undefined;
          const read = flag.type === "string" ? texts.at(-1) : texts;
          expect(flags[name]).toEqual(texts.length === 0 ? absent : read);
        }
      }),
      { numRuns: 500 },
    );
  });

  test("the refusal is a usage error of its own kind", () => {
    const schema: FlagsSchema = { since: { type: "string" } };
    let error: unknown;
    try {
      parseFlags(["--since", ""], schema);
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(BlankValueError);
    expect(error).toBeInstanceOf(CliError);
    expect((error as Error).message).toBe(refusal("since"));
  });
});
