/**
 * Every entry of the doctor that takes operations or constants of another
 * module refuses a caller that left one out: the error names the member and
 * the entry, and it comes before the first check, read or write and before
 * every early return. Each entry gets a vault folder that does not exist
 * and a configuration path in it, so an entry that read first would fail in
 * another way or answer, and one that wrote would leave the folder. A folder
 * that does not exist says little about a read, so every operation left in
 * the port notes its call, and none may.
 *
 * The members of the host record are held the same way in
 * `diagnostic-host.test.ts`. A brain that lacks a file is no missing
 * operation: the last test holds the finding it gives.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { applyRepair, planRepair } from "../../../../src/core/brain/doctor/repair.ts";
import * as theses from "../../../../src/core/brain/doctor/health/thesis.ts";
import { openDoctor } from "../../../../src/core/brain/doctor/index.ts";
import { MissingOperationError } from "../../../../src/core/paths/index.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../../src/core/runtime/markdown-neutralize-mode.ts";
import { searchOperations } from "../../../helpers/search-ports.ts";
import { diagnosticHost } from "../../../helpers/diagnostic-host.ts";
import { doctorHost } from "../../../helpers/host-inputs.ts";
import { doctorRulePolicy as testRulePolicy } from "../../../helpers/doctor-policy.ts";
import { aliasVerdictPort } from "../../../helpers/upkeep-ports.ts";

const doctor = await openDoctor().groups(
  "pass",
  "semantic",
  "repair",
  "remediation",
  "aliasVerdicts",
);

const parent = mkdtempSync(join(tmpdir(), "o2b-doctor-missing-"));
const vault = join(parent, "absent");
const configPath = join(vault, "config.yaml");
afterAll(() => rmSync(parent, { recursive: true, force: true }));

type Port = Readonly<Record<string, unknown>>;

interface Entry {
  readonly entry: string;
  /** The members that are functions or classes, in any order. */
  readonly operations: ReadonlyArray<string>;
  /** The members that are constants. */
  readonly facts?: ReadonlyArray<string>;
  /** The whole port of the entry, of which the table takes one member away. */
  readonly port?: Port;
  readonly call: (port: never) => unknown;
}

/** What a pass and a repair read of the settings, the records, the links, the index, upkeep and the store migration. */
const PASS = [
  "BrainStatusFolderMismatchError",
  "PermissionsDocumentError",
  "StaleDependencyReadError",
  "anyDiffersOnlyByQuoteVariant",
  "archiveEnabled",
  "assertHttpEgressEndpoint",
  "auditStaleDependencies",
  "autoMigrationReport",
  "brainConfigExists",
  "buildBacklinkIndex",
  "buildCaptureBoundary",
  "buildEntityIndex",
  "buildPayloadInventory",
  "checkInstructionFileCeiling",
  "chunkHoldExclusion",
  "classifyEmbeddingSunset",
  "classifyRerankSunset",
  "cohortStatusHere",
  "collectAllBasenames",
  "collectKnownSessionIds",
  "compiledDigestPath",
  "computeActiveBudgetPressure",
  "computeTrustVerdict",
  "computeVerificationDelta",
  "conflictClaimants",
  "denyRulesOutside",
  "describeBytes",
  "entityIndexOver",
  "entityLexicalAliasCandidates",
  "extractEntities",
  "findMalformedEntityLabels",
  "findOversizedContinuityRows",
  "forecastStorageUsage",
  "heldApart",
  "heldChunkDocCensus",
  "interruptedSwitch",
  "isNameablePlace",
  "isPersonCategory",
  "knownVaultId",
  "legacyDeviceEvidence",
  "legacyTreeRemovedRecords",
  "lessonIdsInBlockBody",
  "lessonsApprovalsPath",
  "listDeadEnds",
  "loadBrainConfig",
  "loadBrainConfigDetailedAt",
  "loadPermissionsDocument",
  "loadPermissionsDocumentForAt",
  "loadRerankRegistry",
  "measureStorageUsage",
  "memoryFromStore",
  "migrationDir",
  "migrationStoreHere",
  "misfiledLaneIds",
  "normalizeEntityName",
  "outsideReferences",
  "ownMigrationRunRead",
  "pageIdToPath",
  "parsePreference",
  "parsePreferenceMeta",
  "parseRetired",
  "parseRetiredMeta",
  "parseSignal",
  "parseStoreSignal",
  "planLessonsBlock",
  "readAllRetiredRecords",
  "readFreshenState",
  "readLeftFiles",
  "readLessonApprovals",
  "readLogSnapshot",
  "readPendingVectorCensus",
  "readRemovalMarker",
  "readRuleSubjects",
  "readSelfHealUpgradeLock",
  "readSettingsInStore",
  "readSyncCopiesArchive",
  "relocationSurface",
  "reportMergeChain",
  "resolveEmbeddingSunsetDeclaration",
  "resolveEntitySemanticDedupConfig",
  "resolveHealth",
  "resolveLessonsPromotionScopes",
  "resolvePersonDerivedIndex",
  "resolveSearchConfig",
  "resolveSessionPayloadPolicy",
  "resolveStorage",
  "resolveVault",
  "resolveVaultScopeAt",
  "ruleSummaryOf",
  "scanOrphanedSessionRefs",
  "schemaMutationAuditDir",
  "selectArchivableSignals",
  "selfHealUpgradeLockPath",
  "signalPageRaw",
  "staleBaseline",
  "staleEmbeddings",
  "standingDoneRecords",
  "storeMemoryPage",
  "storeMemoryRead",
  "storePagesIn",
  "storePreferenceRecords",
  "storeRecordPages",
  "storeRetiredRecords",
  "storeSignalRecords",
  "storedPermissionsText",
  "summarizeRecallTelemetry",
  "syncCopiesListPath",
  "treeBytes",
  "walkVaultScopeAt",
  "withReadonlyIndex",
];
const PASS_FACTS = [
  "AUTO_MIGRATION_STATE",
  "BRAIN_CONFIG_TARGET",
  "BRAIN_SESSION_PAYLOAD_DEFAULTS",
  "EMBEDDING_SUNSET",
  "EMBEDDING_SUNSET_SOURCE",
  "EMBEDDING_SUNSET_SURVEY",
  "EMBEDDING_SUNSET_SURVEY_HORIZON_DAYS",
  "EMBEDDING_SUNSET_UNDETERMINED_REASON",
  "ENTITY_CONFLICT_KIND",
  "ENTITY_QUOTE_VARIANT_CAUSE",
  "INBOX_FOLDER_STATES",
  "INJECT_BUDGET_CHARS_DEFAULT",
  "LAST_INDEXED_AT_STATE_KEY",
  "LESSONS_APPROVALS_FILE",
  "LOCAL_EMBEDDING_MODEL",
  "ORPHAN_SESSION_SITE",
  "PERMISSIONS_DOCUMENT_REL",
  "PERMISSIONS_SETTING_LABEL",
  "PERSON_NICKNAMES_ARTIFACT_REL",
  "RERANK_SUNSET_SURVEY",
  "STORAGE_FORECAST_TIER",
  "STORE_SETTINGS_SOURCE",
  "UNSTAGED_STATES",
];
/** What a pass and a repair call of the dream and the topics. */
const DREAM_AND_TOPICS = [
  "DreamReplayUnreadableError",
  "configuredAgentName",
  "daysBehind",
  "describeWaitingGroup",
  "dreamAgentStateDir",
  "dreamAgentVerification",
  "dreamDayStatus",
  "dreamOwnerStatus",
  "isDecisionPageInput",
  "pageReadComplete",
  "policyDigest",
  "privateDecisionTitlesOf",
  "queueStatus",
  "readConfiguredReplay",
  "readDreamAgentLastRun",
  "replayWaitsForSync",
  "requireDecisionReads",
  "requireDreamScanOperations",
  "resolveDreamAgentConfig",
  "scanDanglingWorkruns",
  "scanInboxForArchive",
  "topicKey",
  "waitingByOperation",
  "windowBounds",
];
const DREAM_FACTS = [
  "DREAM_AUTO_ENV",
  "DREAM_OWNER_COMMAND",
  "DREAM_OWNER_HERE_COMMAND",
  "DREAM_QUEUE_COMMAND",
  "DREAM_REPLAY_COMMAND",
  "DREAM_WORK_BACKLOG_MS",
  "WORKRUN_PHASE",
];
/** What the dream takes behind its own reads: its check of the caller names the member. */
const BEHIND_THE_DREAM = [
  "buildChainLookup",
  "decisionModelModeFor",
  "decisionThresholdsPathFor",
  "legacyMemoryPage",
  "mayShareRecord",
  "parseSignalPage",
  "resolveDecisionModelConfig",
  "storeMemoryPages",
];
const WRITES = [
  "preferenceLockTarget",
  "preferencePrivacy",
  "preferenceStoreRecords",
  "storeFieldsOf",
  "storeMemoryPageAt",
];
const RESTAMP = [
  "loadPreference",
  "parsePreference",
  "preferenceLockTarget",
  "preferencesStoreOnly",
  "routePreferencePage",
];
const COMMITMENT = ["readCommitmentTier", "validateCommitmentTier"];

const passOptions = (policy: never) => ({
  ...doctorHost(),
  env: {},
  host: diagnosticHost,
  readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
  configPath,
  searchOperations,
  policy,
});
const decisions = await aliasVerdictPort.decisionOperations();
const warnings = [{ code: "entity-alias-candidate", message: "a candidate" }];
const annotate = (operations: never) =>
  doctor.annotateEntityAliasIssues(vault, warnings, {} as never, configPath, operations);

const ENTRIES: ReadonlyArray<Entry> = [
  {
    entry: "runDoctor",
    operations: [...PASS, ...DREAM_AND_TOPICS],
    facts: [...PASS_FACTS, ...DREAM_FACTS],
    call: (policy) => doctor.runDoctor(vault, passOptions(policy), configPath),
  },
  {
    // With no vault only the checks of the store run: the refusal does not wait for them.
    entry: "runDoctor",
    operations: [...PASS, ...DREAM_AND_TOPICS],
    facts: [...PASS_FACTS, ...DREAM_FACTS],
    call: (policy) => doctor.runDoctor(null, passOptions(policy), configPath),
  },
  {
    entry: "planRepair",
    operations: [...PASS, ...DREAM_AND_TOPICS, "resolveSignal"],
    facts: [...PASS_FACTS, ...DREAM_FACTS, "REPAIR_CODE"],
    call: (policy) => planRepair(vault, passOptions(policy)),
  },
  {
    entry: "applyRepair",
    operations: [...PASS, ...DREAM_AND_TOPICS, ...WRITES, "resolveSignal"],
    facts: [...PASS_FACTS, ...DREAM_FACTS, "REPAIR_CODE"],
    call: (policy) => applyRepair(vault, { ...passOptions(policy), dryRun: false }),
  },
  {
    entry: "computeSemanticHealth",
    operations: [
      "extractEntities",
      "loadBrainConfigDetailedAt",
      "memoryFromStore",
      "parsePreference",
      "parseSignal",
      "resolveHealth",
      "storePreferenceRecords",
      "storeSignalRecords",
    ],
    facts: ["INBOX_FOLDER_STATES"],
    call: (policy) => doctor.computeSemanticHealth(vault, configPath, { policy }),
  },
  {
    entry: "collectDriftedSlugs",
    operations: ["memoryFromStore", "parsePreference", "storePreferenceRecords"],
    call: (policy) => doctor.collectDriftedSlugs(vault, policy),
  },
  {
    entry: "applyRemediation",
    operations: RESTAMP,
    // A plan without a step changes nothing: the refusal still comes first.
    call: (policy) =>
      doctor.applyRemediation(vault, { steps: [], stepCap: 0 } as never, {
        policy,
        dryRun: false,
        platformDirsEnv: doctorHost().platformDirsEnv,
      }),
  },
  {
    entry: "annotateEntityAliasIssues",
    operations: [
      "buildEntityIndex",
      "decisionOperations",
      "entityLexicalAliasCandidates",
      "entityStatusInScope",
      "resolveEntitySemanticDedupConfig",
    ],
    facts: ["ENTITY_STATUS_SCOPE"],
    port: aliasVerdictPort as unknown as Port,
    // No candidate: the refusal still comes before the early return.
    call: (operations) =>
      doctor.annotateEntityAliasIssues(vault, [], {} as never, configPath, operations),
  },
  {
    entry: "annotateEntityAliasIssues",
    operations: [
      "advisoryDecisionConfig",
      "advisoryUseActive",
      "orderByVerdicts",
      "pageEgressFacts",
      "runPairVerdicts",
    ],
    facts: ["DEDUP_QUESTIONS"],
    port: decisions as unknown as Port,
    call: (loaded) =>
      annotate({ ...aliasVerdictPort, decisionOperations: async () => loaded } as never),
  },
  {
    entry: "recordThesis",
    operations: COMMITMENT,
    call: (operations) => theses.recordThesis(vault, {} as never, operations),
  },
  {
    entry: "updateThesis",
    operations: COMMITMENT,
    call: (operations) => theses.updateThesis(vault, {} as never, operations),
  },
  {
    entry: "recordThesisSupport",
    operations: COMMITMENT,
    call: (operations) => theses.recordThesisSupport(vault, "x", operations),
  },
  {
    entry: "closeThesis",
    operations: COMMITMENT,
    call: (operations) => theses.closeThesis(vault, "x", operations),
  },
  {
    entry: "showThesis",
    operations: COMMITMENT,
    call: (operations) => theses.showThesis(vault, "x", operations),
  },
  {
    entry: "resolveThesisSlug",
    operations: COMMITMENT,
    call: (operations) => theses.resolveThesisSlug(vault, "x", operations),
  },
  {
    entry: "listTheses",
    operations: COMMITMENT,
    call: (operations) => theses.listTheses(vault, operations),
  },
];

/** `port` with every function noting its own call before it answers. */
function noting(port: Port, calls: string[]): Port {
  const noted = Object.entries(port).map(([name, value]) => [
    name,
    typeof value !== "function"
      ? value
      : new Proxy(value as (...args: unknown[]) => unknown, {
          apply: (target, self, args) => (calls.push(name), Reflect.apply(target, self, args)),
          construct: (target, args) => (calls.push(name), Reflect.construct(target, args)),
        }),
  ]);
  return Object.fromEntries(noted) as Port;
}

async function refusalOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (err) {
    return err;
  }
  return null;
}

describe("a doctor entry refuses a missing member by name", () => {
  for (const [i, entry] of ENTRIES.entries()) {
    const { entry: name, operations, facts = [], port, call } = entry;
    test(`${name}, row ${i + 1}: each member`, async () => {
      const whole: Port = port ?? (testRulePolicy as unknown as Port);
      for (const [kind, members] of [
        ["operation", operations],
        ["fact", facts],
      ] as const) {
        for (const member of members) {
          expect([member, whole[member] !== undefined]).toEqual([member, true]);
          const { [member]: _gone, ...rest } = whole;
          // One row after the other: each looks at the folder the one before left.
          const calls: string[] = [];
          // eslint-disable-next-line no-await-in-loop
          const err = await refusalOf(() => call(noting(rest, calls) as never));
          expect([member, calls]).toEqual([member, []]);
          expect([member, err instanceof MissingOperationError]).toEqual([member, true]);
          expect((err as Error).message).toBe(
            `${name} requires the policy ${kind} ${member} from the caller`,
          );
          expect([existsSync(vault), readdirSync(parent)]).toEqual([false, []]);
        }
      }
    });
  }
});

/** The entries that take the whole port of a pass, by the first words of their refusal. */
const PASS_ENTRIES = ENTRIES.slice(0, 4);

test("a member only the dream reads is refused by name before any read", async () => {
  const checks = new Set(["requireDecisionReads", "requireDreamScanOperations"]);
  for (const { entry, call } of PASS_ENTRIES) {
    for (const member of BEHIND_THE_DREAM) {
      const calls: string[] = [];
      const { [member]: gone, ...rest } = testRulePolicy as unknown as Port;
      expect([member, typeof gone]).toEqual([member, "function"]);
      // eslint-disable-next-line no-await-in-loop
      const err = await refusalOf(() => call(noting(rest, calls) as never));
      expect(err).toBeInstanceOf(MissingOperationError);
      expect((err as Error).message).toBe(
        `${entry} requires the policy operation ${member} from the caller`,
      );
      expect(calls.filter((name) => !checks.has(name))).toEqual([]);
      expect([existsSync(vault), readdirSync(parent)]).toEqual([false, []]);
    }
  }
});

test("a constant of another shape is refused as a missing one", async () => {
  for (const { entry, call } of PASS_ENTRIES) {
    for (const [member, value] of [
      ["UNSTAGED_STATES", null],
      ["UNSTAGED_STATES", ["queued"]],
      ["ORPHAN_SESSION_SITE", null],
      ["ORPHAN_SESSION_SITE", {}],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop
      const err = await refusalOf(() => call({ ...testRulePolicy, [member]: value } as never));
      expect(err).toBeInstanceOf(MissingOperationError);
      expect((err as Error).message).toBe(
        `${entry} requires the policy fact ${member} from the caller`,
      );
    }
  }
});

test("a marker grammar without a member is refused by the name of the member", async () => {
  const { markerGrammar } = testRulePolicy;
  for (const { entry, call } of PASS_ENTRIES) {
    for (const [grammar, named] of [
      [undefined, "markerGrammar"],
      [{ ...markerGrammar, isInlineMarker: undefined }, "markerGrammar.isInlineMarker"],
      [{ ...markerGrammar, isMarkerFenceInfo: undefined }, "markerGrammar.isMarkerFenceInfo"],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop
      const err = await refusalOf(() =>
        call({ ...testRulePolicy, markerGrammar: grammar } as never),
      );
      expect(err).toBeInstanceOf(MissingOperationError);
      expect((err as Error).message).toBe(`${entry} requires ${named} from the caller`);
    }
  }
});

test("a brain that lacks a file gives its finding, never a refusal", () => {
  const result = doctor.runDoctor(vault, passOptions(testRulePolicy as never), configPath);
  expect(result.warnings.map((warning) => warning.code)).toContain("brain-root-absent");
  expect(
    doctor.computeSemanticHealth(vault, configPath, { policy: testRulePolicy })?.verdict,
  ).toBeDefined();
});
