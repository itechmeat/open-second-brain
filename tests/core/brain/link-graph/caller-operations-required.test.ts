/**
 * Every link graph operation, and every reader that takes the link graph
 * from its caller, refuses a missing policy value and one that lacks a
 * member it reads with a `TypeError` naming that member, before any read
 * or write. The vault each case passes throws on any use, so a read ahead
 * of the refusal fails the case with another error.
 */
import { describe, expect, test } from "bun:test";

import { applyRepair } from "../../../../src/core/brain/doctor/repair.ts";
import { runDoctor } from "../../../../src/core/brain/doctor/run.ts";
import { collectExplorerData } from "../../../../src/core/brain/temporal/explorer.ts";
import { UNFILTERED_ARTIFACT_REFS } from "../../../../src/core/brain/artifact-ref-view.ts";
import { openLinkGraph } from "../../../../src/core/brain/link-graph/index.ts";
import { collectDigestData } from "../../../../src/core/delivery/digest-collect.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { auditStaleDependencies } from "../../../../src/core/upkeep/stale-dependency.ts";
import { readBacklinks } from "../../../../src/mcp/resources-backlink-readers.ts";
import { linkGraphSettings } from "../../../helpers/policy-capabilities.ts";
import { doctorRulePolicy } from "../../../helpers/doctor-policy.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";

const {
  REPAIR_CONFIRM_PHRASE,
  auditMoc,
  buildBacklinkIndex,
  buildConceptCluster,
  collectRepairCandidatesWithRefusals,
  createIdeaHubStager,
  evaluateGraphHoldouts,
  findUnlinkedMentions,
  runOrphanRepair,
  runRepairLane,
  scanOrphanedSessionRefs,
} = await openLinkGraph().groups(
  "backlinks",
  "conceptCluster",
  "hubs",
  "mocAudit",
  "orphanRepair",
  "repairLane",
  "sessionRefs",
  "unlinked",
);

const NOW = new Date("2026-06-04T10:00:00.000Z");
const CONFIG = "unused.yaml";
/** A vault no code can use: reading any property of it fails the case. */
const VAULT = new Proxy(
  {},
  {
    get(_, key) {
      throw new Error(`the vault was read (${String(key)}) before the refusal`);
    },
  },
) as unknown as string;

/** One operation, the members it reads from its caller, and a call with `policy` in their place. */
interface Consumer {
  readonly name: string;
  /** Written out here rather than imported, so a list in the source that omits one fails. */
  readonly members: ReadonlyArray<string>;
  readonly full?: object;
  readonly run: (policy: never) => unknown;
}

const PAGE = ["storePagesIn"];
const PREFERENCE_PAGES = ["storePageInPreferenceFolders", "storePagesIn"];
const SESSION = ["storeMemoryRead", "parseSignal"];
const ENTITY_SCOPE = ["vaultPageInStatusScope", "ENTITY_STATUS_SCOPE"];
const INDEX = ["buildBacklinkIndex", "storePagesIn"];
const DOCTOR = [
  ...INDEX,
  ...SESSION,
  "collectKnownSessionIds",
  "scanOrphanedSessionRefs",
  "ORPHAN_SESSION_SITE",
];

const CONSUMERS: ReadonlyArray<Consumer> = [
  {
    name: "buildBacklinkIndex",
    members: PAGE,
    run: (policy) => buildBacklinkIndex(VAULT, undefined, { policy }),
  },
  {
    name: "findUnlinkedMentions",
    members: PREFERENCE_PAGES,
    run: (policy) => findUnlinkedMentions(VAULT, "pref-a", { policy }),
  },
  {
    name: "buildConceptCluster",
    members: PREFERENCE_PAGES,
    run: (policy) => buildConceptCluster(VAULT, "pref-a", { policy, nowMs: NOW.getTime() }),
  },
  {
    name: "auditMoc",
    members: PREFERENCE_PAGES,
    run: (policy) =>
      auditMoc(VAULT, "pref-a", { policy, configPath: CONFIG, settings: linkGraphSettings }),
  },
  {
    name: "scanOrphanedSessionRefs",
    members: SESSION,
    run: (policy) =>
      scanOrphanedSessionRefs(
        VAULT,
        { ids: new Set(), uncertain: [] } as never,
        { site: "test", uncertain: [] } as never,
        policy,
      ),
  },
  {
    name: "runOrphanRepair",
    members: [...SESSION, "routeSignalState", "readLogSnapshot"],
    run: (policy) => runOrphanRepair(VAULT, { policy, nowMs: NOW.getTime() } as never),
  },
  {
    name: "evaluateGraphHoldouts",
    members: ENTITY_SCOPE,
    run: (policy) => evaluateGraphHoldouts(VAULT, [], policy),
  },
  {
    name: "createIdeaHubStager",
    members: ENTITY_SCOPE,
    full: linkGraphSettings,
    run: (policy) => createIdeaHubStager(CONFIG, policy),
  },
  {
    name: "collectRepairCandidatesWithRefusals",
    members: [...PAGE, ...ENTITY_SCOPE],
    run: (policy) => collectRepairCandidatesWithRefusals(VAULT, { policy }),
  },
  {
    name: "runRepairLane",
    members: ["requireScaffoldPolicy", "scaffoldStub"],
    full: { requireScaffoldPolicy: () => {}, scaffoldStub: () => {} },
    run: (scaffold) =>
      runRepairLane(VAULT, [], {
        policy: testRulePolicy,
        configPath: CONFIG,
        platformDirsEnv: processDirsEnv(),
        apply: true,
        confirm: REPAIR_CONFIRM_PHRASE,
        scaffoldMissingTargets: true,
        scaffold,
      }),
  },
  {
    name: "collectExplorerData",
    members: INDEX,
    run: (policy) => collectExplorerData(VAULT, { policy } as never),
  },
  {
    name: "auditStaleDependencies",
    members: INDEX,
    run: (policy) => auditStaleDependencies(VAULT, { policy, now: NOW } as never),
  },
  {
    name: "collectDigestData",
    members: INDEX,
    run: (policy) =>
      collectDigestData(
        VAULT,
        NOW,
        NOW,
        undefined,
        UNFILTERED_ARTIFACT_REFS,
        (policy as { readonly storePagesIn: never } | undefined)?.storePagesIn as never,
        CONFIG,
        policy,
      ),
  },
  {
    name: "runDoctor",
    members: DOCTOR,
    full: doctorRulePolicy,
    run: (policy) => runDoctor(VAULT, { policy, now: NOW, env: {} } as never, CONFIG),
  },
  {
    name: "applyRepair",
    members: DOCTOR,
    full: doctorRulePolicy,
    run: (policy) => applyRepair(VAULT, { policy, env: {}, dryRun: false } as never),
  },
];

/** What `run` throws, as its class and its message. */
function refusalOf(run: () => unknown): readonly [boolean, string] {
  try {
    run();
  } catch (error) {
    return [error instanceof TypeError, String((error as Error).message)];
  }
  return [false, "no refusal"];
}

describe("the operations a link graph consumer reads from its caller are required", () => {
  for (const { name, members, full = testRulePolicy, run } of CONSUMERS) {
    test(`${name} refuses a missing policy value before any read`, () => {
      const [typed, message] = refusalOf(() => run(undefined as never));
      expect([typed, message]).toEqual([true, expect.stringContaining(name)]);
    });
    for (const member of members) {
      test(`${name} refuses a policy value without ${member} before any read`, () => {
        const partial: Record<string, unknown> = { ...full };
        expect(member in partial).toBe(true);
        delete partial[member];
        const [typed, message] = refusalOf(() => run(partial as never));
        expect([typed, message]).toEqual([true, expect.stringContaining(member)]);
      });
    }
  }
});

describe("the hub thresholds are asked for before any page is read", () => {
  const SETTINGS = [
    "loadBrainConfig",
    "resolveLinkGraph",
    "BRAIN_LINK_GRAPH_DEFAULTS",
    "DEFAULT_BRAIN_CONFIG",
  ];
  const { ENTITY_STATUS_SCOPE, vaultPageInStatusScope } = testRulePolicy;
  const readers: Readonly<Record<string, (settings: never) => unknown>> = {
    auditMoc: (settings) =>
      auditMoc(VAULT, "pref-a", { policy: testRulePolicy, configPath: CONFIG, settings }),
    createIdeaHubStager: (settings) =>
      createIdeaHubStager(CONFIG, {
        ...(settings as object),
        ENTITY_STATUS_SCOPE,
        vaultPageInStatusScope,
      } as never),
  };
  for (const [name, run] of Object.entries(readers)) {
    for (const member of SETTINGS) {
      test(`${name} refuses settings without ${member}`, () => {
        const partial: Record<string, unknown> = { ...linkGraphSettings };
        expect(member in partial).toBe(true);
        delete partial[member];
        const [typed, message] = refusalOf(() => run(partial as never));
        expect([typed, message]).toEqual([true, expect.stringContaining(member)]);
      });
    }
  }
});

describe("the backlink resource takes the index from its context", () => {
  for (const member of INDEX) {
    test(`a context without ${member} is refused by name`, () => {
      const partial: Record<string, unknown> = { ...testRulePolicy };
      delete partial[member];
      const context = {
        policy: partial,
        get vault(): string {
          throw new Error("the vault was read before the refusal");
        },
      };
      const view = { ownerScope: undefined, refs: UNFILTERED_ARTIFACT_REFS };
      const [typed, message] = refusalOf(() =>
        readBacklinks(context as never, "uri", "pref-a", view as never),
      );
      expect([typed, message]).toEqual([true, expect.stringContaining(member)]);
    });
  }
});
