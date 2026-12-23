/**
 * Every notes entry that takes a rules or claims operation from its
 * caller, and every feature that hands one on, refuses a missing policy
 * value and one without a member it reads, with a `TypeError` naming the
 * member, before any read or write: never a default, an empty answer or
 * one more collected failure.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { OWN_STORE } from "../../../helpers/own-store.ts";
import { applyDedupCandidates } from "../../../../src/cli/brain/verbs/page-dedup.ts";
import { retireDocumentCopies } from "../../../../src/core/snapshots/document-retire.ts";
import { applyRepair } from "../../../../src/core/brain/doctor/repair.ts";
import { runDoctor } from "../../../../src/core/brain/doctor/run.ts";
import {
  buildNoteWalkRules,
  resolveNoteRoots,
  tensionNoteWalk,
  walkMarkdownFiles,
} from "../../../../src/core/brain/notes/note-walk.ts";
import {
  applyPendingLane,
  listPendingLane,
  PendingSignalNotFoundError,
  rejectPendingLane,
} from "../../../../src/core/brain/notes/pending/pending-lanes.ts";
import {
  collectAllBasenames,
  readAllRetiredRecords,
} from "../../../../src/core/brain/notes/record-reads.ts";
import {
  adviseIncomingFeedback,
  adviseUnroutableCapture,
} from "../../../../src/core/brain/notes/write-advisory.ts";
import {
  basenameCollides,
  retargetWikilinks,
} from "../../../../src/core/brain/notes/wikilink-retarget.ts";
import { scanCitations } from "../../../../src/core/brain/temporal/citations.ts";
import { scanOpenLoops } from "../../../../src/core/commitments/open-loops.ts";
import { renderDigest } from "../../../helpers/topic-review.ts";
import { buildTodayDashboard } from "../../../../src/core/brain/temporal/today-dashboard.ts";
import { openClaims } from "../../../../src/core/claims/index.ts";
import {
  captureSessionLifecycleEvent,
  lifecycleEventNeedsDedup,
} from "../../../../src/core/brain/session-lifecycle.ts";
import { saveSessionCheckpoint } from "../../../../src/core/brain/session-checkpoint.ts";
import { noteOwnerGateVerdict } from "../../../../src/core/brain/notes/create-note.ts";
import {
  previewCaptureMarker,
  routeCaptureMarker,
} from "../../../../src/core/brain/notes/marker-routing.ts";
import { resolveNoteTarget as resolveNoteTitle } from "../../../../src/core/brain/notes/note-title-resolver.ts";
import { openRules } from "../../../../src/core/rules/index.ts";
import type { RulesPreferencesGroup, RulesSignalsGroup } from "../../../../src/core/rules/index.ts";
import { applyHygienePlan } from "../../../../src/core/upkeep/hygiene/apply.ts";
import { defaultConfigPath, readDeviceId } from "../../../../src/core/config.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { defaultConfigSnapshotGate } from "../../../../src/core/snapshots/snapshot-gate.ts";
import {
  createMergedLinkResolver,
  lintConsolidate,
} from "../../../../src/core/upkeep/lint-consolidate.ts";
import {
  collectMaintenanceActions,
  operatorSummaryMaintenance,
} from "../../../../src/core/upkeep/maintenance/collect.ts";
import { mergePage, patchWikilinks } from "../../../../src/core/upkeep/page-dedup.ts";
import * as pageDedup from "../../../../src/core/upkeep/page-dedup.ts";
import {
  classifyDeadLetter,
  planRecovery,
} from "../../../../src/core/upkeep/dead-letter-recovery.ts";
import { lintWrittenPages } from "../../../../src/core/upkeep/page-lint.ts";
import { drainInbox } from "../../../../src/core/sources/capture/inbox-drain.ts";
import { ingestSource } from "../../../../src/core/sources/ingest/ingest.ts";
import {
  assertIntakeAtReach,
  intakeExtraction,
} from "../../../../src/core/sources/intake/extract-intake.ts";
import { assertIntakePlanAtReach } from "../../../../src/core/sources/intake/intake-reach.ts";
import { auditStaleDependencies } from "../../../../src/core/upkeep/stale-dependency.ts";
import { DECLARED_SKILL_PROPOSALS } from "../../../../src/core/surface/skill-proposals.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { hygieneGate, recompileOperations } from "../../../helpers/upkeep-ports.ts";

const { routeExtractedFacts } = await openClaims().groups("extraction");

let tmp: string;
let vault: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-rules-required-"));
  vault = join(tmp, "vault");
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
  mkdirSync(join(vault, "Notes"), { recursive: true });
  writeFileSync(
    join(vault, "Notes", "Old.md"),
    'see [[pref-b]]\n\n@osb feedback negative topic=t principle="p"\n',
  );
  for (const id of ["pref-a", "pref-b"]) {
    writeFileSync(
      join(vault, "Brain", "preferences", `${id}.md`),
      `---\nid: ${id}\ntopic: t\nprinciple: the same rule\n---\n`,
    );
  }
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

/** Every folder and every file with its bytes under the temporary root, in path order. */
function tree(): string {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).toSorted((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(`${relative(tmp, abs)}/`);
        walk(abs);
      } else {
        out.push(`${relative(tmp, abs)} ${readFileSync(abs, "utf8")}`);
      }
    }
  };
  walk(tmp);
  return out.join("\n");
}

interface Entry {
  readonly name: string;
  readonly members: ReadonlyArray<string>;
  readonly invoke: (policy: never) => unknown;
}

// The members each entry reads, written out here rather than imported, so a
// list in the source that omits one fails.
const NOTE_ROOTS = [
  "getBrainSettingAt",
  "carryOverBrainSetting",
  "loadNotesConfigSafe",
  "loadVaultMap",
  "resolveTokens",
];
const NOTE_WALK = [...NOTE_ROOTS, "resolveVaultScopeAt", "matchScope", "mayDescend", "pathCovers"];
const LINK_RETARGET = [
  "resolveVaultScopeAt",
  "matchScope",
  "mayDescend",
  "pathCovers",
  "rewriteStorePreference",
  "storePreferencePages",
];
/** What a scan of the open loops reads: the walk, its marker reader and what the walk reads. */
const NOTE_WALK_RUN = ["buildNoteWalkRules", "resolveNoteRoots", "walkMarkdownFiles", ...NOTE_WALK];
const OPEN_LOOPS = ["discoverMarkers", ...NOTE_WALK_RUN];
const LINK_PATCH = ["retargetWikilinks", ...LINK_RETARGET];
const PAGE_MERGE = ["setMergedInto", ...LINK_PATCH];
const DOCUMENT_RETIRE = ["basenameCollides", ...LINK_PATCH];
const MERGED_LINKS = ["MergeChainError", "resolveCanonicalId"];
const LINT_CONSOLIDATE = [
  ...MERGED_LINKS,
  "preferencesStoreOnly",
  "rewriteStorePreference",
  "storePreferencePages",
];
const MAINTENANCE_COLLECT = [...LINT_CONSOLIDATE, "memoryFolderPages"];
const ADVISORY_READS = [
  "signalPageRaw",
  "storePagesIn",
  "parsePreference",
  "parsePreferenceMeta",
  "parseSignal",
  "parseStoreSignal",
];
const RETIRED_READS = ["storeRetiredRecords", "parseRetired"];
const KNOWN_BASENAMES = ["collectAllBasenames", "storeRecordPages"];
const MERGE_CHAIN_REPORT = ["pageIdToPath", "reportMergeChain"];
const INTAKE_REVIEW = ["assertStagedTargetsAtReach", "listPendingPages", "stageForReview"];
const INTAKE = { entities: [{ category: "concept", name: "Route pin" }] };
const INTAKE_OPTIONS = {
  agent: "a",
  now: new Date("2026-06-04T10:00:00Z"),
  provenance: { level: "stated" as const, sources: ["[[Notes/Old.md]]"], premises: [] },
  readMarkdownNeutralizeMode: () => "enforce" as const,
  platformDirsEnv: processDirsEnv(),
};
const RESOLUTION = ["appendDecisionLedger", "routeSignalState"];
type SignalWriterPolicy = Parameters<RulesSignalsGroup["writeSignal"]>[2]["policy"];
type PreferenceWriterPolicy = Parameters<RulesPreferencesGroup["writePreference"]>[2]["policy"];

/** What the signal writer reads behind the call that hands the policy value on. */
const SIGNAL_WRITER = Object.keys({
  loadPermissionsDocumentFor: true,
  resolveWriteApprovalLane: true,
  appendDecisionLedger: true,
} satisfies Record<keyof SignalWriterPolicy, true>);
/** What the preference writer reads behind the call that hands the policy value on. */
const PREFERENCE_WRITER = Object.keys({
  loadIntegrityConfigForWrite: true,
  loadIntegrityConfigSafe: true,
  loadPermissionsDocumentFor: true,
  appendDecisionLedger: true,
  loadSchemaPack: true,
  mergeFrontmatterTiered: true,
  FrontmatterTierConflictError: true,
} satisfies Record<keyof PreferenceWriterPolicy, true>);
/** What a merge of two preferences reads, its rewrite and its digest included. */
const PREFERENCE_MERGE = [
  "buildEntityIndex",
  "guardEntityMerge",
  ...PREFERENCE_WRITER,
  "loadBrainConfig",
  "loadGuardrailsConfigSafe",
];
/** What a fact marker reads itself, and what the preference writer reads behind it. */
const FACT_MARKERS = [
  ...new Set([
    "deriveFact",
    "DeriveFactError",
    "parseDeriveFactInput",
    "resolvePreferenceSlug",
    "writePreference",
    "memoryPageExists",
    ...PREFERENCE_WRITER,
  ]),
];
const OWNER_GATE = [
  "loadIntegrityConfigSafe",
  "loadPermissionsDocumentFor",
  "appendDecisionLedger",
  "refuseCrossOwnerWrite",
];
const CAPTURE_MARKERS = ["discoverMarkersDetailed", "isFeedbackMarker"];
const SIGNAL_COMMIT = ["loadBrainConfigDetailedAt", ...SIGNAL_WRITER];
const CAPTURE = [...SIGNAL_COMMIT, ...CAPTURE_MARKERS];
const CHECKPOINT = ["appendBrainNote", ...SIGNAL_WRITER];
const FACT_MARKER = {
  kind: "fact",
  topic: "t",
  principle: "p",
  premise: ["pref-a"],
  level: "deduced",
  originLine: 1,
} as never;
const routeContext = (policy: never) =>
  ({
    policy,
    platformDirsEnv: processDirsEnv(),
    sourceRef: "[[Notes/Old]]",
    now: new Date("2026-06-04T10:00:00Z"),
    skillProposals: DECLARED_SKILL_PROPOSALS,
    unconfirmedWindowDays: 7,
  }) as never;

const ENTRIES: ReadonlyArray<Entry> = [
  {
    name: "retargetWikilinks",
    members: LINK_RETARGET,
    invoke: (policy) =>
      retargetWikilinks(vault, defaultConfigPath(), [{ from: "pref-b", to: "pref-a" }], {
        policy,
        root: "",
      }),
  },
  {
    name: "basenameCollides",
    members: ["resolveVaultScopeAt", "matchScope", "mayDescend"],
    invoke: (policy) =>
      basenameCollides(vault, defaultConfigPath(), "Old", "Notes/Other.md", policy),
  },
  {
    name: "mergePage",
    members: PAGE_MERGE,
    invoke: (policy) => mergePage(vault, "pref-b", "pref-a", defaultConfigPath(), policy),
  },
  {
    name: "patchWikilinks",
    members: LINK_PATCH,
    // The same page twice: the refusal still comes before the early return.
    invoke: (policy) => patchWikilinks(vault, defaultConfigPath(), "pref-b", "pref-b", policy),
  },
  {
    name: "applyDedupCandidates",
    members: PAGE_MERGE,
    invoke: (policy) =>
      applyDedupCandidates(
        vault,
        [{ key: "t", canonical: { id: "pref-a" }, secondaries: [{ id: "pref-b" }] }] as never,
        defaultConfigPath(),
        policy,
        pageDedup,
      ),
  },
  {
    name: "retireDocumentCopies",
    members: [...DOCUMENT_RETIRE, ...SIGNAL_WRITER],
    invoke: (policy) =>
      retireDocumentCopies(vault, [{ path: "Brain/x.md", canonical: "Brain/y.md" }], {
        policy,
        configPath: defaultConfigPath(),
        platformDirsEnv: processDirsEnv(),
      } as never),
  },
  {
    name: "adviseIncomingFeedback",
    members: ADVISORY_READS,
    invoke: (policy) =>
      adviseIncomingFeedback(vault, { policy, principle: "the same rule", agent: "a" }),
  },
  {
    name: "adviseUnroutableCapture",
    members: ADVISORY_READS,
    invoke: (policy) => adviseUnroutableCapture(vault, { policy, agent: "a" }),
  },
  {
    name: "listPendingLane",
    members: ["parseSignal", "parseStoreSignal"],
    invoke: (policy) => listPendingLane(vault, "all", policy),
  },
  {
    name: "applyPendingLane",
    members: RESOLUTION,
    invoke: (policy) =>
      applyPendingLane(vault, "sig-2026-06-04-x", defaultConfigSnapshotGate(), { policy }),
  },
  {
    name: "rejectPendingLane",
    members: RESOLUTION,
    invoke: (policy) =>
      rejectPendingLane(vault, "sig-2026-06-04-x", "no", defaultConfigSnapshotGate(), { policy }),
  },
  {
    name: "resolveNoteRoots",
    members: NOTE_ROOTS,
    invoke: (policy) =>
      resolveNoteRoots(vault, defaultConfigPath(), processDirsEnv(), policy, ["Notes"]),
  },
  {
    name: "buildNoteWalkRules",
    members: ["resolveVaultScopeAt"],
    invoke: (policy) => buildNoteWalkRules(vault, defaultConfigPath(), policy),
  },
  {
    name: "walkMarkdownFiles",
    members: ["matchScope", "mayDescend", "pathCovers"],
    // An absent folder has no entry to judge, so only the entry check can refuse.
    invoke: (policy) => [
      ...walkMarkdownFiles(join(vault, "absent"), [], { ignore: [], include: [] }, policy),
    ],
  },
  {
    name: "tensionNoteWalk",
    members: ["loadVaultMap", "resolveTokens"],
    invoke: (policy) => tensionNoteWalk(policy),
  },
  {
    name: "scanOpenLoops",
    members: OPEN_LOOPS,
    invoke: (policy) =>
      scanOpenLoops(vault, {
        policy,
        configPath: defaultConfigPath(),
        platformDirsEnv: processDirsEnv(),
      }),
  },
  {
    name: "scanCitations",
    members: NOTE_WALK_RUN,
    invoke: (policy) =>
      scanCitations(vault, {
        policy,
        configPath: defaultConfigPath(),
        platformDirsEnv: processDirsEnv(),
        agent: "a",
      }),
  },
  {
    name: "createMergedLinkResolver",
    members: MERGED_LINKS,
    invoke: (policy) => createMergedLinkResolver(vault, policy),
  },
  {
    name: "lintConsolidate",
    members: LINT_CONSOLIDATE,
    invoke: (policy) => lintConsolidate(vault, { apply: true, policy }),
  },
  {
    name: "collectMaintenanceActions",
    members: MAINTENANCE_COLLECT,
    // Each scan is fail-soft: the refusal reaches the caller, not the observer.
    invoke: (policy) => collectMaintenanceActions(vault, { policy, storePagesIn: () => [] }),
  },
  {
    name: "operatorSummaryMaintenance",
    members: MAINTENANCE_COLLECT,
    invoke: (policy) => operatorSummaryMaintenance(policy),
  },
  {
    name: "collectDigestData",
    members: [...MERGED_LINKS, "memoryFolderPages"],
    invoke: (policy) =>
      renderDigest(
        vault,
        { boardStore: OWN_STORE, policy, storePagesIn: () => [] },
        defaultConfigPath(),
      ),
  },
  {
    name: "buildTodayDashboard",
    members: OPEN_LOOPS,
    invoke: (policy) =>
      buildTodayDashboard(vault, {
        policy,
        configPath: defaultConfigPath(),
        platformDirsEnv: processDirsEnv(),
        now: new Date("2026-06-04T10:00:00Z"),
      }),
  },
  {
    name: "collectAllBasenames",
    members: ["storeRecordPages"],
    invoke: (policy) => collectAllBasenames(vault, policy),
  },
  {
    name: "readAllRetiredRecords",
    members: RETIRED_READS,
    invoke: (policy) => readAllRetiredRecords(vault, policy),
  },
  {
    name: "lintWrittenPages",
    members: [...KNOWN_BASENAMES, ...MERGED_LINKS, ...MERGE_CHAIN_REPORT, "validateArtifact"],
    invoke: (policy) => lintWrittenPages(vault, ["Notes/Old.md"], { policy, readable: () => true }),
  },
  {
    name: "auditStaleDependencies",
    members: ["readAllRetiredRecords", ...RETIRED_READS],
    invoke: (policy) => auditStaleDependencies(vault, { policy }),
  },
  {
    name: "runDoctor",
    members: [
      ...KNOWN_BASENAMES,
      ...RETIRED_READS,
      "readAllRetiredRecords",
      "readLogSnapshot",
      ...MERGE_CHAIN_REPORT,
    ],
    invoke: (policy) => runDoctor(vault, { policy } as never, defaultConfigPath()),
  },
  {
    name: "applyRepair",
    members: [...KNOWN_BASENAMES, ...RETIRED_READS],
    invoke: (policy) => applyRepair(vault, { policy } as never),
  },
  {
    name: "ingestSource",
    members: INTAKE_REVIEW,
    invoke: (policy) =>
      ingestSource(
        vault,
        { sourcePath: "Notes/Old.md", summary: "s", extraction: INTAKE },
        defaultConfigSnapshotGate(),
        { ...INTAKE_OPTIONS, policy },
      ),
  },
  {
    name: "intakeExtraction",
    members: INTAKE_REVIEW,
    invoke: (policy) =>
      intakeExtraction(vault, INTAKE, defaultConfigSnapshotGate(), { ...INTAKE_OPTIONS, policy }),
  },
  {
    name: "assertIntakeAtReach",
    members: INTAKE_REVIEW,
    // At local reach the check reads nothing: the refusal still comes first.
    invoke: (policy) => assertIntakeAtReach(vault, INTAKE, { ...INTAKE_OPTIONS, policy }),
  },
  {
    name: "assertIntakePlanAtReach",
    members: ["assertStagedTargetsAtReach"],
    invoke: (policy) => assertIntakePlanAtReach(vault, {} as never, policy),
  },
  {
    name: "drainInbox",
    members: INTAKE_REVIEW,
    // The entry operations are present, so the refusal names the queue.
    invoke: (policy) =>
      drainInbox(vault, defaultConfigSnapshotGate(), {
        ...INTAKE_OPTIONS,
        policy,
        apply: true,
        stageIdeaHub: () => 0,
        admitIngest: () => null,
        obligations: {
          parseCadence: () => null,
          existingSlug: () => null,
          open: () => "",
          isRefusal: () => false,
        },
      } as never),
  },
  {
    name: "classifyDeadLetter",
    members: ["listPendingLane", "parseSignal", "parseStoreSignal"],
    // A letter of an unknown lane: the refusal still comes before the early return.
    invoke: (policy) =>
      classifyDeadLetter(
        vault,
        { lane: "unknown" } as never,
        { policy, platformDirsEnv: processDirsEnv() },
        defaultConfigPath(),
      ),
  },
  {
    name: "planRecovery",
    members: ["listPendingLane", "parseSignal", "parseStoreSignal", "resolveWriteApprovalLane"],
    // The same letter: the refusal comes before its classification ends the plan.
    invoke: (policy) =>
      planRecovery(
        vault,
        { lane: "unknown", missing: [] } as never,
        {
          policy,
          configPath: defaultConfigPath(),
          env: {},
          platformDirsEnv: processDirsEnv(),
        },
        defaultConfigPath(),
      ),
  },
  {
    name: "applyHygienePlan",
    members: [
      ...new Set([
        ...DOCUMENT_RETIRE,
        ...PREFERENCE_MERGE,
        ...SIGNAL_WRITER,
        "appendClaimEvent",
        "buildEntityIndex",
        "mergePreferences",
        "normalizeEntityName",
        "storePreferenceEntry",
        "storePreferencePages",
      ]),
    ],
    invoke: (policy) =>
      applyHygienePlan(
        vault,
        { selected: [] } as never,
        {
          snapshotGate: hygieneGate(defaultConfigPath()),
          ...recompileOperations,
          policy,
          resolveDeviceId: () => "fixture-device",
        } as never,
      ),
  },
  {
    name: "noteOwnerGateVerdict",
    members: OWNER_GATE,
    // No owner named: the refusal still comes before the early return.
    invoke: (policy) =>
      noteOwnerGateVerdict(vault, undefined, defaultConfigPath(), processDirsEnv(), policy),
  },
  {
    name: "routeCaptureMarker",
    members: FACT_MARKERS,
    invoke: (policy) =>
      routeCaptureMarker(vault, FACT_MARKER, routeContext(policy), defaultConfigPath()),
  },
  {
    name: "previewCaptureMarker",
    members: FACT_MARKERS,
    invoke: (policy) => previewCaptureMarker(vault, FACT_MARKER, routeContext(policy)),
  },
  {
    name: "resolveNoteTarget",
    members: NOTE_WALK,
    invoke: (policy) =>
      resolveNoteTitle(vault, "[[Old]]", processDirsEnv(), defaultConfigPath(), policy),
  },
  {
    name: "captureSessionLifecycleEvent",
    members: CAPTURE,
    invoke: (policy) =>
      captureSessionLifecycleEvent(
        vault,
        {
          hook_event_name: "UserPromptSubmit",
          session_id: "session",
          prompt: "see https://example.com/a for the rule",
        },
        { policy, platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() } as never,
      ),
  },
  {
    name: "lifecycleEventNeedsDedup",
    members: CAPTURE_MARKERS,
    // An event without text: the refusal still comes before the early return.
    invoke: (policy) => lifecycleEventNeedsDedup({ hook_event_name: "Stop" }, policy),
  },
  {
    name: "saveSessionCheckpoint",
    members: CHECKPOINT,
    // No diary line and a failing signal: neither hides the missing member.
    invoke: (policy) =>
      saveSessionCheckpoint(vault, {
        policy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        sessionId: "session",
        agent: "claude",
        signals: [{ topic: "", signal: "positive", principle: "" }],
      }),
  },
  {
    name: "routeExtractedFacts",
    members: SIGNAL_WRITER,
    invoke: (policy) =>
      routeExtractedFacts(
        vault,
        {
          policy,
          host: {
            classifyDurability: () => ({ durable: true }),
            resolveDurabilityDenylist: () => [],
            writeSignal: () => {
              throw new Error("a signal was written without the lane read");
            },
          },
          facts: [{ family: "preference", text: "the same rule" }],
          agent: "a",
          now: new Date("2026-06-04T10:00:00Z"),
          sessionRef: "session#turn-1",
          dedup: new Map(),
          platformDirsEnv: processDirsEnv(),
          readDeviceId,
          configPath: defaultConfigPath(),
          env: {},
          ambientWriteback: true,
          ambientTtlDays: 7,
        } as never,
        defaultConfigPath(),
      ),
  },
  {
    name: "commitExtractedSignals",
    members: SIGNAL_COMMIT,
    invoke: async (policy) => {
      const { commitExtractedSignals } = await openRules().extraction();
      return commitExtractedSignals(
        vault,
        "session",
        { items: [] },
        { policy } as never,
        defaultConfigPath(),
      );
    },
  },
];

/** The test policy value without `member`. */
function without(member: string): never {
  const { [member]: _gone, ...rest } = testRulePolicy as unknown as Record<string, unknown>;
  return rest as never;
}

async function refusalOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (err) {
    return err;
  }
  return null;
}

for (const entry of ENTRIES) {
  describe(`${entry.name} takes its rules and claims operations from the caller`, () => {
    test("a missing policy value is refused by name and nothing is written", async () => {
      const before = tree();
      const err = await refusalOf(() => entry.invoke(undefined as never));
      expect(err).toBeInstanceOf(TypeError);
      expect((err as Error).message).toBe(
        `${entry.name} requires its policy operations from the caller; missing the policy value`,
      );
      expect(tree()).toBe(before);
    });

    for (const member of entry.members) {
      test(`a policy value without ${member} is refused by name and nothing is written`, async () => {
        const before = tree();
        const err = await refusalOf(() => entry.invoke(without(member)));
        expect(err).toBeInstanceOf(TypeError);
        expect((err as Error).message).toBe(
          `${entry.name} requires the policy operation ${member} from the caller`,
        );
        expect(tree()).toBe(before);
      });
    }
  });
}

test("the application of a hygiene plan names the missing list of merge operations", async () => {
  const before = tree();
  const run = applyHygienePlan(
    vault,
    { selected: [] } as never,
    {
      snapshotGate: hygieneGate(defaultConfigPath()),
      ...recompileOperations,
      policy: without("MERGE_POLICY_MEMBERS"),
      resolveDeviceId: () => "fixture-device",
    } as never,
  );
  await expect(run).rejects.toThrow(
    new TypeError("applyHygienePlan requires the policy fact MERGE_POLICY_MEMBERS from the caller"),
  );
  expect(tree()).toBe(before);
});

test("the basename universe names the missing set of signal states", () => {
  const { UNSTAGED_STATES: _gone, ...rest } = testRulePolicy;
  expect(() => collectAllBasenames(vault, rest as never)).toThrow(
    new TypeError("collectAllBasenames requires the policy value UNSTAGED_STATES from the caller"),
  );
});

describe("the basename universe of a pass names the missing set of signal states", () => {
  const { UNSTAGED_STATES: _gone, ...rest } = testRulePolicy;
  const policy = rest as never;
  const entries: ReadonlyArray<readonly [string, () => unknown]> = [
    ["runDoctor", () => runDoctor(vault, { policy } as never, defaultConfigPath())],
    ["applyRepair", () => applyRepair(vault, { policy } as never)],
    [
      "lintWrittenPages",
      () => lintWrittenPages(vault, ["Notes/Old.md"], { policy, readable: () => true }),
    ],
  ];
  for (const [name, run] of entries) {
    test(`${name} refuses before it reads`, () => {
      const noun = name === "lintWrittenPages" ? "value" : "fact";
      expect(run).toThrow(
        new TypeError(`${name} requires the policy ${noun} UNSTAGED_STATES from the caller`),
      );
    });
  }
});

describe("a routed fact with nothing to route", () => {
  for (const member of SIGNAL_WRITER) {
    test(`is refused without ${member} before its early return`, () => {
      expect(() =>
        routeExtractedFacts(
          vault,
          {
            policy: without(member),
            host: {
              classifyDurability: () => ({ durable: true }),
              resolveDurabilityDenylist: () => [],
              writeSignal: () => ({ id: "", path: "" }),
            },
            facts: [],
            readDeviceId,
          } as never,
          defaultConfigPath(),
        ),
      ).toThrow(
        new TypeError(
          `routeExtractedFacts requires the policy operation ${member} from the caller`,
        ),
      );
    });
  }
});

describe("the signal writer asks for what its disposition reads", () => {
  for (const member of SIGNAL_WRITER) {
    test(`a policy value without ${member} is refused by name and nothing is written`, async () => {
      const { writeSignal } = await openRules().signals();
      const before = tree();
      expect(() =>
        writeSignal(vault, { topic: "t" } as never, {
          policy: without(member),
          platformDirsEnv: processDirsEnv(),
          readDeviceId,
        }),
      ).toThrow(`writeSignal requires the policy operation ${member} from the caller`);
      expect(tree()).toBe(before);
    });
  }
});

describe("a resolution of the queue asks for the writes of its lane", () => {
  const page = "note-2026-06-04-Old";
  const { routeSignalState: _state, appendDecisionLedger: _ledger, ...neither } = testRulePolicy;

  test("a page is refused without the ledger append and needs no signal writer", () => {
    expect(() =>
      applyPendingLane(vault, page, defaultConfigSnapshotGate(), { policy: neither as never }),
    ).toThrow(
      new TypeError(
        "applyPendingLane requires the policy operation appendDecisionLedger from the caller",
      ),
    );
    const { appendDecisionLedger } = testRulePolicy;
    expect(() =>
      applyPendingLane(vault, page, defaultConfigSnapshotGate(), {
        policy: { appendDecisionLedger },
      }),
    ).toThrow(PendingSignalNotFoundError);
  });

  test("a preview writes nothing and reads neither, for a page and for a signal", () => {
    const before = tree();
    for (const id of [page, "sig-2026-06-04-x"]) {
      expect(() =>
        applyPendingLane(vault, id, defaultConfigSnapshotGate(), { dryRun: true }),
      ).toThrow(PendingSignalNotFoundError);
      expect(() =>
        rejectPendingLane(vault, id, "no", defaultConfigSnapshotGate(), { dryRun: true }),
      ).toThrow(PendingSignalNotFoundError);
    }
    expect(tree()).toBe(before);
  });
});
