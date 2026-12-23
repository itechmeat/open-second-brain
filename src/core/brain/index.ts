/**
 * Public surface of the Brain layer.
 *
 * CLI and MCP entry points (added in Tasks 6 and 7) import from this
 * barrel. Internal modules remain importable directly when a tighter
 * coupling is intentional, but adapters should prefer this surface so
 * private helpers can move without breaking call sites.
 */

// ----- Types ----------------------------------------------------------------
export type {
  BrainSignal,
  BrainPreference,
  BrainRetired,
  BrainLogEvent,
  BrainLogEventBase,
  BrainDreamLogEvent,
  BrainApplyEvidenceLogEvent,
  BrainFeedbackLogEvent,
  BrainForceConfirmedLogEvent,
  BrainRejectLogEvent,
  BrainPromoteLogEvent,
  BrainRetireLogEvent,
  BrainNotedRedundantLogEvent,
  BrainSkipCorruptedLogEvent,
  BrainPinLogEvent,
  BrainRollbackLogEvent,
  BrainPreferenceStatus,
  BrainConfidence,
  BrainRetiredReason,
  BrainApplyResult,
  BrainLogEventKind,
  BrainConfig,
  BrainDreamConfig,
  BrainRetireConfig,
  BrainConfidenceConfig,
  BrainSnapshotsConfig,
  BrainIntegrityConfig,
  ResolvedBrainIntegrityConfig,
} from "./types.ts";
export type { BrainSignalSign } from "../paths/index.ts";

export { BRAIN_SIGNAL_SIGN, BRAIN_LOG_EVENT_KIND } from "../paths/index.ts";
export {
  BRAIN_PREFERENCE_STATUS,
  BRAIN_CONFIDENCE,
  BRAIN_RETIRED_REASON,
  BRAIN_APPLY_RESULT,
} from "./types.ts";

// ----- Path helpers ---------------------------------------------------------
export {
  brainDirs,
  brainConfigPath,
  brainManualPath,
  brainActivePath,
  signalPath,
  processedSignalPath,
  preferencePath,
  retiredPath,
  logPath,
  allocateSlug,
  allocateAndCreate,
  collisionCandidateName,
  SLUG_ALLOCATION_MAX_ATTEMPTS,
  validateSlug,
  validateIsoDate,
  validateRunId,
  brainVaultRelative,
} from "./paths.ts";
export { ensureInsideVault, vaultRelative } from "../path-safety.ts";
export { snapshotsDir, snapshotPath } from "../state/machine-state-paths.ts";

// ----- Dream: single-step requests and per-run gate overrides ---------------
// The two capabilities Unit E shipped. They are on the barrel because the
// CLI verb and the MCP tool are both adapters over them, and an adapter
// that has to reach past this surface is how a capability ends up with no
// operator reach at all.
export { DREAM_STEP, DREAM_STEP_RUNNABLE, DREAM_GATE, DREAM_GATE_NAMES } from "../paths/index.ts";
export type { DreamStep, DreamGateName } from "../paths/index.ts";
export { DreamStepNotRunnableError, runDreamStep } from "../dream/dream-step.ts";
export type {
  DreamGateOverrides,
  DreamHealEnrichStepResult,
  DreamOptions,
  DreamScanStepResult,
  DreamStepResult,
} from "../dream/index.ts";
export {
  DreamGateOverrideError,
  parseDreamGateOverrides,
  validateDreamGateOverrides,
} from "../dream/dream-gates.ts";

// ----- Active-preferences digest --------------------------------------------
export { regenerateActive, regenerateActiveQuiet } from "../rules/active.ts";
export type { RegenerateActiveOptions, RegenerateActiveResult } from "../rules/index.ts";

// ----- Lessons digest (signed, recency-scored, corroboration-tiered) --------
export {
  computeLessons,
  regenerateLessons,
  regenerateLessonsQuiet,
  LESSON_TIER,
  LESSON_STANCE,
} from "../rules/lessons.ts";
export type {
  LessonEntry,
  LessonTier,
  LessonStance,
  ComputeLessonsOptions,
  RegenerateLessonsOptions,
  RegenerateLessonsResult,
} from "../rules/index.ts";

// ----- Backlink index -------------------------------------------------------
export { buildBacklinkIndex, backlinkCount } from "./link-graph/backlinks.ts";
export type { BacklinkIndex, BacklinkRef, BacklinkSourceKind } from "./link-graph/index.ts";

// ----- Operational status ---------------------------------------------------
export { computeBrainStatus } from "../delivery/status.ts";
export type {
  BrainStatusSnapshot,
  BrainStatusCounts,
  ComputeBrainStatusOptions,
} from "../delivery/status.ts";

export type {
  BrainDirs,
  AllocateSlugOptions,
  AllocateSlugResult,
  AllocateAndCreateResult,
} from "./paths.ts";

// ----- Configuration --------------------------------------------------------
export { DEFAULT_BRAIN_CONFIG_YAML, renderBrainConfigTemplate } from "./config-template.ts";
export {
  DEFAULT_BRAIN_CONFIG,
  loadBrainConfig,
  loadBrainConfigDetailed,
  validateBrainConfig,
  validateBrainConfigDetailed,
  BRAIN_INTEGRITY_DEFAULTS,
  PACK_VALIDITY_SECONDS_DEFAULT,
  resolveIntegrity,
  loadIntegrityConfigSafe,
} from "./policy/config-exports.ts";
export { BRAIN_CONFIG_SUPPORTED_VERSIONS, BrainConfigError } from "../paths/index.ts";
export { parseBrainYaml } from "./yaml-parse.ts";

export type { BrainConfigLoadWarning } from "../paths/index.ts";
export type { LoadBrainConfigResult, ValidateResult } from "./policy/config-exports.ts";

// ----- Time helpers ---------------------------------------------------------
export { isoSecond, isoDate } from "../paths/index.ts";

// ----- Wikilink helpers -----------------------------------------------------
export { normaliseWikilinkTarget, parseWikilink, parseArtifactRef } from "./wikilink.ts";
export type { ArtifactRange, ArtifactRefParse } from "./wikilink.ts";
