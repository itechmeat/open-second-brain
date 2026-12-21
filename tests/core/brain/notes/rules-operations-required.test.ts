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

import { applyDedupCandidates } from "../../../../src/cli/brain/verbs/page-dedup.ts";
import { retireDocumentCopies } from "../../../../src/core/brain/document-retire.ts";
import { applyRepair } from "../../../../src/core/brain/doctor/repair.ts";
import { runDoctor } from "../../../../src/core/brain/doctor/run.ts";
import { applyMarkerWritebacks } from "../../../../src/core/brain/notes/marker-writeback.ts";
import { scanInline } from "../../../../src/core/brain/notes/inline-scan.ts";
import {
  NOTE_WALK_POLICY_MEMBERS,
  resolveNoteRoots,
  tensionNoteWalk,
} from "../../../../src/core/brain/notes/note-walk.ts";
import {
  applyPendingLane,
  listPendingLane,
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
  WIKILINK_RETARGET_POLICY_MEMBERS,
  basenameCollides,
  retargetWikilinks,
} from "../../../../src/core/brain/notes/wikilink-retarget.ts";
import { buildTodayDashboard } from "../../../../src/core/brain/temporal/today-dashboard.ts";
import { openClaims } from "../../../../src/core/claims/index.ts";
import { openRules } from "../../../../src/core/rules/index.ts";
import { applyHygienePlan } from "../../../../src/core/upkeep/hygiene/apply.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { defaultConfigSnapshotGate } from "../../../../src/core/snapshots/snapshot-gate.ts";
import { mergePage } from "../../../../src/core/upkeep/page-dedup.ts";
import { lintWrittenPages } from "../../../../src/core/upkeep/page-lint.ts";
import { auditStaleDependencies } from "../../../../src/core/upkeep/stale-dependency.ts";
import { DECLARED_SKILL_PROPOSALS } from "../../../../src/core/surface/skill-proposals.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";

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

/** Every file under the temporary root with its bytes, in path order. */
function tree(): string {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).toSorted((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else out.push(`${relative(tmp, abs)} ${readFileSync(abs, "utf8")}`);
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

const ADVISORY_READS = [
  "signalPageRaw",
  "storePagesIn",
  "parsePreference",
  "parsePreferenceMeta",
  "parseSignal",
  "parseStoreSignal",
];
const RETIRED_READS = ["storeRetiredRecords", "parseRetired"];
const RESOLUTION = ["appendDecisionLedger", "routeSignalState"];
const FACT_MARKERS = [
  "writeSignal",
  "deriveFact",
  "DeriveFactError",
  "parseDeriveFactInput",
  "resolvePreferenceSlug",
  "writePreference",
  "memoryPageExists",
];

const ENTRIES: ReadonlyArray<Entry> = [
  {
    name: "retargetWikilinks",
    members: WIKILINK_RETARGET_POLICY_MEMBERS,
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
    members: WIKILINK_RETARGET_POLICY_MEMBERS,
    invoke: (policy) => mergePage(vault, "pref-b", "pref-a", defaultConfigPath(), policy),
  },
  {
    name: "applyDedupCandidates",
    members: WIKILINK_RETARGET_POLICY_MEMBERS,
    invoke: (policy) =>
      applyDedupCandidates(
        vault,
        [{ key: "t", canonical: { id: "pref-a" }, secondaries: [{ id: "pref-b" }] }] as never,
        defaultConfigPath(),
        policy,
      ),
  },
  {
    name: "retireDocumentCopies",
    members: WIKILINK_RETARGET_POLICY_MEMBERS,
    invoke: (policy) =>
      retireDocumentCopies(vault, [{ path: "Brain/x.md", canonical: "Brain/y.md" }], {
        policy,
        configPath: defaultConfigPath(),
        platformDirsEnv: processDirsEnv(),
      } as never),
  },
  {
    name: "applyMarkerWritebacks",
    members: [
      ...NOTE_WALK_POLICY_MEMBERS,
      "loadGuardrailsConfigSafe",
      "loadSchemaPack",
      "governCallerNamedWritePath",
      "GovernedPathWriteRefusedError",
      "assignNoteAttribute",
      "AttributeVocabularyError",
      "readAttributes",
      "validateAttributeAssignment",
    ],
    invoke: (policy) =>
      applyMarkerWritebacks(vault, {
        policy,
        platformDirsEnv: processDirsEnv(),
        files: ["Notes/Old.md"],
        apply: true,
        agent: "fixture-agent",
        configPath: defaultConfigPath(),
      }),
  },
  {
    name: "scanInline",
    members: [...NOTE_WALK_POLICY_MEMBERS, ...FACT_MARKERS],
    invoke: (policy) =>
      scanInline(vault, {
        policy,
        platformDirsEnv: processDirsEnv(),
        skillProposals: DECLARED_SKILL_PROPOSALS,
        agent: "fixture-agent",
        paths: ["Notes"],
        configPath: defaultConfigPath(),
      }),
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
    members: ["loadNotesConfigSafe", "loadVaultMap", "resolveTokens"],
    invoke: (policy) =>
      resolveNoteRoots(vault, defaultConfigPath(), processDirsEnv(), policy, ["Notes"]),
  },
  {
    name: "tensionNoteWalk",
    members: ["loadVaultMap", "resolveTokens"],
    invoke: (policy) => tensionNoteWalk(policy),
  },
  {
    name: "buildTodayDashboard",
    members: NOTE_WALK_POLICY_MEMBERS,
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
    members: ["storeRecordPages"],
    invoke: (policy) => lintWrittenPages(vault, ["Notes/Old.md"], { policy, readable: () => true }),
  },
  {
    name: "auditStaleDependencies",
    members: RETIRED_READS,
    invoke: (policy) => auditStaleDependencies(vault, { policy }),
  },
  {
    name: "runDoctor",
    members: ["storeRecordPages", ...RETIRED_READS],
    invoke: (policy) => runDoctor(vault, { policy } as never, defaultConfigPath()),
  },
  {
    name: "applyRepair",
    members: ["storeRecordPages"],
    invoke: (policy) => applyRepair(vault, { policy } as never),
  },
  {
    name: "applyHygienePlan",
    members: WIKILINK_RETARGET_POLICY_MEMBERS,
    invoke: (policy) =>
      applyHygienePlan(
        vault,
        { selected: [] } as never,
        {
          policy,
          resolveDeviceId: () => "fixture-device",
        } as never,
      ),
  },
  {
    name: "routeExtractedFacts",
    members: ["resolveWriteApprovalLane"],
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
    members: ["resolveWriteApprovalLane"],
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

test("the basename universe names the missing set of signal states", () => {
  const { UNSTAGED_STATES: _gone, ...rest } = testRulePolicy;
  expect(() => collectAllBasenames(vault, rest as never)).toThrow(
    new TypeError("collectAllBasenames requires the policy value UNSTAGED_STATES from the caller"),
  );
});
