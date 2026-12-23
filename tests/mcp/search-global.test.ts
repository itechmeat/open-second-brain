/**
 * `brain_search { global: true }` (Workspace Insight Suite,
 * t_72a22658): cross-vault union over MCP with origin labels.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { addRecallSource } from "../../src/core/brain/portability/recall-sources.ts";
import { indexVault } from "../../src/core/search/indexer.ts";
import { resolveSearchConfig } from "../../src/core/search/search-config.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import { INVALID_PARAMS } from "../../src/core/serving/index.ts";
import { buildToolTable, findTool } from "../../src/mcp/tools.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { writeMd } from "../helpers/search-fixtures.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { searchOperations } from "../helpers/search-ports.ts";

let tmp: string;
let vault: string;
let external: string;
let configPath: string;
let ctx: ServerContext;

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-mcp-global-"));
  vault = join(tmp, "vault");
  external = join(tmp, "external");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(external, "Brain"), { recursive: true });
  configPath = join(tmp, "config.yaml");
  writeFileSync(configPath, `vault: "${vault}"\n`);
  writeMd(vault, "Brain/notes/local.md", "# Local\n\nA chimera sighting in the local vault.");
  writeMd(
    external,
    "Brain/notes/ext.md",
    "# Ext\n\nA chimera sighting in the external vault. Xylocopa beacon.",
  );
  await indexVault(
    resolveSearchConfig({
      searchOperations,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault,
      configPath,
    }),
  );
  await indexVault(
    resolveSearchConfig({
      searchOperations,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault: external,
      configPath,
    }),
  );
  addRecallSource(configPath, vault, "team", external);
  ctx = { protectToOwner: restrictToOwner, vault, configPath, repoRoot: null };
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function searchTool() {
  return findTool(buildToolTable("full"), "brain_search");
}

test("the iterative round-trip is refused on the cross-vault union by name", async () => {
  let error: unknown;
  try {
    await searchTool().handler(ctx, { query: "chimera", global: true, iterative: true });
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(MCPError);
  expect((error as MCPError).code).toBe(INVALID_PARAMS);
  expect((error as MCPError).message).toContain("global");
  // The commit leg's fields are refused under the same named error, so
  // a token can never mark a per-origin pause spent through the union.
  let commitError: unknown;
  try {
    await searchTool().handler(ctx, {
      query: "chimera",
      global: true,
      iterative: true,
      iterative_token: "tok",
      iterative_payload: { evidence: [1], subQueries: ["chimera"] },
    });
  } catch (e) {
    commitError = e;
  }
  expect(commitError).toBeInstanceOf(MCPError);
  expect((commitError as MCPError).code).toBe(INVALID_PARAMS);
});

test("global search returns origin-labelled results from both vaults", async () => {
  const result = (await searchTool().handler(ctx, { query: "chimera", global: true })) as {
    results: Array<{ origin?: string; reasons: string[] }>;
    total: number;
  };
  const origins = new Set(result.results.map((r) => r.origin));
  expect(origins).toEqual(new Set(["local", "source/team"]));
  expect(result.total).toBeGreaterThanOrEqual(2);
});

test("default (no global flag) stays scoped to the active vault", async () => {
  const result = (await searchTool().handler(ctx, { query: "chimera" })) as {
    results: Array<{ origin?: string }>;
  };
  expect(result.results.length).toBeGreaterThan(0);
  expect(result.results.every((r) => r.origin === undefined)).toBe(true);
  // A token that exists ONLY in the external vault must yield nothing
  // without the global flag - leaked external matches would slip past
  // the origin-field check above.
  const externalOnly = (await searchTool().handler(ctx, { query: "xylocopa" })) as {
    results: unknown[];
  };
  expect(externalOnly.results).toHaveLength(0);
});
