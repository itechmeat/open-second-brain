import { OWNER_SCOPE_DELIVERY_POLICY } from "../owner-scope-refusal.ts";
import {
  RUNNING_PROCESS,
  loadPermissionWarnings,
  loadAgentPrograms,
} from "../../core/runtime/index.ts";
import { defaultConfigPath, machinePlace } from "../../core/config.ts";
/**
 * `brain_dream` (task 3.19): the dream pass and its dry-run preview,
 * with the gate overrides, the reach-scoped rows and the change list the
 * answer renders. Runs at local reach only. Split from
 * `feedback-tools.ts`; registration happens through that module's
 * registry, which preserves the public FEEDBACK_TOOLS surface.
 */

import "../../core/maintenance/board-dream-work.ts";
import { resolveAgentName, resolveNearDuplicateRetireSiblingsEnabled } from "../../core/config.ts";
import {
  openDream,
  type DreamGateOverrides,
  type DreamPassGroup,
  type DreamRetriageEntry,
  type DreamRunSummary,
  type RecordDreamOutcomeOptions,
} from "../../core/dream/index.ts";
import { openInstall } from "../../core/install/index.ts";
import { collectBetweenSteps } from "../../core/runtime/index.ts";
import { rulesCountedFor } from "./reach-events.ts";
import { openTopics, type PrepareClosedQuestionsOptions } from "../../core/topics/index.ts";
import { openBoard } from "../../core/board/index.ts";
import { openMaintenance } from "../../core/maintenance/index.ts";
import type { ProgressSink } from "../../core/answers/progress.ts";
import { DREAM_GATE_NAMES } from "../../core/paths/index.ts";
import { gatedOwnerScopeView, type OwnerScopeView } from "../../core/sources/owner-scope-view.ts";
import { brainArtifactSlug } from "../../core/brain/wikilink.ts";
import { normalizeAgentArgument } from "../../core/paths/index.ts";
import { MCPError } from "../protocol.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import { contextVault, type ServerContext, openRulePolicy } from "../tool-contract.ts";
import { coerceStr, coerceBool, coerceIsoDate, unknownOperationError } from "../coerce.ts";
import { enforceCountGuard, readCountGuardArgs, toolSafeguard } from "./shared.ts";
import { toolPath } from "./device-path.ts";
import { OPERATION } from "../../core/brain/policy/index.ts";
import { readableAtContextReach, readableAtContextReachOrUndefined } from "./reach-readable.ts";
import { callerEnv } from "../../core/runtime/index.ts";
import { processDirsEnv } from "../../core/runtime/index.ts";

/** The import of late legacy writes a pass that writes takes, loaded only for such a pass. */
const loadTransitionImport = async () =>
  (await import("../rule-claims-operations.ts")).loadTransitionImport();

// ----- brain_dream ---------------------------------------------------------

/** The set of preference ids a dream summary would create/confirm/retire/move. */
export function dreamChangeList(summary: {
  readonly new_unconfirmed: ReadonlyArray<string>;
  readonly confirmed: ReadonlyArray<string>;
  readonly retired: ReadonlyArray<{ readonly id: string }>;
  readonly moved_to_processed: ReadonlyArray<string>;
}): string[] {
  return [
    ...summary.new_unconfirmed,
    ...summary.confirmed,
    ...summary.retired.map((r) => r.id),
    ...summary.moved_to_processed,
  ];
}

/**
 * Read the optional `gates` argument (no-dead-ends, Unit E - operator
 * surface). JSON-RPC carries real objects and booleans, so the MCP form
 * is the override record itself rather than the CLI's `name=value`
 * strings; both go through the same validator in `dream-gates.ts`, so
 * the accepted gate names cannot diverge between the two surfaces.
 */
export function readDreamGates(
  args: Record<string, unknown>,
  gates: Pick<DreamPassGroup, "DreamGateOverrideError" | "validateDreamGateOverrides">,
): DreamGateOverrides | undefined {
  const raw = args["gates"];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new MCPError(
      INVALID_PARAMS,
      `brain_dream: gates must be an object of <gate>: <boolean>; known gates: ${DREAM_GATE_NAMES.join(", ")}`,
    );
  }
  try {
    return gates.validateDreamGateOverrides(raw as Record<string, unknown>);
  } catch (exc) {
    if (exc instanceof gates.DreamGateOverrideError) {
      throw new MCPError(INVALID_PARAMS, `brain_dream: ${exc.message}`);
    }
    throw exc;
  }
}

/**
 * The rows of a dream plan or run summary the caller may see
 * (a-label-is-not-a-boundary, U3).
 *
 * Every list here names a preference or a signal by id, and the pass
 * that produced them is vault-wide by construction: consolidation reads
 * every topic, and clustering only half a vault would produce different
 * preferences for every caller. So the PASS stays unscoped and the
 * REPORT is filtered - a caller is told what it did to the artifacts
 * that caller may see, and nothing about the rest.
 *
 * `contradictions`, `quarantined` and `intent_reviews` are absent from
 * the fold on purpose: their subject is a TOPIC over inbox signals, and
 * a signal carries no `owner:` anywhere in this product, so there is no
 * ownership claim on disk to read.
 */
export function scopedDreamRows<R extends string>(
  view: OwnerScopeView,
  plan: {
    readonly new_unconfirmed: ReadonlyArray<string>;
    readonly confirmed: ReadonlyArray<string>;
    readonly retired: ReadonlyArray<{ readonly id: string; readonly reason: R }>;
    readonly moved_to_processed: ReadonlyArray<string>;
    readonly suppressed: ReadonlyArray<string>;
  },
): {
  new_unconfirmed: ReadonlyArray<string>;
  confirmed: ReadonlyArray<string>;
  retired: ReadonlyArray<{ id: string; reason: R }>;
  moved_to_processed: ReadonlyArray<string>;
  suppressed: ReadonlyArray<string>;
} {
  const ids = (list: ReadonlyArray<string>): ReadonlyArray<string> => view.keep(list, (id) => [id]);
  return {
    new_unconfirmed: ids(plan.new_unconfirmed),
    confirmed: ids(plan.confirmed),
    // A retire names the preference by BOTH spellings across the move:
    // `ret-<slug>` after the pass, `pref-<slug>` before it.
    retired: view
      .keep(plan.retired, (r) => [r.id, `pref-${brainArtifactSlug(r.id)}`])
      .map((r) => ({ id: r.id, reason: r.reason })),
    moved_to_processed: ids(plan.moved_to_processed),
    suppressed: ids(plan.suppressed),
  };
}

/** The one answer a caller below local reach gets for anything but a dry run. */
export const DREAM_LOCAL_REACH_ONLY =
  "brain_dream: below local reach only action=run with dry_run is served; a real pass, a step and the staged lifecycle run at local reach only";

export async function toolBrainDream(
  ctx: ServerContext,
  args: Record<string, unknown>,
  onProgress?: ProgressSink,
): Promise<Record<string, unknown>> {
  const { viewRenderPulse, viewRenderBoard, VIEW_PASS_HOST } = await openMaintenance().pulse();
  const { o2bCommand } = await openMaintenance().programs();
  const { boardStoreSource } = await openMaintenance().boardStore();
  const { BOARD_HOST } = await openInstall().boardHost();
  const { AGENT_PROGRAMS } = await loadAgentPrograms();
  const { permissionWarningSinkFor } = await loadPermissionWarnings();
  const policy = await openRulePolicy();
  // `null` on a server with no vault: the inline pass runs over the store
  // alone (D14); a step and the staged lifecycle read `ctx.vault`, which
  // refuses with `vault_required` there.
  const vault = contextVault(ctx);
  const action = args["action"] ?? "run";
  if (
    action !== "run" &&
    action !== "stage" &&
    action !== "validate" &&
    action !== "apply" &&
    action !== "retriage" &&
    action !== "discard" &&
    action !== "list"
  ) {
    throw unknownOperationError(
      "brain_dream: action must be run|stage|validate|apply|retriage|discard|list",
    );
  }
  const dryRun = coerceBool(args, "dry_run");
  const nowDate = coerceIsoDate(args, "now");
  const agentArg = coerceStr(args, "agent", false);
  const agent = normalizeAgentArgument(agentArg) ?? resolveAgentName(ctx.configPath ?? undefined);
  const door = openDream();
  const { dream, requireDreamPass, DreamGateOverrideError, validateDreamGateOverrides } =
    await door.pass();
  const gates = readDreamGates(args, { DreamGateOverrideError, validateDreamGateOverrides });
  const stepArg = coerceStr(args, "step", false);
  // One view for the whole call: every branch below reports preference
  // and signal ids, and the staged lifecycle reports them twice.
  const dreamView = gatedOwnerScopeView(
    vault,
    ctx.agentName,
    defaultConfigPath(),
    OWNER_SCOPE_DELIVERY_POLICY,
  );
  // The rollup step's link candidates leave out a page the caller may not
  // read at its reach, exactly as an absent page.
  const readable = readableAtContextReach(ctx);
  // Below local reach only a dry run is served, planned over the records
  // the caller may read as if the others were absent. A real pass, a
  // single step and the staged lifecycle move, rewrite or report records
  // the caller may not read, so they are refused with one fixed answer
  // before anything is read or written, whatever the vault holds.
  const previewReadable = readableAtContextReachOrUndefined(ctx);
  if (previewReadable !== undefined && (action !== "run" || !dryRun || stepArg)) {
    throw new MCPError(INVALID_PARAMS, DREAM_LOCAL_REACH_ONLY);
  }
  const { loadDreamOperations, loadDreamStatusOperations } = await door.operations();
  // Below local reach the preview counts the uses the caller may see.
  const [operations, { decisions }] = await Promise.all([
    loadDreamOperations().then((loaded) => rulesCountedFor(ctx, loaded)),
    loadDreamStatusOperations(),
  ]);
  const previewScope = previewReadable !== undefined ? { previewReadable } : {};
  // The machine config the dream owner gate reads (`dream-owner/gate.ts`).
  const place = machinePlace(ctx.configPath ?? defaultConfigPath());

  // Single-step requests (no-dead-ends, Unit E - operator surface).
  // Deliberately checked before any environment work: a step the pass
  // cannot honour is refused by name, carrying the specific reason and
  // the runnable set, and nothing is read or written on that path.
  const { boardDreamInputs, dreamPassHostFor, runHealEnrichment } = await (
    await import("../../core/upkeep/index.ts")
  )
    .openUpkeep()
    .dreamSteps();
  if (stepArg) {
    if (action !== "run") {
      throw new MCPError(
        INVALID_PARAMS,
        `brain_dream: step applies to action=run; action=${action} drives the staged lifecycle, which has no single step`,
      );
    }
    const conflicting = dryRun
      ? "dry_run"
      : gates !== undefined
        ? "gates"
        : "expect" in args || "strict" in args
          ? "expect/strict"
          : null;
    if (conflicting !== null) {
      throw new MCPError(
        INVALID_PARAMS,
        `brain_dream: step cannot be combined with ${conflicting} - a single step has no preview path, reads no gate, and produces none of the preference counters the guard asserts over`,
      );
    }
    const { DreamStepNotRunnableError, runDreamStep } = await door.step();
    try {
      // Bounded and observed on the same terms as every sibling branch.
      // This one had neither: it was the row `docs/mcp.md` marked
      // **none**, and `dream()` being synchronous is exactly why that
      // mattered - an unbounded step holds the server's event loop for
      // its whole duration and the client cannot even time out and
      // reissue. The budget is `dream`'s, because a step IS part of a
      // dream pass; the sink is the caller's, dropped here until now.
      return {
        ...runDreamStep(ctx.vault, stepArg, {
          operations,
          healEnrichment: runHealEnrichment,
          safeguard: toolSafeguard(ctx, OPERATION.dream),
          place,
          ...(onProgress ? { onProgress } : {}),
        }),
      };
    } catch (exc) {
      if (exc instanceof DreamStepNotRunnableError) {
        throw new MCPError(INVALID_PARAMS, exc.message);
      }
      throw exc;
    }
  }

  const topics = await openTopics().questions();
  const topicOperations = await topics.loadTopicPassOperations();
  if (action !== "run") {
    if (gates !== undefined) {
      throw new MCPError(
        INVALID_PARAMS,
        `brain_dream: gates apply to action=run; action=${action} drives the staged lifecycle, whose bundle records the gates its own run resolved`,
      );
    }
    // Staged lifecycle (t_ae8a8ec0): stage -> validate -> apply over a
    // persisted bundle; dream() stays the only promotion engine.
    const runIdArg = coerceStr(args, "run_id", false);
    if (action !== "list" && action !== "stage" && !runIdArg) {
      throw new MCPError(INVALID_PARAMS, `brain_dream action=${action}: run_id is required`);
    }
    const {
      applyDreamBundle,
      discardDreamBundle,
      DreamRetriageError,
      listDreamBundles,
      retriageDreamBundle,
      stageDream,
      validateDreamBundle,
    } = await door.staged();
    const now = nowDate ?? new Date();
    // The staged lifecycle runs the same consolidation pass `action=run`
    // does - `stage` previews it, `apply` promotes from it - so it is
    // bounded and reported on the same terms. Without the sink a client
    // that sent a progressToken for `action: "stage"` would be told
    // nothing and see nothing for the whole pass.
    const stageOpts = {
      operations,
      policy,
      // `apply` runs the pass live; `stage` and `validate` dry-run it.
      host: await dreamPassHostFor(
        await boardDreamInputs(BOARD_HOST, await boardStoreSource(place.configPath)),
        await viewRenderPulse(),
        await viewRenderBoard(),
        VIEW_PASS_HOST,
        place.configPath,
        action === "apply",
        topicOperations,
        collectBetweenSteps,
        loadTransitionImport,
      ),
      now,
      platformDirsEnv: processDirsEnv(),
      warn: permissionWarningSinkFor(contextVault(ctx), ctx.configPath),
      safeguard: toolSafeguard(ctx, OPERATION.dream),
      place,
      readable,
      ...(agent ? { agentName: agent } : {}),
      ...(onProgress ? { onProgress } : {}),
    };
    switch (action) {
      case "stage": {
        const bundle = stageDream(ctx.vault, stageOpts);
        return {
          action,
          run_id: bundle.runId,
          plan: { ...bundle.plan, ...scopedDreamRows(dreamView, bundle.plan) },
          sources: bundle.sources.length,
          dir: `Brain/dream/staged/${bundle.runId}`,
        };
      }
      case "validate": {
        const verdict = validateDreamBundle(ctx.vault, runIdArg!, stageOpts);
        return { action, run_id: runIdArg, valid: verdict.valid, drift: [...verdict.drift] };
      }
      case "apply": {
        const outcome = applyDreamBundle(ctx.vault, runIdArg!, stageOpts);
        return {
          action,
          run_id: runIdArg,
          applied: outcome.applied,
          drift: [...outcome.validation.drift],
          ...(outcome.summary !== undefined
            ? { changed: outcome.summary.changed, ...scopedDreamRows(dreamView, outcome.summary) }
            : {}),
        };
      }
      case "retriage": {
        // Read-only: it re-runs the salience gate against the current
        // threshold and reports what would move. The bundle is not
        // rewritten, so a caller that likes the new partition re-stages.
        let outcome;
        try {
          outcome = retriageDreamBundle(ctx.vault, runIdArg!, stageOpts);
        } catch (exc) {
          if (exc instanceof DreamRetriageError) {
            throw new MCPError(INVALID_PARAMS, `brain_dream: ${exc.message}`);
          }
          throw exc;
        }
        const scopedDelta = (
          entries: ReadonlyArray<DreamRetriageEntry>,
        ): Array<Record<string, unknown>> =>
          dreamView
            .keep(entries, (entry) => [entry.pref_id, entry.path])
            .map((entry) => ({
              pref_id: entry.pref_id,
              path: entry.path,
              score: entry.score,
              staged_score: entry.staged_score,
            }));
        return {
          action,
          run_id: runIdArg,
          staged_threshold: outcome.stagedThreshold,
          current_threshold: outcome.currentThreshold,
          changed: outcome.changed,
          considered: outcome.considered,
          admitted: outcome.admitted,
          // Counts before the owner filter, names after it: a scoped
          // caller is still told HOW MANY facts moved, and only the
          // identities it may not see are withheld.
          newly_admitted_count: outcome.newlyAdmitted.length,
          newly_excluded_count: outcome.newlyExcluded.length,
          newly_admitted: scopedDelta(outcome.newlyAdmitted),
          newly_excluded: scopedDelta(outcome.newlyExcluded),
          notes: [...outcome.notes],
        };
      }
      case "discard": {
        return {
          action,
          run_id: runIdArg,
          removed: discardDreamBundle(ctx.vault, place, runIdArg!),
        };
      }
      default: {
        return {
          action,
          bundles: listDreamBundles(ctx.vault, place.configPath).map((b) => ({
            run_id: b.runId,
            status: b.status,
            staged_at: b.stagedAt,
            proposals: b.proposals,
            sources: b.sources,
          })),
        };
      }
    }
  }

  const { expect, strict } = readCountGuardArgs(args);
  const { assertDreamOwner, holdDreamRunClaim, recordDreamOutcome, requireDreamOutcome } =
    await door.groups("owner", "run");
  const board = await boardDreamInputs(BOARD_HOST, await boardStoreSource(place.configPath));
  const { readBoardDreamLogs } = await openBoard().dreamLogs();
  // One deadline for the whole tool call, not one per pass. `dream()` is
  // synchronous, so an unbounded call blocks the server's event loop for
  // its entire duration and the client cannot even time out and reissue;
  // what has to be bounded is therefore the call, and a guarded run is
  // two passes over the same tree. Sharing the guard means a slow preview
  // spends the run's budget - which is the honest reading of a budget the
  // operator set for this operation.
  const safeguard = toolSafeguard(ctx, OPERATION.dream);
  const startedAt = Date.now();
  // The retire-siblings key honours the server's own config file, as
  // `brain_review_candidates` does.
  const retireSiblingsEnabled = resolveNearDuplicateRetireSiblingsEnabled(
    ctx.configPath ?? defaultConfigPath(),
  );
  // Only pay for a preview pass when a guard is actually requested; otherwise
  // the run is byte-identical to before.
  if (expect !== null || strict) {
    const preview = dream(
      vault,
      {
        place,
        operations,
        policy,
        platformDirsEnv: processDirsEnv(),
        warn: permissionWarningSinkFor(contextVault(ctx), ctx.configPath),
        dryRun: true,
        safeguard,
        readable,
        retireSiblingsEnabled,
        ...previewScope,
        ...(nowDate ? { now: nowDate } : {}),
        ...(agent ? { agentName: agent } : {}),
        // Preview the run being guarded, overrides and all.
        ...(gates !== undefined ? { gates } : {}),
      },
      await dreamPassHostFor(
        board,
        await viewRenderPulse(),
        await viewRenderBoard(),
        VIEW_PASS_HOST,
        place.configPath,
        false,
        topicOperations,
        collectBetweenSteps,
        loadTransitionImport,
      ),
    );
    const previewList = dreamChangeList(preview);
    enforceCountGuard({
      matched: previewList.length,
      expect,
      strict,
      willMutate: !dryRun,
      matchList: previewList,
    });
  }

  // The count-guard preview above is deliberately NOT reported on: it is
  // a dry run whose only purpose is to decide whether the run below may
  // happen at all, and a client that saw the same five stages twice
  // would read the second pass as a restart. Progress describes the run
  // the caller asked for.
  // The closed questions are produced and asked before the pass (change
  // `dream-closed-questions`, design D1): only a live pass does it; a dry
  // run produces nothing and asks nothing. The same config and run date
  // the pass below plans with. The model work spends the call's one
  // deadline too: its budget is clamped to what is left.
  const deadlineMs = topics.decideBudgetWithin(safeguard.timeoutMs, Date.now() - startedAt);
  const decideOptions: PrepareClosedQuestionsOptions = {
    protectToOwner: ctx.protectToOwner,
    platformDirsEnv: processDirsEnv(),
    boardHost: BOARD_HOST,
    o2bCommand,
    place,
    agentHost: AGENT_PROGRAMS,
    operations,
    topicOperations,
    ...(nowDate ? { runAt: nowDate } : {}),
    ...(deadlineMs !== undefined ? { deadlineMs } : {}),
    ...(agent ? { agent } : {}),
  };
  // The owner gate runs first, so no model is asked for a pass that will
  // be refused (`dream_not_owner`); `dream()` asks again.
  // The wall clock the day record is kept on (change
  // `dream-session-trigger`, design D4).
  const passStartedAt = new Date();
  if (!dryRun) assertDreamOwner(vault, { live: true, place });
  // What the pass and its record are made of, before the claim and the
  // first write: the front door writes to the work queue already.
  if (!dryRun) {
    requireDreamOutcome({ place, decisions }, "brain_dream");
    requireDreamPass(
      {
        operations,
        place,
        host: await dreamPassHostFor(
          board,
          await viewRenderPulse(),
          await viewRenderBoard(),
          VIEW_PASS_HOST,
          place.configPath,
          false,
          topicOperations,
          collectBetweenSteps,
          loadTransitionImport,
        ),
      },
      "brain_dream",
    );
  }
  // The trigger's claim for the whole live run (front door, pass and
  // outcome), so a session's day check does not start a second one. A
  // claim another run holds throws lock contention here, before the
  // front door, as the pass lock refuses a second pass.
  const releaseRunClaim = dryRun
    ? () => {}
    : holdDreamRunClaim(place, RUNNING_PROCESS, callerEnv());
  let summary: DreamRunSummary;
  try {
    const closedQuestions =
      dryRun || deadlineMs === 0
        ? undefined
        : await topics.prepareClosedQuestions(vault, decideOptions);
    // The board's reads of this machine's session logs: none below local
    // reach, bounded by what is left of the call's safeguard, never throws (change task-board).
    const leftMs =
      safeguard.timeoutMs === null ? null : safeguard.timeoutMs - (Date.now() - startedAt);
    const boardReads = dryRun
      ? undefined
      : ((await readBoardDreamLogs(vault, { ...board, leftMs })) ?? undefined);
    const outcome = (result: RecordDreamOutcomeOptions["result"]): void => {
      if (dryRun) return;
      recordDreamOutcome(vault, {
        protectToOwner: ctx.protectToOwner,
        platformDirsEnv: processDirsEnv(),
        place,
        decisions,
        startedAt: passStartedAt,
        result,
        by: "mcp",
      });
    };
    try {
      summary = dream(
        vault,
        {
          operations,
          policy,
          platformDirsEnv: processDirsEnv(),
          warn: permissionWarningSinkFor(contextVault(ctx), ctx.configPath),
          dryRun,
          safeguard,
          readable,
          retireSiblingsEnabled,
          ...previewScope,
          ...(nowDate ? { now: nowDate } : {}),
          ...(closedQuestions !== undefined ? { closedQuestions } : {}),
          ...(boardReads !== undefined ? { boardReads } : {}),
          ...(agent ? { agentName: agent } : {}),
          ...(gates !== undefined ? { gates } : {}),
          ...(onProgress ? { onProgress } : {}),
          place,
        },
        await dreamPassHostFor(
          board,
          await viewRenderPulse(),
          await viewRenderBoard(),
          VIEW_PASS_HOST,
          place.configPath,
          !dryRun,
          topicOperations,
          collectBetweenSteps,
          loadTransitionImport,
        ),
      );
    } catch (exc) {
      outcome({ threw: exc });
      throw exc;
    }
    outcome({ returned: true });
  } finally {
    releaseRunClaim();
  }
  const changeList = dreamChangeList(summary);
  // A retire-sibling pair names two preferences; it is kept only when the
  // caller may see both, each in both spellings (`ret-<slug>` after the
  // pass, `pref-<slug>` before it).
  const bothSpellings = (id: string): ReadonlyArray<string> => {
    const slug = brainArtifactSlug(id);
    return [`pref-${slug}`, `ret-${slug}`];
  };
  const retireSiblings = dreamView.keep(summary.retire_siblings ?? [], (p) => [
    ...bothSpellings(p.retiring_id),
    ...bothSpellings(p.sibling_id),
  ]);

  // The summary is already a Plain Old Frozen Object — JSON-serialise
  // verbatim. We surface `snapshot_path` / `log_path` as vault-relative
  // for caller convenience while preserving the absolute path as well.
  return {
    run_id: summary.run_id,
    changed: summary.changed,
    // Honest matched-vs-changed: `matched` is what the pass would touch;
    // `changed_count` is what it actually wrote (0 on a dry run).
    matched: changeList.length,
    changed_count: dryRun ? 0 : changeList.length,
    dry_run: dryRun,
    ...scopedDreamRows(dreamView, summary),
    ...(retireSiblings.length > 0
      ? {
          retire_siblings: retireSiblings.map((p) => ({
            retiring_id: p.retiring_id,
            sibling_id: p.sibling_id,
            score: p.score,
            method: p.method,
          })),
        }
      : {}),
    // Inbox archive (issue #195): a count, not the ids. A first pass over a
    // long-lived vault archives thousands of signals; the run's log event
    // names every one of them.
    archived_signals_count: summary.archived_signals?.length ?? 0,
    contradictions: [...summary.contradictions],
    warnings: summary.warnings.map((w) => ({
      code: w.code,
      message: w.message,
    })),
    uncertain: summary.uncertain.map((u) => ({
      code: u.code,
      ...(u.topic !== undefined ? { topic: u.topic } : {}),
      message: u.message,
    })),
    quarantined: summary.quarantined.map((q) => ({
      topic: q.topic,
      signal_count: q.signal_count,
      distinct_agents: q.distinct_agents,
      age_days: q.age_days,
      failed_gates: [...q.failed_gates],
    })),
    // The salience gate over the rollup fold set. `threshold: null` says
    // the gate was absent, and the two counts are reported before the
    // owner filter so a scoped caller still learns how many facts were
    // held back even where it may not see their names.
    salience_gate: {
      threshold: summary.salience_gate.threshold,
      considered: summary.salience_gate.considered,
      admitted: summary.salience_gate.admitted,
      excluded_count: summary.salience_gate.excluded.length,
      excluded: dreamView
        .keep(summary.salience_gate.excluded, (entry) => [entry.pref_id, entry.path])
        .map((entry) => ({
          pref_id: entry.pref_id,
          path: entry.path,
          score: entry.score,
          mass: entry.mass,
          confidence: entry.confidence,
          reuse: entry.reuse,
        })),
    },
    ...(summary.model_work !== undefined ? { model_work: { ...summary.model_work } } : {}),
    ...(summary.judgment !== undefined ? { judgment: summary.judgment } : {}),
    snapshot_path: summary.snapshot_path ? toolPath(ctx, summary.snapshot_path) : null,
    log_path: summary.log_path ? toolPath(ctx, summary.log_path) : null,
  };
}
