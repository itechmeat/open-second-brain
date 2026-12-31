/**
 * The `reply_presence` record of a checked turn (`answer-quote-check.ts`):
 * one per turn, per injected note whether a quoted span verified against it.
 * Identifiers and verdicts only, never answer text.
 *
 * The host waits for the hook, and the write reads the store. So the hook
 * builds the record, puts it into the capture outbox and then gives its
 * advice: one that is killed from there on has lost no record. The worker of
 * the outbox writes it when no record with its id exists (change
 * lighter-faster-context, design D6.5). Where the hand-over is off or the
 * outbox takes nothing the hook writes it itself, before the advice too, and
 * after it where no worker starts: that record waits in the outbox by then.
 *
 * The id names the turn and not only what was found: the session, the prompt
 * and the instant of the check are in it, so two turns that end with the same
 * answer in one second leave two records, and a repeated write leaves one.
 *
 * Whether the record is private is judged when it is made, by the notes as the
 * check read them, and the record itself says so: one opened to everyone before
 * the worker writes, or before a log is migrated, changes nothing. The worker
 * judges once more, so a note closed meanwhile counts too.
 */

import { createHash } from "node:crypto";

import {
  appendContinuityRecordsApart,
  buildContinuityRecord,
  listContinuityRecords,
  vaultContentJudge,
} from "../../src/core/audit/continuity/store.ts";
import {
  CONTINUITY_SESSION_ID_KEY,
  type ContinuityRecord,
} from "../../src/core/audit/continuity/types.ts";
import {
  type CaptureEntryWrite,
  captureOutboxDir,
  handOverRecord,
} from "../../src/core/delivery/anticipatory-queue.ts";
import type { MaintenanceProgramsGroup } from "../../src/core/maintenance/index.ts";
import { isoSecondAt } from "../../src/core/paths/index.ts";
import { brainOf } from "./capture-brain.ts";
import { auditHandOver, ensureWorker, handOverEnabled, workingFolder } from "./capture-start.ts";

/** What the check of one turn found out about the notes its session was given. */
export interface CheckedTurn {
  readonly vault: string;
  /** Whether a vault is configured; without one `vault` is the stand-in path. */
  readonly hasVault: boolean;
  readonly session: string;
  /** The host's id of the prompt the turn answers, when it names one. */
  readonly prompt: string | undefined;
  /** The instant of the check, in epoch milliseconds. */
  readonly at: number;
  /** The spans checked. */
  readonly checked: number;
  readonly perNote: ReadonlyArray<Record<string, unknown>>;
  /** The messages checked, which the record names by their hash alone; none when the answer was not readable. */
  readonly messages: ReadonlyArray<string>;
}

const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/** The record of `turn`, as it will be written: private when a note of it is, as things stand. */
function recordOf(turn: CheckedTurn): ContinuityRecord {
  const built = buildContinuityRecord(
    {
      kind: "reply_presence",
      createdAt: isoSecondAt({ nowMs: turn.at }),
      payload: {
        [CONTINUITY_SESSION_ID_KEY]: turn.session,
        checked: turn.checked,
        per_note: turn.perNote,
        // The hash binds the verdicts to the exact answer text checked;
        // it carries no answer text itself.
        ...(turn.messages.length > 0 ? { source_hash: sha256(turn.messages.join("\n")) } : {}),
      },
    },
    turn.vault,
  );
  const ofTurn = sha256(JSON.stringify([built.id, turn.session, turn.prompt ?? null, turn.at]));
  return {
    ...built,
    id: `${built.id.slice(0, built.id.lastIndexOf("_") + 1)}${ofTurn.slice(0, 16)}`,
    private: built.private || namesPrivateNote(turn.vault, turn.perNote),
  };
}

/**
 * Whether one of the notes `perNote` is private as things stand, or cannot be
 * judged. The notes alone are asked for: the host waits, and to look the other
 * fields up as names of notes reads every note. A store judges the whole record.
 */
function namesPrivateNote(vault: string, perNote: unknown): boolean {
  if (!Array.isArray(perNote)) return true;
  return vaultContentJudge(vault)(perNote.map((note: { path?: unknown } | null) => note?.path));
}

/** Write `record` into the brain of `vault`; throws why it was not written. */
function writeRecord(vault: string, record: ContinuityRecord): void {
  const refused = appendContinuityRecordsApart(vault, [record]);
  if (refused.has(record)) throw refused.get(record);
}

/**
 * The worker's side: write `record` unless an earlier attempt did, in private
 * also when a note of it was made private since. An entry of an earlier version
 * holds the verdict of the check beside its record: `judgedPrivate`. Throws
 * why it was not written; the outbox tells a cause that passes from another.
 */
export function writeRecordOnce(
  vault: string,
  record: ContinuityRecord,
  judgedPrivate = false,
): void {
  const { id, kind, createdAt, payload } = record;
  const there = listContinuityRecords(vault, { kind, since: createdAt, until: createdAt });
  if (there.some((held) => held.id === id)) return;
  const isPrivate = record.private || judgedPrivate || namesPrivateNote(vault, payload["per_note"]);
  writeRecord(vault, { ...record, private: isPrivate });
}

/** Put the record of `turn` into `outbox`. Never throws. */
async function handOver(
  outbox: string,
  turn: CheckedTurn,
  record: ContinuityRecord,
): Promise<CaptureEntryWrite> {
  try {
    return await handOverRecord(outbox, {
      record,
      session: turn.session,
      cwd: workingFolder(),
      env: process.env,
      now: new Date(turn.at),
      ...brainOf(turn.vault, turn.hasVault),
    });
  } catch (error) {
    return { written: false, reason: "failed", error };
  }
}

/**
 * Leave one record of `turn`. On return it is in the outbox or, where that is
 * switched off or refuses it, in the brain: whatever ends the hook once the
 * advice is out takes no record with it. Throws when it is in neither. The
 * answer sees to a worker once the advice is out.
 */
export async function stageCheckedTurn(turn: CheckedTurn): Promise<() => Promise<void>> {
  const record = recordOf(turn);
  if (handOverEnabled()) {
    const outbox = captureOutboxDir();
    const entry = await handOver(outbox, turn, record);
    if (entry.written) return () => haveWritten(outbox, entry.name);
    await auditHandOver(`capture_outbox_${entry.reason}`, entry.error);
  }
  writeRecord(turn.vault, record);
  return () => Promise.resolve();
}

/** Have a worker write the record that waits as `name`, or write it here. */
async function haveWritten(outbox: string, name: string): Promise<void> {
  // The entry is written before this look at the worker: one that is about
  // to leave finds it in its last look.
  const programs = async (): Promise<MaintenanceProgramsGroup> => {
    const { openMaintenance } = await import("../../src/core/maintenance/index.ts");
    return openMaintenance().programs();
  };
  if (await ensureWorker(outbox, programs)) return;
  const [{ captureOwnEntry }, { resolveHookCeilingMs }] = await Promise.all([
    import("./capture-worker.ts"),
    import("./process-ceiling.ts"),
  ]);
  await captureOwnEntry(outbox, name, Date.now() + resolveHookCeilingMs());
}
