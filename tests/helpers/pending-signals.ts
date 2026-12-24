/**
 * The signals lane of the review queue as the tests drive it: a signal
 * staged with an explicit target folder through the rules door, and the
 * listing, apply and reject of the notes door.
 */
import { readDeviceId } from "../../src/core/config.ts";
import { openNotes, type NotesPendingGroup } from "../../src/core/brain/notes/index.ts";
import { brainDirsForWrite } from "../../src/core/brain/paths.ts";
import type { BrainSignal } from "../../src/core/brain/types.ts";
import type { PlatformDirsEnv } from "../../src/core/paths/index.ts";
import { openRules, type RulesSignalsGroup } from "../../src/core/rules/index.ts";

const pending = await openNotes().pending();
const { writeSignal } = await openRules().signals();
type WriteSignalArgs = Parameters<RulesSignalsGroup["writeSignal"]>;

export const { InvalidPendingIdError, PendingApplyConflictError, PendingSignalNotFoundError } =
  pending;
export const applyPending: NotesPendingGroup["applyPendingLane"] = pending.applyPendingLane;
export const rejectPending: NotesPendingGroup["rejectPendingLane"] = pending.rejectPendingLane;

/** One readable staged signal. */
export interface PendingEntry {
  readonly id: string;
  readonly path: string;
  readonly signal: BrainSignal;
}

/** Write a signal straight into the staging folder, whatever the write approval lane says. */
export function stagePendingSignal(
  vault: string,
  input: WriteSignalArgs[1],
  platformDirsEnv: PlatformDirsEnv,
  policy: WriteSignalArgs[2]["policy"],
): { readonly id: string; readonly path: string } {
  const { id, path } = writeSignal(vault, input, {
    targetDir: brainDirsForWrite(vault).pending,
    platformDirsEnv,
    readDeviceId,
    warn: undefined,
    policy,
  });
  return { id, path };
}

/** The readable staged signals, sorted by id. */
export function listPending(
  vault: string,
  policy: Parameters<NotesPendingGroup["listPendingLane"]>[2],
): PendingEntry[] {
  return pending
    .listPendingLane(vault, "signals", policy)
    .entries.flatMap(({ id, path, signal }) =>
      signal === undefined ? [] : [{ id, path, signal }],
    );
}
