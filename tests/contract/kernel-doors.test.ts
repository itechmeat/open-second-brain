/**
 * The public surface of the four kernel doors: the exact value and type
 * names each `index.ts` exports, the whole-statement form of its type
 * exports, and the signatures of the paths door's context API, checked
 * by compiling synthetic consumers in a temporary directory.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript-api";

import {
  compactRunStampAt,
  isoDateAt,
  isoSecondAt,
  relativeAgeAt,
  resolveNotePathIn,
} from "../../src/core/paths/index.ts";
import type {
  NoteContext,
  ResolveNotePathOptions,
  TimeContext,
} from "../../src/core/paths/index.ts";
import { sourceProgram } from "../helpers/source-program.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

// Compiling the synthetic consumers loads the runtime type libraries once.
setDefaultTimeout(60_000);

const mkTemp = tempDirs();

const REPO = resolve(import.meta.dir, "..", "..");
const doorPath = (module: string): string => join(REPO, "src", ...module.split("/"), "index.ts");

interface Inventory {
  readonly values: ReadonlyArray<string>;
  readonly types: ReadonlyArray<string>;
}

/**
 * The public inventory of the spec delta, one entry per door, with the
 * sweep reads and uncertainty stream `core/integrity` gained in the change
 * `decouple-storage-and-diagnostics` (design Decision 3), and the facts
 * `core/fs` and `core/text` gained in the change `cut-remaining-cycles`
 * (design Decision 2): the unexaminable-vault looks and the Brain root
 * name, the slug family, the scoped rule key, the fenced-line mask and the
 * frontmatter types. The rest of group 1 of that change added the regular
 * file reads and repository root to `core/fs`, the ISO time parsing and
 * the scope length to `core/text`, the safeguard shape to `core/integrity`,
 * and the configuration split with the visibility, agent-scope, harness,
 * session-adapter, skill-benchmark, freeze-lane, scoped-rule-axis and
 * vault-pointer facts to `core/paths`. The second part of group 6 adds the
 * view target environment name and the device-local hook audit folder to
 * `core/paths`. The third part adds the path containment facts to `core/fs`
 * and the explicit view target and host input contracts to `core/paths`.
 * The change `decision-model-and-claims-doors` lowers the pure facts claims
 * and the decision model took from inner policy files: the untrusted-source
 * fence and intake facts, the schema token grammar, the setting key, the
 * collision command, the similarity primitives and the untrusted-text
 * neutralizer to `core/text`; the secret reference grammar, the stance
 * primitives, the schema vocabulary, the health defaults, the log event
 * kinds and the signal sign to `core/paths`. The change
 * `rule-writer-inputs` lowers the pure claims facts the rule writers read
 * into existing kernel files: the topic key with its quote folds, the
 * contamination marker and the provenance level to `core/text`, and the
 * provenance trust ordering to `core/text`, and the validity window, the
 * memory lifecycle state with the tombstone status, the chain walk, the
 * serve-with-correction verdict and the owner check of a preference to
 * `core/paths`. The change `notes-module` lowers the pure facts of notes other
 * modules read: the page tier and lifecycle readers, the managed block read,
 * the agent instruction file tables, and the vocabulary and the refusals of a
 * note write to `core/paths`, and the hardcoded home path scan to `core/text`.
 * The change `portability-module` lowers the read of a vault pointer against
 * the profile registry, the local search origin and the default trial window
 * to `core/paths`, and the prompt injection detector of the context guard to
 * `core/text`. The change `upkeep-and-diagnostics-doors` lowers the names of
 * maintenance and diagnostics that help texts, tool schemas and error tables
 * read while they load to `core/paths`. The change
 * `search-answers-and-unread-paths` lowers the names of the fields in which a
 * page records its checkout to `core/paths`: the handoff writes them and the
 * property listing keeps them on this machine.
 */
const INVENTORY: Readonly<Record<string, Inventory>> = {
  "core/fs": {
    values: [
      "identityOfStats",
      "pathIdentity",
      "sameDevIno",
      "sameIdentity",
      "RACY_WINDOW_MS",
      "stampKey",
      "stampOfStats",
      "stampVouches",
      "statSettled",
      "timesSettled",
      "IGNORE_WARNING_NO_LINE",
      "bareRepositoryRoot",
      "buildRepositoryBaseScope",
      "extendWithDirectoryIgnore",
      "formatIgnoreWarning",
      "fdIdentity",
      "giveMovedFile",
      "giveNewFile",
      "compareFiles",
      "isNestedRepositoryBoundary",
      "IgnoreScope",
      "parseIgnorePatterns",
      "VaultUnexaminableError",
      "isUnexaminableLook",
      "lookAtDirectory",
      "makeFolderForOwner",
      "makeFoldersForOwner",
      "openForOwner",
      "pathPresent",
      "unexaminablePath",
      "BRAIN_ROOT_REL",
      "STORE_VAULT_DIR",
      "KEY_FOLDERS",
      "CORE_FOLDERS",
      "foldSegment",
      "inCoreFolder",
      "isPathInside",
      "isPathInsideResolved",
      "inVault",
      "landingPath",
      "realOrResolved",
      "realPathKeyLookup",
      "realPathOf",
      "linkTargetOf",
      "realPathResolver",
      "relativeInside",
      "resolveLinks",
      "READ_NO_FOLLOW_FLAGS",
      "derivedDirIsSymlinked",
      "ensureFolderForOwner",
      "placeOfOpen",
      "hashRegularFile",
      "hashRegularPrefix",
      "isOwnDirectory",
      "isOwnRegularFile",
      "isRegularFile",
      "readOwnRegularBytes",
      "readOwnRegularFile",
      "readRegularFileNoFollow",
      "readRegularHead",
      "readRegularHeadBytes",
      "readRegularText",
      "isNoProjectFolder",
      "repositoryRoot",
      "repositoryRootName",
      "repositoryRootNameBefore",
      "systemTempRoots",
    ],
    types: [
      "FileIdentity",
      "FileStamp",
      "DiscoveredScope",
      "IgnoreLayer",
      "IgnoreWarning",
      "DirectoryLook",
      "BoundedHash",
      "NoFollowReadResult",
      "RegularHeadRead",
      "NoProjectPlaces",
      "RepositoryRoot",
    ],
  },
  "core/text": {
    values: [
      "cmdWord",
      "shellQuote",
      "shellWord",
      "vaultCommand",
      "windowsShellWords",
      "describe",
      "fencedLineMask",
      "nonProseSpans",
      "endsInsideOpenFence",
      "closedFencedSpans",
      "editDistance",
      "HEADING_LINE_RE",
      "headingBreadcrumb",
      "headingMark",
      "headingsAt",
      "headingSections",
      "noteSections",
      "sectionsNamed",
      "nearestName",
      "normalizeCitationName",
      "normalizeForDedup",
      "ISO_DATE_ONLY_RE",
      "isValidIsoInstant",
      "parseIsoUtc",
      "parseCitations",
      "KNOWLEDGE_PACK_FIELD",
      "parseKnowledgePackStamp",
      "SCOPE_MAX_LEN",
      "SCOPED_RULE_KEY_MAX_CHARS",
      "scopedRuleKey",
      "SLUG_FALLBACK_HASH_LEN",
      "SLUG_FALLBACK_PREFIX",
      "SLUG_MAX_LEN",
      "hasTitleWords",
      "slugify",
      "titleKeySlug",
      "titleSlug",
      "CODEC_ESC",
      "CODEC_ESC_LITERAL",
      "CODEC_VERSION",
      "compress",
      "expand",
      "plainText",
      "WIKI_LINK_FORMATS",
      "HYGIENE_ALLOW_MARKER",
      "scanHardcodedPaths",
      "isWikiLinkFormat",
      "CLAUDE_CODE_SESSION_ENV",
      "SESSION_ENV",
      "SESSION_FIELD",
      "recordSessionOf",
      "sessionKey",
      "sessionStamp",
      "writerSessionKey",
      "SESSION_SCOPE_MAX_LENGTH",
      "SessionScopeError",
      "resolveSessionScope",
      "TAG_RE",
      "extractTagValues",
      "isObsidianTagValue",
      "stripCode",
      "TAG_VALUE_RULE_TEXT",
      "TagSyntaxError",
      "requireObsidianTagValue",
      "chunkTokenStarts",
      "countChunkTokens",
      "compareVersions",
      "parseVersion",
      "DECISION_SIMILARITY_THRESHOLD",
      "ENTITY_QUOTE_VARIANT_COLLISION_COMMAND",
      "INTAKE_TRUST",
      "SOURCE_CONTENT_HASH_FRONTMATTER_KEY",
      "UNTRUSTED_SOURCE_FRONTMATTER_KEY",
      "UNTRUSTED_SOURCE_TAG",
      "brainSettingKey",
      "escapeAttribute",
      "fenceUntrustedContent",
      "CONTEXT_GUARD_PLACEHOLDER",
      "maskPromptInjection",
      "isCodexGoalContext",
      "personWords",
      "findSimilarPairs",
      "jaccard",
      "neutralizeSingleLine",
      "neutralizeUntrustedText",
      "normalizeSchemaToken",
      "sourceContentHashFrontmatter",
      "splitCompoundSchemaKey",
      "stripInjectionControls",
      "tokenise",
      "untrustedSourceFrontmatter",
      "WRITE_REFUSAL_NEXT_COMMAND",
      "automatedRun",
      "MCP_SHARED_SERVER",
      "MCP_SHARED_SERVER_ENV",
      "mcpSharedServerWanted",
      "onOffWord",
      "sharedForwarderPath",
      "sharedWatchWanted",
      "toolProfilePrice",
      "readLabels",
      "QUOTE_VARIANT_FOLD_TARGET",
      "QUOTE_VARIANT_FOLD_TARGET_DOUBLE",
      "foldQuoteVariants",
      "foldQuoteVariantsByClass",
      "normalizeEntityShape",
      "topicKey",
      "ENTITY_CONTAMINATION_FRONTMATTER_KEY",
      "hasEntityContaminationMarker",
      "PROVENANCE_LEVELS",
      "asProvenanceLevel",
      "provenanceTrustRank",
      "provenanceLevelOf",
      "sortByProvenanceTrust",
    ],
    types: [
      "ContextGuardSource",
      "ContextSafetyReason",
      "ContextSafetyReasonCode",
      "CitationMarker",
      "CitationParseResult",
      "FrontmatterMap",
      "FrontmatterValue",
      "KnowledgePackStamp",
      "MalformedCitation",
      "SemVer",
      "IntakeTrust",
      "FindSimilarPairsOptions",
      "SimilarPair",
      "SimilarityEntry",
      "ProvenanceLevel",
      "WikiLinkFormat",
      "HardcodedPathDetector",
      "HardcodedPathFinding",
      "HeadingMark",
      "HeadingSection",
    ],
  },
  "core/integrity": {
    values: [
      "computeContentHash",
      "verifyContentHash",
      "DEGRADATION_CODE",
      "DegradationNoticeError",
      "degradationNotice",
      "emitDegradationNotice",
      "formatDegradationNotice",
      "DIGEST_ALGORITHM",
      "canonicalJson",
      "digestVerifies",
      "sealWithDigest",
      "sha256Hex",
      "sha256HexOfFile",
      "GATE_MODE",
      "GATE_MODES",
      "STAMP_VERDICT",
      "checkStamp",
      "compareStamps",
      "formatStampMismatch",
      "isGateMode",
      "CLAUSE_SEP",
      "SWEEP_ORIGIN",
      "UNCERTAIN_MAX_PER_CODE",
      "forwardSweepNotices",
      "pushUncertain",
      "readSweptDir",
      "readSweptFile",
      "reportSweptFailure",
      "reportSweptSkip",
      "sweptFailurePath",
      "sweptFailureReason",
      "uncertainStream",
    ],
    types: [
      "ContentHashInput",
      "ContentHashVerification",
      "DegradationCode",
      "DegradationNotice",
      "DegradationNoticeInput",
      "GateMode",
      "StampCheck",
      "StampMismatch",
      "StampTokens",
      "StampVerdict",
      "Safeguard",
      "SweepOrigin",
      "SweptPath",
      "UncertainAdmission",
      "UncertainEntry",
    ],
  },
  "core/paths": {
    values: [
      "isOwnerVisible",
      "normalizeAgentScope",
      "OWNER_UNRESOLVED",
      "ownerStampFor",
      "ownerToken",
      "pageOwner",
      "delegatedAgentName",
      "deriveRuntimeAgentName",
      "normalizeAgentArgument",
      "PLACEHOLDER_AGENT_VALUES",
      "compactRunStampAt",
      "isoDateAt",
      "isoSecondAt",
      "judgedFrontmatter",
      "machineCommand",
      "brainLinesOf",
      "DECLARED_PATTERNS_SETTING",
      "relativeAgeAt",
      "compactRunStamp",
      "isoDate",
      "isoSecond",
      "relativeAge",
      "resolveNotePathIn",
      "WRITE_LANE",
      "HARNESS_ID",
      "HARNESS_IDS",
      "isHarnessId",
      "INSTALL_TARGET_ID",
      "INSTALL_TARGET_IDS",
      "PLUGIN_HOST_ID",
      "PLUGIN_HOST_IDS",
      "SETUP_HOST_ID",
      "SETUP_HOST_IDS",
      "isInstallTargetId",
      "FRONTMATTER_KEY_RE",
      "KEY_VALUE_RE",
      "matchFrontmatterBlock",
      "noteTextStart",
      "normalisePathSegments",
      "pathCovers",
      "resolveNotePath",
      "hasPrivacyDenyMarker",
      "declaresVisibilityUnclearly",
      "endpointLeavesMachine",
      "isLoopbackAddress",
      "hasPrivacyMarkerKey",
      "markerDenyTokens",
      "MISSPELLED_VISIBILITY_KEY_CODE",
      "misspelledVisibilityKey",
      "plainVisibilityTokens",
      "PRIVACY_DENY_MARKER_VALUES",
      "PRIVACY_MARKER_KEYS",
      "remoteDenyVisibilityTokens",
      "SCOPED_RULE_AXES",
      "SCOPED_RULE_AXIS",
      "isScopedRuleAxis",
      "isSessionAdapterId",
      "SESSION_ADAPTER_ID",
      "SESSION_ADAPTER_IDS",
      "SESSION_DETECT_HEAD_BYTES",
      "SESSION_DETECT_HEAD_LINES",
      "SESSION_FILE_EXTENSION",
      "CLAUDE_SESSION_ROOTS_KEY",
      "claudeSessionRootsSetting",
      "claudeSessionRootsSettingOf",
      "readSessionDetectHead",
      "tryReadSessionDetectHead",
      "SKILL_BENCHMARKS_DIR",
      "SKILL_BENCHMARKS_ROOT_REL",
      "SKILL_BENCHMARK_SPEC_FILE",
      "SKILL_BENCHMARK_TASKS_FILE",
      "SKILL_BENCH_SKILL_NAME_RE",
      "SKILL_REWRITE_ROUNDS_DIR",
      "SECRET_STORE_KEYFILE_MISSING_CODE",
      "SECRET_STORE_LOCKED_CODE",
      "SECRET_STORE_PASSPHRASE_ENV",
      "SecretReferenceError",
      "SecretStoreKeyfileMissingError",
      "SecretStoreLockedError",
      "invalidSecretReferenceBody",
      "isSecretReferenceValue",
      "parseSecretReference",
      "storeSecretName",
      "skillBenchmarkRelPath",
      "MS_PER_DAY",
      "DEFAULT_TREND_WINDOWS",
      "FRESHNESS_TRENDS",
      "classifyFreshnessTrend",
      "parseFreshnessTrend",
      "fileAgeMs",
      "msToWholeDays",
      "APP_DIR_NAME",
      "bunStartFlags",
      "cacheBaseDir",
      "configBaseDir",
      "dataBaseDir",
      "decisionModelStateDir",
      "describeBaseDir",
      "isWindows",
      "noVaultRootFrom",
      "MissingOperationError",
      "requireMembers",
      "requireOperationFacts",
      "requireOwnerProtection",
      "requireDeviceIdReader",
      "requirePlatformDirsEnv",
      "requirePolicyOperations",
      "stateBaseDir",
      "stateRootDir",
      "userBinDir",
      "windowsLocalAppData",
      "windowsRoamingAppData",
      "ConfigReadError",
      "discoverConfigAt",
      "expandTilde",
      "parseSimpleYaml",
      "configPathFromEnv",
      "operationConfigPath",
      "resolveDefaultConfigPath",
      "withConfigFile",
      // The scope of a request that may only read, beside the reach of its transport.
      "readerRequestRuns",
      "runAsReader",
      "runAsRecorder",
      // Why a request that names a section of a note has none, for a read and an edit.
      "sectionRefusal",
      "commandForGivenConfig",
      "commandLineConfig",
      "takesConfigFlag",
      "withCommandLineConfig",
      "UnsupportedPlatformError",
      "ANSWER_QUOTE_CHECK_DEFAULT",
      "ANSWER_QUOTE_CHECK_MODES",
      "ANSWER_QUOTE_CHECK_PHASES",
      "agentNameFrom",
      "DEVICE_ID_ENV",
      "VIEW_TARGET_ENV",
      "DEVICE_ID_RE",
      "deviceIdFrom",
      "isAnswerQuoteCheckMode",
      "isAnswerQuoteCheckPhase",
      "isConfiguredAgentName",
      "isUsableLocalDeviceId",
      "isValidDeviceId",
      "isWindowsReservedDeviceId",
      "LESSONS_PROMOTION_SCOPES_ENV_KEY",
      "isSkillRewriteMode",
      "resolveSkillRewriteMode",
      "SKILL_REWRITE_MODE",
      "SKILL_REWRITE_MODE_CONFIG_KEY",
      "SKILL_REWRITE_MODE_ENV_KEY",
      "SKILL_REWRITE_MODES",
      "SHARED_NAMESPACE_KEY",
      "sharedNamespaceFrom",
      "SkillRewriteError",
      "skillRewriteModeFrom",
      "UNCONFIGURED_AGENT_NAME",
      "isTransportReach",
      "MAINTENANCE_LANE_REACH",
      "resolvedTransportReach",
      "TRANSPORT_REACH",
      "TRANSPORT_REACHES",
      "BroadRootError",
      "VAULT_POINTER_FILE",
      "VAULT_POINTER_MAX_BYTES",
      "broadRootOf",
      "broadRootReason",
      "refuseBroadRoot",
      "findVaultPointer",
      "linkConfigPaths",
      "linkedPointersAbove",
      "readVaultPointer",
      "resolvePointerVault",
      "projectsRegistryPath",
      "readProjectsRegistry",
      "LOCAL_ORIGIN",
      "UNCONFIRMED_WINDOW_DAYS_DEFAULT",
      "resolveActiveProfileVault",
      "profilesPath",
      "readProfilesRegistry",
      "DEVICE_HOOK_AUDIT_DIR",
      "DREAM_OWNER_STATE_DIR",
      "DREAM_PASS_LOCK",
      "DREAM_RUN_ENV",
      "DREAM_TOKEN_ENV",
      "DREAM_SESSION_WORD",
      "insideDreamSession",
      "dreamSessionLine",
      "dreamSessionRunOf",
      "beginsWithDreamSessionLine",
      "DREAM_EXECUTOR_SERVER_NAME",
      "DREAM_EXECUTOR_TOOLS",
      "DREAM_WORK_ANSWER",
      "DREAM_WORK_FINISH",
      "DREAM_WORK_TAKE",
      "DREAM_STEP",
      "DREAM_STEP_RUNNABLE",
      "DREAM_GATE",
      "DREAM_GATE_NAMES",
      "DREAM_NOT_OWNER_CODE",
      "DREAM_REPLAY_BEHIND_CODE",
      "DEFAULT_FACT_ROLLUP_THRESHOLD",
      "DEFAULT_ROLLUP_IDENTITY_THRESHOLD",
      "JACCARD_MERGE_SUGGEST_THRESHOLD",
      "configuredViewTarget",
      "configuredViewTargetDirWith",
      "resolveViewTargetFrom",
      "LEGACY_VIEW_DEFAULT_DIR",
      "VIEW_DEFAULT_DIR",
      "VIEW_TARGET_CONFIG_KEY",
      "VIEW_TARGET_OFF_VALUES",
      "ViewTargetError",
      "isRetiringPageShape",
      "isTopicArchivePage",
      "isTopicMainPage",
      "pageFileInside",
      "RESERVED_DEVICE_NAME_RE",
      "retiringPageFile",
      "topicPageNames",
      "VIEW_ABOUT_ME_PAGE",
      "VIEW_BOARD_BASE",
      "VIEW_BOARD_CARDS_DIR",
      "VIEW_BOARD_PAGE",
      "VIEW_BOARD_PREFIX",
      "VIEW_BOARD_PROJECTS_DIR",
      "VIEW_DECISIONS_DIR",
      "VIEW_DECISIONS_PAGE",
      "VIEW_HISTORY_DIR",
      "VIEW_PAGE_EXT",
      "VIEW_PROJECTS_DIR",
      "VIEW_PULSE_PAGE",
      "VIEW_REPORTS_DIR",
      "VIEW_RULES_PAGE",
      "VIEW_SOURCES_DIR",
      "VIEW_STATE_DIR",
      "VIEW_TEMP_PREFIX",
      "VIEW_TOPIC_ARCHIVE_PAGE",
      "VIEW_TOPIC_ARCHIVE_SUFFIX",
      "VIEW_TOPIC_ARCHIVE_SUFFIX_SPACED",
      "VIEW_TOPIC_PAGE",
      "VIEW_TOPICS_DIR",
      "BoardHostMissingError",
      "requireBoardHost",
      "requireSessionHost",
      "requireViewTargetHost",
      "SessionHostMissingError",
      "ViewTargetHostMissingError",
      "isRemotelyReadable",
      "isVisible",
      "normToken",
      "normalizeVisibilityScope",
      "pageVisibility",
      "CHECKOUT_FIELDS",
      "REMOTE_DENY_VISIBILITY_TOKEN",
      "strictestVisibility",
      "strictestVisibilityOf",
      "HOST_MEMORY_WRITE_KIND",
      "DEFAULT_BEGIN_MARKER",
      "DEFAULT_END_MARKER",
      "RULES_BLOCK_ID",
      "RULES_BLOCK_MARKERS",
      "mergePreservingEvidence",
      "planAction",
      "renderPreferenceFromMemory",
      "slugifyMemoryName",
      "pluginConfigData",
      "resolveAgentNameWith",
      "resolveSharedNamespaceWith",
      "LEDGER_SHARD_ID_PATTERN",
      "LEDGER_SHARD_ID_RE",
      "shardedFileName",
      "destinationRefusal",
      "destinationRefused",
      "BRAIN_HEALTH_DEFAULTS",
      "BRAIN_CONFIG_SCHEMA_VERSION",
      "BRAIN_INSTALL_DEFAULTS",
      "INSTALL_HOOK_TIMEOUT_SECONDS_DEFAULT",
      "INSTALL_HOOK_TIMEOUT_SECONDS_MAX",
      "INSTALL_HOOK_TIMEOUT_SECONDS_MIN",
      "INSTALL_TOOL_PROFILE_DEFAULT",
      "INSTALL_TOOL_PROFILE_NAMES",
      "assertNoYamlUnsafeChars",
      "formatPrimaryAgentYamlValue",
      "gitFolderCall",
      "repositoryFiltersOff",
      "BRAIN_LOG_EVENT_KIND",
      "DEFAULT_NEGATION_MARKERS",
      "DEFAULT_SCHEMA_VOCAB",
      "SCHEMA_VOCAB_CATEGORIES",
      "SchemaVocabularyError",
      "deriveNoteStance",
      "detectNoteContradictions",
      "extractSpan",
      "isKnownSchemaToken",
      "resolveSchemaVocabulary",
      "stanceJudgeable",
      "validateSchemaDeclarations",
      "validateSchemaToken",
      "visibilityIsUnclear",
      "BRAIN_SIGNAL_SIGN",
      "STANDING_RULES_MAX_CHARS_DEFAULT",
      "STANDING_RULES_MAX_CHARS_MIN",
      "STANDING_RULES_MAX_CHARS_MAX",
      "SCOPED_RULES_MAX_CHARS_DEFAULT",
      "SCOPED_RULES_MAX_CHARS_MIN",
      "SCOPED_RULES_MAX_CHARS_MAX",
      "RECOVERABILITY_STATE",
      "RECOVERABILITY_STATES",
      "isRecoverabilityState",
      "RECOVERY_COVERAGE",
      "RECOVERY_COVERAGES",
      "isRecoveryCoverage",
      "RECOVERABILITY_BLOCKER",
      "RECOVERABILITY_BLOCKERS",
      "isRecoverabilityBlocker",
      "classifyRecoverability",
      "DEFAULT_DESTRUCTIVE_BLAST_RADIUS",
      "BRAIN_GUARDRAIL_DEFAULTS",
      "MOST_APPLIED_WINDOW_DAYS_DEFAULT",
      "MOST_APPLIED_LIMIT_DEFAULT",
      "BRAIN_SESSIONS_DEFAULTS",
      "resolveSessions",
      "LESSONS_PROMOTION_SCOPES_CONFIG_KEY",
      "LESSONS_PROMOTION_SCOPES_ORIGIN",
      "LESSONS_HALF_LIFE_DAYS_DEFAULT",
      "LESSONS_HALF_LIFE_DAYS_MIN",
      "LESSONS_HALF_LIFE_DAYS_MAX",
      "LESSONS_CORROBORATION_MIN_DEFAULT",
      "LESSONS_CORROBORATION_MIN_MIN",
      "LESSONS_CORROBORATION_MIN_MAX",
      "LESSONS_LIMIT_DEFAULT",
      "LESSONS_LIMIT_MIN",
      "LESSONS_LIMIT_MAX",
      "WRITE_APPROVAL_ENABLED_CONFIG_KEY",
      "WRITE_APPROVAL_ENABLED_ENV_KEY",
      "WRITE_APPROVAL_NOTES_CONFIG_KEY",
      "WRITE_APPROVAL_NOTES_ENV_KEY",
      "WRITE_APPROVAL_INGEST_CONFIG_KEY",
      "WRITE_APPROVAL_INGEST_ENV_KEY",
      "REVIEW_LANE",
      "REVIEW_LANES",
      "isReviewLane",
      "VAULT_MAP_SETTING",
      "VAULT_MAP_REL",
      "parseVaultMapText",
      "invalidVaultMapValue",
      "BrainConfigError",
      "OWNER_SCOPE_WRITES_KEY",
      "WRITE_REFUSAL_CODE_LIST",
      "WRITE_REFUSAL_CODES",
      "WriteRefusedError",
      "AGENT_INSTRUCTION_FILES",
      "ARTIFACT_MAX_BYTES",
      "CANONICAL_WRITEBACK_BLOCK_BODY",
      "CLAUDE_CODE_AGENTS_MIN_VERSION",
      "CLAUDE_CODE_IMPORT_MAX_HOPS",
      "CLAUDE_CODE_INSTRUCTION_FILES",
      "CLAUDE_CODE_INSTRUCTION_PLUGINS",
      "CLAUDE_CODE_MEMORY_FILES",
      "CLAUDE_CODE_MEMORY_MAX_BYTES",
      "claudeCodeImportPaths",
      "CREATE_NOTE_IF_EXISTS",
      "CreateNoteError",
      "HOST_INSTRUCTION_PRECEDENCE",
      "INDEX_EVIDENCE",
      "INDEX_EVIDENCE_STATES",
      "INDEX_REFRESH",
      "INDEX_REFRESHES",
      "MAX_BATCH_OPERATIONS",
      "NOTE_CONFIG_INVALID_CODE",
      "NOTE_LIFECYCLE_ACTION",
      "NOTE_LIFECYCLE_ACTIONS",
      "NOTE_REVERT_ERROR",
      "NOTE_WRITE_OP",
      "NOTE_WRITE_OPS",
      "NoteEditError",
      "NoteLifecycleError",
      "NoteRevertError",
      "NoteTemplateError",
      "NoteTitleResolutionError",
      "O2B_KEY_FULL",
      "O2B_KEY_WRITER",
      "PAGE_STALE_DAYS_DEFAULT",
      "PAGE_TIER_DEFAULT",
      "PENDING_STAGED_DIAGNOSTIC_CODE",
      "PENDING_STAGE_CONFLICT_CODE",
      "PRIVATE_PARTS_HELD_CODE",
      "PendingStageConflictError",
      "PrivatePartsHeldError",
      "ReadNoteError",
      "ScaffoldStubError",
      "WRITE_BATCH_RECEIPT_STATUS",
      "WRITE_PATH_ADVISORY_KEY",
      "WriteBatchError",
      "ageDaysFromIso",
      "extractManagedBlock",
      "findBlockMarkers",
      "hasManagedBlock",
      "isIndexEvidenceState",
      "isIndexRefresh",
      "isNoteLifecycleAction",
      "isNoteWriteOp",
      "isPageLifecycle",
      "isPageTier",
      "isStale",
      "readLifecycle",
      "readTier",
      "resolveBlockMarkers",
      "splitBlockLines",
      "tierWeight",
      "isWriteRefusalCode",
      "BrainSettingsUnreadableError",
      "canonicalPermissionTarget",
      "resolvePermission",
      "VALID_FROM_KEY",
      "VALID_UNTIL_KEY",
      "boundaryToMs",
      "isValidAt",
      "BRAIN_TOMBSTONE_STATUS",
      "retiredPageKeys",
      "LIFECYCLE_STATUS_KEY",
      "LIFECYCLE_STATUS_KEY_NORMALIZED",
      "MAX_CHAIN_DEPTH",
      "MINED_KEY_MAX_LENGTH",
      "VAULT_ADAPTER_REQUIRED_CODE",
      "BOARD_INBOX_EXPIRY_DAYS_DEFAULT",
      "BOARD_SETTINGS",
      "ATTESTATION_CHECK_CODE",
      "BRAIN_CONFIG_SUPPORTED_VERSIONS",
      "CUSTOM_TASK_MAX",
      "DEAD_WEIGHT_MAX_LIMIT",
      "DEFAULT_SCAN_IDS",
      "ENTITY_QUOTE_VARIANT_COLLISION_CODE",
      "GIT_TRACKED_DERIVED_STATE_CODE",
      "HYGIENE_DETECTOR_IDS",
      "LANE_TASKS",
      "LINT_CONSOLIDATE_KIND",
      "MAINTENANCE_BUSY_MINUTES",
      "MAINTENANCE_BUSY_MINUTES_MAX",
      "MAINTENANCE_BUSY_THRESHOLD",
      "MAINTENANCE_BUSY_THRESHOLD_MAX",
      "MAINTENANCE_JOURNAL_CAP",
      "RECEIPT_CONTENT_DRIFT_CODE",
      "STORAGE_CAPACITY_CRITICAL_CODE",
      "STORAGE_CAPACITY_UNMEASURED_CODE",
      "STORAGE_CAPACITY_WARN_CODE",
      "STORAGE_CRITICAL_DAYS_DEFAULT",
      "STORAGE_CRITICAL_PERCENT_DEFAULT",
      "STORAGE_ERROR_CODES",
      "STORAGE_WARN_DAYS_DEFAULT",
      "STORAGE_WARN_PERCENT_DEFAULT",
      "STORE_MISSING_CODE",
      "STORE_SET_ASIDE_CODE",
      "STORE_SHARD_CORRUPT_LINE_CODE",
      "StorageCapacityError",
      "isHygieneDetectorId",
      "SUPERSEDED_BY_KEY",
      "TOMBSTONED_AT_KEY",
      "TOMBSTONE_REASON_KEY",
      "isTombstoned",
      "normalizeChainLink",
      "readLifecycleState",
      "readScalar",
      "resolveChainTip",
      "isPreferenceVisible",
      "preferenceOwner",
      "chainVerdict",
      "couplingVerdict",
      "PAGE_LIFECYCLE",
      "PAGE_TIER",
      "isMergeResolved",
      "mergePointerLookup",
      "readMergedInto",
      "DEFAULT_TIER_MAP",
      "FRONTMATTER_TIERS",
      "resolveFieldTier",
      "tieredFieldsForKind",
    ],
    types: [
      "MachineCommand",
      "MisspelledVisibilityKey",
      "DreamGateName",
      "DreamStep",
      "NoteContext",
      "TimeContext",
      "WriteLane",
      "HarnessId",
      "InstallTargetId",
      "PluginHostId",
      "SetupHostId",
      "ResolveNotePathOptions",
      "ScopedRuleAxis",
      "SessionAdapterId",
      "PlacedTurn",
      "SessionToolCall",
      "SessionToolOutcome",
      "SessionTurn",
      "TranscriptPlace",
      "TranscriptRead",
      "BaseKind",
      "OwnerProtection",
      "OwnerRestriction",
      "OwnerWarning",
      "DeviceIdReader",
      "PlatformDirsEnv",
      "RepositoryFiltersOff",
      "CommandLineConfig",
      "ConfigFileDiscovery",
      "ConfigPathEnv",
      "DestinationRefusalOptions",
      "AnswerQuoteCheckMode",
      "AnswerQuoteCheckPhase",
      "SkillRewriteMode",
      "TransportReach",
      "PointerProbe",
      "BroadRoot",
      "BroadRootPlace",
      "BroadRootReason",
      "RootMachine",
      "RootUse",
      "VaultPointer",
      "ViewTarget",
      "ViewTargetHost",
      "ViewTargetOrigin",
      "ViewTargetSource",
      "BoardHost",
      "BoardHostMember",
      "RepositoryLayoutView",
      "SessionRootsContext",
      "SessionRootView",
      "SessionAdapterView",
      "SessionHost",
      "SessionLedgerView",
      "SessionTurnView",
      "HostMemoryPromotionEntry",
      "HostMemoryPromotionsManifest",
      "RulesBlockId",
      "LoadedPromotionsManifest",
      "PlanAction",
      "PlanActionInput",
      "PlannedFile",
      "RenderMemoryInput",
      "BrainSchemaDeclarations",
      "BrainSchemaVocabulary",
      "SchemaVocabularyCategory",
      "DetectNoteContradictionsOptions",
      "NoteContradictionFinding",
      "NoteForContradiction",
      "BrainSignalSign",
      "ResolvedBrainHealthConfig",
      "HygieneDetectorId",
      "LaneTask",
      "StorageErrorCode",
      "DestructiveBlastRadius",
      "RecoverabilityBlocker",
      "RecoverabilityFacts",
      "RecoverabilityState",
      "RecoverabilityVerdict",
      "ResolvedBrainInstallConfig",
      "SecretReference",
      "RecoveryCoverage",
      "LessonsPromotionScopesOrigin",
      "ReviewLane",
      "BoardSetting",
      "BrainConfigLoadWarning",
      "WriteRefusalCode",
      "WriteRefusalVia",
      "BlockOpts",
      "CreateNoteErrorCode",
      "CreateNoteIfExists",
      "ClaudeCodeImportBase",
      "ClaudeCodeInstructionFiles",
      "HostInstructionName",
      "IndexEvidenceState",
      "IndexRefresh",
      "LineMatches",
      "NoteDocumentViolation",
      "NoteLifecycleAction",
      "NoteLifecycleErrorCode",
      "NoteRevertErrorCode",
      "NoteTemplateErrorCode",
      "NoteTitleResolutionErrorCode",
      "NoteWriteOp",
      "ResolvedOpts",
      "ReadNoteErrorCode",
      "ScaffoldStubErrorCode",
      "WriteBatchErrorCode",
      "WriteBatchReceiptStatus",
      "WriteRefusedFields",
      "PermissionsDocument",
      "PermissionEntry",
      "PermissionAction",
      "PermissionDecision",
      "PermissionSubject",
      "PermissionVerdict",
      "ValidityBounds",
      "ClassifyFreshnessTrendInput",
      "FreshnessTrend",
      "FreshnessTrendReport",
      "TrendEvidenceEvent",
      "TrendWindows",
      "ChainLookup",
      "ChainLookupEntry",
      "LifecycleState",
      "ResolveChainTipResult",
      "PreferenceOwnerField",
      "PointerResolution",
      "ProfilesRegistry",
      "ProjectsRegistry",
      "ChainResolution",
      "CouplingInput",
      "CouplingVerdict",
      "MergePointerLookup",
      "PageLifecycle",
      "PageTier",
      "FrontmatterTier",
      "TierPack",
    ],
  },
};

const sorted = (names: ReadonlyArray<string>): string[] => names.toSorted();

/** The names a door exports, split by whole-statement form; throws on any other statement. */
function doorStatements(path: string): Inventory {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
  const values: string[] = [];
  const types: string[] = [];
  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause) ||
      statement.moduleSpecifier === undefined
    ) {
      throw new Error(`${path}: a door holds only named re-exports`);
    }
    for (const element of statement.exportClause.elements) {
      if (element.isTypeOnly)
        throw new Error(`${path}: inline type modifier on ${element.name.text}`);
      (statement.isTypeOnly ? types : values).push(element.name.text);
    }
  }
  return { values, types };
}

interface CompileCase {
  readonly name: string;
  readonly source: string;
  /** The single diagnostic code the case must produce, or none for a passing neighbour. */
  readonly codes: ReadonlyArray<number>;
}

const MISSING_EXPORT = [2305, 2724];
const ARGUMENT_TYPE = [2345];
const ARGUMENT_COUNT = [2554];
const READ_ONLY = [2540];

const fsDoor = JSON.stringify(doorPath("core/fs"));
const textDoor = JSON.stringify(doorPath("core/text"));
const integrityDoor = JSON.stringify(doorPath("core/integrity"));
const pathsDoor = JSON.stringify(doorPath("core/paths"));

const COMPILE_CASES: ReadonlyArray<CompileCase> = [
  {
    name: "storage-consumer",
    source: `import { stampVouches } from ${fsDoor};
import type { FileStamp } from ${fsDoor};
import { sealWithDigest } from ${integrityDoor};
export const use = (stamp: FileStamp) => [stampVouches, sealWithDigest({ stamp: stamp.size.toString() })];`,
    codes: [],
  },
  {
    name: "context-neighbour",
    source: `import { isoSecondAt, relativeAgeAt, resolveNotePathIn } from ${pathsDoor};
import type { NoteContext, TimeContext } from ${pathsDoor};
const wide = { nowMs: 0, vaultRoot: "/vault", extra: true };
export const out = [isoSecondAt(wide), relativeAgeAt(wide, "2026-01-01"), resolveNotePathIn(wide, "n.md")];
export const read = (note: NoteContext, time: TimeContext) => [note.vaultRoot, time.nowMs];`,
    codes: [],
  },
  {
    name: "private-name-length",
    source: `import { NEAREST_NAME_MAX_TARGET_LENGTH } from ${textDoor};\nexport { NEAREST_NAME_MAX_TARGET_LENGTH };`,
    codes: MISSING_EXPORT,
  },
  {
    name: "default-clock",
    source: `import { isoSecond } from ${pathsDoor};\nexport const s = [isoSecond(), isoSecond(new Date(0))];`,
    codes: [],
  },
  {
    name: "instant-omitted",
    source: `import { isoSecondAt } from ${pathsDoor};\nexport const s = isoSecondAt();`,
    codes: ARGUMENT_COUNT,
  },
  {
    name: "instant-optional",
    source: `import { isoDateAt } from ${pathsDoor};\nexport const s = isoDateAt({});`,
    codes: ARGUMENT_TYPE,
  },
  {
    name: "instant-writable",
    source: `import type { TimeContext } from ${pathsDoor};\nexport const f = (c: TimeContext) => { c.nowMs = 1; };`,
    codes: READ_ONLY,
  },
  {
    name: "root-writable",
    source: `import type { NoteContext } from ${pathsDoor};\nexport const f = (c: NoteContext) => { c.vaultRoot = "/x"; };`,
    codes: READ_ONLY,
  },
  {
    name: "root-omitted",
    source: `import { resolveNotePathIn } from ${pathsDoor};\nexport const p = resolveNotePathIn({}, "n.md");`,
    codes: ARGUMENT_TYPE,
  },
];

/** Compile every case in one program; the diagnostic codes of each case file. */
function compileCases(): Map<string, number[]> {
  const dir = mkTemp("o2b-kernel-doors-compile-");
  const files = COMPILE_CASES.map((c) => {
    const file = join(dir, `${c.name}.ts`);
    writeFileSync(file, `${c.source}\n`);
    return file;
  });
  const program = sourceProgram(files);
  const codes = new Map<string, number[]>();
  for (const [index, file] of files.entries()) {
    const sourceFile = program.getSourceFile(file);
    if (sourceFile === undefined) throw new Error(`not compiled: ${file}`);
    const diagnostics = [
      ...program.getSyntacticDiagnostics(sourceFile),
      ...program.getSemanticDiagnostics(sourceFile),
    ];
    codes.set(
      COMPILE_CASES[index]!.name,
      diagnostics.map((d) => d.code),
    );
  }
  return codes;
}

describe("named kernel doors", () => {
  for (const [module, expected] of Object.entries(INVENTORY)) {
    test(`${module} exports exactly its values and whole-statement types`, async () => {
      const statements = doorStatements(doorPath(module));
      expect(sorted(statements.values)).toEqual(sorted(expected.values));
      expect(sorted(statements.types)).toEqual(sorted(expected.types));
      const loaded = await import(doorPath(module));
      expect(sorted(Object.keys(loaded))).toEqual(sorted(expected.values));
    });
  }

  test("the surface check rejects an extra export, an inline type modifier and a local statement", () => {
    const dir = mkTemp("o2b-kernel-doors-synthetic-");
    const door = (name: string, text: string): string => {
      const path = join(dir, `${name}.ts`);
      writeFileSync(path, text);
      return path;
    };
    const extra = doorStatements(
      door(
        "extra",
        'export { nearestName, NEAREST_NAME_MAX_TARGET_LENGTH } from "./nearest-name.ts";\n',
      ),
    );
    const { values } = INVENTORY["core/text"]!;
    expect(extra.values.filter((name) => !values.includes(name))).toEqual([
      "NEAREST_NAME_MAX_TARGET_LENGTH",
    ]);
    expect(() =>
      doorStatements(door("inline", 'export { type FileStamp } from "./fs-stamp.ts";\n')),
    ).toThrow(/inline type modifier/);
    expect(() => doorStatements(door("local", "export const local = 1;\n"))).toThrow(
      /only named re-exports/,
    );
  });

  test("every type name is a type only, and every value statement carries a value", () => {
    const program = sourceProgram(Object.keys(INVENTORY).map(doorPath));
    const checker = program.getTypeChecker();
    for (const [module, expected] of Object.entries(INVENTORY)) {
      const symbol = checker.getSymbolAtLocation(program.getSourceFile(doorPath(module))!)!;
      const meanings = new Map<string, ts.SymbolFlags>();
      for (const exported of checker.getExportsOfModule(symbol)) {
        const target =
          exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
        meanings.set(exported.name, target.flags);
      }
      for (const name of expected.values) {
        expect([module, name, (meanings.get(name) ?? 0) & ts.SymbolFlags.Value]).not.toEqual([
          module,
          name,
          0,
        ]);
      }
      for (const name of expected.types) {
        const flags = meanings.get(name) ?? 0;
        expect([
          module,
          name,
          flags & ts.SymbolFlags.Value,
          (flags & ts.SymbolFlags.Type) !== 0,
        ]).toEqual([module, name, 0, true]);
      }
    }
  });

  test("a class listed as a value also supplies its type", () => {
    const program = sourceProgram([doorPath("core/fs"), doorPath("core/integrity")]);
    const checker = program.getTypeChecker();
    for (const [module, name] of [
      ["core/fs", "IgnoreScope"],
      ["core/integrity", "DegradationNoticeError"],
    ] as const) {
      const symbol = checker.getSymbolAtLocation(program.getSourceFile(doorPath(module))!)!;
      const exported = checker.getExportsOfModule(symbol).find((s) => s.name === name)!;
      const flags = checker.getAliasedSymbol(exported).flags;
      expect([name, (flags & ts.SymbolFlags.Class) !== 0]).toEqual([name, true]);
    }
  });
});

describe("explicit context signatures", () => {
  test("typed assignments accept the delta's signatures", () => {
    const resolveIn: (
      context: NoteContext,
      relPath: string,
      options?: ResolveNotePathOptions,
    ) => string = resolveNotePathIn;
    const formats: ReadonlyArray<(context: TimeContext) => string> = [
      isoSecondAt,
      isoDateAt,
      compactRunStampAt,
    ];
    const age: (context: TimeContext, isoTimestamp: string) => string = relativeAgeAt;
    expect([resolveIn, ...formats, age].every((fn) => typeof fn === "function")).toBe(true);
  });

  test("each synthetic consumer gets exactly its intended diagnostic, the neighbours none", () => {
    const codes = compileCases();
    for (const c of COMPILE_CASES) {
      const got = codes.get(c.name) ?? [];
      if (c.codes.length === 0) {
        expect([c.name, got]).toEqual([c.name, []]);
      } else {
        expect([c.name, got.length]).toEqual([c.name, 1]);
        expect([c.name, c.codes.includes(got[0]!)]).toEqual([c.name, true]);
      }
    }
  });
});
