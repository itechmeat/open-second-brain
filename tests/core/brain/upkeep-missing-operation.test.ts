/**
 * Every entry of the upkeep module that takes operations or constants of
 * another module refuses a caller that left one out: the error names the
 * member and the entry, and it comes before the first read, write or start
 * and before every early return. Each entry gets a vault folder that does
 * not exist and a configuration path in it, so an entry that read first
 * would fail in another way, and one that wrote would leave the folder.
 *
 * The entries whose members are policy operations of a rule write are held
 * the same way in `notes/rules-operations-required.test.ts`.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { computeDeadWeight } from "../../../src/core/upkeep/dead-weight.ts";
import { buildForgetPlan } from "../../../src/core/upkeep/governance/forget-plan.ts";
import {
  readHealthBaseline,
  writeHealthBaseline,
} from "../../../src/core/upkeep/health-baseline.ts";
import { openUpkeep } from "../../../src/core/upkeep/index.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { recompileOperations } from "../../helpers/upkeep-ports.ts";

const upkeep = await openUpkeep().groups(
  "actions",
  "admission",
  "deadLetters",
  "dreamSteps",
  "hygieneApply",
  "hygieneScan",
  "hygieneVerdicts",
  "lane",
  "laneState",
  "pageDuplicates",
  "pageLint",
  "payloads",
  "sourceRemoval",
  "staleDependencies",
  "storage",
  "vitals",
  "watchdog",
);

const parent = mkdtempSync(join(tmpdir(), "o2b-upkeep-missing-"));
const vault = join(parent, "absent");
const configPath = join(vault, "config.yaml");
const now = new Date("2026-06-01T12:00:00.000Z");
const platformDirsEnv = processDirsEnv();
afterAll(() => rmSync(parent, { recursive: true, force: true }));

type Port = Readonly<Record<string, unknown>>;

interface Entry {
  readonly entry: string;
  /** The members that are functions, in any order. */
  readonly operations: ReadonlyArray<string>;
  /** The members that are constants. */
  readonly facts?: ReadonlyArray<string>;
  /** The function the refusal names, when an inner step asks for the member. */
  readonly named?: string;
  readonly call: (port: never) => unknown;
}

const GATE_READERS = [
  "KeyIndexCollector",
  "MachineConfigUnreadableError",
  "parseStorageBlock",
  "readRawBrainSettingsFromStore",
  "readSettingsInStore",
  "resolveStorage",
];
const GATE_FACTS = ["BRAIN_STORAGE_DEFAULTS", "STORE_SETTINGS_SOURCE"];
const CLASSIFY = [
  "loadBrainConfigDetailedAt",
  "buildCaptureBoundary",
  "classifyDurability",
  "isDeadLetterLane",
  "listPendingLane",
  "parseSignal",
  "parseStoreSignal",
  "resolveDurabilityDenylist",
];
const RELINK = [
  "buildAnchorables",
  "buildEntityIndex",
  "entityMatchForms",
  "entityStatusInScope",
  "matchFormVariants",
  "matchVariantsOccurIn",
  "normalizeEntityName",
  "parseSignal",
  "resolveEntityLexicon",
];
const RELINK_FACTS = ["ENTITY_STATUS_SCOPE", "MIN_ANCHOR_FORM_LENGTH"];
/** What the tasks of the lane take from their caller beside the two ports below. */
const LANE = [
  "customTaskRunner",
  "maintenanceEmbeddings",
  "newSnapshotGate",
  "o2bCommand",
  "protectToOwner",
  "safeguardFor",
];
const LANE_FACTS = [
  "agentHost",
  "boardHost",
  "dreamHost",
  "dreamProcess",
  "env",
  "place",
  "platformDirsEnv",
];
/** The two host records of the dream task: the one checked early and the one the pass runs with. */
const DREAM_HOST = ["checked", "load"];
/** How the dream task finds and starts the program of its agent. */
const AGENT_HOST = ["findProgram", "programVersion", "runProgram"];
/** What the dream task hands on to the rule writers. */
const DREAM_POLICY = [
  "ClaimWindowRefusal",
  "FrontmatterTierConflictError",
  "appendClaimEvent",
  "appendDecisionLedger",
  "buildClaimGraph",
  "buildEntityIndex",
  "carryOverBrainSetting",
  "correctionEndState",
  "getBrainSettingAt",
  "guardEntityMerge",
  "isValidityPoint",
  "listDeadEnds",
  "loadBrainConfig",
  "loadBrainConfigDetailedAt",
  "loadGuardrailsConfigSafe",
  "loadIntegrityConfigForWrite",
  "loadIntegrityConfigSafe",
  "loadNotesConfigSafe",
  "loadPermissionsDocumentFor",
  "loadSchemaPack",
  "mergeFrontmatterTiered",
  "readClaimEvents",
  "resolveLessonsPromotionScopes",
  "resolvePermission",
  "resolveWriteApprovalLane",
  "whatContests",
  "whatReplaced",
];
const CAPABILITY = ["resolveSemanticCapability", "semanticCapabilityIsBlocked"];
const SWITCH = ["resolveMaintenanceCustomTasksSwitch"];
const SWITCH_FACTS = ["MAINTENANCE_CUSTOM_TASKS_CONFIG_KEY", "MAINTENANCE_CUSTOM_TASKS_ENV"];

/** A port that holds every member an entry asks for; a member that is called fails the test. */
function portOf(operations: ReadonlyArray<string>, facts: ReadonlyArray<string> = []): Port {
  const called = (name: string) => () => {
    throw new Error(`the operation ${name} was called`);
  };
  return Object.fromEntries([
    ...operations.map((name) => [name, called(name)] as const),
    ...facts.map((name) => [name, "a constant"] as const),
  ]);
}

const laneOptions = (over: Port): never =>
  ({
    vault,
    configPath,
    now,
    policy: testRulePolicy,
    searchConfig: {},
    ...portOf(LANE, LANE_FACTS),
    agentHost: portOf(AGENT_HOST),
    dreamHost: portOf(DREAM_HOST),
    relinkOperations: portOf(RELINK, RELINK_FACTS),
    customTaskSettings: portOf(SWITCH, SWITCH_FACTS),
    ...over,
  }) as never;
const capability = portOf(CAPABILITY) as never;

const ENTRIES: ReadonlyArray<Entry> = [
  {
    entry: "runHygieneScan",
    operations: [
      "classifyRetrievalTrust",
      "computeTruthStateWithConflicts",
      "entityStatusInScope",
      "findMergeCandidates",
      "memoryFromStore",
      "parsePreference",
      "parsePreferenceMeta",
      "readClaimEvents",
      "readRuleSubjects",
      "ruleSummaryOf",
      "storePagesIn",
    ],
    facts: ["BRAIN_ENTITY_KIND", "ENTITY_STATUS_SCOPE"],
    call: (operations) => upkeep.runHygieneScan(vault, { operations, now, configPath }),
  },
  {
    entry: "resolveConflictFindings",
    operations: ["resolveConflict"],
    // No finding and no command: the refusal still comes before the early return.
    call: (opts) => upkeep.resolveConflictFindings(vault, [], opts),
  },
  {
    entry: "annotateDedupFindings",
    operations: [
      "decisionOperations",
      "memoryFromStore",
      "parsePreference",
      "parsePreferenceMeta",
      "storePagesIn",
    ],
    call: (operations) =>
      upkeep.annotateDedupFindings(vault, [], {} as never, configPath, operations),
  },
  {
    entry: "assertRecompileEntryAtReach",
    operations: ["storePreferenceEntry"],
    call: (policy) =>
      upkeep.assertRecompileEntryAtReach(
        vault,
        { page: "x" } as never,
        configPath,
        policy,
        recompileOperations.planRecompile,
      ),
  },
  {
    entry: "assertRecompileEntryAtReach",
    operations: ["planRecompile"],
    call: ({ planRecompile }: typeof recompileOperations) =>
      upkeep.assertRecompileEntryAtReach(
        vault,
        { page: "x" } as never,
        configPath,
        testRulePolicy,
        planRecompile,
      ),
  },
  {
    entry: "runMaintenance",
    operations: ["capOutput", "loadMaintenanceConfigSafe", "loadStorageConfigSafe"],
    call: (settings) =>
      upkeep.runMaintenance(
        vault,
        { settings, platformDirsEnv, now, tasks: [], holder: "h", force: true } as never,
        configPath,
      ),
  },
  {
    entry: "buildLaneTasks",
    operations: LANE,
    facts: LANE_FACTS,
    call: (port) =>
      upkeep.buildLaneTasks(
        laneOptions({
          ...Object.fromEntries([...LANE, ...LANE_FACTS].map((name) => [name, undefined])),
          ...(port as Port),
        }),
        capability,
      ),
  },
  {
    entry: "buildLaneTasks",
    operations: DREAM_HOST,
    call: (dreamHost) => upkeep.buildLaneTasks(laneOptions({ dreamHost }), capability),
  },
  {
    entry: "buildLaneTasks",
    operations: AGENT_HOST,
    call: (agentHost) => upkeep.buildLaneTasks(laneOptions({ agentHost }), capability),
  },
  {
    entry: "buildLaneTasks",
    operations: CAPABILITY,
    call: (port) => upkeep.buildLaneTasks(laneOptions({}), port),
  },
  {
    entry: "applyHygienePlan",
    operations: ["snapshotGate", "archivePage", "executeRecompile", "planRecompile"],
    call: (port) =>
      upkeep.applyHygienePlan(
        vault,
        { selected: [] } as never,
        {
          resolveDeviceId: () => "fixture-device",
          ...(port as Port),
          policy: testRulePolicy,
        } as never,
      ),
  },
  {
    entry: "buildLaneTasks",
    operations: RELINK,
    facts: RELINK_FACTS,
    call: (relinkOperations) =>
      upkeep.buildLaneTasks(laneOptions({ relinkOperations }), capability),
  },
  {
    entry: "buildLaneTasks",
    operations: SWITCH,
    facts: SWITCH_FACTS,
    call: (customTaskSettings) =>
      upkeep.buildLaneTasks(laneOptions({ customTaskSettings }), capability),
  },
  {
    entry: "resolveCustomTasks",
    operations: SWITCH,
    facts: SWITCH_FACTS,
    call: (settings) => upkeep.resolveCustomTasks(configPath, settings),
  },
  {
    entry: "collectMaintenanceActions",
    operations: ["storePagesIn"],
    call: (port) =>
      upkeep.collectMaintenanceActions(vault, {
        ...(port as Port),
        policy: testRulePolicy,
        configPath,
      } as never),
  },
  {
    entry: "findDuplicateCandidates",
    operations: ["memoryFolderPages"],
    call: (operations) => upkeep.findDuplicateCandidates(vault, operations),
  },
  {
    entry: "classifyDeadLetter",
    operations: CLASSIFY,
    call: (policy) =>
      upkeep.classifyDeadLetter(vault, {} as never, { policy } as never, configPath),
  },
  {
    entry: "planRecovery",
    operations: [...CLASSIFY, "resolveWriteApprovalLane"],
    call: (policy) => upkeep.planRecovery(vault, {} as never, { policy } as never, configPath),
  },
  {
    entry: "applyRecovery",
    operations: [
      ...CLASSIFY,
      "appendDecisionLedger",
      "commitExtractedSignals",
      "loadPermissionsDocumentFor",
      "resolveWriteApprovalLane",
    ],
    call: (policy) => upkeep.applyRecovery(vault, {} as never, { policy } as never, configPath),
  },
  {
    entry: "buildPayloadInventory",
    operations: ["resolveVault", "outsideReferences"],
    call: (operations) => upkeep.buildPayloadInventory(vault, configPath, operations),
  },
  {
    entry: "collectPayloadGarbage",
    operations: ["resolveVault", "outsideReferences"],
    call: (operations) =>
      upkeep.collectPayloadGarbage(vault, { operations, apply: true, configPath }),
  },
  {
    entry: "buildStorageReport",
    operations: ["loadBrainConfigDetailedAt", "resolveStorage"],
    // Below local reach the report is refused; a missing reader comes first.
    call: (policy) =>
      upkeep.buildStorageReport(
        { vault, now, reach: "remote", policy, platformDirsEnv } as never,
        configPath,
      ),
  },
  {
    entry: "loadGateStorageConfig",
    operations: GATE_READERS,
    facts: GATE_FACTS,
    call: (policy) => upkeep.loadGateStorageConfig(vault, configPath, policy),
  },
  {
    entry: "evaluateIngestAdmission",
    named: "loadGateStorageConfig",
    operations: GATE_READERS,
    facts: GATE_FACTS,
    call: (port) =>
      upkeep.evaluateIngestAdmission(vault, configPath, {
        ...(port as Port),
        platformDirsEnv,
      } as never),
  },
  {
    entry: "evaluateIngestAdmission",
    operations: [],
    facts: ["platformDirsEnv"],
    // The readers are there: a vault without a cap would be admitted silently.
    call: () =>
      upkeep.evaluateIngestAdmission(vault, configPath, portOf(GATE_READERS, GATE_FACTS) as never),
  },
  {
    entry: "auditStaleDependencies",
    operations: [
      "buildBacklinkIndex",
      "memoryFromStore",
      "parseRetired",
      "readAllRetiredRecords",
      "storePagesIn",
      "storeRetiredRecords",
    ],
    call: (policy) => upkeep.auditStaleDependencies(vault, { policy, now } as never),
  },
  {
    entry: "storeUnreachable",
    operations: ["memoryFromStore"],
    call: (operations) => upkeep.storeUnreachable(vault, operations),
  },
  {
    entry: "computeVaultVitals",
    operations: ["memoryFromStore", "parsePreference", "storePreferenceRecords"],
    call: (operations) =>
      upkeep.computeVaultVitals(vault, { semanticHealth: () => undefined, operations } as never),
  },
  {
    entry: "computeVaultVitals",
    operations: ["semanticHealth"],
    call: (opts) => upkeep.computeVaultVitals(vault, opts),
  },
  {
    entry: "runBrainWatchdog",
    operations: ["readSettingsInStore"],
    call: (policy) =>
      upkeep.runBrainWatchdog(vault, configPath, { policy, platformDirsEnv, remediate: true }),
  },
  {
    entry: "runBrainWatchdog",
    operations: [],
    facts: ["platformDirsEnv"],
    call: (port) =>
      upkeep.runBrainWatchdog(vault, configPath, {
        ...(port as Port),
        policy: { readSettingsInStore: () => false },
        remediate: true,
      } as never),
  },
  {
    entry: "lintWrittenPages",
    operations: ["readable"],
    // No page: the empty report must not hide the missing predicate.
    call: (port) =>
      upkeep.lintWrittenPages(vault, [], { ...(port as Port), policy: testRulePolicy } as never),
  },
  {
    entry: "collectWideningCandidates",
    operations: ["readable"],
    call: ({ readable }: Port) =>
      upkeep.collectWideningCandidates({} as never, vault, [], readable as never),
  },
  {
    entry: "outsideReferences",
    operations: ["resolveVault"],
    call: (port) => upkeep.outsideReferences(vault, configPath, port),
  },
  {
    entry: "buildLaneTasks",
    operations: DREAM_POLICY,
    call: (policy) => upkeep.buildLaneTasks(laneOptions({ policy }), capability),
  },
  {
    entry: "buildForgetPlan",
    operations: ["memoryFromStore", "storeRecordPages"],
    // An empty source plans nothing: the refusal still comes first.
    call: (operations) => buildForgetPlan(vault, { source: "", operations }),
  },
  {
    entry: "readHealthBaseline",
    operations: ["loadBrainConfig", "resolveHealth"],
    call: (policy) => readHealthBaseline(vault, configPath, policy),
  },
  {
    entry: "writeHealthBaseline",
    operations: ["readSettingsInStore", "setBrainSettingAt", "unsetBrainSettingAt"],
    call: (policy) => writeHealthBaseline(vault, configPath, "2026-01-01", policy),
  },
  {
    entry: "computeDeadWeight",
    operations: ["resolveVaultScopeAt", "walkVaultScopePaths"],
    call: (policy) => computeDeadWeight(vault, configPath, { policy } as never),
  },
];

async function refusalOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (err) {
    return err;
  }
  return null;
}

/** The refusal of `run`, held to the error class and to an untouched parent folder. */
async function expectRefusal(run: () => unknown, message: string): Promise<void> {
  const err = await refusalOf(run);
  expect(err).toBeInstanceOf(MissingOperationError);
  expect((err as Error).message).toBe(message);
  expect([existsSync(vault), readdirSync(parent)]).toEqual([false, []]);
}

describe("an upkeep entry refuses a missing member by name", () => {
  for (const { entry, named = entry, operations, facts = [], call } of ENTRIES) {
    for (const [kind, members] of [
      ["operation", operations],
      ["fact", facts],
    ] as const) {
      for (const member of members) {
        test(`${entry} without the ${kind} ${member}`, async () => {
          const { [member]: _gone, ...rest } = portOf(operations, facts);
          await expectRefusal(
            () => call(rest as never),
            `${named} requires the policy ${kind} ${member} from the caller`,
          );
        });
      }
    }
  }

  test("a lane without a runner names it before the configuration is read, commands or not", async () => {
    // The configuration path is a folder: a read would raise another error.
    await expectRefusal(
      () =>
        upkeep.buildLaneTasks(
          laneOptions({ customTaskRunner: undefined, configPath: parent }),
          capability,
        ),
      "buildLaneTasks requires the policy operation customTaskRunner from the caller",
    );
  });

  test("the host of a dream pass names the migration it lacks, written or not", async () => {
    for (const writes of [false, true]) {
      // eslint-disable-next-line no-await-in-loop
      await expectRefusal(
        () =>
          upkeep.dreamPassHostFor(
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            configPath,
            writes,
            {} as never,
            () => undefined,
            undefined as never,
          ),
        "the host record of a dream pass requires the policy operation transition from the caller",
      );
    }
  });
});
