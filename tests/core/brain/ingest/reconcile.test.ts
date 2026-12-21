/**
 * P5 (t_d067a153): dispatched-vs-ingested reconciliation for batch plans.
 *
 * After a batch plan drains, `reconcilePlan` diffs the plan's dispatched set
 * against the checkpoint's completed entries and reports the gap - each source
 * that was dispatched but never recorded as ingested. It is a WARNING surface,
 * not a retry: it re-dispatches nothing, is read-only over checkpoint state, and
 * is idempotent. A fully completed plan reports an empty gap explicitly.
 */

import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { SNAPSHOT_GATE } from "../../../helpers/destructive-effects.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { bootstrapBrain } from "../../../../src/core/install/init.ts";
import { atomicWriteFileSync } from "../../../../src/core/fs-atomic.ts";
import { ingestSource } from "../../../../src/core/sources/ingest/ingest.ts";
import { planBatches } from "../../../../src/core/sources/ingest/batch-plan.ts";
import { checkpointPath } from "../../../../src/core/sources/ingest/checkpoint.ts";
import { reconcilePlan } from "../../../../src/core/sources/ingest/reconcile.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../../src/core/runtime/markdown-neutralize-mode.ts";
import { censusIngestedPaths } from "../../../../src/core/brain/import-census.ts";

let vault: string;
let configHome: string;

const NOW = new Date("2026-06-13T12:00:00Z");
const CAPS = { maxBatchBytes: 100_000, maxBatchFiles: 100 } as const;
/** A plan id the checkpoint store accepts, for fixtures that need any id. */
const SEED_PLAN_ID = "5eed01";

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-reconcile-vault-"));
  configHome = mkdtempSync(join(tmpdir(), "o2b-reconcile-cfg-"));
  const configPath = join(configHome, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\nagent_name: claude\n`);
  bootstrapBrain(vault, { configPath });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(configHome, { recursive: true, force: true });
});

function write(rel: string, content = "content\n"): void {
  const abs = join(vault, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, content, "utf8");
}

function ingest(rel: string, planId: string): void {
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
      planId,
      platformDirsEnv: processDirsEnv(),
    },
  );
}

describe("reconcilePlan", () => {
  test("names each dispatched source the checkpoint never recorded", () => {
    write("Docs/a.md");
    write("Docs/b.md");
    const plan = planBatches(vault, "Docs", CAPS);
    ingest("Docs/a.md", plan.planId); // only a completes; b is lost

    const report = reconcilePlan(vault, plan, censusIngestedPaths);
    expect(report.planId).toBe(plan.planId);
    expect(report.dispatched).toEqual(["Docs/a.md", "Docs/b.md"]);
    expect(report.ingested).toEqual(["Docs/a.md"]);
    expect(report.missing).toEqual(["Docs/b.md"]);
    expect(report.complete).toBe(false);
  });

  test("a fully completed plan reports an empty gap explicitly", () => {
    write("Docs/a.md");
    write("Docs/b.md");
    const plan = planBatches(vault, "Docs", CAPS);
    ingest("Docs/a.md", plan.planId);
    ingest("Docs/b.md", plan.planId);

    const report = reconcilePlan(vault, plan, censusIngestedPaths);
    expect(report.missing).toEqual([]);
    expect(report.complete).toBe(true);
  });

  test("a plan with no dispatched files reports a clean empty gap", () => {
    // No ingestible files under the dir -> nothing dispatched, nothing missing.
    write("Docs/notes.bin");
    const plan = planBatches(vault, "Docs", CAPS);
    const report = reconcilePlan(vault, plan, censusIngestedPaths);
    expect(report.dispatched).toEqual([]);
    expect(report.missing).toEqual([]);
    expect(report.complete).toBe(true);
  });

  test("with no checkpoint every dispatched source is missing", () => {
    write("Docs/a.md");
    write("Docs/b.md");
    const plan = planBatches(vault, "Docs", CAPS);
    const report = reconcilePlan(vault, plan, censusIngestedPaths);
    expect(report.missing).toEqual(["Docs/a.md", "Docs/b.md"]);
    expect(report.ingested).toEqual([]);
    expect(report.complete).toBe(false);
  });

  test("an already-ingested, all-unchanged plan reports complete", () => {
    write("Docs/a.md");
    write("Docs/b.md");
    // Ingest both so the content manifest records them; a re-plan then
    // classifies every source `unchanged` (manifest skips), not new work.
    // A valid (hex) plan id that is not the plan under test: the checkpoint
    // it writes is irrelevant here, and the assertions below are about the
    // manifest path. The old fixture passed "seed-plan", which the
    // checkpoint store rejects - the argument did nothing at all.
    ingest("Docs/a.md", SEED_PLAN_ID);
    ingest("Docs/b.md", SEED_PLAN_ID);
    const plan = planBatches(vault, "Docs", CAPS);
    expect(plan.batches).toEqual([]); // nothing new to dispatch

    const report = reconcilePlan(vault, plan, censusIngestedPaths);
    // Manifest-confirmed unchanged sources are ingested, not a false gap.
    expect(report.ingested).toEqual(["Docs/a.md", "Docs/b.md"]);
    expect(report.missing).toEqual([]);
    expect(report.complete).toBe(true);
  });

  test("a fully-resumed plan counts checkpointed sources as ingested", () => {
    write("Docs/a.md");
    write("Docs/b.md");
    const first = planBatches(vault, "Docs", CAPS);
    ingest("Docs/a.md", first.planId);
    ingest("Docs/b.md", first.planId);
    // Re-plan with --resume: checkpointed completions are dropped before
    // batches/skips are built, so the plan enumerates nothing itself.
    const resumed = planBatches(vault, "Docs", { ...CAPS, resume: true });

    const report = reconcilePlan(vault, resumed, censusIngestedPaths);
    expect(report.missing).toEqual([]);
    expect(report.complete).toBe(true);
  });

  test("is idempotent and read-only over checkpoint state", () => {
    write("Docs/a.md");
    write("Docs/b.md");
    const plan = planBatches(vault, "Docs", CAPS);
    ingest("Docs/a.md", plan.planId);

    const cpPath = checkpointPath(vault, plan.planId);
    expect(existsSync(cpPath)).toBe(true);
    const before = readFileSync(cpPath, "utf8");

    const first = reconcilePlan(vault, plan, censusIngestedPaths);
    const second = reconcilePlan(vault, plan, censusIngestedPaths);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    // The reconcile must not write, clear, or otherwise touch the checkpoint.
    expect(readFileSync(cpPath, "utf8")).toBe(before);
  });
});

/**
 * The gap report above answers "what did the checkpoint never record". The
 * census answers the question one step further out: of the sources the
 * checkpoint DOES claim, which can still be read back from the content
 * manifest? A claim nobody can reproduce is not a completed ingest, and
 * before this it was reported as one.
 */
describe("reconcilePlan - the post-import read-back census", () => {
  test("a plan whose ingested sources all read back is complete", () => {
    write("Docs/a.md");
    write("Docs/b.md");
    const plan = planBatches(vault, "Docs", CAPS);
    ingest("Docs/a.md", plan.planId);
    ingest("Docs/b.md", plan.planId);

    const report = reconcilePlan(vault, plan, censusIngestedPaths);
    expect(report.census.attempted).toBe(2);
    expect(report.census.found).toBe(2);
    expect([...report.census.missing]).toEqual([]);
    expect(report.census.outcome).toBe("complete");
  });

  test("a source the checkpoint claims but the manifest cannot confirm is named", () => {
    write("Docs/a.md");
    write("Docs/b.md");
    const plan = planBatches(vault, "Docs", CAPS);
    ingest("Docs/a.md", plan.planId);
    ingest("Docs/b.md", plan.planId);
    // The write landed in the checkpoint and then the source vanished: the
    // gap report still calls the plan complete, the census does not.
    rmSync(join(vault, "Docs/b.md"));

    const report = reconcilePlan(vault, plan, censusIngestedPaths);
    expect(report.complete).toBe(true);
    expect(report.census.found).toBe(1);
    expect([...report.census.missing]).toEqual(["Docs/b.md"]);
    expect(report.census.outcome).toBe("partial");
  });

  test("a plan that ingested nothing censuses zero rather than claiming success", () => {
    write("Docs/a.md");
    const plan = planBatches(vault, "Docs", CAPS);
    const report = reconcilePlan(vault, plan, censusIngestedPaths);
    expect(report.census.attempted).toBe(0);
    expect(report.census.outcome).toBe("complete");
  });
});

describe("reconcilePlan under a contract change (t_586d5d8b)", () => {
  test("a live contract change turns an ingested source into a named gap", () => {
    write("Docs/a.md", "---\ntitle: a\nschema_type: paper\n---\n\nbody\n");
    const allowlist = (tokens: string[]): string =>
      `schema_version: 1\nschema:\n  page_types:\n${tokens.map((t) => `    - ${t}`).join("\n")}\n` +
      `  extractable:\n${tokens.map((t) => `    - ${t}`).join("\n")}\n`;
    writeFileSync(join(vault, "Brain", "_brain.yaml"), allowlist(["paper"]), "utf8");

    const first = planBatches(vault, "Docs", CAPS);
    ingest("Docs/a.md", first.planId);
    // Under the contract the ingest ran under, the plan reconciles clean.
    expect(
      reconcilePlan(vault, planBatches(vault, "Docs", CAPS), censusIngestedPaths).complete,
    ).toBe(true);

    // Widen the allowlist: the live contract changes, the plan id changes with
    // it, and the old checkpoint cannot vouch for work extracted under the old
    // contract - the source is named as never ingested until it reprocesses.
    writeFileSync(join(vault, "Brain", "_brain.yaml"), allowlist(["paper", "memo"]), "utf8");
    const changed = planBatches(vault, "Docs", CAPS);
    expect(changed.planId).not.toBe(first.planId);

    const report = reconcilePlan(vault, changed, censusIngestedPaths);
    expect(report.dispatched).toEqual(["Docs/a.md"]);
    expect(report.missing).toEqual(["Docs/a.md"]);
    expect(report.complete).toBe(false);
  });
});
