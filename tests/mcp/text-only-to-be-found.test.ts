/**
 * Text that only has to be found needs no ingest: a note holds it, a reindex
 * keeps it findable, and neither a source page nor an entity comes of it. The
 * description of `brain_ingest_source` sends an agent this way.
 */

import { beforeAll, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { runCli } from "../helpers/run-cli.ts";
import { mcpHarness, type McpHarness } from "../helpers/in-process-mcp.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const NOTE = "Notes/kept-text.md";
const WORD = "quillfeather";

const temp = tempDirs();
let brain: McpHarness;

beforeAll(() => {
  brain = mcpHarness(temp);
});

/** The pages of one folder of the brain, an absent folder being an empty one. */
function pages(folder: string): string[] {
  const dir = join(brain.vault, "Brain", folder);
  return existsSync(dir)
    ? readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".md"))
    : [];
}

test("a note keeps text findable after a reindex, with no source page and no entity", async () => {
  const entities = pages("entities");
  const created = await brain.call("brain_create_note", {
    path: NOTE,
    content: `# Kept text\n\nThe ${WORD} was mended with Ada Lovelace on a Tuesday.\n`,
  });
  expect(created.text).toContain(NOTE);
  expect(created.isError).toBe(false);

  const env = { OPEN_SECOND_BRAIN_CONFIG: brain.configPath };
  expect((await runCli(["search", "reindex"], { env })).returncode).toBe(0);

  const found = await brain.call("brain_search", { query: WORD });
  expect(found.isError).toBe(false);
  expect(JSON.stringify(found.structured)).toContain(NOTE);
  expect(pages("sources")).toEqual([]);
  expect(pages("entities")).toEqual(entities);
});
