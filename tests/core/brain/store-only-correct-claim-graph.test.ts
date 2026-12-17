import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The correction sweep on a switched vault whose legacy `Brain/` tree was
 * removed builds its claim graph from the store's memory pages: the
 * command and the tool both supply that read (`CorrectionHost
 * .claimGraphStorePages`), so the blast radius names what replaced the
 * target, as it did before the switch.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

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

let bench: MigrationBench | null = null;
afterEach(() => {
  bench?.cleanup();
  bench = null;
});

function pref(vault: string, id: string, extra: string): void {
  writeFileSync(
    join(vault, "Brain", "preferences", `${id}.md`),
    `---\nkind: brain-preference\nid: ${id}\n_status: confirmed\ntopic: ${id}\n` +
      `principle: Rule ${id}.\n${extra}---\n\nBody.\n`,
  );
}

function switchedBench(prefix: string): MigrationBench {
  const b = makeMigrationBench(prefix);
  pref(b.vault, "pref-old", 'superseded_by: "[[pref-new]]"\n');
  pref(b.vault, "pref-new", "");
  expect(runMigration(b.vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  expect(removeLegacy(b.vault, { force: true }).removed).toBe(true);
  expect(existsSync(join(b.vault, "Brain", "preferences"))).toBe(false);
  return b;
}

test("the correct command names what replaced the target from the store", async () => {
  bench = switchedBench("o2b-correct-store-cli-");
  const r = await runCli([
    "brain",
    "lifecycle",
    "correct",
    "pref-old",
    "--vault",
    bench.vault,
    "--json",
  ]);
  expect(r.returncode).toBe(0);
  const out = JSON.parse(r.stdout) as { blast_radius: { replaced_by: string | null } };
  expect(out.blast_radius.replaced_by).toBe("pref-new");
});

test("the brain_lifecycle correct tool names what replaced the target from the store", async () => {
  bench = switchedBench("o2b-correct-store-tool-");
  const server = new MCPServer({ vault: bench.vault }, { reach: TRANSPORT_REACH.local });
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "correct-store-test", version: "0" },
    },
  });
  await server.handleRequest({ jsonrpc: JSONRPC_VERSION, method: "notifications/initialized" });
  const res = (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 2,
    method: "tools/call",
    params: { name: "brain_lifecycle", arguments: { action: "correct", target: "pref-old" } },
  })) as { result?: { content?: Array<{ text?: string }> }; error?: { message: string } };
  expect(res.error).toBeUndefined();
  const out = JSON.parse(res.result!.content![0]!.text!) as {
    blast_radius: { replaced_by: string | null };
  };
  expect(out.blast_radius.replaced_by).toBe("pref-new");
});
