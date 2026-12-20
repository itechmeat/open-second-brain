import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The schema apply on a switched vault takes its device-local lock under
 * the platform directories the entry supplies
 * (`SchemaMutationHost.platformDirsEnv`): the lock lives at
 * `storesStateDir(processDirsEnv())/schema-pack`, the name the store half
 * of the apply locks (`schema-mutate-store.ts`).
 *
 * Holding that lock here makes the refusal observable. The apply waits
 * through its retries and then refuses with the lock error, writing no
 * settings record. An entry that resolved the platform directories to
 * another home would look for the lock elsewhere, find none, and apply.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { withFileLock } from "../../../src/core/reliability/lock.ts";
import { SETTING_ENTRY_KIND } from "../../../src/core/store/constants.ts";
import { storesStateDir } from "../../../src/core/store/store-paths.ts";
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

function settingEntries(b: MigrationBench): number {
  return b.records().filter((r) => r.kind === SETTING_ENTRY_KIND).length;
}

/** The target the store-only apply locks, named as the apply names it. */
function schemaApplyLockPath(): string {
  return join(storesStateDir(processDirsEnv()), "schema-pack");
}

async function withSchemaApplyLockHeld<T>(run: () => Promise<T>): Promise<T> {
  return withFileLock(schemaApplyLockPath(), { staleMs: 30_000, retries: 3 }, run);
}

test("the schema apply command refuses while the apply lock the entry resolves is held", async () => {
  const b = switchedBench("o2b-schema-apply-lock-cli-");
  bench = b;
  const before = settingEntries(b);
  const lockPath = schemaApplyLockPath();
  const mutation = JSON.stringify({
    op: "add_type",
    category: "preference_types",
    token: "tactic",
  });
  const r = await withSchemaApplyLockHeld(() =>
    runCli(["brain", "schema", "apply", "--mutation", mutation, "--vault", b.vault, "--json"], {
      env: { VAULT_AGENT_NAME: AGENT },
    }),
  );
  expect(r.returncode).toBe(1);
  expect(r.stderr).toContain(`failed to lock ${lockPath}`);
  expect(settingEntries(b)).toBe(before);
});

test("the schema_apply_mutations tool refuses while the apply lock the entry resolves is held", async () => {
  const b = switchedBench("o2b-schema-apply-lock-tool-");
  bench = b;
  const before = settingEntries(b);
  const lockPath = schemaApplyLockPath();
  const server = new MCPServer({ vault: b.vault }, { reach: TRANSPORT_REACH.local });
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "schema-apply-lock-test", version: "0" },
    },
  });
  await server.handleRequest({ jsonrpc: JSONRPC_VERSION, method: "notifications/initialized" });
  const res = await withSchemaApplyLockHeld(
    async () =>
      (await server.handleRequest({
        jsonrpc: JSONRPC_VERSION,
        id: 2,
        method: "tools/call",
        params: {
          name: "schema_apply_mutations",
          arguments: {
            mutations: [{ op: "add_type", category: "preference_types", token: "tactic" }],
          },
        },
      })) as {
        error?: { message: string };
        result?: { isError?: boolean; content?: ReadonlyArray<{ text: string }> };
      },
  );
  expect(res.error).toBeUndefined();
  expect(res.result?.isError).toBe(true);
  expect(res.result?.content?.[0]?.text).toContain(`failed to lock ${lockPath}`);
  expect(settingEntries(b)).toBe(before);
});
