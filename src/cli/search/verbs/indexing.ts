/**
 * `o2b search index` and `o2b search reindex` — the two index builders.
 *
 * They differ only in whether the existing index is reused, so they share
 * the safeguard, the run report (JSON + human) and the terminal state they
 * name once the index covers every document.
 */

import { defaultConfigPath } from "../../../core/config.ts";
import { setPriority } from "node:os";
import { dirname } from "node:path";

import { formatDegradationNotice } from "../../../core/integrity/index.ts";
import {
  SearchError,
  type ChunkWindowCensus,
  type IndexStats,
  type IndexVaultOptions,
  type SearchGroupsOf,
} from "../../../core/search/index.ts";
import {
  createSafeguard,
  resolveSafeguardTimeoutMs,
  SafeguardAbortError,
} from "../../../core/brain/policy/index.ts";
import {
  recordSelfHealOutcome,
  SELF_HEAL_REINDEX_OUTCOME,
} from "../../../core/maintenance/self-heal-reindex.ts";
import { nextCommandField } from "../../../core/answers/next-step.ts";
import { OPERATION } from "../../../core/brain/policy/index.ts";
import { emitNextSteps } from "../../advisory-rail.ts";
import { onInterrupt, reportInterrupted } from "../../interrupt.ts";
import {
  attachProgress,
  reportProgressRefusal,
  type ProgressAttachment,
} from "../../progress-rail.ts";
import { parseRecipeFormat } from "../../cron-recipe.ts";
import { CronTemplateError } from "../../cron-recipe.ts";
import { renderCronTemplate } from "../../search-cron-template.ts";
import {
  flagBoolean,
  flagString,
  resolveConfig,
  resolveParkedTarget,
  searchAdvisoryStream,
  terminalLine,
  UNREAD_PATH_CAP,
  VAULT_FLAGS,
  type SearchVerbFlags,
} from "../helpers.ts";
import { parseFlags } from "../../argparse.ts";
import { runAsReader } from "../../../core/paths/index.ts";
import type { ResolvedSearchConfig } from "../../../core/search/index.ts";

/**
 * Both builders run under the `reindex` safeguard budget: an incremental
 * pass over a large vault is the same class of long write as a rebuild, so
 * one configurable deadline covers both.
 */
const SAFEGUARD_OPERATION = OPERATION.reindex;

/** Terminal state both builders reach when the index covers every document. */
const INDEX_BUILT = "search-index-built";

/**
 * The state a run leaves when the index holds documents whose EVENT
 * ANCHOR has never been resolved (provenance at the boundary).
 *
 * It outranks `INDEX_BUILT` as this run's exit, and deliberately: a
 * schema bump migrates in place and reindexes nothing, so every
 * pre-anchor document takes the unchanged fastpath and the run truly did
 * cover the vault - but a hard `since` / `until` filter is now judged on
 * a column those rows do not carry, and naming `o2b search query` next
 * would send the operator at exactly the query that answers wrongly.
 */
const EVENT_ANCHORS_PENDING = "event-anchors-pending";

/** Default flush cadence for the generated `reindex --cron-template`. */
const DEFAULT_CRON_INTERVAL = "30m";

/** Top-level command both builders live under, for the rails. */
const SEARCH_COMMAND = "search";

function reindexSafeguard(flags: SearchVerbFlags): ReturnType<typeof createSafeguard> {
  return createSafeguard({
    operation: SAFEGUARD_OPERATION,
    timeoutMs: resolveSafeguardTimeoutMs(
      SAFEGUARD_OPERATION,
      flagString(flags, "config") ?? defaultConfigPath(),
      process.env,
    ),
  });
}

/**
 * Attach the progress rail for one builder run, and say at once when the
 * stream cannot carry it.
 *
 * Progress is opt-in: attaching a sink by default would change the stderr
 * of every existing invocation, and the older stream on this very command
 * - `--verbose` - is opt-in for the same reason. The two are different
 * channels answering different questions and both are additive, so
 * neither suppresses the other.
 *
 * Written once for both builders: they take the same decision from the
 * same flags, and two copies would be two chances for one of them to
 * observe a run the other would not.
 */
function observeIndexRun(flags: SearchVerbFlags, verb: string): ProgressAttachment | null {
  if (!flagBoolean(flags, "progress")) return null;
  const attachment = attachProgress({
    command: SEARCH_COMMAND,
    argv: [verb],
    jsonRequested: flagBoolean(flags, "json"),
  });
  reportProgressRefusal(attachment);
  return attachment;
}

/**
 * True when the run this `stats` describes left the index covering every
 * document, which is what the `search-index-built` class ("search index
 * up to date") asserts.
 *
 * `stats.errors` means, per its own declaration, "this file did not
 * index". Emitting the class with entries in it would tell the operator
 * the index is current while the tool knows documents are missing from
 * it, and would point at `o2b search query` as though a query over it
 * were complete. Re-labelling the class instead was considered and
 * rejected: a truthful label for the failed case would have to be
 * vacuous, and it would leave the misleading COMMAND in place.
 *
 * A run with errors is left deliberately without a rail line. The errors
 * block already names every affected path and message, and what repairs
 * an unreadable or malformed note is a judgement over that file's
 * content - there is no `o2b` command that performs it, and naming the
 * indexer again would advise repeating the run that just failed.
 */
function indexIsComplete(stats: IndexStats): boolean {
  return stats.errors.length === 0;
}

/**
 * Write one builder's run report and name the terminal state it reached.
 * Identical for `index` and `reindex` because they reach the same state.
 */
function reportIndexRun(
  stats: IndexStats,
  cfg: ResolvedSearchConfig,
  argv: ReadonlyArray<string>,
  jsonRequested: boolean,
  {
    chunkWindowDiagnosticCode,
    describeKeptParkedIndex,
    serializeChunkWindowCensus,
  }: Pick<
    SearchGroupsOf<"render" | "index">,
    "chunkWindowDiagnosticCode" | "describeKeptParkedIndex" | "serializeChunkWindowCensus"
  >,
): void {
  const complete = indexIsComplete(stats);
  const exitCode = stats.eventAnchorsPending > 0 ? EVENT_ANCHORS_PENDING : INDEX_BUILT;
  if (jsonRequested) {
    // no-dead-ends, phase 3: the rail suppresses its line on this stream
    // and returns the resolved step precisely so the payload can carry
    // it. Absent whenever the run left the index incomplete.
    process.stdout.write(
      JSON.stringify({
        ...(jsonForStats(stats, cfg, {
          serializeChunkWindowCensus,
          chunkWindowDiagnosticCode,
        }) as Record<string, unknown>),
        ...(complete ? nextCommandField(exitCode) : {}),
      }) + "\n",
    );
  } else {
    process.stdout.write(renderStatsHuman(stats, cfg));
  }
  // The census verdict is its own state with its own exit, and it is
  // reported whether or not the run completed - an incomplete run still
  // wrote the chunks it wrote. The batch form de-duplicates on the
  // resolved command, so a run with no census emits exactly the one line
  // it emitted before this feature.
  const codes: string[] = [];
  if (stats.chunkWindow !== undefined) codes.push(chunkWindowDiagnosticCode(stats.chunkWindow));
  if (complete) codes.push(exitCode);
  emitNextSteps(codes, searchAdvisoryStream(argv, jsonRequested));
  reportKeptParkedIndexes(stats, { describeKeptParkedIndex });
}

/**
 * The parked indexes the run kept beside the live index, one line each:
 * where the file is, what it occupies, why a rebuild keeps it and the one
 * step that releases it. Printed after the report, so it is the last thing
 * the run says - a file that stays beside the index is named, sized and
 * explained rather than left to be found by the next person who looks.
 */
function reportKeptParkedIndexes(
  stats: IndexStats,
  { describeKeptParkedIndex }: Pick<SearchGroupsOf<"index">, "describeKeptParkedIndex">,
): void {
  for (const parked of stats.keptParkedIndexes ?? []) {
    process.stderr.write(`search index rebuilt: ${describeKeptParkedIndex(parked)}\n`);
  }
}

export async function cmdSearchIndex(argv: ReadonlyArray<string>): Promise<number> {
  const { flags } = parseFlags(argv, {
    ...VAULT_FLAGS,
    embeddings: { type: "boolean" },
    force: { type: "boolean" },
    "force-cost": { type: "boolean" },
    concurrency: { type: "string" },
    verbose: { type: "boolean" },
    progress: { type: "boolean" },
    json: { type: "boolean" },
    freshen: { type: "string" },
    "freshen-state": { type: "string" },
    unrecorded: { type: "boolean" },
  });
  return runAsReader(flagBoolean(flags, "unrecorded"), () => runSearchIndex(argv, flags));
}

/** `o2b search index` with its flags read, under the scope `--unrecorded` chose. */
async function runSearchIndex(
  argv: ReadonlyArray<string>,
  flags: SearchVerbFlags,
): Promise<number> {
  const freshenToken = flagString(flags, "freshen");
  if (freshenToken !== undefined) {
    return runFreshenChild(flags, freshenToken, flagString(flags, "freshen-state"));
  }
  const cfg = await resolveConfig(flags);

  const verbose = flagBoolean(flags, "verbose");
  const observation = observeIndexRun(flags, "index");
  // Loaded before the handle exists: a load that fails between
  // `onInterrupt()` and the `try` would leave its listeners behind.
  const {
    indexVault,
    chunkWindowDiagnosticCode,
    describeKeptParkedIndex,
    serializeChunkWindowCensus,
  } = await (await import("../../../core/search/index.ts")).openSearch().groups("render", "index");
  const interrupt = onInterrupt(OPERATION.reindex);
  let stats: IndexStats;
  try {
    stats = await indexVault(cfg, {
      safeguard: reindexSafeguard(flags),
      embeddings: flagBoolean(flags, "embeddings"),
      force: flagBoolean(flags, "force"),
      forceCost: flagBoolean(flags, "force-cost"),
      // The cancellation seam `indexVault` already declares and checks -
      // between files and between embed batches, never mid-write - with
      // nothing production-side to trip it until now.
      signal: interrupt.signal,
      onFile: (e) => {
        if (verbose) {
          const msg = e.message ? ` ${e.message}` : "";
          process.stderr.write(`${e.kind}\t${e.path}${msg}\n`);
        }
      },
      ...(observation?.sink !== undefined ? { onProgress: observation.sink } : {}),
    });
  } catch (err) {
    if (err instanceof SafeguardAbortError) {
      return reportInterrupted(interrupt, err, flagBoolean(flags, "json"));
    }
    throw err;
  } finally {
    interrupt.release();
  }

  reportIndexRun(stats, cfg, argv, flagBoolean(flags, "json"), {
    chunkWindowDiagnosticCode,
    describeKeptParkedIndex,
    serializeChunkWindowCensus,
  });
  return 0;
}

/**
 * `--freshen <token>`: the background run a stale read started (see
 * `src/core/search/freshen.ts`). It runs at lowered CPU priority, indexes
 * incrementally (embeddings only when `search_freshen_embeddings` is on),
 * records its outcome and backoff in the per-device state file, and
 * releases the claim it was handed whatever happens. Nothing is printed:
 * every stream of a detached child is ignored.
 *
 * Before the claim goes, a run whose main pass COMPLETED settles the
 * pending-write marker ({@link settleFreshenPending}): a write that
 * landed while this run held the claim queued itself there, and this
 * run's fresh stamp would otherwise suppress freshen-on-read until the
 * next interval with the write still unindexed. The settle runs at most
 * ONE extra incremental pass, and it never keeps the claim past its own
 * end - the release below happens in every arm. A run whose main pass
 * did not complete (a config that never resolved, a lock it did not
 * get, a pass that threw) touched no files, so it leaves the marker for
 * the next run, which is the caller that can provably cover it.
 */
async function runFreshenChild(
  flags: SearchVerbFlags,
  token: string,
  stateDirFlag: string | undefined,
): Promise<number> {
  try {
    setPriority(process.pid, 10);
  } catch {
    // Not permitted here (or not supported): run at normal priority.
  }
  // The scan-start instant the settle is judged against: anything the
  // pass actually read was on disk after this.
  const startedAt = Date.now();
  let cfg: ResolvedSearchConfig | undefined;
  let stateDir = stateDirFlag;
  // Whether the MAIN pass completed. Only a run whose main pass
  // completed may settle the pending marker: the settle's covered
  // branch clears markers at or before this run's scan start, and a run
  // that never scanned would clear markers it cannot have covered. The
  // documented rule is the other one - a caller that cannot run a pass
  // (a config that never resolved, a lock it did not get, a pass that
  // threw) leaves the marker exactly as it stands for the next run.
  let mainPassCompleted = false;
  // The claim's own operations first; the indexer group is loaded inside the
  // `try`, so its refusal is recorded and the claim still goes. Without the
  // claim's operations nothing can release it, and it is abandoned in time.
  const { recordFreshenOutcome, settleFreshenPending, releaseFreshen } = await (
    await import("../../../core/search/index.ts")
  )
    .openSearch()
    .maintenance();
  let runPass: ((passStartedAt: number) => Promise<void>) | undefined;
  try {
    const config = await resolveConfig(flags);
    cfg = config;
    const recordDir = stateDir ?? dirname(config.dbPath);
    stateDir = recordDir;
    const { indexVault } = await (
      await import("../../../core/search/index.ts")
    )
      .openSearch()
      .index();
    runPass = async (passStartedAt) => {
      const stats = await indexVault(config, {
        embeddings: config.freshen?.embeddings === true,
      });
      recordFreshenOutcome(config.vault, recordDir, {
        outcome: "completed",
        durationMs: Date.now() - passStartedAt,
        changed: stats.added + stats.updated + stats.deleted,
      });
    };
    await runPass(startedAt);
    mainPassCompleted = true;
    return 0;
  } catch (e) {
    // Another writer holds the index (a manual run, the watcher, the
    // maintenance lane): nothing is wrong, the next stale read retries.
    if (e instanceof SearchError && e.code === "INDEX_LOCKED") return 0;
    if (stateDir !== undefined) {
      recordFreshenOutcome(cfg?.vault ?? null, stateDir, {
        outcome: "failed",
        durationMs: Date.now() - startedAt,
        error: e instanceof Error ? e.message : String(e),
      });
    }
    return 1;
  } finally {
    if (stateDir !== undefined) {
      const extraPass = runPass;
      if (mainPassCompleted && extraPass !== undefined) {
        const extraStartedAt = Date.now();
        try {
          await settleFreshenPending(stateDir, startedAt, () => extraPass(Date.now()));
        } catch (e) {
          // The extra pass is best-effort: a failure in it is recorded
          // like any run failure, at its real duration, and an
          // uncovered marker survives for the next run to cover and
          // clear. A lock it did not get is the benign skip the main
          // pass treats it as - recording it as a failure would push
          // the backoff up for another writer's ordinary run.
          if (!(e instanceof SearchError && e.code === "INDEX_LOCKED") && cfg !== undefined) {
            recordFreshenOutcome(cfg.vault, stateDir, {
              outcome: "failed",
              durationMs: Date.now() - extraStartedAt,
              error: e instanceof Error ? e.message : String(e),
            });
          }
        }
      }
      releaseFreshen(stateDir, token);
    }
  }
}

/**
 * Rebuild the index from scratch.
 *
 * `--self-heal <run-id>` marks the run as the automatic post-upgrade
 * rebuild that `ensureVaultCurrent` spawns detached, with every stream
 * ignored because there is no terminal to write to. Such a run heals
 * rather than rebuilds unconditionally: an index on an older schema is
 * migrated in place, keeping its stored embeddings, and an index another
 * process already brought current is left alone (`self-heal.ts`). The
 * run's terminal outcome - success or the failure by name - lands on the
 * `self_heal_reindex` metrics surface under the run id the parent minted,
 * which is the only place such a run can be read from afterwards and the
 * only thing its two rows pair on. `--unrecorded` marks a run started for a
 * request that may only read: it heals the same and records nothing.
 *
 * `--skip-unreadable` publishes the rebuilt index also when notes of the
 * live one are missing from it because they could not be read; without it
 * such a rebuild is refused and the live index stays.
 */
export async function cmdSearchReindex(argv: ReadonlyArray<string>): Promise<number> {
  const { flags } = parseFlags(argv, {
    ...VAULT_FLAGS,
    embeddings: { type: "boolean" },
    "force-cost": { type: "boolean" },
    concurrency: { type: "string" },
    json: { type: "boolean" },
    verbose: { type: "boolean" },
    progress: { type: "boolean" },
    "cron-template": { type: "boolean" },
    interval: { type: "string" },
    format: { type: "string" },
    "self-heal": { type: "string" },
    unrecorded: { type: "boolean" },
    "skip-unreadable": { type: "boolean" },
  });
  return runAsReader(flagBoolean(flags, "unrecorded"), () => runSearchReindex(argv, flags));
}

/** `o2b search reindex` with its flags read, under the scope `--unrecorded` chose. */
async function runSearchReindex(
  argv: ReadonlyArray<string>,
  flags: SearchVerbFlags,
): Promise<number> {
  const cronTemplate = flagBoolean(flags, "cron-template");
  if (
    !cronTemplate &&
    (flagString(flags, "interval") !== undefined || flagString(flags, "format") !== undefined)
  ) {
    // Named, not ignored: without the template these flags would fall
    // through to a full reindex the caller never asked for.
    process.stderr.write(
      "search reindex: --interval and --format apply only with --cron-template\n",
    );
    return 2;
  }
  if (cronTemplate && flagBoolean(flags, "skip-unreadable")) {
    // The script is printed the same for everyone; one without the flag
    // would stop at the first note it cannot read.
    process.stderr.write(
      "search reindex: --skip-unreadable is not part of the template; print it without the flag " +
        "and add the flag to the o2b search reindex line of the script\n",
    );
    return 2;
  }
  if (cronTemplate) {
    const intervalRaw = flagString(flags, "interval") ?? DEFAULT_CRON_INTERVAL;
    try {
      const format = parseRecipeFormat(flagString(flags, "format"));
      const body = renderCronTemplate(intervalRaw, { format });
      process.stdout.write(body);
      return 0;
    } catch (err) {
      if (err instanceof CronTemplateError) {
        process.stderr.write(`error: ${err.message}\n`);
        return 1;
      }
      throw err;
    }
  }
  const selfHeal = flagString(flags, "self-heal");
  const startedAt = Date.now();
  // Read before the config, and the config read is inside the recording:
  // `resolveConfig` used to run outside it, so a self-heal child that died
  // on an unresolvable `--config` left its parent's spawn row unpaired -
  // evidence a reader was told to interpret as a child that vanished.
  const cfg = await resolveSelfHealConfig(flags, selfHeal, startedAt);
  const observation = observeIndexRun(flags, "reindex");
  const interrupt = onInterrupt(OPERATION.reindex);
  let stats: IndexStats | null;
  let migrated = false;
  let report: (run: IndexStats) => void;
  try {
    // Inside the `try`: a load that fails is a failed run like any other,
    // so its listeners go and a self-heal run records it.
    const {
      reindexVault,
      healIndex,
      chunkWindowDiagnosticCode,
      describeKeptParkedIndex,
      serializeChunkWindowCensus,
    } = await (
      await import("../../../core/search/index.ts")
    )
      .openSearch()
      .groups("maintenance", "render", "index");
    report = (run) =>
      reportIndexRun(run, cfg, argv, flagBoolean(flags, "json"), {
        chunkWindowDiagnosticCode,
        describeKeptParkedIndex,
        serializeChunkWindowCensus,
      });
    const reindexOpts: IndexVaultOptions = {
      safeguard: reindexSafeguard(flags),
      embeddings: flagBoolean(flags, "embeddings"),
      forceCost: flagBoolean(flags, "force-cost"),
      skipUnreadable: flagBoolean(flags, "skip-unreadable"),
      signal: interrupt.signal,
      // The release step the rebuild prints names the index this rebuild
      // acts on: the target the caller resolved, carried in.
      target: await resolveParkedTarget(cfg),
      onFile: flagBoolean(flags, "verbose")
        ? (e) => process.stderr.write(`${e.kind}\t${e.path}\n`)
        : undefined,
      ...(observation?.sink !== undefined ? { onProgress: observation.sink } : {}),
    };
    if (selfHeal === undefined) {
      stats = await reindexVault(cfg, reindexOpts);
    } else {
      // The automatic run heals rather than rebuilds: an older schema is
      // migrated in place so its stored embeddings survive (#256).
      const healed = await healIndex(cfg, reindexOpts);
      stats = healed.kind === "rebuilt" ? healed.stats : null;
      migrated = healed.kind === "migrated";
    }
  } catch (err) {
    // The only report a self-heal run's failure ever gets. Recorded before
    // the rethrow so the row exists whatever the caller's stderr is
    // pointed at, and the rethrow is unchanged so an operator running this
    // by hand still sees the error and the exit code they always saw.
    //
    // A stopped rebuild is recorded here too, and correctly: the staging
    // database was abandoned and never swapped in, so this run left the
    // live index exactly as it found it - which is a rebuild that did not
    // happen, whoever asked for it to stop.
    // A self-heal run is a vault's maintenance record; none without one.
    if (selfHeal !== undefined && cfg.vault !== null) {
      recordSelfHealOutcome(
        cfg.vault,
        SELF_HEAL_REINDEX_OUTCOME.failed,
        selfHeal,
        Date.now() - startedAt,
        describeFailure(err),
      );
    }
    if (err instanceof SafeguardAbortError) {
      return reportInterrupted(interrupt, err, flagBoolean(flags, "json"));
    }
    // The message names no path, because it travels further than this
    // console (`SearchErrorOptions.unread`).
    if (err instanceof SearchError) {
      const unread = err.unread ?? [];
      const named = flagBoolean(flags, "json") ? unread.length : UNREAD_PATH_CAP;
      for (const u of unread.slice(0, named)) {
        process.stderr.write(
          `could not be read: ${terminalLine(u.path)} (${u.notes} indexed note(s)): ` +
            `${terminalLine(u.message)}\n`,
        );
      }
      if (unread.length > named) {
        process.stderr.write(
          `could not be read: ${unread.length - named} more path(s) (--json names all)\n`,
        );
      }
    }
    throw err;
  } finally {
    interrupt.release();
  }
  if (selfHeal !== undefined && cfg.vault !== null) {
    recordSelfHealOutcome(
      cfg.vault,
      SELF_HEAL_REINDEX_OUTCOME.completed,
      selfHeal,
      Date.now() - startedAt,
    );
  }
  if (stats === null) {
    process.stderr.write(
      migrated
        ? `search index ${cfg.dbPath} was brought current in place (a schema upgrade or an ` +
            `entity refresh); its stored embeddings were kept and no rebuild was needed\n`
        : `search index ${cfg.dbPath} is current; no rebuild was needed\n`,
    );
    return 0;
  }
  report(stats);
  return 0;
}

/**
 * `resolveConfig`, with a self-heal child's failure recorded before it is
 * rethrown.
 *
 * The vault comes off the `--vault` flag rather than the resolved config,
 * because the config is the thing that just failed - and the parent always
 * passes `--vault`, so the value is there for exactly the runs that own a
 * spawn row. A child invoked WITHOUT `--vault` whose config will not
 * resolve still records nothing: there is no vault to record into, and
 * inventing one would write a row into a directory nobody asked about.
 * That residue is named in `self-heal-reindex.ts`, case 3.
 *
 * The error is always rethrown, unchanged: this adds a row, it does not
 * soften a failure.
 */
async function resolveSelfHealConfig(
  flags: SearchVerbFlags,
  selfHealRunId: string | undefined,
  startedAt: number,
): Promise<ResolvedSearchConfig> {
  try {
    return await resolveConfig(flags);
  } catch (err) {
    const vault = flagString(flags, "vault");
    if (selfHealRunId !== undefined && vault !== undefined) {
      recordSelfHealOutcome(
        vault,
        SELF_HEAL_REINDEX_OUTCOME.failed,
        selfHealRunId,
        Date.now() - startedAt,
        describeFailure(err),
      );
    }
    throw err;
  }
}

/**
 * One line naming what failed. A {@link SearchError} leads with its CODE:
 * the row is read back by an operator and by tests, and a code survives a
 * message reword where the prose does not.
 */
function describeFailure(err: unknown): string {
  if (err instanceof SearchError) return `${err.code}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

/**
 * The census verdict on THIS surface: the shared wire shape plus the
 * registered exit for its state. The exit belongs here and not in the
 * shared serializer because it is a property of the surface, not of the
 * verdict - the status snapshot carries the same record without one.
 * A run can index every document cleanly and still have produced chunks
 * the model cannot read whole, so this exit is not the run's terminal
 * state either.
 */
function serializeChunkWindow(
  census: ChunkWindowCensus,
  {
    serializeChunkWindowCensus,
    chunkWindowDiagnosticCode,
  }: Pick<SearchGroupsOf<"render">, "serializeChunkWindowCensus" | "chunkWindowDiagnosticCode">,
): Record<string, unknown> {
  return {
    ...serializeChunkWindowCensus(census),
    ...nextCommandField(chunkWindowDiagnosticCode(census)),
  };
}

/**
 * One human line per census verdict. It states the condition and no
 * command: the forward pointer is the advisory rail's, emitted for this
 * run's census code beside the run's terminal state.
 */
function describeChunkWindow(census: ChunkWindowCensus): string {
  if (census.verdict === "window-undeclared") {
    const model = census.model === null ? "(none configured)" : census.model;
    return `not checked - no input window is declared for ${model}`;
  }
  const against = `the ${census.windowTokens}-token window declared for ${census.model}`;
  if (census.verdict === "estimate-undecided") {
    return (
      `${census.chunksUndecided} of ${census.chunksMeasured} chunk(s) undecided against ` +
      `${against} - the character-count estimate does not bound non-Latin text`
    );
  }
  const undecided =
    census.chunksUndecided === undefined ? "" : `, ${census.chunksUndecided} undecided`;
  return (
    `${census.chunksOverWindow} of ${census.chunksMeasured} chunk(s) estimate above ` +
    `${against}${undecided}`
  );
}

function jsonForStats(
  stats: IndexStats,
  cfg: ResolvedSearchConfig,
  {
    serializeChunkWindowCensus,
    chunkWindowDiagnosticCode,
  }: Pick<SearchGroupsOf<"render">, "serializeChunkWindowCensus" | "chunkWindowDiagnosticCode">,
): unknown {
  return {
    stats: {
      added: stats.added,
      updated: stats.updated,
      unchanged: stats.unchanged,
      deleted: stats.deleted,
      chunks_total: stats.chunksTotal,
      embeddings_computed: stats.embeddingsComputed,
      embeddings_retries: stats.embeddingsRetries,
      // Conditional, like the field below: a run that carried no vector
      // over emits exactly the payload it emitted before this field existed.
      ...(stats.embeddingsReused > 0 ? { embeddings_reused: stats.embeddingsReused } : {}),
      // Conditional: a run that kept no text from the provider says nothing.
      ...(stats.embeddingsWithheld === undefined
        ? {}
        : { embeddings_withheld: stats.embeddingsWithheld }),
      // Conditional: a vault with nothing pending emits exactly the
      // payload it emitted before this field existed.
      ...(stats.eventAnchorsPending > 0
        ? { event_anchors_pending: stats.eventAnchorsPending }
        : {}),
      // Oversize-chunk census. Absent - not zero, not null - whenever it
      // has nothing to report, so an index whose chunks fit the model's
      // declared window emits exactly the payload it emitted before this
      // field existed. `window-undeclared` carries no count on purpose:
      // nothing was counted.
      ...(stats.chunkWindow === undefined
        ? {}
        : {
            chunk_window: serializeChunkWindow(stats.chunkWindow, {
              serializeChunkWindowCensus,
              chunkWindowDiagnosticCode,
            }),
          }),
    },
    errors: stats.errors.map((e) => ({ path: e.path, message: e.message })),
    // Conditional: a run that read every path emits the payload it emitted
    // before this field existed.
    ...(stats.unread === undefined
      ? {}
      : {
          unread: stats.unread.map((u) => ({
            path: u.path,
            kept: u.kept,
            ...(u.leftOut === undefined ? {} : { left_out: u.leftOut }),
            message: u.message,
          })),
        }),
    // Unit F. Conditional so a vault with no malformed frontmatter emits
    // exactly the payload it emitted before this field existed.
    ...(stats.frontmatterNotices.length > 0
      ? {
          frontmatter_notices: stats.frontmatterNotices.map((n) => ({
            code: n.code,
            site: n.site,
            ...(n.path !== undefined ? { path: n.path } : {}),
            detail: n.detail,
          })),
        }
      : {}),
    // Conditional: a verified swap emits the payload it emitted before.
    ...(stats.swapUnverified === undefined ? {} : { swap_unverified: stats.swapUnverified }),
    // Conditional: a rebuild that kept a parked index beside the live one
    // names it, its size and the step that releases it. A rebuild that
    // left none emits exactly the payload it emitted before.
    ...(stats.keptParkedIndexes === undefined
      ? {}
      : {
          kept_parked_indexes: stats.keptParkedIndexes.map((p) => ({
            path: p.path,
            size_on_disk_bytes: p.bytes,
            stored_embeddings: p.vectors,
            reason: p.reason,
            release: p.release,
          })),
        }),
    duration_ms: stats.durationMs,
    vault: cfg.vault,
    db_path: cfg.dbPath,
  };
}

/** The paths the run could not read, with what became of the notes under each. */
function renderUnread(unread: NonNullable<IndexStats["unread"]>): string[] {
  const lines = [`  could not be read: ${unread.length} path(s)`];
  for (const u of unread.slice(0, UNREAD_PATH_CAP)) {
    const left = u.leftOut === undefined ? "" : `, ${u.leftOut} left out`;
    lines.push(
      `    - ${terminalLine(u.path)}: ${u.kept} indexed note(s) kept${left} (${terminalLine(u.message)})`,
    );
  }
  if (unread.length > UNREAD_PATH_CAP) {
    lines.push(`    - and ${unread.length - UNREAD_PATH_CAP} more (--json lists all)`);
  }
  return lines;
}

function renderStatsHuman(stats: IndexStats, cfg: ResolvedSearchConfig): string {
  const lines: string[] = [];
  // With no vault the index holds the brain store's records only.
  lines.push(
    cfg.vault === null ? "indexing the brain store (no vault)" : `indexing vault: ${cfg.vault}`,
  );
  lines.push(`  added:    ${stats.added} files, ${stats.chunksTotal} chunks`);
  lines.push(`  updated:  ${stats.updated} files`);
  lines.push(`  unchanged: ${stats.unchanged} files`);
  lines.push(`  deleted:  ${stats.deleted} files`);
  if (stats.embeddingsComputed > 0 || stats.embeddingsRetries > 0 || stats.embeddingsReused > 0) {
    const reused = stats.embeddingsReused > 0 ? `, ${stats.embeddingsReused} reused` : "";
    lines.push(
      `  embeddings: ${stats.embeddingsComputed} computed (${stats.embeddingsRetries} retries)${reused}`,
    );
  }
  if (stats.embeddingsWithheld !== undefined) {
    lines.push(`  not embedded: ${stats.embeddingsWithheld.detail}`);
  }
  // Above the errors block: these documents indexed fine, under a
  // binary that had no event anchor to compute for them.
  if (stats.eventAnchorsPending > 0) {
    lines.push(
      `  event anchors: ${stats.eventAnchorsPending} document(s) indexed before anchors existed`,
    );
  }
  // Same placement rule as the event-anchor line above and for the same
  // reason: these chunks indexed fine, against a model whose declared
  // window they do not fit - or against one that declares no window.
  if (stats.chunkWindow !== undefined) {
    lines.push(`  chunk window: ${describeChunkWindow(stats.chunkWindow)}`);
  }
  if (stats.unread !== undefined) lines.push(...renderUnread(stats.unread));
  // An unread path whose notes were kept or left out stands in its own block,
  // with what the system said. Any other of the errors only shows here.
  const unread = new Set(
    stats.unread?.filter((u) => u.kept > 0 || u.leftOut !== undefined).map((u) => u.path),
  );
  const errors = stats.errors.filter((e) => !unread.has(e.path));
  if (errors.length > 0) {
    lines.push(`  errors:`);
    for (const e of errors) {
      lines.push(`    - ${terminalLine(e.path)}: ${terminalLine(e.message)}`);
    }
  }
  // Unit F. Below the errors block and only when non-empty: these files
  // indexed successfully, they just lost a frontmatter field.
  if (stats.frontmatterNotices.length > 0) {
    lines.push(`  frontmatter:`);
    for (const n of stats.frontmatterNotices) {
      lines.push(`    - ${formatDegradationNotice(n)}`);
    }
  }
  lines.push(`done in ${(stats.durationMs / 1000).toFixed(1)}s`);
  return lines.join("\n") + "\n";
}
