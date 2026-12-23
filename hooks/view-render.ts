#!/usr/bin/env -S bun
/**
 * SessionStart hook: keep the human view current without a manual command
 * (design D7; `src/core/view/auto-render.ts`).
 *
 * On the view writer device it runs one render pass, at most once an hour,
 * inside a time budget well under the hook ceiling; every other machine
 * reads only the view writer records and stops. A machine without a brain
 * store, or without a device id, does nothing. The pass writes only
 * changed bytes and skips reading a page whose file is as the writer left
 * it, so the usual session start costs a `stat` per page.
 *
 * Fail-open: nothing is printed to the agent, a failure or a budget that
 * ran out is one line in the device-local hook audit (the vault's when no
 * store is open), and every path exits 0.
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
import type { AutoViewResult } from "../src/core/view/index.ts";
import { viewPassSteps } from "../src/core/maintenance/view-pass-steps.ts";
import { armProcessCeiling, resolveHookCeilingMs } from "./lib/process-ceiling.ts";
import { readHookInput } from "./lib/stdin.ts";
import {
  flushVerifiedPrefixes,
  trustVerifiedPrefixes,
} from "../src/core/store/verified-prefixes.ts";
import { armHookLockWait } from "./lib/lock-wait.ts";
import { deviceHookAuditDir } from "./lib/device-audit-dir.ts";

const HOOK = "view-render";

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

async function main(): Promise<void> {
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
    const view = await (await import("../src/core/view/index.ts")).openView().auto();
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
      budgetMs: Math.floor(ceilingMs / 2),
    });
    if (result !== null && needsAudit(result)) audit("view_render", ...view.autoViewAudit(result));
  } finally {
    // What the catch-up verified is kept now, not at exit: a hook killed
    // at its ceiling keeps it.
    flushVerifiedPrefixes();
    disarm();
  }
}

// The hook trusts what this machine verified of the store before
// (`verified-prefixes.ts`): the catch-up reads every shard.
trustVerifiedPrefixes();
main().catch((err) => {
  noteMissingPulseOperation("view-render", err);
  audit("view_render", false, { status: "error", error: (err as Error)?.message ?? String(err) });
});
