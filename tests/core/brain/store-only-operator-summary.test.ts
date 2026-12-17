import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The operator summary's digest counts on a switched vault whose legacy
 * `Brain/` tree was removed: the command and the tool both supply the
 * read of the store's pages (`BuildOperatorSummaryOptions.storePagesIn`),
 * so each counts the preferences the store holds, as the legacy tree
 * counted them before the switch.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { removeLegacy } from "../store-migration/fixtures/outcome.ts";
import { runMigration } from "../store-migration/fixtures/migrate.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../../src/core/serving/index.ts";
import {
  makeMigrationBench,
  type MigrationBench,
} from "../store-migration/fixtures/migration-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let bench: MigrationBench | null = null;
afterEach(() => {
  bench?.cleanup();
  bench = null;
});

interface DigestCounts {
  readonly preference_count: number;
  readonly retired_count: number;
}

async function cliDigest(vault: string): Promise<DigestCounts> {
  const r = await runCli(["brain", "summary", "--skip-dream", "--json", "--vault", vault]);
  expect(r.returncode).toBe(0);
  return (JSON.parse(r.stdout) as { digest_summary: DigestCounts }).digest_summary;
}

async function toolDigest(vault: string): Promise<DigestCounts> {
  const server = new MCPServer({ vault }, { reach: TRANSPORT_REACH.local });
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "operator-summary-store-test", version: "0" },
    },
  });
  await server.handleRequest({ jsonrpc: JSONRPC_VERSION, method: "notifications/initialized" });
  const res = (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 2,
    method: "tools/call",
    params: { name: "brain_brief", arguments: { view: "operator" } },
  })) as { result?: { content?: Array<{ text?: string }> }; error?: { message: string } };
  expect(res.error).toBeUndefined();
  return (JSON.parse(res.result!.content![0]!.text!) as { digest_summary: DigestCounts })
    .digest_summary;
}

test("the summary command and the operator brief count the store's preferences", async () => {
  bench = makeMigrationBench("o2b-operator-summary-store-");
  const { vault } = bench;
  const before = await cliDigest(vault);
  expect(before.preference_count).toBeGreaterThan(0);

  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  expect(removeLegacy(vault, { force: true }).removed).toBe(true);
  expect(existsSync(join(vault, "Brain", "preferences"))).toBe(false);

  expect((await cliDigest(vault)).preference_count).toBe(before.preference_count);
  expect((await toolDigest(vault)).preference_count).toBe(before.preference_count);
});
