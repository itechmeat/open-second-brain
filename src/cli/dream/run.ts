/**
 * `o2b dream run [--claim <token>] [--vault <path> | --no-vault]
 * [--config <file>] [--json]` (change `dream-session-trigger`, design
 * D3): the one command that runs a whole live dream pass and records its
 * day. The owner gate, the front door (the closed questions produced and
 * asked, the decision model executor, the dream agent executor), the pass
 * itself, then the outcome (`dream-trigger/outcome.ts`), all under one
 * deadline: the dream safeguard's, as the maintenance lane's dream task
 * spends it.
 *
 * With `--claim` it is the worker the dream day check started: it runs
 * only when the trigger's claim file holds that token, writes its pid
 * into the claim, takes the pass lock itself (as every pass does), and
 * removes the claim once the outcome is recorded (and keeps it when the
 * pass ran and its outcome could not be recorded, so the next check finds
 * a lost worker). Without it, it is the same pass run by hand, and it
 * holds the trigger's claim itself for the whole run: a claim another
 * run holds refuses it before the front door, naming the running pass.
 *
 * Exit codes: 0 when the pass ran, 1 when it failed or was refused (a
 * device that is not the owner, a claim this run does not hold, another
 * pass running), 2 on a usage error (the dispatcher's).
 *
 * `--no-vault` runs the pass on no vault, as a day check that served none
 * (an MCP server serving no vault) asks; without `--vault` or it, the
 * vault the machine config resolves to.
 */

import {
  openDream,
  type DreamDecisionReads,
  type DreamGroupsOf,
  type DreamHost,
  type DreamOutcomeRecording,
  type DreamPlace,
  type DreamRunGroup,
  type DreamRunSummary,
  type DreamTriggerRecord,
  type DreamWorkKept,
} from "../../core/dream/index.ts";
import {
  RUNNING_PROCESS,
  loadPermissionWarnings,
  loadAgentPrograms,
} from "../../core/runtime/index.ts";
import {
  VIEW_PASS_HOST,
  viewRenderBoard,
  viewRenderPulse,
} from "../../core/maintenance/pulse-operations.ts";
import type { BoardPageStep } from "../../core/pulse/index.ts";
import "../../core/maintenance/board-dream-work.ts";
import { resolveVault, defaultConfigPath, machinePlace } from "../../core/config.ts";
import { BOARD_HOST } from "../../core/install/board-host.ts";
import { collectBetweenSteps } from "../../core/runtime/index.ts";
import { o2bCommand } from "../../core/maintenance/o2b-command.ts";
import { isLockContention, withBackgroundLockWait } from "../../core/store/local-lock.ts";
import {
  createSafeguard,
  OPERATION,
  resolveSafeguardTimeoutMs,
} from "../../core/brain/policy/index.ts";
import { openTopics } from "../../core/topics/index.ts";
import { openBoard } from "../../core/board/index.ts";
import { boardStoreSource } from "../../core/maintenance/board-store.ts";
import { CliError, parseFlags, type ParsedArgs } from "../argparse.ts";
import { withConfigFile } from "../../core/paths/index.ts";
import { describeErrorChain } from "../output.ts";
import { openRulePolicy } from "../brain/helpers.ts";
import { sortedReplacer } from "../sorted-replacer.ts";
import { dreamTransitionImport } from "../helpers.ts";
import { restrictToOwner } from "../../core/runtime/index.ts";
import { processDirsEnv } from "../../core/runtime/index.ts";

export const DREAM_RUN_USAGE =
  "usage: o2b dream run [--claim <token>] [--catch-up <minutes>] [--vault <path> | --no-vault] [--config <file>] [--json]";

/** Below this, what is left of a catch-up budget starts no further pass. */
export const DREAM_CATCH_UP_NEXT_MIN_MS = 120_000;

const EXIT = Object.freeze({ ok: 0, failed: 1 } as const);

function writeJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, sortedReplacer, 2)}\n`);
}

/** The day as a run reports it. */
function dayJson(record: DreamTriggerRecord | null): Record<string, unknown> | null {
  if (record === null) return null;
  return {
    day: record.day,
    closed: record.closed,
    reason: record.reason,
    retry_at: record.retry_at,
    failures: record.failures,
  };
}

function dayLine(record: DreamTriggerRecord | null): string {
  if (record === null) return "day: not recorded (this device does not keep the dream day)";
  if (record.closed) {
    return `day: ${record.day} closed${record.reason !== null ? ` (${record.reason})` : ""}`;
  }
  return `day: ${record.day} open (${record.reason}); next attempt after ${record.retry_at}`;
}

function refuse(
  json: boolean,
  message: string,
  extra: Record<string, unknown> = {},
  quiet = false,
): number {
  if (json && !quiet) writeJson({ ok: false, ...extra, error: message });
  process.stderr.write(`error: ${message}\n`);
  return EXIT.failed;
}

export async function cmdRun(argv: ReadonlyArray<string>): Promise<number> {
  const parsed = parseFlags(argv, {
    claim: { type: "string" },
    vault: { type: "string" },
    "no-vault": { type: "boolean" },
    config: { type: "string" },
    json: { type: "boolean" },
    "catch-up": { type: "string" },
  });
  // Every read and write below, the default ones too, is of this config's brain.
  return withConfigFile(parsed.flags["config"] as string | undefined, () => runUnderConfig(parsed));
}

async function runUnderConfig({ flags, positional }: ParsedArgs): Promise<number> {
  if (positional.length > 0) throw new CliError(`unexpected argument: ${positional[0]}`);
  const catchUpRaw = flags["catch-up"] as string | undefined;
  const catchUpMinutes = catchUpRaw === undefined ? undefined : Number(catchUpRaw);
  if (
    catchUpMinutes !== undefined &&
    (!Number.isFinite(catchUpMinutes) || catchUpMinutes <= 0 || catchUpMinutes > 24 * 60)
  ) {
    throw new CliError("--catch-up needs a number of minutes, above 0 and at most 1440");
  }
  const configPath = (flags["config"] as string | undefined) ?? defaultConfigPath();
  const json = flags["json"] === true;
  const token = flags["claim"] as string | undefined;
  if (token !== undefined && token.trim() === "") throw new CliError("--claim needs a token");
  const noVault = flags["no-vault"] === true;
  if (noVault && flags["vault"] !== undefined) {
    throw new CliError("--vault and --no-vault cannot be given together");
  }
  const place = machinePlace(configPath);
  // What records the outcome is complete before the claim is taken: an
  // ending a signal or an exit causes can load nothing.
  const dream = await openDream().groups("operations", "owner", "run");
  const { decisions } = await dream.loadDreamStatusOperations();
  dream.requireDreamOutcome({ place, decisions }, "dream run");
  const machine: RunMachine = { dream, place, decisions };

  // The worker proves its claim before anything else and writes its pid
  // into it, so no check judges it lost while it lives: a stale or
  // foreign token runs nothing and leaves the claim to its holder.
  let claimPath: string | null = null;
  if (token !== undefined) {
    const storeRoot = dream.configuredTriggerStoreRoot(place.config(), place);
    claimPath = dream.dreamTriggerClaimPath(dream.dreamTriggerRecordPath(storeRoot, place.dirs()));
    if (!dream.adoptClaim(claimPath, token, process.pid)) {
      return refuse(json, "the dream trigger's claim does not hold this token; nothing was run", {
        reason: "claim-not-held",
      });
    }
  }
  // Run by hand, it holds the trigger's claim itself for the whole run,
  // so a session's day check does not start a worker beside it; a claim
  // another run holds refuses this one before anything of it runs.
  let releaseRunClaim = NO_RELEASE;
  if (token === undefined) {
    try {
      releaseRunClaim = dream.holdDreamRunClaim(place, RUNNING_PROCESS, process.env);
    } catch (err) {
      if (!isLockContention(err)) throw err;
      return refuse(json, `dream failed: ${describeErrorChain(err)}`, { reason: "pass-running" });
    }
  }
  // The worker keeps its claim when the pass ran and its day could not be
  // recorded: the next day check finds it lost and backs off.
  let keepClaim = false;
  let target: string | null | undefined;
  // The worker records an outcome on every way it ends: an error no pass
  // path handled, a signal, an exit from anywhere. Only a kill that no
  // process can hear (SIGKILL) is left to the next check's lost worker.
  // An ending belongs to the day its pass started on: a catch-up run's
  // passes may cross midnight, so each of them moves this start.
  let passStartedAt = new Date();
  const ending =
    claimPath !== null && token !== undefined
      ? installWorkerEndings({
          dream,
          claimPath,
          token,
          vault: () => (target !== undefined ? target : noVault ? null : resolveVault(configPath)),
          place,
          decisions,
          startedAt: () => passStartedAt,
        })
      : null;
  try {
    target = noVault ? null : ((flags["vault"] as string | undefined) ?? resolveVault(configPath));
    const by = token !== undefined ? "worker" : "cli";
    const ran =
      catchUpMinutes !== undefined
        ? await runCatchUp(target, machine, json, by, Math.round(catchUpMinutes * 60_000), (at) => {
            passStartedAt = at;
          })
        : await runPass(target, machine, json, by);
    keepClaim = ran.unrecorded;
    return ran.code;
  } catch (err) {
    if (ending === null) throw err;
    // An error no pass path handled: a failed day, named in the worker log.
    keepClaim = ending.end(`the dream worker failed: ${describeErrorChain(err)}`, err);
    return EXIT.failed;
  } finally {
    ending?.settle();
    if (claimPath !== null && token !== undefined && !keepClaim)
      dream.releaseClaim(claimPath, token);
    releaseRunClaim();
  }
}

/** Signals a detached worker hears, and the exit code each ends it with. */
const WORKER_SIGNALS = Object.freeze({ SIGTERM: 143, SIGINT: 130, SIGHUP: 129 } as const);

/** What {@link installWorkerEndings} needs. */
export interface WorkerEndingContext {
  /** What records an ending and gives the claim back, loaded before the endings are installed. */
  readonly dream: Pick<DreamRunGroup, "recordDreamOutcomeResult" | "releaseClaim">;
  readonly claimPath: string;
  readonly token: string;
  /** The vault the pass runs on, read when an ending is recorded. */
  readonly vault: () => string | null;
  readonly place: DreamPlace;
  /** The reads of the decision model the outcome takes, loaded before the endings are installed. */
  readonly decisions: DreamDecisionReads;
  /** The start of the pass an ending belongs to, read when it is recorded. */
  readonly startedAt: () => Date;
  /** Ends the process (default `process.exit`). */
  readonly exit?: (code: number) => void;
}

/** The worker's endings, installed for one run. */
export interface WorkerEndings {
  /**
   * Record a failed day for an ending no pass path recorded, name it on
   * the error stream (the worker log), and say whether the claim must be
   * kept (the recording itself failed). Once per run.
   */
  readonly end: (message: string, err?: unknown) => boolean;
  /** The run recorded its own outcome: the listeners are removed. */
  readonly settle: () => void;
}

/**
 * Make every ending of the claimed worker record an outcome and give its
 * claim back. A detached worker that a signal ended at its default
 * disposition left its claim, its locks and an open record, with not a
 * line in its log, and the next check could only call it lost. A signal
 * is heard once the process turns its event loop (a synchronous pass
 * finishes first and records its own outcome); an exit from anywhere
 * before the run settles is recorded on the way out.
 */
export function installWorkerEndings(ctx: WorkerEndingContext): WorkerEndings {
  const exit = ctx.exit ?? ((code: number) => process.exit(code));
  let ended = false;
  let settled = false;
  const end = (message: string, err?: unknown): boolean => {
    if (ended || settled) return false;
    ended = true;
    try {
      process.stderr.write(`error: ${message}\n`);
    } catch {
      // no log to write to: the record still says it
    }
    let vault: string | null = null;
    try {
      vault = ctx.vault();
    } catch {
      vault = null;
    }
    const recording = ctx.dream.recordDreamOutcomeResult(vault, {
      place: ctx.place,
      decisions: ctx.decisions,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      startedAt: ctx.startedAt(),
      result: { threw: err ?? new Error(message) },
      by: "worker",
    });
    recorded(recording);
    return recording.kind === "failed";
  };
  const listeners = new Map<string, () => void>();
  for (const [signal, code] of Object.entries(WORKER_SIGNALS)) {
    const listener = (): void => {
      // A second signal while the first is being recorded changes nothing.
      if (ended || settled) return;
      const keep = end(`the dream worker was stopped by ${signal} before its pass ended`);
      settle();
      if (!keep) ctx.dream.releaseClaim(ctx.claimPath, ctx.token);
      exit(code);
    };
    listeners.set(signal, listener);
    process.on(signal, listener);
  }
  const onExit = (code: number): void => {
    if (settled) return;
    if (!end(`the dream worker exited with code ${code} before its pass ended`)) {
      ctx.dream.releaseClaim(ctx.claimPath, ctx.token);
    }
  };
  process.on("exit", onExit);
  function settle(): void {
    if (settled) return;
    settled = true;
    for (const [signal, listener] of listeners) process.removeListener(signal, listener);
    listeners.clear();
    process.removeListener("exit", onExit);
  }
  return { end, settle };
}

const NO_RELEASE = (): void => {};

/** How a pass run ended: its exit code, and whether its day went unrecorded. */
function done(code: number, recording?: DreamOutcomeRecording): PassRun {
  return { code, unrecorded: recording?.kind === "failed" };
}

/** The machine a run works on, with what its outcome is judged by. */
interface RunMachine {
  readonly dream: DreamGroupsOf<"operations" | "owner" | "run">;
  readonly place: DreamPlace;
  readonly decisions: DreamDecisionReads;
}

interface PassRun {
  readonly code: number;
  /** The pass ran and its day could not be recorded. */
  readonly unrecorded: boolean;
}

/** The record of a recording, and the failure named on the error stream. */
function recorded(recording: DreamOutcomeRecording): DreamTriggerRecord | null {
  if (recording.kind === "failed") {
    process.stderr.write(
      `warning: dream-day-unrecorded: the day of this pass could not be recorded: ${recording.message}\n`,
    );
  }
  return recording.kind === "recorded" ? recording.record : null;
}

/**
 * A catch-up run (`--catch-up <minutes>`): passes one after another, each
 * giving the launched agent what is left of the catch-up budget (its
 * sessions follow one another while ready work lasts), while the budget
 * lasts and the previous pass's agent answered something. For a backlog
 * (the first passes after a migration) instead of one session a day.
 */
async function runCatchUp(
  vault: string | null,
  machine: RunMachine,
  json: boolean,
  by: "worker" | "cli",
  budgetMs: number,
  onPassStart: (startedAt: Date) => void = () => {},
): Promise<PassRun> {
  const until = Date.now() + budgetMs;
  const passes: Array<Record<string, unknown>> = [];
  let last: PassRun = done(EXIT.ok);
  for (;;) {
    const left = until - Date.now();
    const started = new Date();
    onPassStart(started);
    // oxlint-disable-next-line no-await-in-loop -- passes run one after another
    const pass = await runOnePass(vault, machine, json, by, left, started);
    last = pass.run;
    passes.push({ ms: Date.now() - started.getTime(), ...pass.report });
    if (pass.run.code !== EXIT.ok) break;
    if (until - Date.now() < DREAM_CATCH_UP_NEXT_MIN_MS) break;
    if (pass.agentAnswered === 0) break;
  }
  if (json) {
    writeJson({ ok: last.code === EXIT.ok, catch_up: { budget_ms: budgetMs, passes } });
  } else {
    const answered = passes.reduce((n, p) => n + Number(p["agent_answered"] ?? 0), 0);
    process.stdout.write(
      `catch-up: ${passes.length} pass(es), ${answered} item(s) answered by the dream agent\n`,
    );
  }
  return last;
}

async function runPass(
  vault: string | null,
  machine: RunMachine,
  json: boolean,
  by: "worker" | "cli",
): Promise<PassRun> {
  return (await runOnePass(vault, machine, json, by, undefined)).run;
}

/** One pass; with `catchUpLeftMs`, the model work gets that much (a catch-up pass). */
async function runOnePass(
  vault: string | null,
  machine: RunMachine,
  json: boolean,
  by: "worker" | "cli",
  catchUpLeftMs: number | undefined,
  startedAt: Date = new Date(),
): Promise<{ run: PassRun; agentAnswered: number; report: Record<string, unknown> }> {
  const { AGENT_PROGRAMS } = await loadAgentPrograms();
  const { permissionWarningSinkFor } = await loadPermissionWarnings();
  const { dream, place, decisions } = machine;
  const { DreamNotOwnerError } = dream;
  const out = (run: PassRun, agentAnswered = 0, report: Record<string, unknown> = {}) => ({
    run,
    agentAnswered,
    report,
  });
  // A catch-up run writes one JSON document, the aggregate of its passes:
  // the refusal of a pass is in that pass's report, not a document of its
  // own before the aggregate.
  const quiet = catchUpLeftMs !== undefined;
  const refusal = (
    message: string,
    extra: Record<string, unknown>,
  ): { readonly code: number; readonly report: Record<string, unknown> } => ({
    code: refuse(json, message, extra, quiet),
    report: { error: message, ...extra },
  });
  try {
    dream.assertDreamOwner(vault, { live: true, place });
  } catch (err) {
    if (err instanceof DreamNotOwnerError) {
      const r = refusal(err.message, { code: err.code, reason: err.reason });
      return out(done(r.code), 0, r.report);
    }
    throw err;
  }
  // Everything the pass is made of is loaded before its first write: the
  // front door writes to the work queue already.
  const operations = await dream.loadDreamOperations();
  const pass = await openDream().pass();
  const { readBoardDreamLogs } = await openBoard().dreamLogs();
  const topics = await openTopics().groups("questions", "step");
  const topicOperations = await topics.loadTopicPassOperations();
  const topicStep = topics.topicDreamPassStep(topicOperations);
  const { boardDreamInputs, dreamPassHost, openDreamPassGroups } = await (
    await import("../../core/upkeep/index.ts")
  )
    .openUpkeep()
    .dreamSteps();
  const transition = await dreamTransitionImport();
  const board = await boardDreamInputs(BOARD_HOST, await boardStoreSource(place.configPath));
  const policy = await openRulePolicy();
  const opened = await openDreamPassGroups();
  const pulse = await viewRenderPulse();
  const viewBoard = await viewRenderBoard();
  const hostWith = (boardPage: BoardPageStep | null): DreamHost =>
    dreamPassHost(
      board,
      pulse,
      viewBoard,
      VIEW_PASS_HOST,
      boardPage,
      opened,
      topicStep,
      collectBetweenSteps,
      transition,
    );
  pass.requireDreamPass({ operations, place, host: hostWith(null) }, "dream run");
  // One deadline for the whole run: the safeguard starts before the
  // model work, which spends the deadline first, never more than its own
  // budget, and the pass gets what is left. A catch-up pass gives the
  // model work what is left of the catch-up budget instead, and the pass
  // its own safeguard after it.
  const timeoutMs = resolveSafeguardTimeoutMs(OPERATION.dream, place.configPath, process.env);
  const guardedAt = performance.now();
  const runSafeguard =
    catchUpLeftMs === undefined ? createSafeguard({ operation: OPERATION.dream, timeoutMs }) : null;
  const deadlineMs =
    catchUpLeftMs !== undefined ? catchUpLeftMs : topics.decideBudgetWithin(timeoutMs, 0);
  const closedQuestions =
    deadlineMs === 0
      ? undefined
      : await topics.prepareClosedQuestions(vault, {
          platformDirsEnv: processDirsEnv(),
          protectToOwner: restrictToOwner,
          boardHost: BOARD_HOST,
          o2bCommand,
          place,
          agentHost: AGENT_PROGRAMS,
          operations,
          topicOperations,
          background: true,
          ...(deadlineMs !== undefined ? { deadlineMs } : {}),
          ...(catchUpLeftMs !== undefined ? { agentBudgetMs: catchUpLeftMs } : {}),
        });
  // The board's reads of this machine's session logs (never throws; change task-board), bounded
  // by what is left of the pass: of the run's safeguard, or of the pass's own after a catch-up.
  const leftMs =
    timeoutMs === null || runSafeguard === null
      ? timeoutMs
      : timeoutMs - (performance.now() - guardedAt);
  const boardReads = (await readBoardDreamLogs(vault, { ...board, leftMs })) ?? undefined;
  const safeguard = runSafeguard ?? createSafeguard({ operation: OPERATION.dream, timeoutMs });
  const agentAnswered = closedQuestions?.agent?.answered ?? 0;
  const report = {
    produced: closedQuestions?.produced ?? 0,
    left: closedQuestions?.left ?? 0,
    agent_answered: agentAnswered,
  };
  // What the front door left in the work queue before the pass: produced
  // items and the answers of the decision model and the launched agent,
  // each a store append made when it happened.
  const kept: DreamWorkKept = {
    produced: report.produced,
    answered: (closedQuestions?.answered ?? 0) + agentAnswered,
  };
  // The board page step of the pass, its publisher loaded while the page
  // exists (the pass itself loads nothing).
  const boardPage = await pulse.boardPage.load(place.configPath);
  let summary: DreamRunSummary;
  try {
    // The pass's own store work is a long background operation: its
    // store locks wait up to two minutes for a busy holder (a live
    // session's hook or tool), not the five seconds a person waits on.
    // Scoped to this synchronous call, so no other lock inherits it.
    summary = withBackgroundLockWait(() =>
      pass.dream(
        vault,
        {
          operations,
          policy,
          platformDirsEnv: processDirsEnv(),
          warn: permissionWarningSinkFor(vault, place.configPath),
          place,
          ...(closedQuestions !== undefined ? { closedQuestions } : {}),
          ...(boardReads !== undefined ? { boardReads } : {}),
          safeguard,
        },
        hostWith(boardPage),
      ),
    );
  } catch (err) {
    const recording = dream.recordDreamOutcomeResult(vault, {
      place,
      decisions,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      startedAt,
      result: { threw: err },
      by,
      kept,
    });
    const day = recorded(recording);
    if (err instanceof DreamNotOwnerError) {
      const r = refusal(err.message, { code: err.code, reason: err.reason });
      return out(done(r.code, recording), agentAnswered, { ...report, ...r.report });
    }
    // A store lock that stayed busy past the wait, after the front door
    // left work in the queue: an incomplete pass, recorded as one; the
    // next pass applies the answers. Met before any work was left, in the
    // next pass again (the record says failed), or with a recording that
    // failed (the previous ending is unknown), it is a failure.
    if (dream.busyLockPassIncomplete(err, recording, kept)) {
      const message =
        `dream incomplete: ${kept.produced} item(s) produced and ${kept.answered} answer(s) ` +
        `recorded stay in the work queue for the next pass: ${describeErrorChain(err)}`;
      process.stderr.write(`warning: dream-store-lock-busy: ${message}\n`);
      const passJson = { ok: true, incomplete: message, day: dayJson(day) };
      if (catchUpLeftMs !== undefined) {
        // The report counts the agent's answers (`agent_answered`); the
        // zero only ends the catch-up here, so no further pass meets the
        // same busy lock and turns this incomplete day into a failure.
        return out(done(EXIT.ok, recording), 0, { ...report, ...passJson });
      }
      if (json) writeJson(passJson);
      else process.stdout.write(`${[message, dayLine(day)].join("\n")}\n`);
      return out(done(EXIT.ok, recording), agentAnswered, { ...report, incomplete: message });
    }
    const message = `dream failed: ${describeErrorChain(err)}`;
    const r = refusal(message, { day: dayJson(day) });
    return out(done(r.code, recording), agentAnswered, { ...report, ...r.report });
  }
  const recording = dream.recordDreamOutcomeResult(vault, {
    place,
    decisions,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    startedAt,
    result: { returned: true },
    by,
  });
  const day = recorded(recording);
  for (const w of summary.warnings ?? []) {
    process.stderr.write(`warning: ${w.code}: ${w.message}\n`);
  }
  const passJson = {
    ok: true,
    run_id: summary.run_id,
    changed: summary.changed,
    ...(summary.model_work !== undefined ? { model_work: summary.model_work } : {}),
    day: dayJson(day),
  };
  // A catch-up pass is reported in the catch-up's own output.
  if (catchUpLeftMs !== undefined) {
    return out(done(EXIT.ok, recording), agentAnswered, { ...report, ...passJson });
  }
  if (json) {
    writeJson(passJson);
  } else {
    process.stdout.write(
      [`run_id: ${summary.run_id}`, `changed: ${summary.changed}`, dayLine(day)].join("\n") + "\n",
    );
  }
  return out(done(EXIT.ok, recording), agentAnswered, { ...report, run_id: summary.run_id });
}
