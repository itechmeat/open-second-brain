#!/usr/bin/env -S bun
/**
 * SessionStart hook: keep the human view current without a manual command
 * (design D7; `src/core/view/auto-render.ts`).
 *
 * At most once an hour it starts one render pass, as a detached process of
 * this same script (`--pass`), and returns: a pass reads the whole store
 * before its time budget applies to the first page, and on a large store
 * that outlasts the time the host gives a hook. The hook itself only looks
 * whether a pass is due (`src/core/view/start-pass.ts`) and renders
 * nothing. The pass renders on the view writer device; every other machine
 * reads only the view writer records and stops. A machine without a brain
 * store, or without a device id, starts nothing. The pass writes only
 * changed bytes and skips reading a page whose file is as the writer left
 * it.
 *
 * `OPEN_SECOND_BRAIN_VIEW_WORKER=off` starts nothing; the end of every
 * dream pass still renders.
 *
 * Fail-open: nothing is printed to the agent, a pass that could not be
 * started, a failure or a budget that ran out is one line in the
 * device-local hook audit (the vault's when no store is open), and every
 * path exits 0.
 */

import {
  VIEW_PASS_HOST,
  viewRenderBoard,
  viewRenderPulse,
  noteMissingPulseOperation,
} from "../src/core/maintenance/pulse-operations.ts";
import { appendAuditRecord } from "../src/core/reliability/audit.ts";
import { hookAuditDir } from "../src/core/state/machine-state-paths.ts";
import { resolveVault } from "../src/core/config.ts";
import { openView, type AutoViewResult } from "../src/core/view/index.ts";
import { armProcessCeiling, resolveHookCeilingMs } from "./lib/process-ceiling.ts";
import { readHookInput } from "./lib/stdin.ts";
import {
  flushVerifiedPrefixes,
  trustVerifiedPrefixes,
} from "../src/core/store/verified-prefixes.ts";
import { armHookLockWait } from "./lib/lock-wait.ts";
import { deviceHookAuditDir } from "./lib/device-audit-dir.ts";

const HOOK = "view-render";

/** Marks the process that runs the pass. */
const PASS_FLAG = "--pass";

/** Whether a start may start the pass; the end of every dream pass renders either way. */
function workerEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env["OPEN_SECOND_BRAIN_VIEW_WORKER"]?.trim() !== "off";
}

function audit(action: string, ok: boolean, details: Record<string, unknown>): void {
  try {
    const deviceDir = deviceHookAuditDir();
    const vault = deviceDir === null ? resolveVault() : null;
    const dir = deviceDir ?? (vault !== null ? hookAuditDir(vault) : null);
    if (dir === null) return;
    appendAuditRecord(dir, {
      timestamp: new Date().toISOString(),
      actor: HOOK,
      action,
      target: HOOK,
      ok,
      details: { hook: HOOK, ...details },
    });
  } catch {
    // best-effort
  }
}

function needsAudit(result: AutoViewResult): boolean {
  if (result.status === "error" || result.status === "incomplete-read") return true;
  return (
    result.status === "rendered" &&
    result.pages.some((p) => p.status !== "written" && p.status !== "unchanged")
  );
}

async function runHook(): Promise<void> {
  if (!workerEnabled()) return;
  armHookLockWait();
  const ceilingMs = resolveHookCeilingMs();
  const disarm = armProcessCeiling({
    ceilingMs,
    onExpire: () => audit("hook_ceiling_exceeded", false, { ceiling_ms: ceilingMs }),
  });
  try {
    try {
      await readHookInput();
    } catch {
      // the payload carries nothing this hook needs
    }
    const { claimStartPass } = await openView().start();
    if (!claimStartPass({ host: VIEW_PASS_HOST })) return;
    const { openMaintenance } = await import("../src/core/maintenance/index.ts");
    const { selfCommand, spawnSelfDetached } = await openMaintenance().programs();
    spawnSelfDetached([...selfCommand(import.meta.path), PASS_FLAG]);
  } finally {
    disarm();
  }
}

/** The pass itself, in the process the hook started (`--pass`). */
async function runPass(): Promise<void> {
  const view = await openView().auto();
  const ceilingMs = view.VIEW_WORKER_CEILING_MS;
  const disarm = armProcessCeiling({
    ceilingMs,
    onExpire: () => audit("hook_ceiling_exceeded", false, { mode: "pass", ceiling_ms: ceilingMs }),
  });
  try {
    const { viewPassSteps } = await import("../src/core/maintenance/view-pass-steps.ts");
    const { openRules } = await import("../src/core/rules/index.ts");
    const { preferencePageBody, withPreferenceProse, ...rules } = await openRules().groups(
      "personRules",
      "preferenceText",
    );
    const { openStoreMigration } = await import("../src/core/store-migration/index.ts");
    const { runAutoTransition } = await openStoreMigration().transition();
    const topics = await (
      await import("../src/core/topics/index.ts")
    )
      .openTopics()
      .groups("fold", "pages", "viewWriter");
    const result = view.runAutoViewPass({
      pulse: await viewRenderPulse(),
      board: await viewRenderBoard(),
      host: VIEW_PASS_HOST,
      steps: viewPassSteps({
        preferenceText: { preferencePageBody, withPreferenceProse },
        runAutoTransition,
      }),
      rules,
      topics,
      trigger: "session-start",
      budgetMs: view.VIEW_WORKER_BUDGET_MS,
      ceilingMs,
    });
    if (result !== null && needsAudit(result)) audit("view_render", ...view.autoViewAudit(result));
  } finally {
    // What the catch-up verified is kept now, not at exit: a pass killed
    // at its ceiling keeps it.
    flushVerifiedPrefixes();
    disarm();
  }
}

async function main(): Promise<void> {
  if (!process.argv.includes(PASS_FLAG)) return runHook();
  // The pass trusts what this machine verified of the store before
  // (`verified-prefixes.ts`): the catch-up reads every shard.
  trustVerifiedPrefixes();
  await runPass();
}

main().catch((err) => {
  noteMissingPulseOperation("view-render", err);
  audit("view_render", false, { status: "error", error: (err as Error)?.message ?? String(err) });
});
