/**
 * The capture behind `session-capture.ts`: what an event becomes, in the
 * four ways one is captured. The hook hands an event over and is gone, so it
 * loads this file only where it has to capture itself.
 *
 *  - {@link runWorker}: the worker, over every entry of the outbox;
 *  - {@link runClaimedEntry}: a child of it, for one entry of other settings;
 *  - {@link captureOwnEntry}: the hook, for its entry whose worker did not start;
 *  - {@link captureNow}: the hook, for an event that is in no outbox.
 */

import { existsSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import {
  captureSessionLifecycleEvent,
  type CaptureSessionLifecycleOptions,
  type CaptureSessionLifecycleResult,
  holdsTypedRequest,
  isSessionEndPayload,
} from "../../src/core/brain/session-lifecycle.ts";
import type { ObservedEvent } from "../../src/core/board/index.ts";
import { openPolicy, SafeguardTimeoutError } from "../../src/core/brain/policy/index.ts";
import { defaultConfigPath, readDeviceId, resolveAgentName } from "../../src/core/config.ts";
import {
  CAPTURE_WORKER_CEILING_MS,
  type CapturableEntry,
  type CaptureContext,
  type CaptureOutcome,
  type CaptureSteps,
  capturingPlace,
  captureClaimedEntry,
  captureWaitingEntry,
  drainCaptureOutbox,
  environmentOf,
} from "../../src/core/delivery/anticipatory-queue.ts";
import {
  loadPermissionWarnings,
  processDirsEnv,
  restrictToOwner,
} from "../../src/core/runtime/index.ts";
import type { MaintenanceProgramsGroup } from "../../src/core/maintenance/index.ts";
import { recordSkippedWrite, StoreWriteError } from "../../src/core/store/store-write.ts";
import {
  flushVerifiedPrefixes,
  trustVerifiedPrefixes,
} from "../../src/core/store/verified-prefixes.ts";
import { auditCapture, errorName } from "./capture-audit.ts";
import { brainOf, isStoreOf } from "./capture-brain.ts";
import { sweepLeftovers } from "./capture-leftovers.ts";
import {
  type HookTarget,
  packStampOperations,
  resolveHookTarget,
  searchConfigOperations,
  targetOfWaitingEvent,
} from "./hook-vault.ts";
import { armProcessCeiling, ceilingSafeguard } from "./process-ceiling.ts";
import {
  CROWDED_FLAG,
  END_PART_CEILING_MS,
  END_PART_EXIT,
  END_PART_FLAG,
  GONE_PROJECT_FIELD,
} from "./session-end-part.ts";

const HOOKS_DIR = dirname(import.meta.dir);
/** The hook itself, which a child for an entry of other settings runs. */
const CAPTURE_HOOK = join(HOOKS_DIR, "session-capture.ts");
const PULSE_END = join(HOOKS_DIR, "pulse-session-end.ts");
const GAP_PROMOTE = join(HOOKS_DIR, "gap-promote.ts");

/** Makes `session-capture.ts` capture one claimed entry: `--entry <outbox> <name> <until>`. */
const ENTRY_FLAG = "--entry";

/** How far in front of its worker's ceiling a child is ended, so the worker still settles its entry. */
const CHILD_MARGIN_MS = 5_000;

/**
 * How far in front of the moment it is ended a child stops by itself, and
 * ends the part of a session end it runs: nothing it started outlives it.
 */
const CHILD_STOP_MS = 1_000;

/** What a child answers its worker, as the first line of its standard output. */
type ChildAnswer =
  | { readonly outcome: CaptureOutcome | "gone" }
  | { readonly failure: string; readonly name?: string };

/** The answer for `error`: its code, or without one its class. Causes that share a code differ by `name`. */
export function failureAnswer(error: unknown): ChildAnswer {
  const failure = errorName(error);
  return error instanceof Error && error.name !== failure
    ? { failure, name: error.name }
    : { failure };
}

const OUTCOMES: ReadonlySet<unknown> = new Set(
  Object.keys({ done: 0, refused: 0, unfinished: 0, gone: 0 } satisfies Record<
    CaptureOutcome | "gone",
    0
  >),
);

/** Milliseconds to `at`, for a child or a deadline that needs at least one. */
const until = (at: number): number => Math.max(1, at - Date.now());

/** Run `work` trusting what this machine verified of the store before, and keep what it verified. */
async function withVerifiedPrefixes<T>(work: () => Promise<T>): Promise<T> {
  trustVerifiedPrefixes();
  try {
    return await work();
  } finally {
    // Kept now and not at exit: a process killed at its limit keeps it.
    flushVerifiedPrefixes();
  }
}

/** The options of a capture that belong to the event and not to this process. */
type EventOptions = Pick<
  CaptureSessionLifecycleOptions,
  | "eventId"
  | "now"
  | "transcriptBytes"
  | "othersAt"
  | "crowded"
  | "resumed"
  | "suppressed"
  | "goneProject"
  | "onWriteRefused"
>;

/** Capture `payload` in `vault`, until `ceilingAt` at the latest. */
async function captureInto(
  vault: string,
  payload: unknown,
  ceilingAt: number,
  event: EventOptions,
): Promise<CaptureSessionLifecycleResult> {
  const configPath = defaultConfigPath();
  const { permissionWarningSinkFor } = await loadPermissionWarnings();
  const markers = await (
    await import("../../src/core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("markers");
  const policyHandle = openPolicy({ vault, configPath });
  try {
    return await captureSessionLifecycleEvent(vault, payload, {
      ...event,
      policy: {
        ...(await policyHandle.rulePolicy()),
        discoverMarkersDetailed: markers.discoverMarkersDetailed,
        isFeedbackMarker: markers.isFeedbackMarker,
      },
      stampReads: await packStampOperations(),
      searchOperations: await searchConfigOperations(configPath),
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      warn: permissionWarningSinkFor(vault),
      protectToOwner: restrictToOwner,
      agent: resolveAgentName(),
      configPath,
      env: process.env,
      safeguard: await ceilingSafeguard(until(ceilingAt)),
    });
  } finally {
    policyHandle.close();
  }
}

/**
 * What the task board may learn from an event: the session, its transcript
 * and what the host reported. `null` for one that brings nothing to see: of a
 * child session, of a delegated agent, without a transcript, and the end of a
 * session nobody typed a request in.
 */
async function workEventOf({ payload, at, cwd }: CapturableEntry): Promise<ObservedEvent | null> {
  const text = (name: string): string | null => {
    const value = payload[name];
    return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
  };
  const session = text("session_id");
  const transcript = text("transcript_path");
  const event = text("hook_event_name") ?? text("event");
  if (session === null || transcript === null || event === "SubagentStop") return null;
  if (text("agent_id") !== null || process.env["OPEN_SECOND_BRAIN_SESSION_ROLE"] === "child") {
    return null;
  }
  const sessionEnded = event === "SessionEnd";
  // Only the end: at a prompt the host has not written the request yet.
  if (sessionEnded && !(await holdsTypedRequest(transcript))) return null;
  return {
    session,
    transcript,
    cwd: text("cwd") ?? cwd,
    at: Date.parse(at),
    turnOver: event === "Stop",
    sessionEnded,
  };
}

/**
 * Let the board look at the work after `entry`, in the time left until
 * `ceilingAt`; with none left the next event looks. A failure is one audit
 * line, never one of the capture.
 */
async function observeWorkOf(
  entry: CapturableEntry,
  target: HookTarget,
  ceilingAt: number,
): Promise<void> {
  const gitBudgetMs = ceilingAt - CHILD_MARGIN_MS - Date.now();
  if (gitBudgetMs <= 0) return;
  try {
    const event = await workEventOf(entry);
    if (event === null) return;
    const { observeAfter } = await import("./capture-observed.ts");
    await observeAfter(event, target, { gitBudgetMs });
  } catch (error) {
    auditCapture("observed_work_failed", { errors: [errorName(error)] });
  }
}

/**
 * The steps of an entry in this process, which has the settings and the
 * folder of the entry. With `observes` the cards of the task board follow
 * the work of the sessions once an attempt is settled: only where no host
 * waits.
 */
function stepsUntil(
  ceilingAt: number,
  { observes }: { observes: boolean },
): CaptureSteps & Required<Pick<CaptureSteps, "afterwards">> {
  let look: (() => Promise<void>) | null = null;
  return {
    capture: async (entry, context) => {
      look = null;
      leaveGoneFolder(entry.cwd);
      const target = targetOfWaitingEvent();
      if (entry.record !== undefined) {
        return writeHandedRecord(entry, entry.record, target, context);
      }
      refuseAnotherVault(entry, target);
      const goneProject = goneProjectOf(entry);
      if (target === null) return { refused: false, resumed: context.resumed() };
      const refusals: unknown[] = [];
      const result = await captureInto(target.vault, entry.payload, ceilingAt, {
        eventId: entry.id,
        now: new Date(entry.at),
        othersAt: context.othersAt(),
        crowded: context.crowded(),
        resumed: context.resumed(),
        onWriteRefused: (error) => refusals.push(error),
        ...(entry.transcriptBytes === undefined ? {} : { transcriptBytes: entry.transcriptBytes }),
        ...(entry.suppressed === undefined ? {} : { suppressed: entry.suppressed }),
        ...(goneProject === undefined ? {} : { goneProject }),
      });
      const refused = result.refused === true;
      // Of an event that is done these were refused for what they hold; of
      // one that waits they are written at its next attempt.
      if (!refused) for (const refusal of refusals) recordSkippedWrite(refusal);
      if (observes && !refused && result.boundary_decision === "capture") {
        look = () => observeWorkOf(entry, target, ceilingAt);
      }
      return { refused, resumed: result.resumed === true };
    },
    endParts: (entry, { resumed }, { crowded }) => {
      leaveGoneFolder(entry.cwd);
      const gone = goneProjectOf(entry);
      const payload =
        gone === undefined ? entry.payload : { ...entry.payload, [GONE_PROJECT_FIELD]: gone };
      return runEndParts(payload, { resumed, crowded: crowded() }, ceilingAt);
    },
    afterwards: async () => {
      const next = look;
      look = null;
      await next?.();
    },
  };
}

/**
 * Write the record an entry holds, once, into the brain it was made in. With
 * another one here the entry waits as for a busy store: its own may be served
 * again. A record refused for where it belongs is counted where every skipped
 * hook write is; any other failure is thrown, and the entry waits or is tried
 * again.
 */
async function writeHandedRecord(
  entry: CapturableEntry,
  record: NonNullable<CapturableEntry["record"]>,
  target: HookTarget | null,
  context: CaptureContext,
): Promise<{ refused: boolean; resumed: false }> {
  const { writeRecordOnce } = await import("./quote-check-record.ts");
  if (target === null || !isRecordedVault(entry, target) || !isStoreOf(entry, target.vault)) {
    if (context.crowded()) throw new RecordedVaultGone("a record was made in another brain");
    return { refused: true, resumed: false };
  }
  try {
    writeRecordOnce(target.vault, record, entry.private);
  } catch (error) {
    // A machine without the partition the record belongs to never takes it.
    const { reason } = error instanceof StoreWriteError ? error : { reason: null };
    if (reason !== "partition-unavailable" && reason !== "shared-only") throw error;
    recordSkippedWrite(error);
  }
  return { refused: false, resumed: false };
}

/** The vault an event was recorded for cannot be resolved: it is captured in no other one. */
class RecordedVaultGone extends Error {
  override readonly name = "RecordedVaultGone";
}

/**
 * Whether `target` is the vault `entry` was recorded for, or it names none. A
 * switched machine without it serves its brain from the store, which is the
 * same one.
 */
function isRecordedVault({ vault }: CapturableEntry, target: HookTarget | null): boolean {
  if (vault === undefined || target?.unreachable !== undefined) return true;
  return target?.hasVault === true && target.missing === undefined && target.vault === vault;
}

/** Throws unless `target` is the vault `entry` was recorded for. */
function refuseAnotherVault(entry: CapturableEntry, target: HookTarget | null): void {
  if (isRecordedVault(entry, target)) return;
  throw new RecordedVaultGone("the vault an event was recorded for is gone");
}

/** The brain this process writes to; none where that cannot be told, and its records are captured apart. */
function servedBrain(): ReturnType<typeof brainOf> {
  try {
    const target = resolveHookTarget();
    return target === null ? {} : brainOf(target.vault, target.hasVault);
  } catch {
    return {};
  }
}

/** The recorded project of `entry`, when the folder of its session is gone. */
function goneProjectOf({ payload, cwd, project }: CapturableEntry): CapturableEntry["project"] {
  const folder = payload["cwd"];
  const named = typeof folder === "string" && folder.trim() !== "" ? folder : cwd;
  return existsSync(named) ? undefined : project;
}

/** The programs of this checkout, for the captures that need a process of their own. */
async function programs(): Promise<MaintenanceProgramsGroup> {
  const { openMaintenance } = await import("../../src/core/maintenance/index.ts");
  return openMaintenance().programs();
}

/**
 * The two other parts of a session end, one after the other, each in a
 * process of its own with the settings and the folder of this one. Neither
 * stops the other. The pulse lines of a session that runs again stay.
 */
async function runEndParts(
  payload: unknown,
  { resumed, crowded }: { readonly resumed: boolean; readonly crowded: boolean },
  ceilingAt: number,
): Promise<"done" | "refused"> {
  const { runSelf, selfCommand } = await programs();
  const flags = crowded ? [END_PART_FLAG, CROWDED_FLAG] : [END_PART_FLAG];
  const failures: unknown[] = [];
  let refused = false;
  for (const part of resumed ? [GAP_PROMOTE] : [PULSE_END, GAP_PROMOTE]) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- both write to one store, one at a time
      const { exitCode } = await runSelf([...selfCommand(part), ...flags], {
        env: process.env,
        cwd: process.cwd(),
        input: JSON.stringify(payload),
        timeoutMs: Math.min(
          END_PART_CEILING_MS + CHILD_MARGIN_MS,
          until(ceilingAt - CHILD_STOP_MS),
        ),
      });
      if (exitCode === END_PART_EXIT.refused) refused = true;
      else if (exitCode !== END_PART_EXIT.done) throw new SessionEndPartFailed(part);
    } catch (failure) {
      failures.push(failure);
    }
  }
  if (failures.length > 0) throw failures[0];
  return refused ? "refused" : "done";
}

/** A part of a session end that ended with an error. */
class SessionEndPartFailed extends Error {
  override readonly name = "SessionEndPartFailed";
}

/** A child that captured an entry ended without a known answer, or with an error of this name. */
class CaptureChildFailed extends Error {
  readonly code: string | undefined;
  constructor(failure?: string, name?: string) {
    super("the capture in a process of its own failed");
    // A child names a system error by its code, which no class name looks like.
    this.code = failure?.includes("_") === true ? failure : undefined;
    this.name = (this.code === undefined ? failure : (name ?? failure)) ?? "CaptureChildFailed";
  }
}

/** The folder `path`, or the nearest one above it that is there: a child needs one to start in. */
function existingFolder(path: string): string {
  for (let at = path; ; at = dirname(at)) {
    if (existsSync(at)) return at;
    if (dirname(at) === at) return homedir();
  }
}

/**
 * Stand in the nearest folder above `folder` when the working folder of this
 * process is gone: from there no vault is resolved and no process starts.
 */
function leaveGoneFolder(folder: string): void {
  try {
    if (existsSync(process.cwd())) return;
  } catch {
    // Gone before this process first asked for it.
  }
  process.chdir(existingFolder(folder));
}

/** The outcome a child answered; the failure it answered is thrown. */
export function answerOf(stdout: string): CaptureOutcome | "gone" {
  let answer: Partial<{ outcome: unknown; failure: unknown; name: unknown }> | null;
  try {
    answer = JSON.parse(stdout) as typeof answer;
  } catch {
    throw new CaptureChildFailed();
  }
  if (OUTCOMES.has(answer?.outcome)) return answer!.outcome as CaptureOutcome | "gone";
  const text = (value: unknown): string | undefined =>
    typeof value === "string" ? value : undefined;
  throw new CaptureChildFailed(text(answer?.failure), text(answer?.name));
}

/** The worker, started in `cwd`: capture what waits in `outbox`, then look for what older versions left. */
export async function runWorker(outbox: string, cwd: string): Promise<void> {
  const ceilingAt = Date.now() + CAPTURE_WORKER_CEILING_MS;
  const disarm = armProcessCeiling({
    ceilingMs: CAPTURE_WORKER_CEILING_MS,
    onExpire: () => auditCapture("hook_ceiling_exceeded", { mode: "worker" }),
  });
  const steps = stepsUntil(ceilingAt, { observes: true });
  /** The child that has answered and may still look at the board. */
  let child: Promise<unknown> | null = null;
  const captureApart = async (
    entry: CapturableEntry,
    { name }: CaptureContext,
  ): Promise<CaptureOutcome | "gone"> => {
    const { runSelf, selfCommand } = await programs();
    const endedAt = ceilingAt - CHILD_MARGIN_MS;
    const answered = Promise.withResolvers<string>();
    const run = runSelf(
      [...selfCommand(CAPTURE_HOOK), ENTRY_FLAG, outbox, name, String(endedAt - CHILD_STOP_MS)],
      {
        env: await environmentOf(entry, process.env),
        cwd: existingFolder(entry.cwd),
        input: "",
        timeoutMs: until(endedAt),
        onStdout: (printed) => {
          const end = printed.indexOf("\n");
          if (end >= 0) answered.resolve(printed.slice(0, end));
        },
      },
    );
    child = run.catch(() => null);
    return answerOf(await Promise.race([answered.promise, run.then(({ stdout }) => stdout)]));
  };
  const afterwards = async (): Promise<void> => {
    await steps.afterwards();
    await child;
    child = null;
  };
  try {
    const own = await capturingPlace(cwd, process.env);
    // Said once for all it captures: the link of the folder may go meanwhile.
    if (own.vault !== undefined) process.env["VAULT_DIR"] = own.vault;
    await withVerifiedPrefixes(async () => {
      const { faults } = await drainCaptureOutbox(outbox, {
        ...steps,
        afterwards,
        captureApart,
        own: { ...own, serves: servedBrain() },
      });
      if (faults.length > 0) {
        auditCapture("capture_outbox_fault", { errors: faults.map(errorName) });
      }
    });
    sweepLeftovers(outbox);
  } finally {
    disarm();
  }
}

/**
 * The child of a worker, which ends it soon after `ceilingAt`: capture the
 * entry the worker claimed, answer, and look at the board. The worker
 * settles the entry as soon as it has the answer.
 */
export async function runClaimedEntry(
  outbox: string,
  name: string,
  ceilingAt: number,
): Promise<void> {
  const disarm = armProcessCeiling({ ceilingMs: until(ceilingAt) });
  const steps = stepsUntil(ceilingAt, { observes: true });
  await withVerifiedPrefixes(async () => {
    let answer: ChildAnswer;
    try {
      answer = { outcome: await captureClaimedEntry(outbox, name, steps) };
    } catch (error) {
      answer = failureAnswer(error);
    }
    // At once: this process may be ended during the look.
    writeSync(1, `${JSON.stringify(answer)}\n`);
    await steps.afterwards();
  });
  disarm();
}

/** The hook, which could not start a worker: capture its own entry until `ceilingAt`. */
export async function captureOwnEntry(
  outbox: string,
  name: string,
  ceilingAt: number,
): Promise<void> {
  const { faults } = await withVerifiedPrefixes(() =>
    captureWaitingEntry(outbox, name, stepsUntil(ceilingAt, { observes: false })),
  );
  if (faults.length > 0) auditCapture("capture_outbox_fault", { errors: faults.map(errorName) });
}

/** The hook, for an event the outbox does not hold: capture it once, with the parts of an end. */
export async function captureNow(payload: unknown, ceilingAt: number): Promise<void> {
  leaveGoneFolder(homedir());
  const target = resolveHookTarget();
  if (target === null) return;
  try {
    await withVerifiedPrefixes(() =>
      // A write that is refused is counted where every skipped hook write
      // is, and the capture goes on with the rest of the event.
      captureInto(target.vault, payload, ceilingAt, { onWriteRefused: recordSkippedWrite }),
    );
  } catch (error) {
    if (!(error instanceof SafeguardTimeoutError)) throw error;
    auditCapture("hook_ceiling_exceeded", { cooperative: true });
  } finally {
    if (isSessionEndPayload(payload)) await runEndPartsOnce(payload, ceilingAt);
  }
}

/** The parts of an end that is in no outbox; a failure of theirs hides none of the capture. */
async function runEndPartsOnce(payload: unknown, ceilingAt: number): Promise<void> {
  try {
    await runEndParts(payload, { resumed: false, crowded: false }, ceilingAt);
  } catch (error) {
    auditCapture("session_end_part_failed", { error: errorName(error) });
  }
}
