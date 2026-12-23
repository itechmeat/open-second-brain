import { testPlace } from "../helpers/dream-place.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * The rule-subject check honours the caller's clock and configuration:
 * the nightly pass's check stamps its strikes and summary with the pass's
 * clock, and the hygiene scan counts the rules of the store its
 * configuration names, not the default one.
 */
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import type { DreamOptions, DreamRunSummary } from "../helpers/dream.ts";
import { withViewPass } from "../../src/core/view/dream-view-step.ts";
import { runHygieneScan } from "../../src/core/upkeep/hygiene/scan.ts";
import { readRuleSubjects } from "../../src/core/rules/rule-subject-store.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { toolBrainFeedback } from "../../src/mcp/brain/feedback-tool.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { TRANSITION_IMPORT } from "../helpers/store-migration-operations.ts";
import { hygieneScanPort } from "../helpers/upkeep-ports.ts";

let env: StoreEnv;
beforeEach(() => {
  env = makeStoreEnv("o2b-rules-clock-", { legacyTree: false, dualWrite: false });
});
afterEach(() => env.cleanup());

const ctx = (): ServerContext =>
  ({
    vault: env.vault,
    vaultOrNull: env.vault,
    configPath: env.configPath,
    repoRoot: null,
    agentName: "agent-a",
  }) as ServerContext;

async function seedMisfiled(): Promise<void> {
  // A person rule, then the project it names becomes known.
  await toolBrainFeedback(ctx(), {
    topic: "harbor-voice",
    signal: "positive",
    force_confirmed: true,
    principle: "Write plainly about Harbor Docs.",
    about: "person",
    facet: "tone",
  });
  await toolBrainFeedback(ctx(), {
    topic: "harbor-docs",
    signal: "positive",
    force_confirmed: true,
    principle: "Keep the guides short.",
    about: "project",
    project: "Harbor Docs",
  });
}

test("the nightly check stamps its strike with the pass's clock", async () => {
  await seedMisfiled();
  const PAST = new Date("2026-03-01T08:00:00Z");
  withViewPass(
    {} as DreamRunSummary,
    {
      place: testPlace(env.configPath),
      now: PAST,
    } as DreamOptions,
    undefined,
    PULSE_VIEW_OPERATIONS,
    null,
    TRANSITION_IMPORT,
  );
  const strikes = readRuleSubjects(env.configPath)!.strikes;
  expect(strikes.map((s) => new Date(s.at).toISOString())).toEqual([PAST.toISOString()]);
});

test("the hygiene scan counts the rules of the configured store", async () => {
  // A confirmed rule no subject classifies: the scan reports it.
  await toolBrainFeedback(ctx(), {
    topic: "plain-rule",
    signal: "positive",
    force_confirmed: true,
    principle: "Lead with the result.",
  });
  expect(
    runHygieneScan(env.vault, {
      operations: hygieneScanPort,
      now: new Date(),
      configPath: defaultConfigPath(),
    }).rule_subjects?.unclassified,
  ).toBe(1);
  // The default configuration names no store; the scan is given the one that does.
  const savedRoot = process.env[STORE_ROOT_ENV];
  const savedConfig = process.env["OPEN_SECOND_BRAIN_CONFIG"];
  const other = join(env.parent, "other-config.yaml");
  writeFileSync(other, "");
  writeFileSync(env.configPath, `${readConfig()}store_root: ${env.storeRoot}\n`);
  delete process.env[STORE_ROOT_ENV];
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = other;
  try {
    const report = runHygieneScan(env.vault, {
      operations: hygieneScanPort,
      now: new Date(),
      configPath: env.configPath,
    } as Parameters<typeof runHygieneScan>[1]);
    expect(report.rule_subjects?.unclassified).toBe(1);
  } finally {
    if (savedRoot === undefined) delete process.env[STORE_ROOT_ENV];
    else process.env[STORE_ROOT_ENV] = savedRoot;
    if (savedConfig === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
    else process.env["OPEN_SECOND_BRAIN_CONFIG"] = savedConfig;
  }
});

function readConfig(): string {
  return require("node:fs").readFileSync(env.configPath, "utf8") as string;
}
