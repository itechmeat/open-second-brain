/**
 * `o2b search properties` and `o2b search comments`: the lines and the JSON
 * they print, the way from one page of a listing to the next, and the flags
 * they refuse.
 */

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";

setDefaultTimeout(2 * CLI_SPAWN_BUDGET_MS);

let root: string;
let env: Record<string, string>;

const search = (...args: string[]) => runCli(["search", ...args], { env });

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "o2b-search-annotations-"));
  const vault = join(root, "vault");
  mkdirSync(vault);
  writeFileSync(join(root, "config.yaml"), `vault: ${JSON.stringify(vault)}\n`);
  env = { OPEN_SECOND_BRAIN_CONFIG: join(root, "config.yaml") };
  writeFileSync(
    join(vault, "a.md"),
    "---\nstatus: done\ntags: [red, blue]\n---\n\ntext <!-- review\nthis -->\n",
  );
  writeFileSync(join(vault, "b.md"), "---\nstatus: done\n---\n\n<!-- later -->\n");
  expect((await search("index")).returncode).toBe(0);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("the properties are printed with types, pages and counts", async () => {
  const all = await search("properties");
  expect(all.returncode).toBe(0);
  expect(all.stdout.split("\n")).toEqual([
    "status (string), pages: 2",
    "  2  done",
    "tags (list), pages: 1",
    "  1  blue",
    "  1  red",
    "",
  ]);
  const json = await search("properties", "--key", "tags", "--limit", "1", "--json");
  expect(JSON.parse(json.stdout)).toEqual({
    properties: [
      {
        key: "tags",
        pages: 1,
        types: ["list"],
        values: [{ value: "blue", count: 1 }],
        more_values: 1,
      },
    ],
    total: 2,
    next_cursor: "1",
  });
  expect((await search("properties", "--min-count", "3")).stdout).toBe("no properties\n");
});

test("what a note holds reaches the terminal without control characters", async () => {
  const escape = "\u001b]52;c;aGk=\u0007";
  const page = join(root, "vault", "c.md");
  writeFileSync(page, `---\nstatus: "odd${escape}one"\n---\n\n<!-- mark ${escape} -->\n`);
  try {
    expect((await search("index")).returncode).toBe(0);
    const values = (await search("properties", "--key", "status")).stdout;
    expect(values).toContain("  1  odd]52;c;aGk=one\n");
    expect((await search("comments", "--text", "mark")).stdout).toBe(
      "c.md:5: <!-- mark ]52;c;aGk= -->\n",
    );
    // The value is the rarer one, and the hint leads to it.
    expect((await search("properties", "--min-count", "2")).stdout).toBe(
      "status (string), pages: 3\n  2  done\n" +
        "  values not shown: 1 (--key status without --min-count)\n",
    );
  } finally {
    rmSync(page);
    await search("index");
  }
});

test("the comments are printed one on a line, page by page", async () => {
  const first = await search("comments", "--limit", "1");
  expect(first.returncode).toBe(0);
  expect(first.stdout).toBe(
    "a.md:6: <!-- review this -->\nmore: the same command with --cursor 1\n",
  );
  expect((await search("comments", "--limit", "1", "--cursor", "1")).stdout).toBe(
    "b.md:5: <!-- later -->\n",
  );
  expect(JSON.parse((await search("comments", "--text", "review", "--json")).stdout)).toEqual({
    comments: [{ path: "a.md", line: 6, text: "<!-- review\nthis -->" }],
    total: 1,
    next_cursor: null,
  });
});

test("a wrong flag or a word too many is refused by its name", async () => {
  for (const [args, message] of [
    [["properties", "--min-count", "0"], "--min-count must be a positive whole number"],
    [["comments", "--cursor", "x"], "--cursor must be a whole number, 0 or more"],
    [["comments", "review"], "unexpected argument: review"],
    [["comments", "--key", "status"], "--key"],
  ] as const) {
    const refused = await search(...args);
    expect(refused.returncode).toBe(2);
    expect(refused.stderr).toContain(message);
  }
});
