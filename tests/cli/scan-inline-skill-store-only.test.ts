import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * `o2b brain scan-inline` hands the inline scan the pending skill proposal
 * queue. On a switched machine it must be the real one: the dry run
 * previews the skill marker as a draft it would write, and the applied run
 * drafts the pending proposal the queue then lists.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { listPendingSkillProposals } from "../../src/core/surface/skill-proposals.ts";
import { removeLegacy } from "../core/store-migration/fixtures/outcome.ts";
import { runMigration } from "../core/store-migration/fixtures/migrate.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import {
  makeMigrationBench,
  type MigrationBench,
} from "../core/store-migration/fixtures/migration-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 4);

let bench: MigrationBench | null = null;
afterEach(() => {
  bench?.cleanup();
  bench = null;
});

test("a skill marker is previewed, then drafted as a pending proposal, on a switched machine", async () => {
  bench = makeMigrationBench("o2b-scan-inline-skill-");
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  expect(removeLegacy(vault, { force: true }).removed).toBe(true);
  expect(existsSync(join(vault, "Brain"))).toBe(false);
  mkdirSync(join(vault, "notes"), { recursive: true });
  writeFileSync(
    join(vault, "notes", "2026-07-27.md"),
    `@o2b skill name="release check" body="run the suite, then the linter"\n`,
    "utf8",
  );

  const dry = await runCli(
    ["brain", "scan-inline", "--vault", vault, "--path", "notes", "--dry-run", "--json"],
    {
      env: bench.env,
    },
  );
  expect(dry.returncode).toBe(0);
  const previewed = JSON.parse(dry.stdout) as { skills: number; suppressed: number };
  expect(previewed.skills).toBe(1);
  expect(previewed.suppressed).toBe(0);
  expect(listPendingSkillProposals(vault)).toHaveLength(0);

  const run = await runCli(
    ["brain", "scan-inline", "--vault", vault, "--path", "notes", "--json"],
    {
      env: bench.env,
    },
  );
  expect(run.returncode).toBe(0);
  expect((JSON.parse(run.stdout) as { skills: number }).skills).toBe(1);
  const pending = listPendingSkillProposals(vault);
  expect(pending).toHaveLength(1);
  expect(pending[0]!.status).toBe("pending");
});
