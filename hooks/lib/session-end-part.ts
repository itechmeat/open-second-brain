/**
 * The contract between the worker of the capture outbox and the two other
 * parts of a session end (`pulse-session-end.ts`, `gap-promote.ts`). Started
 * by the worker they answer with an exit code, so an end whose part the
 * store refused waits for a further run. Started by a host they exit 0
 * whatever happened, as every hook does.
 */

import type { GoneProject } from "../../src/core/brain/project-identity.ts";
import { type ProcessCeilingOptions, resolveHookCeilingMs } from "./process-ceiling.ts";

/** The argument the worker starts a part with. */
export const END_PART_FLAG = "--end-part";

/** Beside {@link END_PART_FLAG}: half of the outbox is taken (`CaptureContext.crowded`). */
export const CROWDED_FLAG = "--crowded";

/** Where a part finds the project of its session in its payload, when the session's folder is gone. */
export const GONE_PROJECT_FIELD = "gone_project";

/** How a part ended, as its exit code; the second is `EX_TEMPFAIL` of sysexits. */
export const END_PART_EXIT = Object.freeze({ done: 0, refused: 75, failed: 1 });

/** The time a part has that no host waits for. */
export const END_PART_CEILING_MS = 60_000;

/** Whether the worker started this process, and it answers with its exit code. */
export function runsAsEndPart(): boolean {
  return process.argv.includes(END_PART_FLAG);
}

/**
 * The ceiling of this process: a hook's own, or the longer one of a part the
 * worker started, which then answers that it failed.
 */
export function endPartCeiling(): Pick<ProcessCeilingOptions, "ceilingMs" | "exit"> {
  if (!runsAsEndPart()) return { ceilingMs: resolveHookCeilingMs() };
  return { ceilingMs: END_PART_CEILING_MS, exit: () => process.exit(END_PART_EXIT.failed) };
}

/** The project the worker recorded for a folder that is gone; a host's payload names none. */
export function goneProjectIn(payload: object): GoneProject | undefined {
  if (!runsAsEndPart()) return undefined;
  return (payload as { readonly [GONE_PROJECT_FIELD]?: GoneProject })[GONE_PROJECT_FIELD];
}

/** Answer the worker that this part threw `error`; nothing for a host. */
export async function answerFailure(error: unknown): Promise<void> {
  if (!runsAsEndPart()) return;
  process.exitCode = END_PART_EXIT.failed;
  const { waitsForItsPlace } = await import("../../src/core/delivery/anticipatory-queue.ts");
  const crowded = (): boolean => process.argv.includes(CROWDED_FLAG);
  if (await waitsForItsPlace(error, crowded)) process.exitCode = END_PART_EXIT.refused;
}

/** Answer the worker that the store refused a piece of this part for now; nothing for a host. */
export function answerRefused(): void {
  if (runsAsEndPart()) process.exitCode = END_PART_EXIT.refused;
}
