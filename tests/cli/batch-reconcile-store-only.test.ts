import { SNAPSHOT_GATE } from "../helpers/destructive-effects.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * `o2b brain batch-plan --reconcile` and `brain_ingest_batch_plan` with
 * `reconcile` hand the reconciliation the read-back census of the content
 * manifest. On a switched machine each must hand over the real one: of the
 * sources a run ingested, the census counts every one that reads back.
 */
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { planBatches } from "../../src/core/sources/ingest/batch-plan.ts";
import { ingestSource } from "../../src/core/sources/ingest/ingest.ts";
import { removeLegacy } from "../core/store-migration/fixtures/outcome.ts";
import { runMigration } from "../core/store-migration/fixtures/migrate.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../src/core/runtime/markdown-neutralize-mode.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import {
  makeMigrationBench,
  type MigrationBench,
} from "../core/store-migration/fixtures/migration-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 4);

const NOW = new Date("2026-07-19T12:00:00Z");
const SOURCES = ["Docs/a.md", "Docs/b.md"] as const;

let bench: MigrationBench | null = null;
afterEach(() => {
  bench?.cleanup();
  bench = null;
});

interface Census {
  readonly attempted: number;
  readonly found: number;
  readonly missing: string[];
  readonly outcome: string;
}

/** A switched vault whose two sources were ingested under one plan. */
function ingestedSwitchedVault(): MigrationBench {
  const made = makeMigrationBench("o2b-batch-reconcile-");
  bench = made;
  const { vault } = made;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  expect(removeLegacy(vault, { force: true }).removed).toBe(true);
  expect(existsSync(join(vault, "Brain"))).toBe(false);
  for (const rel of SOURCES) {
    mkdirSync(join(vault, "Docs"), { recursive: true });
    writeFileSync(join(vault, rel), `content of ${rel}\n`, "utf8");
  }
  const plan = planBatches(vault, "Docs", { maxBatchBytes: 100_000, maxBatchFiles: 100 });
  for (const rel of SOURCES) {
    ingestSource(
      vault,
      {
        sourcePath: rel,
        summary: `Summary of ${rel}.`,
        extraction: { entities: [{ category: "concept", name: rel }], relations: [] },
      },
      SNAPSHOT_GATE,
      {
        policy: testRulePolicy,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        agent: "claude",
        now: NOW,
        planId: plan.planId,
        platformDirsEnv: processDirsEnv(),
      },
    );
  }
  return made;
}

function expectAllReadBack(census: Census): void {
  expect(census.attempted).toBe(SOURCES.length);
  expect(census.found).toBe(SOURCES.length);
  expect(census.missing).toEqual([]);
  expect(census.outcome).toBe("complete");
}

test("o2b brain batch-plan --reconcile censuses every ingested source", async () => {
  bench = ingestedSwitchedVault();
  const res = await runCli(
    ["brain", "batch-plan", "Docs", "--vault", bench.vault, "--reconcile", "--json"],
    { env: bench.env },
  );
  expect(res.returncode).toBe(0);
  const out = JSON.parse(res.stdout) as { reconcile: { census: Census } };
  expectAllReadBack(out.reconcile.census);
});

test("brain_ingest_batch_plan with reconcile censuses every ingested source", async () => {
  bench = ingestedSwitchedVault();
  const server = new MCPServer({
    vault: bench.vault,
    configPath: bench.env["OPEN_SECOND_BRAIN_CONFIG"]!,
  });
  const result = await server.callTool("brain_ingest_batch_plan", {
    source_dir: "Docs",
    reconcile: true,
  });
  const out = result["structuredContent"] as { reconcile: { census: Census } };
  expectAllReadBack(out.reconcile.census);
});
