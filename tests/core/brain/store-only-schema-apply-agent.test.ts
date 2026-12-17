import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The schema apply on a switched vault whose legacy `Brain/` tree was
 * removed writes its settings records as the agent the entry resolves:
 * the command and the `schema_apply_mutations` tool both supply the agent
 * resolver (`SchemaMutationHost.resolveAgentName`).
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";

import { SETTING_ENTRY_KIND } from "../../../src/core/store/constants.ts";
import { removeLegacy } from "../store-migration/fixtures/outcome.ts";
import { runMigration } from "../store-migration/fixtures/migrate.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../../src/core/serving/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { runCli } from "../../helpers/run-cli.ts";
import {
  makeMigrationBench,
  type MigrationBench,
} from "../store-migration/fixtures/migration-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const AGENT = "configured-agent";
let bench: MigrationBench | null = null;
let savedAgent: string | undefined;

afterEach(() => {
  if (savedAgent === undefined) delete process.env["VAULT_AGENT_NAME"];
  else process.env["VAULT_AGENT_NAME"] = savedAgent;
  bench?.cleanup();
  bench = null;
});

function switchedBench(prefix: string): MigrationBench {
  const b = makeMigrationBench(prefix);
  expect(runMigration(b.vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  expect(removeLegacy(b.vault, { force: true }).removed).toBe(true);
  savedAgent = process.env["VAULT_AGENT_NAME"];
  process.env["VAULT_AGENT_NAME"] = AGENT;
  return b;
}

function entryAgents(b: MigrationBench, before: number): string[] {
  return b
    .records()
    .filter((r) => r.kind === SETTING_ENTRY_KIND)
    .slice(before)
    .map((r) => r.agent);
}

function settingEntries(b: MigrationBench): number {
  return b.records().filter((r) => r.kind === SETTING_ENTRY_KIND).length;
}

test("the schema apply command writes its settings records as the resolved agent", async () => {
  bench = switchedBench("o2b-schema-apply-agent-cli-");
  const before = settingEntries(bench);
  const mutation = JSON.stringify({
    op: "add_type",
    category: "preference_types",
    token: "tactic",
  });
  const r = await runCli(
    ["brain", "schema", "apply", "--mutation", mutation, "--vault", bench.vault, "--json"],
    { env: { VAULT_AGENT_NAME: AGENT } },
  );
  expect(r.returncode).toBe(0);
  const agents = entryAgents(bench, before);
  expect(agents.length).toBeGreaterThan(0);
  expect(new Set(agents)).toEqual(new Set([AGENT]));
});

test("the schema_apply_mutations tool writes its settings records as the resolved agent", async () => {
  bench = switchedBench("o2b-schema-apply-agent-tool-");
  const before = settingEntries(bench);
  const server = new MCPServer({ vault: bench.vault }, { reach: TRANSPORT_REACH.local });
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "schema-apply-agent-test", version: "0" },
    },
  });
  await server.handleRequest({ jsonrpc: JSONRPC_VERSION, method: "notifications/initialized" });
  const res = (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 2,
    method: "tools/call",
    params: {
      name: "schema_apply_mutations",
      arguments: { mutations: [{ op: "add_type", category: "preference_types", token: "tactic" }] },
    },
  })) as { error?: { message: string }; result?: { isError?: boolean } };
  expect(res.error).toBeUndefined();
  expect(res.result?.isError).not.toBe(true);
  const agents = entryAgents(bench, before);
  expect(agents.length).toBeGreaterThan(0);
  expect(new Set(agents)).toEqual(new Set([AGENT]));
});
