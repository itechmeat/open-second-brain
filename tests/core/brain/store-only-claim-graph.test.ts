import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The claim graph on a switched vault whose legacy `Brain/` tree was
 * removed: it is built from the store's preferences, retired preferences,
 * signals and `theses` lane entries, the same nodes the legacy tree gave,
 * and its rebuild writes nothing into the vault.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildClaimGraph, rebuildClaimGraph } from "../../../src/core/claims/claim-graph.ts";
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
import { storeRecordPages } from "../../../src/core/rules/memory-pages.ts";

// The store pages the claim graph is built from, as the command that
// builds it supplies them (`ClaimGraphStorePages`).
const claimGraphStorePages = (vault: string) => storeRecordPages(vault, { signalStates: "all" });

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let bench: MigrationBench | null = null;
afterEach(() => {
  bench?.cleanup();
  bench = null;
});

const THESIS =
  "---\nid: thesis-cache\ntopic: caching\nprinciple: Cache reads, never writes.\n" +
  "contradicts: [pref-write-cache]\n---\n\nWhy.\n";

test("the claim graph reads the store once the legacy tree is gone", () => {
  bench = makeMigrationBench("o2b-claims-store-");
  const { vault } = bench;
  mkdirSync(join(vault, "Brain", "theses"), { recursive: true });
  writeFileSync(join(vault, "Brain", "theses", "thesis-cache.md"), THESIS);
  const now = new Date("2026-11-20T00:00:00Z");
  const before = buildClaimGraph(vault, { storePages: claimGraphStorePages, now });
  expect(before.nodes.some((n) => n.path === "Brain/theses/thesis-cache.md")).toBe(true);
  expect(before.node_count).toBeGreaterThan(1);

  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  expect(removeLegacy(vault, { force: true }).removed).toBe(true);
  expect(existsSync(join(vault, "Brain"))).toBe(false);

  const after = buildClaimGraph(vault, { storePages: claimGraphStorePages, now });
  // Keyed by id, so the order of the two walks does not matter.
  const shape = (g: typeof before) =>
    g.nodes
      .map((n) => [n.id, n.topic, n.principle, n.superseded_by, n.contradicts, n.tombstoned])
      .toSorted((a, b) => String(a[0]).localeCompare(String(b[0])));
  expect(shape(after)).toEqual(shape(before));

  const rebuilt = rebuildClaimGraph(vault, { storePages: claimGraphStorePages, now });
  expect(rebuilt.node_count).toBe(before.node_count);
  expect(existsSync(join(vault, "Brain"))).toBe(false);
});

test("the claims command and the brain_claims tool build the store's claim graph", async () => {
  // Both entries supply the read of the store's memory pages to the claim
  // graph, so on a switched vault without a legacy tree each builds the
  // nodes the store holds, not only the `theses` lane.
  bench = makeMigrationBench("o2b-claims-store-entry-");
  const { vault } = bench;
  mkdirSync(join(vault, "Brain", "theses"), { recursive: true });
  writeFileSync(join(vault, "Brain", "theses", "thesis-cache.md"), THESIS);
  const expected = buildClaimGraph(vault, { storePages: claimGraphStorePages }).node_count;
  expect(expected).toBeGreaterThan(1);
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  expect(removeLegacy(vault, { force: true }).removed).toBe(true);

  const cli = await runCli(["brain", "claims", "--rebuild", "--vault", vault, "--json"]);
  expect(cli.returncode).toBe(0);
  expect((JSON.parse(cli.stdout) as { node_count: number }).node_count).toBe(expected);

  const server = new MCPServer({ vault }, { reach: TRANSPORT_REACH.local });
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "claims-store-test", version: "0" },
    },
  });
  await server.handleRequest({ jsonrpc: JSONRPC_VERSION, method: "notifications/initialized" });
  const res = (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 2,
    method: "tools/call",
    params: { name: "brain_claims", arguments: { operation: "rebuild" } },
  })) as { result?: { content?: Array<{ text?: string }> }; error?: { message: string } };
  expect(res.error).toBeUndefined();
  const body = JSON.parse(res.result!.content![0]!.text!) as { node_count: number };
  expect(body.node_count).toBe(expected);
});
