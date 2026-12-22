/**
 * What a pass and a scan take from the rules module and the settings, as
 * their callers hand it over. One composer, so that every caller runs with
 * the same bindings; each group is loaded before the pass starts, because
 * an installation replaced during a pass must not change its code half way.
 * Each function opens only the doors it needs: a pass loads nothing of the
 * decision model for its operations, and a status nothing of the rules.
 */

import { openPolicy } from "../brain/policy/index.ts";
import type { DreamScanOperations } from "./dream-scan.ts";
import type { DreamOperations } from "./dream-types.ts";
import type { DreamOwnerStatusReads } from "./owner/status.ts";
import type { DreamDecisionReads } from "./place.ts";

/** The operations of a pass, live or dry. */
export async function loadDreamOperations(): Promise<DreamOperations> {
  const { openRules } = await import("../rules/index.ts");
  const [rules, settings] = await Promise.all([
    openRules().groups("dreamPass", "dreamScan"),
    // Every settings read of a pass names its vault and configuration itself.
    openPolicy({ vault: null, configPath: "unused" }).dreamSettings(),
  ]);
  return { ...rules, ...settings };
}

/** The operations of a scan of the memory pages alone. */
export async function loadDreamScanOperations(): Promise<DreamScanOperations> {
  const { openRules } = await import("../rules/index.ts");
  return openRules().dreamScan();
}

/** What a status takes: the reads of the decision model, and the settings reader of the owner status. */
export interface DreamStatusOperations {
  readonly decisions: DreamDecisionReads;
  readonly settings: DreamOwnerStatusReads;
}

/** The operations of a status and of the outcome of a pass. */
export async function loadDreamStatusOperations(): Promise<DreamStatusOperations> {
  const { openDecisionModel } = await import("../decision-model/index.ts");
  const [decisions, settings] = await Promise.all([
    openDecisionModel().groups("config", "egress"),
    openPolicy({ vault: null, configPath: "unused" }).dreamSettings(),
  ]);
  return { decisions, settings };
}
