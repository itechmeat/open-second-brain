import { OWNER_SCOPE_DELIVERY_POLICY } from "../owner-scope-refusal.ts";
import { defaultConfigPath } from "../../core/config.ts";
/**
 * The recall-quality tools (task 3.19): `brain_benchmark`, `brain_tune`
 * and `brain_recall_telemetry`, answered through the telemetry filters
 * and coercers the economics tools share. Split from `recall-tools.ts`;
 * registration happens through that module's registry, which preserves
 * the public RECALL_TOOLS surface.
 */

import { appendMetric } from "../../core/audit/metrics.ts";
import {
  listGateTelemetry,
  summarizeGateTelemetryRecords,
} from "../../core/audit/gate-telemetry.ts";
import { computeMemoryCostMeter } from "../../core/audit/memory-cost-meter.ts";
import { observedReuseRates } from "../../core/audit/observed-use.ts";
import { DEAD_WEIGHT_MAX_LIMIT } from "../../core/paths/index.ts";
import { openUpkeep } from "../../core/upkeep/index.ts";
import { type ArtifactRefView, everyArtifactRefView } from "../../core/brain/artifact-ref-view.ts";
import { logEntryAtReach } from "../../core/brain/log-events-at-reach.ts";
import { gatedOwnerScopeView } from "../../core/sources/owner-scope-view.ts";
import {
  listRecallTelemetry,
  recordArtifactRefs,
  summarizeRecallTelemetryRecords,
} from "../../core/audit/continuity/telemetry-facts.ts";
import { isoSecond } from "../../core/paths/index.ts";
import { readerRequestRuns, TRANSPORT_REACH } from "../../core/paths/index.ts";
import { MCPError } from "../protocol.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import { contextReach, reindexStartInput } from "../tool-contract.ts";
import { privateWithheld } from "../../core/store/caller-reach.ts";
import { requestRefView } from "./reach-events.ts";
import { sourceRefView } from "./reach-readable.ts";
import type { ServerContext } from "../tool-contract.ts";
import { optionalStringArg } from "./shared.ts";
import { unknownOperationError } from "../coerce.ts";
import { coerceNonNegativeNumber, recallTelemetryFilter } from "./recall-coerce-tools.ts";
import type { ContinuityRecord } from "../../core/audit/continuity/types.ts";
import { restrictToOwner, loadVaultPathField } from "../../core/runtime/index.ts";
import { processDirsEnv } from "../../core/runtime/index.ts";
import { searchConfigOperations } from "../rule-claims-operations.ts";

/**
 * The telemetry records this caller may see. A LOCAL caller keeps every
 * record whose artifact refs name something it may see - the ownership
 * gate applies at every reach - and with the gate off it still filters
 * nothing, by construction. Below local reach the records drop BEFORE any
 * total or summary count is taken (the analytics rule - a count that
 * still included a withheld record leaks its number):
 *   - a `private` record is dropped whole (a REMOTE-only withholding: a
 *     local caller owns the partition it sits in);
 *   - a record whose artifact refs (its `sourceRefs`, or the
 *     `top_artifacts` in its payload) name anything the composed
 *     request's reach and ownership view withholds is dropped whole -
 *     the figures of `dead_weight` and `cost` rest on none of them either.
 *     The cluster batches follow the same drop-whole rule for a subject that
 *     cannot be resolved. A ref names something through its `path` when the
 *     emitter had one and through its bare `id` otherwise, so both spellings
 *     are asked.
 * Gate telemetry carries no artifact refs, so only the private half
 * applies to it below local reach.
 */
function callerVisibleTelemetry(
  ctx: ServerContext,
  records: ReadonlyArray<ContinuityRecord>,
): ReadonlyArray<ContinuityRecord> {
  return records.filter(telemetryShown(ctx, telemetryRefs(ctx)));
}

/** The pages the caller of one request may see. */
function telemetryPages(ctx: ServerContext): ArtifactRefView {
  return everyArtifactRefView(
    requestRefView(ctx),
    gatedOwnerScopeView(ctx.vault, ctx.agentName, defaultConfigPath(), OWNER_SCOPE_DELIVERY_POLICY),
  );
}

/** {@link telemetryPages} asked in whatever spelling a record names a page. */
const telemetryRefs = (ctx: ServerContext, pages = telemetryPages(ctx)): ArtifactRefView =>
  sourceRefView(ctx, pages);

/** The rule of {@link callerVisibleTelemetry} for one record. */
function telemetryShown(
  ctx: ServerContext,
  refs: ArtifactRefView,
): (record: ContinuityRecord) => boolean {
  const local = contextReach(ctx) === TRANSPORT_REACH.local;
  return (record) =>
    (local || !record.private) &&
    (refs.filtersNothing || recordArtifactRefs(record).every(refs.visible));
}

/** {@link telemetryShown} for a figure, which counts every record for a local caller. */
const countedBelowLocal = (
  ctx: ServerContext,
  refs: ArtifactRefView,
): ReturnType<typeof telemetryShown> | undefined =>
  contextReach(ctx) === TRANSPORT_REACH.local ? undefined : telemetryShown(ctx, refs);

/**
 * The caller's `limit` page, applied AFTER the visibility filter: the
 * `list` family asks the underlying readers for the full (filtered by
 * kind/time/host) set, drops the withheld records, and only then cuts
 * the page. A limit inside the reader would let a withheld newest
 * record consume the page and hide an older visible one.
 */
function pageRecords(
  records: ReadonlyArray<ContinuityRecord>,
  limit: number | undefined,
): ReadonlyArray<ContinuityRecord> {
  return limit === undefined ? records : records.slice(0, Math.max(0, Math.floor(limit)));
}

/** Recall-quality benchmark over an inline dataset. */
export async function toolBrainBenchmark(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const op = args["operation"];
  if (op !== "run") {
    throw unknownOperationError("brain_benchmark: operation must be run");
  }
  const k = args["k"];
  if (k !== undefined && (!Number.isInteger(k) || (k as number) < 1)) {
    throw new MCPError(INVALID_PARAMS, "brain_benchmark run: k must be a positive integer");
  }
  let dataset;
  const { parseRecallBenchmarkDataset, resolveSearchConfig, runRecallBenchmark } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .groups("config", "bench");
  try {
    dataset = parseRecallBenchmarkDataset(args["dataset"]);
  } catch (exc) {
    throw new MCPError(INVALID_PARAMS, `brain_benchmark run: ${(exc as Error).message}`);
  }
  const searchConfig = resolveSearchConfig({
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    vault: ctx.vault,
    configPath: ctx.configPath ?? defaultConfigPath(),
    searchOperations: await searchConfigOperations(ctx.configPath ?? defaultConfigPath()),
  });
  const now = new Date();
  const report = await runRecallBenchmark(searchConfig, dataset, {
    ...(k !== undefined ? { k: k as number } : {}),
    expand: args["expand"] === true,
    // The dataset is the caller's, and so is the reach it is scored at:
    // `hit` / `rank` / `expectedFound` for caller-named paths is an
    // existence oracle over any corpus the caller did not earn.
    transportReach: contextReach(ctx),
    backgroundBuild: reindexStartInput(),
  });
  try {
    // A token that may only read gets the report and leaves no run behind.
    if (!readerRequestRuns()) {
      appendMetric(ctx.vault, {
        surface: "recall_benchmark",
        runAt: isoSecond(now),
        payload: {
          total: report.total,
          k: report.k,
          expand: report.expand,
          hit_at_k: report.hitAtK,
          mrr: report.mrr,
          misses: report.perQuery.filter((q) => !q.hit).map((q) => q.id),
        },
      });
    }
  } catch {
    // Metrics are observability, not correctness.
  }
  return {
    total: report.total,
    k: report.k,
    expand: report.expand,
    hit_at_k: report.hitAtK,
    mrr: report.mrr,
    // A degraded run measured a smaller system than the configured one.
    ...(report.degraded.length > 0 ? { degraded: report.degraded } : {}),
    per_query: report.perQuery,
  };
}

// ----- brain_tune (t_ae973491) -------------------------------------------------

/** Opt-in self-tuning recall: run the grid, inspect, or reset. */
export async function toolBrainTune(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const op = args["operation"];
  if (op !== "run" && op !== "status" && op !== "reset") {
    throw unknownOperationError("brain_tune: operation must be run|status|reset");
  }
  const { resolveSearchConfig, loadTunedParameters, resetTuning, parseRecallBenchmarkDataset } =
    await (await import("../../core/search/index.ts")).openSearch().groups("config", "bench");
  const searchConfig = resolveSearchConfig({
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    vault: ctx.vault,
    configPath: ctx.configPath ?? defaultConfigPath(),
    searchOperations: await searchConfigOperations(ctx.configPath ?? defaultConfigPath()),
  });
  if (op === "status") {
    return {
      enabled: searchConfig.recall.selfTuningEnabled,
      tuned: loadTunedParameters(ctx.vault),
    };
  }
  if (op === "reset") {
    // The tuning file is the machine's own: a caller below local reach
    // leaves it, and is answered the no-op of a reset with nothing to remove.
    return { removed: privateWithheld() ? false : resetTuning(ctx.vault) };
  }
  const k = args["k"];
  if (k !== undefined && (!Number.isInteger(k) || (k as number) < 1)) {
    throw new MCPError(INVALID_PARAMS, "brain_tune run: k must be a positive integer");
  }
  let dataset;
  try {
    dataset = parseRecallBenchmarkDataset(args["dataset"]);
  } catch (exc) {
    throw new MCPError(INVALID_PARAMS, `brain_tune run: ${(exc as Error).message}`);
  }
  const now = new Date();
  const { tuneRecall } = await (await import("../../core/search/index.ts")).openSearch().bench();
  const report = await tuneRecall(searchConfig, dataset, {
    ...(k !== undefined ? { k: k as number } : {}),
    now,
    // Same reasoning as `brain_benchmark`: the grid is scored with the
    // benchmark, so every cell inherits whatever reach is passed here.
    transportReach: contextReach(ctx),
    backgroundBuild: reindexStartInput(),
    // Scored at the caller's reach: below local reach the winner is
    // answered and not saved as the machine's tuning.
    persist: !privateWithheld(),
  });
  try {
    appendMetric(ctx.vault, {
      surface: "self_tuning",
      runAt: isoSecond(now),
      payload: {
        chosen: report.chosen,
        evaluated: report.evaluated.length,
        best_mrr: Math.max(...report.evaluated.map((e) => e.mrr)),
        dataset_hash: report.datasetHash,
      },
    });
  } catch {
    // Metrics are observability, not correctness.
  }
  return {
    chosen: report.chosen,
    evaluated: report.evaluated.map((e) => ({
      params: e.params,
      mrr: e.mrr,
      hit_at_k: e.hitAtK,
      ...(e.degraded.length > 0 ? { degraded: e.degraded } : {}),
    })),
    dataset_hash: report.datasetHash,
    ...(report.degraded.length > 0 ? { degraded: report.degraded } : {}),
  };
}

// ----- brain_dead_ends (t_be62c62d) -----------------------------------------

export async function toolBrainRecallTelemetry(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { computeDeadWeight } = await openUpkeep().deadWeight();
  const { vaultPathField } = await loadVaultPathField();
  const operation = optionalStringArg("brain_recall_telemetry", args, "operation");
  const filter = recallTelemetryFilter(args);

  if (operation === "list") {
    const { limit, ...visibleFilter } = filter;
    const records = pageRecords(
      callerVisibleTelemetry(ctx, listRecallTelemetry(ctx.vault, visibleFilter)),
      limit,
    );
    return { vault_path: vaultPathField(ctx), total: records.length, records };
  }
  if (operation === "summary") {
    // The summary counts the VISIBLE records: the filter drops withheld
    // ones before the fold, so no count answers for a record the caller
    // may not see.
    // The limit, like the list's, is cut after the visibility filter.
    const { limit, ...visibleFilter } = filter;
    const summary = summarizeRecallTelemetryRecords(
      pageRecords(
        callerVisibleTelemetry(ctx, listRecallTelemetry(ctx.vault, visibleFilter)),
        limit,
      ),
    );
    return { ...summary };
  }
  // Gate-decision telemetry (Workspace Insight Suite, t_65036e02):
  // records emitted by brain_recall_gate when recall_gate_telemetry is on.
  if (operation === "gate_list") {
    const { limit, ...visibleFilter } = filter;
    const records = pageRecords(
      callerVisibleTelemetry(
        ctx,
        listGateTelemetry(ctx.vault, {
          ...(visibleFilter.host !== undefined ? { host: visibleFilter.host } : {}),
          ...(visibleFilter.since !== undefined ? { since: visibleFilter.since } : {}),
          ...(visibleFilter.until !== undefined ? { until: visibleFilter.until } : {}),
        }),
      ),
      limit,
    );
    return { vault_path: vaultPathField(ctx), total: records.length, records };
  }
  if (operation === "gate_summary") {
    const summary = summarizeGateTelemetryRecords(
      callerVisibleTelemetry(
        ctx,
        listGateTelemetry(ctx.vault, {
          ...(filter.host !== undefined ? { host: filter.host } : {}),
          ...(filter.since !== undefined ? { since: filter.since } : {}),
          ...(filter.until !== undefined ? { until: filter.until } : {}),
        }),
      ),
    );
    return { ...summary };
  }
  // Observed-use blend (t_65588d8b): the folded per-artifact
  // USED/IGNORED/CONTRADICTED reuse signal that recall ranking prefers over
  // predicted importance. Exposed here so the blend is inspectable.
  if (operation === "observed_reuse") {
    // The keys are artifact references - a vault-relative path or a bare
    // Brain id - so the request's reach/ownership view filters them, the
    // same view the dead_weight branch applies. A key the caller cannot
    // see is dropped BEFORE `total`, per the views' identical-to-absent
    // rule: a total that still counted it would leak its number.
    const refs = telemetryRefs(ctx);
    // A use record holds a verdict for each artifact, so each stands by itself.
    const rates = [...observedReuseRates(ctx.vault).entries()];
    const artifacts = (refs.filtersNothing ? rates : rates.filter(([key]) => refs.visible(key)))
      .map(([key, r]) => ({ key, ...r }))
      .toSorted((a, b) => (a.score !== b.score ? b.score - a.score : a.key < b.key ? -1 : 1));
    return { vault_path: vaultPathField(ctx), total: artifacts.length, artifacts };
  }
  // Write-vs-read cost meter (memory cost meter): folds write volume
  // against the read telemetry above. Period-based; mode/status/host/limit
  // do not apply to the write side, so reject them to mirror the CLI's
  // fail-closed behavior (recall-telemetry.ts costMeter) rather than
  // silently ignoring and looking like a valid filtered result.
  if (operation === "cost") {
    for (const name of ["mode", "status", "host", "limit"] as const) {
      if (args[name] !== undefined) {
        throw new MCPError(
          INVALID_PARAMS,
          `brain_recall_telemetry: ${name} is not supported for the cost meter`,
        );
      }
    }
    const writeCost = coerceNonNegativeNumber("write_cost", args["write_cost"]);
    const readCost = coerceNonNegativeNumber("read_cost", args["read_cost"]);
    const writeHeavyRatio = coerceNonNegativeNumber("write_heavy_ratio", args["write_heavy_ratio"]);
    const recordShown = countedBelowLocal(ctx, telemetryRefs(ctx));
    const logged = requestRefView(ctx);
    const meter = computeMemoryCostMeter(ctx.vault, {
      withholdsPrivate: contextReach(ctx) !== TRANSPORT_REACH.local,
      recordShown,
      ...(recordShown === undefined
        ? {}
        : { entryShown: (entry) => logEntryAtReach(logged, entry) !== null }),
      ...(filter.since !== undefined ? { since: filter.since } : {}),
      ...(filter.until !== undefined ? { until: filter.until } : {}),
      ...(writeCost !== undefined || readCost !== undefined
        ? {
            weights: {
              ...(writeCost !== undefined ? { write: writeCost } : {}),
              ...(readCost !== undefined ? { read: readCost } : {}),
            },
          }
        : {}),
      ...(writeHeavyRatio !== undefined ? { writeHeavyRatio } : {}),
    });
    return { vault_path: vaultPathField(ctx), ...meter };
  }
  // Dead weight (recall-quality, t_1ee67e5b): the complement fold over
  // the vault's live in-scope pages and every path recorded recall ever
  // surfaced (telemetry top artifacts + observed-use source refs). The
  // seventh operation on this tool - an operation, never a new tool, so
  // the tool-count pin does not move.
  if (operation === "dead_weight") {
    // Record-only filters (mode/status/channel/host) have no meaning for
    // the complement; reject them rather than silently ignore, mirroring
    // the cost op and the CLI's fail-closed verb. `limit` is the one
    // exception (PR #248 review L10): it bounds the dead preview, which
    // is otherwise pinned at the fold's 50-row default, clamped to the
    // shared maximum so the full list is reachable in bounded pages.
    for (const name of ["mode", "status", "channel", "host"] as const) {
      if (args[name] !== undefined) {
        throw new MCPError(
          INVALID_PARAMS,
          `brain_recall_telemetry: ${name} is not supported for dead_weight`,
        );
      }
    }
    // Hidden rows are dropped BEFORE total: the request's reach/ownership
    // boundary is applied to the FULL SET, so `pages_total`, `dead` and
    // every count answer only what this caller may see - a total that
    // still included the hidden rows would leak their number (the
    // analytics rule). A local caller filters nothing, by construction.
    const pages = telemetryPages(ctx);
    const report = computeDeadWeight(ctx.vault, ctx.configPath ?? defaultConfigPath(), {
      policy: await (await import("../rule-claims-operations.ts")).policyGroups("scope"),
      ...(filter.since !== undefined ? { since: filter.since } : {}),
      ...(filter.until !== undefined ? { until: filter.until } : {}),
      ...(filter.limit !== undefined
        ? { deadLimit: Math.min(filter.limit, DEAD_WEIGHT_MAX_LIMIT) }
        : {}),
      ...(pages.filtersNothing ? {} : { includePath: (rel: string) => pages.visible(rel) }),
      recordShown: countedBelowLocal(ctx, telemetryRefs(ctx, pages)),
    });
    return { vault_path: vaultPathField(ctx), ...report };
  }
  throw unknownOperationError(
    "brain_recall_telemetry: operation must be list, summary, gate_list, gate_summary, observed_reuse, cost, or dead_weight",
  );
}
