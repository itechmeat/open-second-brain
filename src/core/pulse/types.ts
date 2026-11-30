/**
 * The device-local snapshot of the pulse board and the changes taken
 * between two snapshots (design D5, D7).
 *
 * A leaf: it imports nothing of the board but `constants.ts`, and nothing
 * of the human view, so the snapshot module, the view's page writer and
 * the change command can all import it without an import cycle.
 */

import type {
  PULSE_SNAPSHOT_SCHEMA,
  PulseAuthority,
  PulseItemKind,
  PulseState,
  PulseWaiting,
} from "./constants.ts";

/** One answer of an item's current round. */
export interface SnapshotAnswer {
  readonly round: number;
  readonly text: string;
  readonly authority: PulseAuthority;
  /** ISO 8601 instant of the record's clock. */
  readonly at: string;
}

/** One item on the board. */
export interface SnapshotItem {
  readonly id: string;
  readonly number: string;
  readonly former_numbers: ReadonlyArray<string>;
  readonly displaced: boolean;
  readonly kind: PulseItemKind;
  readonly state: PulseState;
  readonly round: number;
  readonly waiting: PulseWaiting | null;
  readonly meanwhile: string | null;
  readonly deadline: string | null;
  readonly summary: string;
  readonly details: string | null;
  readonly agent: string;
  readonly device: string;
  readonly raised_at: string;
  readonly updated_at: string;
  readonly updated_device: string;
  readonly stale: boolean;
  /** The current round's answers. */
  readonly answers: ReadonlyArray<SnapshotAnswer>;
  readonly keep_until: string | null;
  readonly checkpoint: string | null;
}

/** The work lines of a group. */
export interface SnapshotLines {
  readonly now: string | null;
  readonly recent: ReadonlyArray<string>;
  readonly next: ReadonlyArray<string>;
}

/** One group of the board. */
export interface SnapshotGroup {
  readonly project: string;
  readonly lines: SnapshotLines;
  readonly lines_at: string | null;
  readonly lines_device: string | null;
  readonly open_by_agent: Readonly<Record<string, number>>;
  /** Items on the board, in board order. */
  readonly items: ReadonlyArray<SnapshotItem>;
}

/** What the cheap check compares a shard with. */
export interface SnapshotSource {
  readonly size: number;
  readonly mtime_ms: number;
  readonly ctime_ms: number;
  /** Whether the stamp was trusted at the build (design D5). */
  readonly settled: boolean;
}

export interface SnapshotCounts {
  readonly groups: number;
  readonly open: number;
  readonly answered: number;
  readonly blocked: number;
  readonly stale: number;
}

/** The snapshot file, `pulse/board.json` in the store's device-local state directory. */
export interface PulseSnapshot {
  readonly schema: typeof PULSE_SNAPSHOT_SCHEMA;
  readonly store_id: string;
  readonly device: string;
  readonly built_at: string;
  readonly language: string;
  readonly last_change_at: string | null;
  readonly next_change_at: string | null;
  /** Keyed by the partition-relative shard path with the partition: `shared/pulse/<device>/<file>`. */
  readonly source: Readonly<Record<string, SnapshotSource>>;
  readonly counts: SnapshotCounts;
  readonly groups: ReadonlyArray<SnapshotGroup>;
}

/** The ops of an item change, in their precedence (design D7). */
export const PULSE_CHANGE_OPS = Object.freeze([
  "raised",
  "archived",
  "reopened",
  "closed",
  "withdrawn",
  "answered",
  "renumbered",
  "edited",
  "stale",
] as const);
export type PulseChangeOp = (typeof PULSE_CHANGE_OPS)[number];

/** Where a change came from: this device's record, another device's, or time alone. */
export type PulseChangeOrigin = "local" | "sync" | "time";

/** One item change between two snapshots. */
export interface PulseItemChange {
  readonly op: PulseChangeOp;
  readonly number: string;
  readonly previous_number: string | null;
  readonly kind: PulseItemKind;
  readonly project: string;
  readonly summary: string;
  readonly waiting: PulseWaiting | null;
  readonly state: PulseState;
  readonly origin: PulseChangeOrigin;
  readonly at: string;
}

/** One group whose work lines changed. */
export interface PulseLineChange {
  readonly project: string;
  readonly now: string | null;
  readonly recent: ReadonlyArray<string>;
  readonly next: ReadonlyArray<string>;
  readonly origin: PulseChangeOrigin;
  readonly at: string;
}

/** The changes of one rebuild. */
export interface PulseChanges {
  readonly changes: ReadonlyArray<PulseItemChange>;
  readonly line_changes: ReadonlyArray<PulseLineChange>;
}

/** The change command's queue, `trigger-pending.json` (design D7). */
export interface PulseTriggerQueue {
  readonly schema: number;
  /** The `last_change_at` of the snapshot the batch's first rebuild replaced. */
  readonly previous_change_at: string | null;
  readonly first_queued_at: string;
  readonly changes: ReadonlyArray<PulseItemChange>;
  readonly line_changes: ReadonlyArray<PulseLineChange>;
}

/** Which dispatcher runs, `trigger-state.json` (design D7). */
export interface PulseTriggerState {
  readonly pid: number;
  /** The dispatcher's process start identity; `null` until the dispatcher records it. */
  readonly started: string | null;
  readonly beat_at: string;
  /**
   * The dispatcher a refresh started this one over, when its pid was still
   * alive with a stale beat: the new dispatcher's start checks it exactly
   * and gives the file back when it truly runs (design D7).
   */
  readonly replaces?: PulseTriggerHolder;
  /**
   * The command the dispatcher runs now, written when it is spawned and
   * removed when the run ends: a dispatcher that was killed mid-run leaves
   * it, and the one that takes the file over stops that command before
   * its own first call (design D7).
   */
  readonly command?: PulseTriggerCommand;
}

/** A dispatcher as the liveness file names it. */
export interface PulseTriggerHolder {
  readonly pid: number;
  readonly started: string | null;
  readonly beat_at: string;
}

/** The command a dispatcher runs, as the liveness file names it while it runs. */
export interface PulseTriggerCommand {
  readonly pid: number;
  /** The command's process start identity; `null` when it could not be read at the spawn. */
  readonly started: string | null;
  /**
   * The pid of the dispatcher that runs the command, recorded with it: the
   * dispatcher that takes the file over names that one, not itself, when it
   * stops the command.
   */
  readonly dispatcher?: number;
}

/** The document the change command reads on standard input (design D7). */
export interface PulseTriggerPayload {
  readonly schema: number;
  readonly event: "pulse-changed" | "pulse-test";
  readonly store_id: string | null;
  readonly device: string | null;
  readonly language: string;
  readonly changes: ReadonlyArray<PulseItemChange>;
  readonly line_changes: ReadonlyArray<PulseLineChange>;
  readonly previous_change_at: string | null;
  readonly seconds_since_previous: number | null;
  /** The absolute path of the snapshot. */
  readonly snapshot: string | null;
  readonly counts: SnapshotCounts | null;
}
