/**
 * What a pass and a scan take from the rules module and the settings, as
 * their callers hand it over. One composer, so that every caller runs with
 * the same bindings; each group is loaded before the pass starts, because
 * an installation replaced during a pass must not change its code half way.
 * Each function opens only the doors it needs: a pass loads nothing of the
 * decision model for its operations, and a status nothing of the rules.
 * Each member is named, so that a search from a write to its callers finds
 * the operations a pass writes with.
 */

import { openPolicy } from "../brain/policy/index.ts";
import type { DreamScanOperations } from "./dream-scan.ts";
import type { DreamOperations } from "./dream-types.ts";
import type { DreamOwnerStatusReads } from "./owner/status.ts";
import type { DreamDecisionReads } from "./place.ts";
import type { RestoreOperations } from "./restore-plan.ts";

/** The operations of a pass, live or dry. */
export async function loadDreamOperations(): Promise<DreamOperations> {
  const { openRules } = await import("../rules/index.ts");
  const rules = await openRules().groups("dreamPass", "dreamScan");
  // Every settings read of a pass names its vault and configuration itself.
  const settings = await openPolicy({ vault: null, configPath: "unused" }).dreamSettings();
  return {
    ...settings,
    BAND_RANK: rules.BAND_RANK,
    applySelfApprovalGuardrail: rules.applySelfApprovalGuardrail,
    buildChainLookup: rules.buildChainLookup,
    computeConfidence: rules.computeConfidence,
    computeLessons: rules.computeLessons,
    isExpired: rules.isExpired,
    isRetiredEntry: rules.isRetiredEntry,
    legacyMemoryPage: rules.legacyMemoryPage,
    loadPreference: rules.loadPreference,
    matchEvidenceForSlug: rules.matchEvidenceForSlug,
    moveToRetired: rules.moveToRetired,
    parsePreferenceMeta: rules.parsePreferenceMeta,
    parseSignalPage: rules.parseSignalPage,
    planRetireSiblings: rules.planRetireSiblings,
    planSignalArchive: rules.planSignalArchive,
    preferenceFromStoreEntry: rules.preferenceFromStoreEntry,
    preferencePageProse: rules.preferencePageProse,
    preferencesStoreOnly: rules.preferencesStoreOnly,
    privateEvidenceCounts: rules.privateEvidenceCounts,
    readEvidenceDays: rules.readEvidenceDays,
    rebandConfidence: rules.rebandConfidence,
    regenerateActiveQuiet: rules.regenerateActiveQuiet,
    regenerateLessonsQuiet: rules.regenerateLessonsQuiet,
    retireSiblingPool: rules.retireSiblingPool,
    routeSignalState: rules.routeSignalState,
    signalsStoreOnly: rules.signalsStoreOnly,
    storeMemoryPages: rules.storeMemoryPages,
    storePagesIn: rules.storePagesIn,
    storePreferenceEntries: rules.storePreferenceEntries,
    storePreferenceEntry: rules.storePreferenceEntry,
    wouldRewritePreference: rules.wouldRewritePreference,
    writePreferenceTxn: rules.writePreferenceTxn,
    writeStoreSignalStates: rules.writeStoreSignalStates,
  };
}

/** The operations of a restore: the plan of one, and the write of a rule. */
export async function loadRestoreOperations(): Promise<RestoreOperations> {
  const { openRules } = await import("../rules/index.ts");
  const rules = await openRules().groups("restore", "restoreReads");
  // Every settings read of a plan names its vault and configuration itself.
  const { loadBrainConfig } = await openPolicy({
    vault: null,
    configPath: "unused",
  }).dreamSettings();
  return {
    loadBrainConfig,
    matchEvidenceForSlug: rules.matchEvidenceForSlug,
    preferencesStoreOnly: rules.preferencesStoreOnly,
    privateEvidenceCounts: rules.privateEvidenceCounts,
    readStoreEvidence: rules.readStoreEvidence,
    readRetirement: rules.readRetirement,
    restoreRule: rules.restoreRule,
  };
}

/** The operations of a scan of the memory pages alone. */
export async function loadDreamScanOperations(): Promise<DreamScanOperations> {
  const { openRules } = await import("../rules/index.ts");
  const {
    buildChainLookup,
    legacyMemoryPage,
    parsePreferenceMeta,
    parseSignalPage,
    storeMemoryPages,
  } = await openRules().dreamScan();
  return {
    buildChainLookup,
    legacyMemoryPage,
    parsePreferenceMeta,
    parseSignalPage,
    storeMemoryPages,
  };
}

/** What a status takes: the reads of the decision model, and the settings reader of the owner status. */
export interface DreamStatusOperations {
  readonly decisions: DreamDecisionReads;
  readonly settings: DreamOwnerStatusReads;
}

/** The operations of a status and of the outcome of a pass. */
export async function loadDreamStatusOperations(): Promise<DreamStatusOperations> {
  const { openDecisionModel } = await import("../decision-model/index.ts");
  const {
    decisionModelModeFor,
    decisionThresholdsPathFor,
    mayShareRecord,
    resolveDecisionModelConfig,
  } = await openDecisionModel().groups("config", "egress");
  const settings = await openPolicy({ vault: null, configPath: "unused" }).dreamSettings();
  return {
    decisions: {
      decisionModelModeFor,
      decisionThresholdsPathFor,
      mayShareRecord,
      resolveDecisionModelConfig,
    },
    settings,
  };
}
