/**
 * Which kinds of record the rollback writes back into the legacy tree
 * (`exporters.ts`), and the count of those that stay in the store only.
 */

import {
  LEDGER_ROW_KIND,
  LOG_EVENT_KIND,
  PINNED_CLEAR_KIND,
  PINNED_SET_KIND,
  PREFERENCE_EVIDENCE_KIND,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_SET_KIND,
  SIGNAL_KIND,
} from "../store/constants.ts";
import type { StorePartition, StoreRecord } from "../store-engine/index.ts";
import { foldPinnedProjects, PINNED_PROJECT_KINDS, ProjectNotes } from "../store/fold-pinned.ts";
import { SIGNAL_REMOVED_KIND, SIGNAL_STATE_KIND } from "../store/fold-signals.ts";
import { LANE_ENTRY_KIND, LANE_ENTRY_REMOVE_KIND } from "../store/lane-records.ts";

export const SIGNAL_FAMILY: ReadonlySet<string> = new Set([
  SIGNAL_KIND,
  SIGNAL_STATE_KIND,
  SIGNAL_REMOVED_KIND,
]);
export const PREFERENCE_KINDS: ReadonlySet<string> = new Set([
  PREFERENCE_SET_KIND,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_EVIDENCE_KIND,
]);
export const PINNED_KINDS: ReadonlySet<string> = new Set([PINNED_SET_KIND, PINNED_CLEAR_KIND]);
export const LANE_KINDS: ReadonlySet<string> = new Set([LANE_ENTRY_KIND, LANE_ENTRY_REMOVE_KIND]);

/**
 * Whether the exporters' folds read records of `kind`: signals,
 * preferences, pinned context and lane entries. The plan of an export
 * needs no other record beside those it writes back.
 */
export function exportFoldsKind(kind: string): boolean {
  return (
    SIGNAL_FAMILY.has(kind) ||
    PREFERENCE_KINDS.has(kind) ||
    PINNED_KINDS.has(kind) ||
    LANE_KINDS.has(kind)
  );
}

/** Whether an exporter writes records of `kind` back. */
export function exportsKind(kind: string): boolean {
  return kind === LOG_EVENT_KIND || exportFoldsKind(kind);
}

/** A record the restored tree lacks, with the ledger it sits in (`null` outside `ledgers`). */
export interface AbsentRecord {
  readonly record: StoreRecord;
  readonly ledger: string | null;
  readonly partition: StorePartition;
}

/** The order in which a machine reads the registers of a note (`ProjectNotes.held`). */
const NOTE_PARTITIONS: ReadonlyArray<StorePartition> = ["private", "shared"];

/** What a rollback leaves in the store only, for its report. */
export interface StoreOnlyCounts {
  /** Records left in the store because their kind has no legacy form, by kind. */
  readonly no_legacy_form: Readonly<Record<string, number>>;
  /**
   * Ledger rows written after the switch (or arrived late) that stay in the
   * store only, by ledger: the legacy ledgers do not get them back, so the
   * old release does not see them (idempotency receipts, continuity,
   * truth claims). Reported as a warning.
   */
  readonly ledger_rows_kept: Readonly<Record<string, number>>;
  /**
   * The projects with a pinned note as a session gets it, one that ended included:
   * `Brain/pinned.md` holds the one note all projects share, so theirs stay
   * in the store. Reported as a warning.
   */
  readonly project_notes_kept: number;
}

/** Collects the records the restored tree lacks and no exporter writes. */
export class StoreOnlyRecords {
  readonly #kinds: Record<string, number> = {};
  readonly #ledgers: Record<string, number> = {};
  readonly #notes: AbsentRecord[] = [];

  add(absent: AbsentRecord): void {
    const { record, ledger } = absent;
    this.#kinds[record.kind] = (this.#kinds[record.kind] ?? 0) + 1;
    if (PINNED_PROJECT_KINDS.has(record.kind)) this.#notes.push(absent);
    if (record.kind !== LEDGER_ROW_KIND) return;
    const name = ledger ?? "unknown";
    this.#ledgers[name] = (this.#ledgers[name] ?? 0) + 1;
  }

  counts(): StoreOnlyCounts {
    return {
      no_legacy_form: this.#kinds,
      ledger_rows_kept: this.#ledgers,
      project_notes_kept: this.#projectNotes(),
    };
  }

  /** How many projects have a note that holds a text, by the rule that gives a session its note. */
  #projectNotes(): number {
    const notes = new ProjectNotes(
      NOTE_PARTITIONS.map((partition) => [
        partition,
        foldPinnedProjects(
          this.#notes.filter((one) => one.partition === partition).map(({ record }) => record),
        ),
      ]),
    );
    const kept = new Set<string>();
    for (const { notes: owners } of notes.values()) {
      for (const owner of owners) {
        const text = notes.held(NOTE_PARTITIONS, owner)?.current.text ?? null;
        if (text !== null) kept.add(JSON.stringify([owner.project, owner.origin]));
      }
    }
    return kept.size;
  }
}
