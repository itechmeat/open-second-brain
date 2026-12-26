/**
 * Every notes envelope that reads policy operations from its caller
 * refuses a missing policy value, and one that lacks a member it reads,
 * with a `TypeError` naming that member, before any read or write: never
 * a client refusal, a default or a permissive verdict. A fault the
 * policy value raises inside the path check is not turned into a refusal
 * of the path either.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { CreateNoteError } from "../../../../src/core/paths/index.ts";
import { createNote, resolveNoteTarget } from "../../../../src/core/brain/notes/create-note.ts";
import {
  IDENTITY_STRENGTH,
  REPAIR_CONFIRM_PHRASE,
  runRepairLane,
} from "../../../../src/core/brain/link-graph/repair-lane.ts";
import { openPolicy } from "../../../../src/core/brain/policy/index.ts";
import { folderLifecycle } from "../../../../src/core/brain/notes/folder-lifecycle.ts";
import { openNotes } from "../../../../src/core/brain/notes/index.ts";
import { NOTE_LIFECYCLE_ACTION } from "../../../../src/core/paths/index.ts";
import { noteLifecycle } from "../../../../src/core/brain/notes/lifecycle.ts";
import {
  requireScaffoldPolicy,
  scaffoldStub,
} from "../../../../src/core/brain/notes/scaffold-stub.ts";
import { applyWriteBatch } from "../../../../src/core/brain/notes/write-batch.ts";
import { writeBatchPrivacy } from "../../../../src/core/brain/notes/write-batch-privacy.ts";
import {
  approveSession,
  openArtifactSession,
  submitToSession,
} from "../../../../src/core/brain/notes/write-session/engine.ts";
import {
  dispatchSubmit,
  openPanelSession,
  submitToPanelSession,
} from "../../../../src/core/brain/notes/write-session/panel.ts";
import { defaultConfigPath, readDeviceId } from "../../../../src/core/config.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { noteRefreshOperations } from "../../../../src/core/search/post-write-refresh.ts";
import { NOTE_LIFECYCLE_EFFECTS } from "../../../helpers/destructive-effects.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { searchOperations } from "../../../helpers/search-ports.ts";

const { scanInline } = await openNotes().markerScan();
const { applyMarkerWritebacks } = await openNotes().markerWriteback();

const NOW = "2026-06-04T10:00:00.000Z";
const GOOD = ["---", "kind: note", "---", "", "# Decision record", "", "We adopt it."].join("\n");

// The members each envelope reads, written out here rather than imported,
// so a list in the source that omits one fails.
const TARGET_MEMBERS = [
  "resolveVaultScopeAt",
  "inspectPathAt",
  "checkWriteBinding",
  "viewFolderRefusalWith",
];
const LIFECYCLE_MEMBERS = [
  ...TARGET_MEMBERS,
  "matchScope",
  "mayDescend",
  "pathCovers",
  "rewriteStorePreference",
  "storePreferencePages",
];
const WRITE_MEMBERS = [
  ...TARGET_MEMBERS,
  "loadIntegrityConfigSafe",
  "loadPermissionsDocumentFor",
  "appendDecisionLedger",
  "refuseCrossOwnerWrite",
  "resolveWriteApprovalLane",
  "decideWriteDisposition",
  "loadSchemaPack",
];
const BATCH_MEMBERS = [
  ...WRITE_MEMBERS,
  "applyEvidencePrivacy",
  "appendApplyEvidence",
  "isApplyEvidenceTargetPresent",
  "refuseDocumentDeny",
];
const NOTE_WALK_MEMBERS = [
  "loadVaultMap",
  "resolveTokens",
  "getBrainSettingAt",
  "carryOverBrainSetting",
  "loadNotesConfigSafe",
  "resolveVaultScopeAt",
  "matchScope",
  "mayDescend",
  "pathCovers",
];
const SCAFFOLD_MEMBERS = [
  ...WRITE_MEMBERS,
  "getBrainSettingAt",
  "carryOverBrainSetting",
  "loadNotesConfigSafe",
  "loadVaultMap",
  "resolveTokens",
  "matchScope",
  "mayDescend",
  "pathCovers",
];
const MARKER_WRITEBACK_MEMBERS = [
  ...NOTE_WALK_MEMBERS,
  "loadGuardrailsConfigSafe",
  "loadSchemaPack",
  "assignNoteAttribute",
  "AttributeVocabularyError",
  "readAttributes",
  "validateAttributeAssignment",
  "governCallerNamedWritePath",
  "GovernedPathWriteRefusedError",
];
const SCAN_INLINE_MEMBERS = [
  ...NOTE_WALK_MEMBERS,
  "writeSignal",
  "deriveFact",
  "DeriveFactError",
  "parseDeriveFactInput",
  "resolvePreferenceSlug",
  "writePreference",
  "memoryPageExists",
  "loadPermissionsDocumentFor",
  "resolveWriteApprovalLane",
  "appendDecisionLedger",
  "loadIntegrityConfigForWrite",
  "loadIntegrityConfigSafe",
  "loadSchemaPack",
  "mergeFrontmatterTiered",
  "FrontmatterTierConflictError",
];

const POLICY_OPERATIONS_CONFIG = [
  "schema_version: 1",
  "primary_agent: null",
  "dream:",
  "  candidate_threshold: 3",
  "  unconfirmed_window_days: 14",
  "  contradiction_window_days: 14",
  "retire:",
  "  stale_evidence_days: 90",
  "confidence:",
  "  low_max_applied: 2",
  "  medium_min: 0.40",
  "  high_min: 0.75",
  "snapshots:",
  "  retention_count: 10",
  "schema:",
  "  page_types: [paper]",
  "  attributes:",
  "    - paper.status=reading status",
  "notes:",
  "  read_paths:",
  "    - Notes",
  "guardrails:",
  "  marker_writeback: true",
].join("\n");

let tmp: string;
let vault: string;

/** A note with real work for both envelopes: a feedback marker and a set marker. */
function seedPolicyOperationsWork(): void {
  writeFileSync(join(vault, "Brain", "_brain.yaml"), `${POLICY_OPERATIONS_CONFIG}\n`, "utf8");
  writeFileSync(
    join(vault, "Notes", "Journal.md"),
    [
      "@o2b feedback positive topic=policy-check principle=p",
      "@o2b set note=paper field=status value=queued",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(vault, "Notes", "paper.md"),
    ["---", "type: paper", "title: A Paper", "---", "", "# A Paper", "", "body", ""].join("\n"),
    "utf8",
  );
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-policy-required-"));
  vault = join(tmp, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(vault, "Notes"), { recursive: true });
  writeFileSync(join(vault, "Notes", "Old.md"), "body\n");
  writeFileSync(join(vault, "Notes", "Ref.md"), "see [[Notes/Old]]\n");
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

/** The test policy value without `member`. */
function without(member: string): Record<string, unknown> {
  const { [member]: _gone, ...rest } = testRulePolicy as unknown as Record<string, unknown>;
  return rest;
}

/** One envelope, called with `policy` in place of the caller's value. */
interface Envelope {
  readonly name: string;
  readonly members: ReadonlyArray<string>;
  /** Anything the call needs in place before it, such as an open session. */
  readonly prepare?: () => string;
  readonly invoke: (policy: unknown, id: string) => unknown;
}

const ENVELOPES: ReadonlyArray<Envelope> = [
  {
    name: "resolveNoteTarget",
    members: TARGET_MEMBERS,
    invoke: (policy) =>
      resolveNoteTarget(
        vault,
        "Notes/New.md",
        processDirsEnv(),
        defaultConfigPath(),
        policy as Parameters<typeof resolveNoteTarget>[4],
      ),
  },
  {
    name: "createNote",
    members: WRITE_MEMBERS,
    invoke: (policy) =>
      createNote(vault, {
        policy: policy as Parameters<typeof createNote>[1]["policy"],
        platformDirsEnv: processDirsEnv(),
        path: "Notes/New.md",
        content: "x",
        configPath: defaultConfigPath(),
      }),
  },
  {
    name: "applyWriteBatch",
    members: BATCH_MEMBERS,
    invoke: (policy) =>
      applyWriteBatch(vault, [{ kind: "create_note", path: "Notes/New.md", content: "x" }], {
        policy: policy as Parameters<typeof applyWriteBatch>[2]["policy"],
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      }),
  },
  {
    name: "writeBatchPrivacy",
    members: [...TARGET_MEMBERS, "applyEvidencePrivacy"],
    invoke: (policy) =>
      writeBatchPrivacy(
        vault,
        [{ kind: "append_note", path: "Notes/Old.md", content: "x" }],
        undefined,
        undefined,
        processDirsEnv(),
        defaultConfigPath(),
        policy as Parameters<typeof writeBatchPrivacy>[6],
      ),
  },
  {
    name: "noteLifecycle",
    members: LIFECYCLE_MEMBERS,
    invoke: (policy) =>
      noteLifecycle(
        vault,
        {
          refreshSpawn: async () => {},
          refresh: noteRefreshOperations(searchOperations),
          policy: policy as Parameters<typeof noteLifecycle>[1]["policy"],
          platformDirsEnv: processDirsEnv(),
          protectToOwner: restrictToOwner,
          action: NOTE_LIFECYCLE_ACTION.move,
          path: "Notes/Old.md",
          to: "Archive/Old.md",
          apply: true,
          configPath: defaultConfigPath(),
        } as Parameters<typeof noteLifecycle>[1],
        NOTE_LIFECYCLE_EFFECTS,
      ),
  },
  {
    name: "folderLifecycle",
    members: LIFECYCLE_MEMBERS,
    invoke: (policy) =>
      folderLifecycle(vault, {
        refreshSpawn: async () => {},
        refresh: noteRefreshOperations(searchOperations),
        policy: policy as Parameters<typeof folderLifecycle>[1]["policy"],
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        action: NOTE_LIFECYCLE_ACTION.moveFolder,
        path: "Notes",
        to: "Archive",
        apply: true,
        configPath: defaultConfigPath(),
      } as Parameters<typeof folderLifecycle>[1]),
  },
  {
    name: "scaffoldStub",
    members: SCAFFOLD_MEMBERS,
    invoke: (policy) =>
      scaffoldStub(vault, {
        policy: policy as Parameters<typeof scaffoldStub>[1]["policy"],
        platformDirsEnv: processDirsEnv(),
        target: "Notes/Ghost",
        apply: true,
        configPath: defaultConfigPath(),
      }),
  },
  {
    name: "applyMarkerWritebacks",
    members: MARKER_WRITEBACK_MEMBERS,
    prepare: () => {
      seedPolicyOperationsWork();
      return "";
    },
    invoke: (policy) =>
      applyMarkerWritebacks(vault, {
        policy: policy as Parameters<typeof applyMarkerWritebacks>[1]["policy"],
        configPath: defaultConfigPath(),
        platformDirsEnv: processDirsEnv(),
        files: ["Notes/Journal.md"],
        apply: true,
        agent: "fixture-agent",
        now: new Date(NOW),
      }),
  },
  {
    name: "scanInline",
    members: SCAN_INLINE_MEMBERS,
    prepare: () => {
      seedPolicyOperationsWork();
      return "";
    },
    invoke: (policy) =>
      scanInline(vault, {
        policy: policy as Parameters<typeof scanInline>[1]["policy"],
        configPath: defaultConfigPath(),
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        agent: "fixture-agent",
        now: new Date(NOW),
        dryRun: false,
        paths: ["Notes"],
        skillProposals: {
          draft: () => {
            throw new Error("scanInline policy check did not refuse first");
          },
          preview: () => {
            throw new Error("scanInline policy check did not refuse first");
          },
        },
      }),
  },
  {
    name: "runRepairLane",
    members: SCAFFOLD_MEMBERS,
    invoke: (policy) =>
      runRepairLane(
        vault,
        [
          {
            source: "Notes/Old.md",
            target: "Notes/Ghost.md",
            strength: IDENTITY_STRENGTH.explicitReference,
            confidence: 0.9,
            reason: "test",
          },
        ],
        {
          policy: policy as Parameters<typeof runRepairLane>[2]["policy"],
          platformDirsEnv: processDirsEnv(),
          apply: true,
          confirm: REPAIR_CONFIRM_PHRASE,
          scaffoldMissingTargets: true,
          scaffold: { requireScaffoldPolicy, scaffoldStub },
          configPath: defaultConfigPath(),
        },
      ),
  },
  {
    name: "submitToSession",
    members: ["checkWriteBinding", "loadSchemaPack", "primarySourcePage"],
    prepare: () =>
      openArtifactSession(vault, {
        readDeviceId,
        agent: "fixture-agent",
        targetPath: "Brain/notes/adr.md",
        now: NOW,
      }).session_id,
    invoke: (policy, id) =>
      submitToSession(
        vault,
        {
          sessionId: id,
          artifact: GOOD,
          now: NOW,
          policy: policy as Parameters<typeof submitToSession>[1]["policy"],
        },
        defaultConfigPath(),
      ),
  },
  {
    name: "approveSession",
    members: ["checkWriteBinding", "primarySourcePage"],
    prepare: () => {
      const id = openArtifactSession(vault, {
        readDeviceId,
        agent: "fixture-agent",
        targetPath: "Brain/notes/adr.md",
        requireReview: true,
        now: NOW,
      }).session_id;
      const parked = submitToSession(
        vault,
        { sessionId: id, artifact: GOOD, now: NOW, policy: testRulePolicy },
        defaultConfigPath(),
      );
      expect(parked.status).toBe("needs-review");
      return id;
    },
    invoke: (policy, id) =>
      approveSession(
        vault,
        {
          sessionId: id,
          now: NOW,
          policy: policy as Parameters<typeof approveSession>[1]["policy"],
        },
        defaultConfigPath(),
      ),
  },
  {
    name: "submitToPanelSession",
    members: ["checkWriteBinding", "primarySourcePage"],
    prepare: () =>
      openPanelSession(vault, {
        readDeviceId,
        agent: "fixture-agent",
        topic: "Adopt sessions",
        now: NOW,
      }).session_id,
    invoke: (policy, id) =>
      submitToPanelSession(
        vault,
        {
          sessionId: id,
          text: "Feasible.",
          now: NOW,
          policy: policy as Parameters<typeof submitToPanelSession>[1]["policy"],
        },
        defaultConfigPath(),
      ),
  },
  {
    name: "dispatchSubmit",
    members: ["checkWriteBinding", "loadSchemaPack", "primarySourcePage"],
    prepare: () =>
      openArtifactSession(vault, {
        readDeviceId,
        agent: "fixture-agent",
        targetPath: "Brain/notes/adr.md",
        now: NOW,
      }).session_id,
    invoke: (policy, id) =>
      dispatchSubmit(vault, {
        configPath: defaultConfigPath(),
        sessionId: id,
        text: GOOD,
        now: NOW,
        policy: policy as Parameters<typeof dispatchSubmit>[1]["policy"],
      }),
  },
];

/** The refusal of one call, awaited when the envelope is asynchronous. */
async function refusalOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (err) {
    return err;
  }
  return null;
}

for (const envelope of ENVELOPES) {
  describe(`${envelope.name} takes its policy operations from the caller`, () => {
    test("a missing policy value is refused by name and nothing is written", async () => {
      const id = envelope.prepare?.() ?? "";
      const before = tree();
      const err = await refusalOf(() => envelope.invoke(undefined, id));
      expect(err).toBeInstanceOf(TypeError);
      expect((err as Error).message).toBe(
        `${envelope.name} requires its policy operations from the caller; missing the policy value`,
      );
      expect(tree()).toBe(before);
    });

    for (const member of envelope.members) {
      test(`a policy value without ${member} is refused by name and nothing is written`, async () => {
        const id = envelope.prepare?.() ?? "";
        const before = tree();
        const err = await refusalOf(() => envelope.invoke(without(member), id));
        expect(err).toBeInstanceOf(TypeError);
        expect((err as Error).message).toBe(
          `${envelope.name} requires the policy operation ${member} from the caller`,
        );
        expect(tree()).toBe(before);
      });
    }
  });
}

test("runRepairLane names a missing policy operation before the vault guard answers", async () => {
  const operator = openPolicy({
    vault,
    configPath: defaultConfigPath(),
    deviceProvider: () => "device-a",
  });
  (await operator.freeze()).freezeVault({ agent: "operator" });
  operator.close();
  const lane = ENVELOPES.find((envelope) => envelope.name === "runRepairLane")!;
  const complete = await refusalOf(() => lane.invoke(testRulePolicy, ""));
  expect((complete as Error).message).toContain("frozen");
  const partial = await refusalOf(() => lane.invoke(without("mayDescend"), ""));
  expect(partial).toBeInstanceOf(TypeError);
  expect((partial as Error).message).toBe(
    "runRepairLane requires the policy operation mayDescend from the caller",
  );
});

describe("the path check keeps a fault of the policy value a fault", () => {
  const faulty = {
    ...testRulePolicy,
    inspectPathAt: () => {
      throw new TypeError("inspectPathAt fault");
    },
  };

  test("resolveNoteTarget rethrows it rather than refusing the path", () => {
    let err: unknown = null;
    try {
      resolveNoteTarget(vault, "Notes/New.md", processDirsEnv(), defaultConfigPath(), faulty);
    } catch (caught) {
      err = caught;
    }
    expect(err).toBeInstanceOf(TypeError);
    expect(err).not.toBeInstanceOf(CreateNoteError);
    expect((err as Error).message).toBe("inspectPathAt fault");
  });

  test("a traversal the path check refuses is still a refusal of the path", () => {
    expect(() =>
      resolveNoteTarget(
        vault,
        "Notes/../../Escape.md",
        processDirsEnv(),
        defaultConfigPath(),
        testRulePolicy,
      ),
    ).toThrow(CreateNoteError);
  });

  test("folderLifecycle rethrows it and moves nothing", async () => {
    const before = tree();
    const err = await refusalOf(() =>
      folderLifecycle(vault, {
        refreshSpawn: async () => {},
        refresh: noteRefreshOperations(searchOperations),
        policy: faulty,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        action: NOTE_LIFECYCLE_ACTION.moveFolder,
        path: "Notes",
        to: "Archive",
        apply: true,
        configPath: defaultConfigPath(),
      } as Parameters<typeof folderLifecycle>[1]),
    );
    expect(err).toBeInstanceOf(TypeError);
    expect((err as Error).message).toBe("inspectPathAt fault");
    expect(tree()).toBe(before);
  });
});
