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

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import {
  captureSessionLifecycleEvent,
  type CaptureSessionLifecycleOptions,
  type CaptureSessionLifecycleResult,
  holdsTypedRequest,
} from "../../src/core/brain/session-lifecycle.ts";
import type { ObservedEvent } from "../../src/core/board/index.ts";
import { openPolicy, SafeguardTimeoutError } from "../../src/core/brain/policy/index.ts";
import {
  defaultConfigPath,
  discoverConfig,
  readDeviceId,
  resolveAgentName,
} from "../../src/core/config.ts";
import {
  CAPTURE_WORKER_CEILING_MS,
  type CapturableEntry,
  type CaptureContext,
  type CaptureOutcome,
  type CaptureSteps,
  capturingSettings,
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
import { configuredStore } from "../../src/core/store/read/store-entities.ts";
import { recordSkippedWrite } from "../../src/core/store/store-write.ts";
import {
  flushVerifiedPrefixes,
  trustVerifiedPrefixes,
} from "../../src/core/store/verified-prefixes.ts";
import { auditCapture, errorName } from "./capture-audit.ts";
import { sweepLeftovers } from "./capture-leftovers.ts";
import {
  type HookTarget,
  packStampOperations,
  resolveHookTarget,
  searchConfigOperations,
} from "./hook-vault.ts";
import { armProcessCeiling, ceilingSafeguard } from "./process-ceiling.ts";
import { END_PART_CEILING_MS, END_PART_EXIT, END_PART_FLAG } from "./session-end-part.ts";

const HOOKS_DIR = dirname(import.meta.dir);
/** The hook itself, which a child for an entry of other settings runs. */
const CAPTURE_HOOK = join(HOOKS_DIR, "session-capture.ts");
const PULSE_END = join(HOOKS_DIR, "pulse-session-end.ts");
const GAP_PROMOTE = join(HOOKS_DIR, "gap-promote.ts");

/** The argument that makes `session-capture.ts` capture one claimed entry: `--entry <outbox> <name>`. */
const ENTRY_FLAG = "--entry";

/** How far in front of its worker's ceiling a child is ended, so the worker still settles its entry. */
const CHILD_MARGIN_MS = 5_000;

/** What a child answers its worker on standard output. */
type ChildAnswer = { readonly outcome: CaptureOutcome | "gone" } | { readonly failure: string };

const OUTCOMES: ReadonlySet<unknown> = new Set(["done", "refused", "gone"]);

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
  "eventId" | "now" | "transcriptBytes" | "othersAt" | "resumed" | "suppressed" | "onWriteRefused"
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
 * Where a kept event is captured, or `null` when this machine has neither a
 * vault nor a store. Throws when that cannot be told: a hook without a
 * target ends quietly, but an event that waits can wait for the settings.
 */
function targetOfKept(): HookTarget | null {
  const target = resolveHookTarget();
  if (target !== null) return target;
  discoverConfig();
  configuredStore();
  return null;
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

/** Let the board look at the work after `entry`. A failure is one audit line, never one of the capture. */
async function observeWorkOf(entry: CapturableEntry, target: HookTarget): Promise<void> {
  try {
    const event = await workEventOf(entry);
    if (event === null) return;
    const { observeAfter } = await import("./capture-observed.ts");
    await observeAfter(event, target);
  } catch (error) {
    auditCapture("observed_work_failed", { errors: [errorName(error)] });
  }
}

/**
 * The steps of an entry in this process, which has the settings and the
 * folder of the entry. With `observes` the cards of the task board follow
 * the work of the sessions after each capture: only where no host waits.
 */
function stepsUntil(ceilingAt: number, { observes }: { observes: boolean }): CaptureSteps {
  return {
    capture: async (entry, context) => {
      const target = targetOfKept();
      if (target === null) return { refused: false, resumed: context.resumed() };
      const refusals: unknown[] = [];
      const result = await captureInto(target.vault, entry.payload, ceilingAt, {
        eventId: entry.id,
        now: new Date(entry.at),
        othersAt: context.othersAt(),
        resumed: context.resumed(),
        onWriteRefused: (error) => refusals.push(error),
        ...(entry.transcriptBytes === undefined ? {} : { transcriptBytes: entry.transcriptBytes }),
        ...(entry.suppressed === undefined ? {} : { suppressed: entry.suppressed }),
      });
      const refused = result.refused === true;
      // Of an event that is done these were refused for what they hold; of
      // one that waits they are written at its next attempt.
      if (!refused) for (const refusal of refusals) recordSkippedWrite(refusal);
      if (observes && !refused && result.boundary_decision === "capture") {
        await observeWorkOf(entry, target);
      }
      return { refused, resumed: result.resumed === true };
    },
    endParts: (entry, { resumed }) => runEndParts(entry.payload, resumed, ceilingAt),
  };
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
  resumed: boolean,
  ceilingAt: number,
): Promise<CaptureOutcome> {
  const { runSelf, selfCommand } = await programs();
  const failures: unknown[] = [];
  let refused = false;
  for (const part of resumed ? [GAP_PROMOTE] : [PULSE_END, GAP_PROMOTE]) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- both write to one store, one at a time
      const { exitCode } = await runSelf([...selfCommand(part), END_PART_FLAG], {
        env: process.env,
        cwd: process.cwd(),
        input: JSON.stringify(payload),
        timeoutMs: Math.min(END_PART_CEILING_MS + CHILD_MARGIN_MS, until(ceilingAt)),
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
  constructor(name?: string) {
    super("the capture in a process of its own failed");
    this.name = name ?? "CaptureChildFailed";
  }
}

/** The folder `path`, or the nearest one above it that is there: a child needs one to start in. */
function existingFolder(path: string): string {
  for (let at = path; ; at = dirname(at)) {
    if (existsSync(at)) return at;
    if (dirname(at) === at) return homedir();
  }
}

function answerOf(stdout: string): CaptureOutcome | "gone" {
  let answer: Partial<{ outcome: unknown; failure: unknown }> | null;
  try {
    answer = JSON.parse(stdout) as typeof answer;
  } catch {
    throw new CaptureChildFailed();
  }
  if (OUTCOMES.has(answer?.outcome)) return answer!.outcome as CaptureOutcome | "gone";
  throw new CaptureChildFailed(typeof answer?.failure === "string" ? answer.failure : undefined);
}

/** The worker: capture what waits in `outbox`, then look for what older versions left. */
export async function runWorker(outbox: string): Promise<void> {
  const ceilingAt = Date.now() + CAPTURE_WORKER_CEILING_MS;
  const disarm = armProcessCeiling({
    ceilingMs: CAPTURE_WORKER_CEILING_MS,
    onExpire: () => auditCapture("hook_ceiling_exceeded", { mode: "worker" }),
  });
  const captureApart = async (
    entry: CapturableEntry,
    { name }: CaptureContext,
  ): Promise<CaptureOutcome | "gone"> => {
    const { runSelf, selfCommand } = await programs();
    const { stdout } = await runSelf([...selfCommand(CAPTURE_HOOK), ENTRY_FLAG, outbox, name], {
      env: await environmentOf(entry, process.env),
      cwd: existingFolder(entry.cwd),
      input: "",
      timeoutMs: until(ceilingAt - CHILD_MARGIN_MS),
    });
    return answerOf(stdout);
  };
  try {
    await withVerifiedPrefixes(async () => {
      const { faults } = await drainCaptureOutbox(outbox, {
        ...stepsUntil(ceilingAt, { observes: true }),
        captureApart,
        own: { settings: await capturingSettings(process.env), cwd: process.cwd() },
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

/** The child of a worker: capture the entry it claimed and answer on standard output. */
export async function runClaimedEntry(outbox: string, name: string): Promise<void> {
  const disarm = armProcessCeiling({ ceilingMs: CAPTURE_WORKER_CEILING_MS });
  let answer: ChildAnswer;
  try {
    const steps = stepsUntil(Date.now() + CAPTURE_WORKER_CEILING_MS, { observes: true });
    answer = {
      outcome: await withVerifiedPrefixes(() => captureClaimedEntry(outbox, name, steps)),
    };
  } catch (error) {
    answer = { failure: errorName(error) };
  }
  process.stdout.write(JSON.stringify(answer));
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
    if (isSessionEnd(payload)) await runEndParts(payload, false, ceilingAt);
  }
}

function isSessionEnd(payload: unknown): boolean {
  const { hook_event_name: name, event } = (payload ?? {}) as Record<string, unknown>;
  return (name ?? event) === "SessionEnd";
}
