/**
 * How many pages stay out of a remote embedding provider is told to a caller
 * on this machine alone: the count says how many private pages the vault has.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFileSync } from "node:fs";
import { join } from "node:path";

import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import { processDirsEnv, restrictToOwner } from "../../src/core/runtime/index.ts";
import { openSearch } from "../../src/core/search/index.ts";
import { buildSearchStatusBlock } from "../../src/mcp/search-tools.ts";
import { FAKE_PROVIDER_KEY } from "../helpers/fake-credentials.ts";
import { createTempVault, writeMd } from "../helpers/search-fixtures.ts";
import { searchOperations } from "../helpers/search-ports.ts";

const { indexVault, resolveSearchConfig } = await openSearch().groups("index", "diagnostics");

let tmp: ReturnType<typeof createTempVault>;
let configPath: string;

beforeEach(() => {
  tmp = createTempVault("mcp-withheld");
  configPath = join(tmp.vault, "config.yaml");
  atomicWriteFileSync(
    configPath,
    `vault: ${tmp.vault}\n` +
      "search_semantic_enabled: true\n" +
      "embedding_provider: openai-compat\n" +
      "embedding_base_url: https://mcp-withheld.invalid/v1\n" +
      "embedding_model: some-model\n" +
      `embedding_api_key: ${FAKE_PROVIDER_KEY}\n` +
      "embedding_dimension: 4\n",
  );
});

afterEach(() => tmp.cleanup());

test("the status block counts the pages left out for a local caller only", async () => {
  writeMd(tmp.vault, "notes/open.md", "An open page.\n");
  writeMd(tmp.vault, "notes/locked.md", "---\nvisibility: private\n---\nA private page.\n");
  await indexVault(
    resolveSearchConfig({
      searchOperations,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault: tmp.vault,
      configPath,
    }),
  );
  const block = async (reach: "local" | "remote") =>
    await buildSearchStatusBlock({ vault: tmp.vault, configPath, reach } as never);
  const local = await block("local");
  expect(local["embedding_withheld"]).toMatchObject({ pages: 1, reasons: { private: 1 } });
  expect(JSON.stringify(local)).not.toContain("locked");
  const remote = await block("remote");
  expect(remote["exists"]).not.toBe(false);
  expect("embedding_withheld" in remote).toBe(false);
});

test("no number of a remote status block tells how many chunks stay out", async () => {
  const config = resolveSearchConfig({
    searchOperations,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    vault: tmp.vault,
    configPath,
  });
  const remote = async () =>
    await buildSearchStatusBlock({ vault: tmp.vault, configPath, reach: "remote" } as never);
  writeMd(tmp.vault, "notes/open.md", "An open page.\n");
  await indexVault(config);
  const without = Object.keys(await remote());
  writeMd(tmp.vault, "notes/locked.md", `---\nvisibility: private\n---\n${"word ".repeat(9000)}`);
  await indexVault(config);

  const local = await buildSearchStatusBlock({
    vault: tmp.vault,
    configPath,
    reach: "local",
  } as never);
  const total = local["chunks"] as number;
  expect(total).toBeGreaterThan(3);
  expect(local["embeddings"]).toBe(0);
  expect(local["chunk_window_undeclared"]).toMatchObject({ chunks_measured: total });
  const block = await remote();
  // The same fields whether or not something stays out, so none is a hint.
  expect(Object.keys(block)).toEqual(without);
  expect("chunks" in block).toBe(false);
  expect("embeddings" in block).toBe(false);
  expect(block["chunk_window_undeclared"]).not.toHaveProperty("chunks_measured");
  expect(block).toMatchObject({ documents: 2, stale_embeddings: 0 });
});

test("a warning about long chunks names their total to a local caller only", async () => {
  appendFileSync(configPath, "embedding_input_window_tokens: 20\n");
  writeMd(tmp.vault, "notes/open.md", `${"word ".repeat(400)}\n`);
  writeMd(tmp.vault, "notes/short.md", "short\n");
  await indexVault(
    resolveSearchConfig({
      searchOperations,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault: tmp.vault,
      configPath,
    }),
  );
  const warned = async (reach: "local" | "remote") => {
    const block = await buildSearchStatusBlock({ vault: tmp.vault, configPath, reach } as never);
    return (block["warnings"] as string[]).filter((line) => line.includes("indexed chunk(s)"));
  };
  expect(await warned("local")).toEqual([expect.stringMatching(/^\d+ of \d+ indexed chunk/)]);
  expect(await warned("remote")).toEqual([expect.stringMatching(/^\d+ indexed chunk/)]);
});
