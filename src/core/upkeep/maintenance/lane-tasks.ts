/**
 * The maintenance lane's task list, built once for both front doors
 * (`o2b brain maintenance run` and the `brain_maintenance` MCP tool).
 *
 * The two surfaces carried the same four task bodies inline, and the
 * copies drifted. This builder owns them now: the four built-ins in their
 * registration order ({@link LANE_TASKS}), then the install-owned custom
 * tasks the machine config declares, when the master switch is on. What
 * differs per surface arrives by injection: the per-task safeguard (built
 * lazily, so each deadline starts when its task starts), the abort
 * signal, the progress sink and the spend banner.
 *
 * `taskNames` is the registered vocabulary both surfaces validate
 * `--retry`/`retry_tasks` against, and `custom.errors` carries every
 * refused declaration by name for the surface to report.
 */

import {
  openDream,
  type DreamAgentHost,
  type DreamPlace,
  type DreamProcess,
} from "../../dream/index.ts";
import type { DreamHostAtStart } from "./dream-pass-steps.ts";
import { openTopics } from "../../topics/index.ts";
import { openBoard, type BoardStoreSource } from "../../board/index.ts";
import type { DestructiveSnapshotGate } from "../../brain/types.ts";
import { appendMetric } from "../../audit/metrics.ts";
import type { ProgressSink } from "../../answers/progress.ts";
import type { Safeguard } from "../../brain/policy/index.ts";
import { isoSecondAt, requireOperationFacts, requirePolicyOperations } from "../../paths/index.ts";
import type { EmbeddingSpendPreview, ResolvedSearchConfig } from "../../search/index.ts";
import {
  createCustomLaneTask,
  requireCustomTaskSettings,
  resolveCustomTasks,
  type CustomTaskResolution,
} from "./custom-tasks.ts";
import {
  LANE_TASK,
  MaintenanceTaskSkipped,
  type LaneTaskId,
  type MaintenanceTask,
} from "./lane.ts";
import { createLaneReindex, type LaneReindex } from "./reindex-task.ts";
import {
  requireRelinkOperations,
  runRelinkAnchors,
  type RelinkAnchorsReport,
} from "./relink-anchors-task.ts";
import type { BoardHost, OwnerProtection, PlatformDirsEnv, LaneTask } from "../../paths/index.ts";
import type {
  CustomCommand,
  CustomTaskRunner,
  CustomTaskSettingsPort,
  RelinkAnchorsPort,
} from "../ports.ts";
import type { SearchGroupsOf } from "../../search/index.ts";

export interface LaneTaskBuildOptions {
  /** The policy operations the module reads from its caller. */
  readonly policy: import("../../rules/index.ts").RuleCallerPort;
  /** What the link repair of the signals reads of the claims and the rules. */
  readonly relinkOperations: RelinkAnchorsPort;
  /**
   * Builds the gate of the recovery point the clusters task takes before it
   * removes notes. Asked once in every run of the task: a gate kept across
   * runs would let a later run remove behind the point of an earlier one.
   */
  readonly newSnapshotGate: () => DestructiveSnapshotGate;
  /** Whether the operator lets the lane embed, read from the configuration it is handed. */
  readonly maintenanceEmbeddings: (configPath: string) => boolean;
  /** The switch of the custom tasks and its names. */
  readonly customTaskSettings: CustomTaskSettingsPort;
  /** Builds the runner of the commands a resolution holds; required without any command too. */
  readonly customTaskRunner: (resolution: {
    readonly specs: ReadonlyArray<CustomCommand>;
  }) => CustomTaskRunner;
  readonly protectToOwner: OwnerProtection;
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The warning sink of the caller for the permissions document read. */
  readonly warn?: ((path: string, field: string, message: string) => void) | undefined;
  /** Builds this checkout's CLI argv prefix for managed model-work sessions. */
  readonly o2bCommand: () => ReadonlyArray<string>;
  /** The board host the dream task's front door reads with, before the pass. */
  readonly boardHost: BoardHost;
  /** The store of the board under the configuration of the lane. */
  readonly boardSource: BoardStoreSource;
  /**
   * The host steps and heal operation the live dream task hands the pass.
   * `checked` is checked before the model work. `load` is called when the
   * pass is about to start, after the model work and the session-log reads,
   * so the board page step it carries looks for the page then and not when
   * the lane is built.
   */
  readonly dreamHost: DreamHostAtStart;
  /** This machine under `configPath`, as the dream task reads it. */
  readonly place: DreamPlace;
  /** The programs of the agent that may answer the questions of the dream task. */
  readonly agentHost: DreamAgentHost;
  /** The process that holds the claim of the dream task. */
  readonly dreamProcess: DreamProcess;
  readonly vault: string;
  readonly configPath: string;
  /** Environment record the dream claim grace resolves against. Required. */
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly searchConfig: ResolvedSearchConfig;
  readonly now: Date;
  /** Bypass a positive embedding cost gate for this run (`--force-cost`). */
  readonly forceCost: boolean;
  /**
   * Apply the relink pass: rewrite the changed signal pages' anchor
   * lines. Absent or false, the lane's relink task is the dry run - it
   * reports what it would add and writes nothing - because every other
   * pass an unattended lane runs through a cron produces no new writes
   * without an explicit ask. The apply arm carries the run's own
   * vault-identity write guard.
   */
  readonly relinkApply?: boolean;
  /** One fresh deadline per built-in task, called when that task starts. */
  readonly safeguardFor: (operation: LaneTask) => Safeguard;
  readonly signal?: AbortSignal;
  readonly onProgress?: ProgressSink;
  /** Called once with the reindex spend preview, before the pass, when there is one. */
  readonly onBanner?: (preview: EmbeddingSpendPreview) => void;
}

export interface LaneTaskSet {
  readonly tasks: ReadonlyArray<MaintenanceTask>;
  readonly reindex: LaneReindex;
  /** Every registered identity, in registration order. */
  readonly taskNames: ReadonlyArray<LaneTaskId>;
  readonly custom: CustomTaskResolution;
  /**
   * The relink pass's report for the run dispatched through this set, or
   * `undefined` while the task has not completed: the preview on the
   * default arm, the changes on the apply arm. Read after
   * `runMaintenance` resolves, beside the task rows - the same shape the
   * reindex spend block rides, because a task's report belongs to the
   * run, not to a task row's receipt field.
   */
  relinkReport(): RelinkAnchorsReport | undefined;
}

/** What the dream task hands to the rule writers, every member; a pass that lacks one fails late. */
const DREAM_POLICY_MEMBERS: ReadonlyArray<string> = Object.keys({
  ClaimWindowRefusal: true,
  FrontmatterTierConflictError: true,
  appendClaimEvent: true,
  appendDecisionLedger: true,
  buildClaimGraph: true,
  buildEntityIndex: true,
  carryOverBrainSetting: true,
  correctionEndState: true,
  getBrainSettingAt: true,
  guardEntityMerge: true,
  isValidityPoint: true,
  listDeadEnds: true,
  loadBrainConfig: true,
  loadBrainConfigDetailedAt: true,
  loadGuardrailsConfigSafe: true,
  loadIntegrityConfigForWrite: true,
  loadIntegrityConfigSafe: true,
  loadNotesConfigSafe: true,
  loadPermissionsDocumentFor: true,
  loadSchemaPack: true,
  mergeFrontmatterTiered: true,
  readClaimEvents: true,
  resolveLessonsPromotionScopes: true,
  resolvePermission: true,
  resolveWriteApprovalLane: true,
  whatContests: true,
  whatReplaced: true,
} satisfies Record<keyof LaneTaskBuildOptions["policy"], true>);

export function buildLaneTasks(
  opts: LaneTaskBuildOptions,
  {
    semanticCapabilityIsBlocked,
    resolveSemanticCapability,
  }: Pick<
    SearchGroupsOf<"capability">,
    "semanticCapabilityIsBlocked" | "resolveSemanticCapability"
  >,
): LaneTaskSet {
  requirePolicyOperations(
    opts,
    [
      "customTaskRunner",
      "maintenanceEmbeddings",
      "newSnapshotGate",
      "o2bCommand",
      "protectToOwner",
      "safeguardFor",
    ],
    "buildLaneTasks",
  );
  requireOperationFacts(
    opts,
    ["agentHost", "boardHost", "dreamHost", "dreamProcess", "env", "place", "platformDirsEnv"],
    "buildLaneTasks",
  );
  // Asked here, or the dream task would refuse it after its first write.
  requirePolicyOperations(
    opts.agentHost,
    ["findProgram", "programVersion", "runProgram"] satisfies (keyof DreamAgentHost)[],
    "buildLaneTasks",
  );
  requirePolicyOperations(opts.dreamHost, ["checked", "load"], "buildLaneTasks");
  requirePolicyOperations(opts.policy, DREAM_POLICY_MEMBERS, "buildLaneTasks");
  requirePolicyOperations(
    { semanticCapabilityIsBlocked, resolveSemanticCapability },
    ["semanticCapabilityIsBlocked", "resolveSemanticCapability"],
    "buildLaneTasks",
  );
  requireRelinkOperations(opts.relinkOperations, "buildLaneTasks");
  requireCustomTaskSettings(opts.customTaskSettings, "buildLaneTasks");
  const { vault, now, searchConfig, safeguardFor } = opts;
  const laneProgress = opts.onProgress !== undefined ? { onProgress: opts.onProgress } : {};
  // The relink report is captured by the task body and read by the
  // caller after the run: `undefined` until the task completes, and
  // undefined again never - a set builds one run's tasks.
  let relinkReport: RelinkAnchorsReport | undefined;
  // Spend is opt-in (`maintenance_embeddings`): the reindex builder decides
  // whether the pass may embed, announces the predicted spend inside the
  // task and receipts what the phase priced.
  const reindex = createLaneReindex(
    {
      vault,
      configPath: opts.configPath,
      maintenanceEmbeddings: opts.maintenanceEmbeddings,
      searchConfig,
      now,
      forceCost: opts.forceCost,
      safeguard: () => safeguardFor(LANE_TASK.reindex),
      ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
      ...laneProgress,
      ...(opts.onBanner !== undefined ? { onBanner: opts.onBanner } : {}),
    },
    { semanticCapabilityIsBlocked, resolveSemanticCapability },
  );
  const builtIns: MaintenanceTask[] = [
    {
      name: LANE_TASK.dream,
      run: async () => {
        // The task's one deadline starts with the task: the model work
        // spends it first, never more than its own budget, and the dream
        // pass gets the same guard (as the MCP dream tool shares its call's).
        const safeguard = safeguardFor(LANE_TASK.dream);
        const guardedAt = performance.now();
        const { place } = opts;
        const {
          DreamNotOwnerError,
          assertDreamOwner,
          dream,
          holdDreamRunClaim,
          isDreamStop,
          loadDreamOperations,
          loadDreamStatusOperations,
          readDreamWork,
          recordDreamOutcome,
          requireDreamOutcome,
          requireDreamPass,
        } = await openDream().groups("operations", "owner", "pass", "queue", "run");
        const { readBoardDreamLogs } = await openBoard().dreamLogs();
        // The dream owner gate before the model work (design D2): on a device
        // that is not the owner the task is skipped with the reason, asks no
        // model, and the lane's other tasks run.
        try {
          assertDreamOwner(vault, {
            live: true,
            place,
          });
        } catch (exc) {
          if (exc instanceof DreamNotOwnerError || isDreamStop(exc)) {
            throw new MaintenanceTaskSkipped((exc as Error).message);
          }
          throw exc;
        }
        // The wall clock the day record is kept on (change
        // `dream-session-trigger`, design D4).
        const startedAt = new Date();
        const { decideBudgetWithin, loadTopicPassOperations, prepareClosedQuestions } =
          await openTopics().questions();
        const deadlineMs = decideBudgetWithin(safeguard.timeoutMs, 0);
        // Everything the pass and its record are made of is loaded before
        // the claim and the first write: the front door writes to the work
        // queue already.
        const [operations, { decisions }, topicOperations] = await Promise.all([
          loadDreamOperations(),
          loadDreamStatusOperations(),
          loadTopicPassOperations(),
        ]);
        requireDreamOutcome({ place, decisions }, "the dream task of the lane");
        requireDreamPass(
          { operations, place, host: await opts.dreamHost.checked(topicOperations) },
          "the dream task of the lane",
        );
        // The trigger's claim for the whole live run (front door, pass and
        // outcome), so a session's day check does not start a second one. A
        // claim another run holds throws lock contention here, before the
        // front door, as the pass lock refuses a second pass.
        const releaseRunClaim = holdDreamRunClaim(place, opts.dreamProcess, opts.env);
        try {
          // The closed questions are produced and asked before the pass
          // (change `dream-closed-questions`, design D1); the lane runs live
          // passes only. The lane's config and run date, as the pass below
          // plans with them.
          const closedQuestions =
            deadlineMs === 0
              ? undefined
              : await prepareClosedQuestions(vault, {
                  protectToOwner: opts.protectToOwner,
                  platformDirsEnv: opts.platformDirsEnv,
                  boardHost: opts.boardHost,
                  o2bCommand: opts.o2bCommand,
                  place,
                  agentHost: opts.agentHost,
                  operations,
                  topicOperations,
                  runAt: now,
                  ...(deadlineMs !== undefined ? { deadlineMs } : {}),
                });
          // The board's reads of this machine's session logs (never throws; change task-board),
          // bounded by what is left of the task's safeguard.
          const boardReads =
            (await readBoardDreamLogs(vault, {
              boardHost: opts.boardHost,
              source: opts.boardSource,
              dream: { readDreamWork },
              leftMs:
                safeguard.timeoutMs === null
                  ? null
                  : safeguard.timeoutMs - (performance.now() - guardedAt),
            })) ?? undefined;
          try {
            const dreamHost = await opts.dreamHost.load(topicOperations);
            dream(
              vault,
              {
                operations,
                now,
                platformDirsEnv: opts.platformDirsEnv,
                warn: opts.warn,
                place,
                policy: opts.policy,
                ...(closedQuestions !== undefined ? { closedQuestions } : {}),
                ...(boardReads !== undefined ? { boardReads } : {}),
                safeguard,
                ...laneProgress,
              },
              dreamHost,
            );
          } catch (exc) {
            recordDreamOutcome(vault, {
              protectToOwner: opts.protectToOwner,
              platformDirsEnv: opts.platformDirsEnv,
              place,
              decisions,
              startedAt,
              result: { threw: exc },
              by: "lane",
            });
            if (exc instanceof DreamNotOwnerError || isDreamStop(exc)) {
              throw new MaintenanceTaskSkipped((exc as Error).message);
            }
            throw exc;
          }
          recordDreamOutcome(vault, {
            protectToOwner: opts.protectToOwner,
            platformDirsEnv: opts.platformDirsEnv,
            place,
            decisions,
            startedAt,
            result: { returned: true },
            by: "lane",
          });
        } finally {
          releaseRunClaim();
        }
      },
    },
    reindex.task,
    // Link-recall-intelligence passes ride the same lease, after reindex
    // so they see fresh edges. Both are fail-soft inside: a vault without
    // embeddings simply proposes nothing, and a metrics write failure
    // never fails the task.
    {
      name: LANE_TASK.bridges,
      run: async () => {
        const { Store } = await (await import("../../search/index.ts")).openSearch().store();
        const store = await Store.open(searchConfig, { mode: "read" });
        try {
          const { discoverBridges, readDismissedBridges, writeBridgeProposals } = await (
            await import("../../brain/link-graph/index.ts")
          )
            .openLinkGraph()
            .bridges();
          const report = discoverBridges(store, {
            dismissed: readDismissedBridges(vault),
            safeguard: safeguardFor(LANE_TASK.bridges),
            ...laneProgress,
          });
          writeBridgeProposals(vault, report, { now });
          try {
            appendMetric(vault, {
              surface: "bridge_discovery",
              runAt: isoSecondAt({ nowMs: now.getTime() }),
              payload: {
                proposals: report.proposals.length,
                scanned_candidates: report.scannedCandidates,
                vec_available: report.vecAvailable,
                lane: true,
              },
            });
          } catch {
            // Metrics are observability, not correctness.
          }
        } finally {
          await store.close();
        }
      },
    },
    {
      name: LANE_TASK.clusters,
      run: async () => {
        const { Store } = await (await import("../../search/index.ts")).openSearch().store();
        const store = await Store.open(searchConfig, { mode: "read" });
        try {
          const { detectCommunities, materializeClusterNotes } = await (
            await import("../../brain/link-graph/index.ts")
          )
            .openLinkGraph()
            .communities();
          const communities = detectCommunities(store, {
            safeguard: safeguardFor(LANE_TASK.clusters),
            ...laneProgress,
          });
          const materialized = materializeClusterNotes(vault, communities, opts.newSnapshotGate(), {
            store,
            now,
          });
          try {
            appendMetric(vault, {
              surface: "communities",
              runAt: isoSecondAt({ nowMs: now.getTime() }),
              payload: {
                communities: communities.length,
                sizes: communities.map((c) => c.size),
                written: materialized.written.length,
                removed: materialized.removed.length,
                lane: true,
              },
            });
          } catch {
            // Metrics are observability, not correctness.
          }
        } finally {
          await store.close();
        }
      },
    },
    // The anchor-relink pass (note-change truth maintenance) closes the
    // lane: it reads the signal tree and the entity index only, so it
    // needs no store. It PREVIEWS by contract - `relinkApply` hands it
    // the apply arm, and absent that flag the report is what would change
    // and no signal page is rewritten. Either way the pass's report is
    // captured below and surfaced through `relinkReport()`, so neither
    // front door runs the pass blind. The pass never calls a model and
    // returns no spend receipt.
    {
      name: LANE_TASK.relink,
      run: async () => {
        relinkReport = runRelinkAnchors(vault, {
          now,
          operations: opts.relinkOperations,
          apply: opts.relinkApply === true,
          safeguard: safeguardFor(LANE_TASK.relink),
          ...laneProgress,
        });
      },
    },
  ];
  const custom = resolveCustomTasks(opts.configPath, opts.customTaskSettings);
  const runner = opts.customTaskRunner(custom);
  const customTasks = custom.specs.map((spec) =>
    createCustomLaneTask(spec, {
      vault,
      runner,
      ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
    }),
  );
  const tasks = [...builtIns, ...customTasks];
  return {
    tasks,
    reindex,
    taskNames: tasks.map((task) => task.name),
    custom,
    relinkReport: () => relinkReport,
  };
}
