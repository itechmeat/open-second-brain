/**
 * One staged write and the session starts that report its verdict, step by
 * step, over real files: the reports of the notes door driven by a schedule.
 * Shared by the interleavings of the model and the example tests.
 */

import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  openNotes,
  type SettledRow,
  type SettledWrite,
  type StagedWrite,
} from "../../src/core/brain/notes/index.ts";

export const settlement = await openNotes().settlement();

export const STAGED_AT = Date.UTC(2026, 5, 10, 8);

export function stagedWrite(over: Partial<StagedWrite> = {}): StagedWrite {
  return {
    lane: "notes",
    id: "note-2026-06-10-Notes%2FPlan",
    target: "Notes/Plan.md",
    private: false,
    at: new Date(STAGED_AT),
    ...over,
  };
}

/** The row of the decision ledger that settles `id`, `minutes` after the staging. */
export function settledRow(
  id: string,
  minutes: number,
  verdict: "resolved" | "rejected" = "resolved",
  why = "",
): SettledRow {
  const quoted = JSON.stringify(id);
  return {
    action: "resolution",
    correlation_id: id,
    verdict,
    ts: new Date(STAGED_AT + minutes * 60_000).toISOString(),
    reason:
      verdict === "resolved" ? `pending ${quoted} applied` : `pending ${quoted} rejected: ${why}`,
  };
}

/** The interest folder of one agent below a state root of the test's own. */
export function newInterestFolder(stateRoot: string, agent = "agent-one"): string {
  const folder = settlement.interestFolder(stateRoot, "/vaults/one", agent);
  mkdirSync(stateRoot, { recursive: true });
  return folder;
}

/** The files of an interest folder, none when it does not exist. */
export function interestFiles(folder: string): string[] {
  try {
    return readdirSync(folder)
      .toSorted()
      .map((name) => join(folder, name));
  } catch {
    return [];
  }
}

/** One whole start: what it prints. */
export function wholeStart(
  folder: string,
  rows: ReadonlyArray<SettledRow>,
  now: number,
  isPrivate: (write: SettledWrite) => boolean = () => false,
): string | null {
  let text: string | null = null;
  for (const step of settlement.settledWriteReport({
    folder,
    rows: () => rows,
    now: () => new Date(now),
    private: isPrivate,
  })) {
    if (step.step === "print") text = step.text;
  }
  return text;
}
