/**
 * `brain_search_fields`: the two listings over the wire, the arguments that
 * belong to one of them, and what a remote reader is told.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import { processDirsEnv, restrictToOwner } from "../../src/core/runtime/index.ts";
import { openSearch } from "../../src/core/search/index.ts";
import { SEARCH_TOOLS } from "../../src/mcp/search-tools.ts";
import { searchOperations } from "../helpers/search-ports.ts";

const { indexVault, resolveSearchConfig } = await openSearch().groups("index", "config");
const tool = SEARCH_TOOLS.find((t) => t.name === "brain_search_fields")!;

let root: string;
let vault: string;
let configPath: string;

const NOTES: Readonly<Record<string, string>> = {
  "a.md": "---\nstatus: done\nyear: 2025\n---\n\nfirst\n\n<!-- review -->\n",
  "b.md": "---\nstatus: open\n---\n\n```\n<!-- review -->\n```\n<!-- later -->\n",
  "c.md": "---\nstatus: done\nvisibility: private\n---\n\n<!-- review -->\n",
  "e.md": "---\nstatus: done\nvisibility: [team]\n---\n\n<!-- team -->\n",
  "d.md": "---\nstatus: done\nproject: beta\n---\n\nlast\n",
};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "o2b-search-fields-"));
  vault = join(root, "vault");
  configPath = join(root, "config.yaml");
  mkdirSync(vault);
  writeFileSync(configPath, `vault: ${JSON.stringify(vault)}\n`);
  for (const [name, text] of Object.entries(NOTES)) writeFileSync(join(vault, name), text);
  await indexVault(
    resolveSearchConfig({
      searchOperations,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault,
      configPath,
    }),
    {},
  );
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function call(
  args: Record<string, unknown>,
  reach: TransportReach = TRANSPORT_REACH.local,
): Promise<Record<string, any>> {
  const ctx = { protectToOwner: restrictToOwner, vault, configPath, repoRoot: null, reach };
  return (await tool.handler(ctx, args)) as Record<string, any>;
}

describe("the properties", () => {
  test("carry key, pages, types and values with counts", async () => {
    expect(await call({ list: "properties" })).toEqual({
      properties: [
        {
          key: "status",
          pages: 3,
          types: ["string"],
          values: [
            { value: "done", count: 2 },
            { value: "open", count: 1 },
          ],
          more_values: 0,
        },
        {
          key: "project",
          pages: 1,
          types: ["string"],
          values: [{ value: "beta", count: 1 }],
          more_values: 0,
        },
        {
          key: "year",
          pages: 1,
          types: ["number"],
          values: [{ value: "2025", count: 1 }],
          more_values: 0,
        },
      ],
      total: 3,
      next_cursor: null,
    });
  });

  test("follow the count and the scopes of a search", async () => {
    const statuses = async (args: Record<string, unknown>): Promise<unknown> =>
      (await call({ list: "properties", key: "status", ...args }))["properties"][0]?.values;
    expect(await statuses({ min_count: 2 })).toEqual([{ value: "done", count: 2 }]);
    expect(await statuses({ visibility: ["team"] })).toContainEqual({ value: "done", count: 3 });
    expect(await statuses({ project_scope: "alpha" })).toContainEqual({ value: "done", count: 1 });
  });

  test("continue from the cursor of the page before", async () => {
    const first = await call({ list: "properties", limit: 2 });
    expect(first["properties"]).toHaveLength(2);
    const rest = await call({ list: "properties", limit: 2, cursor: first["next_cursor"] });
    expect(rest["properties"].map((p: { key: string }) => p.key)).toEqual(["year"]);
    expect(rest["next_cursor"]).toBeNull();
  });
});

describe("the comments", () => {
  test("carry path, line and text", async () => {
    expect(await call({ list: "comments" })).toEqual({
      comments: [
        { path: "a.md", line: 8, text: "<!-- review -->" },
        { path: "b.md", line: 8, text: "<!-- later -->" },
      ],
      total: 2,
      next_cursor: null,
    });
    expect((await call({ list: "comments", text: "review" }))["total"]).toBe(1);
  });

  test("reach a remote reader as data inside the fence of stored text", async () => {
    const [first] = (await call({ list: "comments" }, TRANSPORT_REACH.remote))["comments"];
    expect(first).toMatchObject({ path: "a.md", line: 8 });
    expect(first.text).toStartWith("<untrusted_source ");
    expect(first.text).toContain("!-- review -->");
  });
});

describe("a wrong argument is refused by its name", () => {
  const CASES: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
    [{}, "list"],
    [{ list: "tags" }, "argument 'list' must be 'properties' or 'comments'"],
    [{ list: "comments", key: "status" }, "argument 'key' needs list 'properties'"],
    [{ list: "comments", min_count: 2 }, "argument 'min_count' needs list 'properties'"],
    [{ list: "properties", text: "x" }, "argument 'text' needs list 'comments'"],
    [{ list: "properties", min_count: 0 }, "min_count"],
    [{ list: "properties", limit: 51 }, "limit"],
    [{ list: "properties", cursor: "not a cursor" }, "cursor"],
  ];
  for (const [args, message] of CASES) {
    test(JSON.stringify(args), async () => {
      await expect(call(args)).rejects.toThrow(message);
    });
  }
});
