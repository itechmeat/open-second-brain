import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * `o2b brain inbox-drain` hands the drain the stager of the idea hubs, the
 * obligation register and the storage wall's admission of an ingest. On a
 * switched machine each must be the real one: an applied idea route
 * stages its hub outcome for the repair lane (with no hub page in the
 * vault, a `skip-no-hub` refusal for the routed page), an obligation
 * marker opens its obligation, and a vault past its storage cap refuses
 * the source-reference route by name.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  listStagedCaptures,
  writeCaptureNote,
} from "../../src/core/sources/capture/capture-note.ts";
import { withOperationPrivacy } from "../../src/core/store/operation-scope.ts";
import { openLinkGraph } from "../../src/core/brain/link-graph/index.ts";
import { existingObligationSlug } from "../../src/core/commitments/obligations.ts";
import { removeLegacy } from "../core/store-migration/fixtures/outcome.ts";
import { runMigration } from "../core/store-migration/fixtures/migrate.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../src/core/runtime/markdown-neutralize-mode.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import {
  makeMigrationBench,
  type MigrationBench,
} from "../core/store-migration/fixtures/migration-env.ts";
import { testMarkerGrammar } from "../helpers/rule-policy.ts";

const { loadStagedHubRecords } = await openLinkGraph().hubs();

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 4);

let bench: MigrationBench | null = null;
afterEach(() => {
  bench?.cleanup();
  bench = null;
});

/** A switched vault, with `brainYaml` as its settings before the switch when given. */
function switchedVault(brainYaml?: string): MigrationBench {
  const made = makeMigrationBench("o2b-drain-store-only-");
  bench = made;
  const { vault } = made;
  if (brainYaml !== undefined) {
    mkdirSync(join(vault, "Brain"), { recursive: true });
    writeFileSync(join(vault, "Brain", "_brain.yaml"), brainYaml, "utf8");
  }
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  expect(removeLegacy(vault, { force: true }).removed).toBe(true);
  expect(existsSync(join(vault, "Brain"))).toBe(false);
  return made;
}

function capture(vault: string, body: string): void {
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    body,
    provenance: { source: "telegram", sender: "100", capturedAt: "2026-07-19T12:00:01Z" },
  });
}

test("an applied idea route stages its hub outcome on a switched machine", async () => {
  bench = switchedVault();
  const { vault } = bench;
  capture(vault, "a standalone atomic idea");

  const res = await runCli(["brain", "inbox-drain", "--vault", vault, "--apply", "--json"], {
    env: bench.env,
  });
  expect(res.returncode).toBe(0);
  const parsed = JSON.parse(res.stdout) as { routed: number; items: Array<{ target: string }> };
  expect(parsed.routed).toBe(1);

  const staged = loadStagedHubRecords(vault);
  expect(staged.refusals.map((refusal) => refusal.source)).toEqual([parsed.items[0]!.target]);
  expect(staged.refusals[0]!.action).toBe("skip-no-hub");
});

test("an applied obligation marker opens its obligation on a switched machine", async () => {
  bench = switchedVault();
  const { vault } = bench;
  capture(vault, "@obligation:weekly Water the plants");
  const res = await runCli(["brain", "inbox-drain", "--vault", vault, "--apply", "--json"], {
    env: bench.env,
  });
  expect(res.returncode).toBe(0);
  const parsed = JSON.parse(res.stdout) as {
    routed: number;
    items: Array<{ classification: string; target: string }>;
  };
  expect(parsed.routed).toBe(1);
  expect(parsed.items[0]!.classification).toBe("obligation");
  expect(existingObligationSlug(vault, "Water the plants")).toBe(parsed.items[0]!.target);
});

test("a vault past its storage cap refuses the source-reference route on a switched machine", async () => {
  bench = switchedVault("schema_version: 1\n\nstorage:\n  cap_bytes: 10\n");
  const { vault } = bench;
  capture(vault, "https://example.com/article");
  const res = await runCli(["brain", "inbox-drain", "--vault", vault, "--json"], {
    env: bench.env,
  });
  expect(res.returncode).toBe(0);
  const parsed = JSON.parse(res.stdout) as {
    items: Array<{ classification: string; reason: string }>;
  };
  expect(parsed.items).toHaveLength(1);
  expect(parsed.items[0]!.classification).toBe("unroutable");
  expect(parsed.items[0]!.reason).toContain("capacity_exhausted");
});

test("a private capture stays staged on a switched machine, an open one beside it is routed", async () => {
  bench = switchedVault();
  const { vault } = bench;
  withOperationPrivacy(true, () => capture(vault, "a private clinic idea"));
  capture(vault, "a standalone atomic idea");
  const [hidden] = listStagedCaptures(vault).filter((c) => c.body.includes("clinic"));

  const res = await runCli(["brain", "inbox-drain", "--vault", vault, "--apply", "--json"], {
    env: bench.env,
  });
  expect(res.returncode).toBe(0);
  const parsed = JSON.parse(res.stdout) as {
    routed: number;
    items: Array<{ id: string; routed: boolean; reason: string }>;
  };
  expect(parsed.routed).toBe(1);
  expect(parsed.items.find((item) => item.id === hidden!.id)).toMatchObject({
    routed: false,
    reason: expect.stringContaining("the capture is private"),
  });
  expect(listStagedCaptures(vault).map((c) => c.id)).toEqual([hidden!.id]);
  expect(readdirSync(join(vault, "captured")).join()).not.toContain("clinic");
});
