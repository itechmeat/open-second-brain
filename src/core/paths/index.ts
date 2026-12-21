export {
  isOwnerVisible,
  normalizeAgentScope,
  OWNER_UNRESOLVED,
  ownerStampFor,
  ownerToken,
  pageOwner,
} from "./agent-scope.ts";
export {
  delegatedAgentName,
  deriveRuntimeAgentName,
  normalizeAgentArgument,
  PLACEHOLDER_AGENT_VALUES,
} from "./agent-identity.ts";
export {
  compactRunStampAt,
  isoDateAt,
  isoSecondAt,
  relativeAgeAt,
  resolveNotePathIn,
} from "./context.ts";
export type { NoteContext, TimeContext } from "./context.ts";
export { SecretReferenceError, isSecretReferenceValue } from "./secret-reference.ts";
export { WRITE_LANE } from "./freeze-lane.ts";
export type { WriteLane } from "./freeze-lane.ts";
export { HARNESS_ID, HARNESS_IDS, isHarnessId } from "./harness.ts";
export type { HarnessId } from "./harness.ts";
export {
  INSTALL_TARGET_ID,
  INSTALL_TARGET_IDS,
  PLUGIN_HOST_ID,
  PLUGIN_HOST_IDS,
  SETUP_HOST_ID,
  SETUP_HOST_IDS,
  isInstallTargetId,
} from "./host-ids.ts";
export type { InstallTargetId, PluginHostId, SetupHostId } from "./host-ids.ts";
export { FRONTMATTER_KEY_RE, KEY_VALUE_RE, matchFrontmatterBlock } from "./frontmatter-block.ts";
export { resolveNotePath } from "./note-path.ts";
export type { ResolveNotePathOptions } from "./note-path.ts";
export {
  hasPrivacyDenyMarker,
  hasPrivacyMarkerKey,
  markerDenyTokens,
  PRIVACY_DENY_MARKER_VALUES,
  PRIVACY_MARKER_KEYS,
  remoteDenyVisibilityTokens,
} from "./privacy-markers.ts";
export { SCOPED_RULE_AXES, SCOPED_RULE_AXIS, isScopedRuleAxis } from "./scoped-rule-axis.ts";
export type { ScopedRuleAxis } from "./scoped-rule-axis.ts";
export {
  isSessionAdapterId,
  SESSION_ADAPTER_ID,
  SESSION_ADAPTER_IDS,
  SESSION_DETECT_HEAD_BYTES,
  SESSION_DETECT_HEAD_LINES,
  SESSION_FILE_EXTENSION,
} from "./session-adapter.ts";
export type { SessionAdapterId, SessionToolCall, SessionTurn } from "./session-adapter.ts";
export {
  SKILL_BENCHMARKS_DIR,
  SKILL_BENCHMARKS_ROOT_REL,
  SKILL_BENCHMARK_SPEC_FILE,
  SKILL_BENCHMARK_TASKS_FILE,
  SKILL_BENCH_SKILL_NAME_RE,
  SKILL_REWRITE_ROUNDS_DIR,
  skillBenchmarkRelPath,
} from "./skill-benchmark-path.ts";
export { MS_PER_DAY, fileAgeMs, msToWholeDays } from "./time.ts";
export {
  APP_DIR_NAME,
  cacheBaseDir,
  configBaseDir,
  dataBaseDir,
  decisionModelStateDir,
  describeBaseDir,
  isWindows,
  noVaultRootFrom,
  requirePlatformDirsEnv,
  stateBaseDir,
  stateRootDir,
  userBinDir,
  windowsLocalAppData,
  windowsRoamingAppData,
} from "./platform-dirs.ts";
export type { BaseKind, PlatformDirsEnv } from "./platform-dirs.ts";
export {
  ConfigReadError,
  discoverConfigAt,
  expandTilde,
  parseSimpleYaml,
  resolveDefaultConfigPath,
  UnsupportedPlatformError,
} from "./config-file.ts";
export type { ConfigFileDiscovery, ConfigPathEnv } from "./config-file.ts";
export {
  ANSWER_QUOTE_CHECK_DEFAULT,
  ANSWER_QUOTE_CHECK_MODES,
  ANSWER_QUOTE_CHECK_PHASES,
  agentNameFrom,
  DEVICE_ID_ENV,
  VIEW_TARGET_ENV,
  DEVICE_ID_RE,
  deviceIdFrom,
  isAnswerQuoteCheckMode,
  isAnswerQuoteCheckPhase,
  isConfiguredAgentName,
  isUsableLocalDeviceId,
  isValidDeviceId,
  isWindowsReservedDeviceId,
  LESSONS_PROMOTION_SCOPES_ENV_KEY,
  isSkillRewriteMode,
  resolveSkillRewriteMode,
  SKILL_REWRITE_MODE,
  SKILL_REWRITE_MODE_CONFIG_KEY,
  SKILL_REWRITE_MODE_ENV_KEY,
  SKILL_REWRITE_MODES,
  SHARED_NAMESPACE_KEY,
  sharedNamespaceFrom,
  SkillRewriteError,
  skillRewriteModeFrom,
  UNCONFIGURED_AGENT_NAME,
} from "./config-values.ts";
export type {
  AnswerQuoteCheckMode,
  AnswerQuoteCheckPhase,
  SkillRewriteMode,
} from "./config-values.ts";
export {
  isTransportReach,
  MAINTENANCE_LANE_REACH,
  resolvedTransportReach,
  TRANSPORT_REACH,
  TRANSPORT_REACHES,
} from "./transport-reach.ts";
export type { TransportReach } from "./transport-reach.ts";
export {
  VAULT_POINTER_FILE,
  VAULT_POINTER_MAX_BYTES,
  findVaultPointer,
  readVaultPointer,
} from "./vault-pointer.ts";
export type { PointerProbe, VaultPointer } from "./vault-pointer.ts";
export { DEVICE_HOOK_AUDIT_DIR } from "./device-state.ts";
export {
  configuredViewTarget,
  configuredViewTargetDirWith,
  resolveViewTargetFrom,
  VIEW_DEFAULT_DIR,
  VIEW_TARGET_CONFIG_KEY,
  VIEW_TARGET_OFF_VALUES,
  ViewTargetError,
} from "./view-target.ts";
export type {
  ViewTarget,
  ViewTargetHost,
  ViewTargetOrigin,
  ViewTargetSource,
} from "./view-target.ts";
export {
  BoardHostMissingError,
  requireBoardHost,
  requireSessionHost,
  requireViewTargetHost,
  SessionHostMissingError,
  ViewTargetHostMissingError,
} from "./board-host.ts";
export type {
  BoardHost,
  SessionAdapterView,
  SessionHost,
  SessionLedgerView,
  SessionTurnView,
} from "./board-host.ts";

export {
  isRemotelyReadable,
  isVisible,
  normToken,
  normalizeVisibilityScope,
  pageVisibility,
  REMOTE_DENY_VISIBILITY_TOKEN,
  strictestVisibility,
  strictestVisibilityOf,
} from "./visibility.ts";

export {
  HOST_MEMORY_WRITE_KIND,
  mergePreservingEvidence,
  planAction,
  renderPreferenceFromMemory,
  slugifyMemoryName,
} from "./host-memory-facts.ts";
export type {
  HostMemoryPromotionEntry,
  HostMemoryPromotionsManifest,
  LoadedPromotionsManifest,
  PlanAction,
  PlanActionInput,
  PlannedFile,
  RenderMemoryInput,
} from "./host-memory-facts.ts";
export {
  pluginConfigData,
  resolveAgentNameWith,
  resolveSharedNamespaceWith,
} from "./host-config.ts";
export {
  LEDGER_SHARD_ID_PATTERN,
  LEDGER_SHARD_ID_RE,
  shardedFileName,
} from "./sharded-file-name.ts";
export { destinationRefusal, destinationRefused } from "./destination-refusal.ts";
export type { DestinationRefusalOptions } from "./destination-refusal.ts";
export { BRAIN_HEALTH_DEFAULTS } from "./health-defaults.ts";
export {
  DEFAULT_SCHEMA_VOCAB,
  SCHEMA_VOCAB_CATEGORIES,
  SchemaVocabularyError,
  isKnownSchemaToken,
  resolveSchemaVocabulary,
  validateSchemaDeclarations,
  validateSchemaToken,
} from "./schema-vocab.ts";
export type {
  BrainSchemaDeclarations,
  BrainSchemaVocabulary,
  SchemaVocabularyCategory,
} from "./schema-vocab.ts";
export {
  DEFAULT_NEGATION_MARKERS,
  deriveNoteStance,
  detectNoteContradictions,
  extractSpan,
  stanceJudgeable,
} from "./stance.ts";
export type {
  DetectNoteContradictionsOptions,
  NoteContradictionFinding,
  NoteForContradiction,
} from "./stance.ts";
export { BRAIN_LOG_EVENT_KIND } from "./log-event-kinds.ts";
export { BRAIN_SIGNAL_SIGN } from "./signal-sign.ts";
export type { BrainSignalSign } from "./signal-sign.ts";
export type { ResolvedBrainHealthConfig } from "./health-defaults.ts";
