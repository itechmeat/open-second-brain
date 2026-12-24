/**
 * The owner's undo of content repairs: one run, one rule, or one target.
 *
 * For every target the chosen repairs touched, one `repair-undo` record
 * with the owner's authority, in the target's partition, naming the
 * repair records it voids. A voided record is read as never written, so
 * every fold returns to what it held before the repair (the record the
 * repair superseded wins again), and the target is exempt from the rule
 * from then on: a later run does not apply it there again. An undo voids
 * only records that carry repair provenance, so the owner's own later
 * edit of a repaired target stands.
 *
 * A run selects (rule, target) pairs; the undo then voids every live
 * repair record of each pair, whichever run or machine wrote it (the key
 * of a repair is deterministic per rule and target), so a run undone on
 * one machine also takes back the same repair another machine made before
 * the two synced. An undo of a private target is written to `private`,
 * one write per partition.
 *
 * A record a repair copied from another repair's record (a subject the
 * re-home rule `rule-subjects-follow-rules` carried to `shared`) names the
 * original's provenance in `moved.repair`: an undo that selects the
 * original's run or rule selects the copy too, so no copy outlives the
 * repair it came from; so does an undo that voids the original's whole
 * (rule, target) pair through another run of it. Each copy is voided by
 * an undo of its own pair, written where the copy is.
 *
 * The undo reads the store, not the journal: the records carry their
 * provenance, so an undo works on any machine, for repairs another
 * machine made.
 */

import { compareRecords, type StoreRecord } from "../store-engine/index.ts";
import type { StorePartition } from "../store-engine/index.ts";
import { assertStoreNativeWrite } from "../store/content-write-gates.ts";
import type { DualWriteRecord } from "../store/dual-write.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import type { StoreHandle } from "../store/store-handle.ts";
import { storeWrite } from "../store/store-write.ts";
import { TOPIC_UNDO_KIND } from "../topics/constants.ts";
import { foldRepairUndos, repairOf, REPAIR_UNDO_KIND } from "../store/repair-records.ts";
import { repairKey } from "./records.ts";

export interface UndoSelection {
  readonly run?: string;
  readonly rule?: string;
  readonly target?: string;
}

export interface UndoneTarget {
  readonly rule: string;
  readonly target: string;
  readonly partition: StorePartition;
  readonly voids: ReadonlyArray<string>;
}

export interface UndoReport {
  readonly targets: ReadonlyArray<UndoneTarget>;
  readonly wrote: number;
  readonly dry: boolean;
}

export class UndoSelectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UndoSelectionError";
  }
}

/** A record the undo reads: an undo, or a record with repair provenance. */
function keep(r: StoreRecord): boolean {
  return r.kind === REPAIR_UNDO_KIND || repairOf(r) !== null;
}

/**
 * The provenance of the repair record a copy was moved from, or `null`;
 * `pair` is the original's (rule, target) pair key.
 */
function movedRepairOf(record: StoreRecord): { rule: string; run: string; pair: string } | null {
  const moved = record.body["moved"];
  if (typeof moved !== "object" || moved === null) return null;
  const raw = (moved as Record<string, unknown>)["repair"];
  if (typeof raw !== "object" || raw === null) return null;
  const rule = (raw as Record<string, unknown>)["rule"];
  const run = (raw as Record<string, unknown>)["run"];
  if (typeof rule !== "string" || typeof run !== "string") return null;
  // A copy keeps its original's target: the pair is the original rule's.
  const target = targetOf(record);
  const key = (raw as Record<string, unknown>)["key"];
  const pair = typeof key === "string" ? key : target === null ? "" : repairKey(rule, target);
  return { rule, run, pair };
}

/** Whether a repair `{ rule, run }` falls in `selection` (the target is checked apart). */
function selects(selection: UndoSelection, repair: { rule: string; run: string }): boolean {
  if (selection.run !== undefined && repair.run !== selection.run) return false;
  if (selection.rule !== undefined && repair.rule !== selection.rule) return false;
  return true;
}

function targetOf(record: StoreRecord): string | null {
  const raw = record.body["repair"];
  if (typeof raw !== "object" || raw === null) return null;
  const target = (raw as Record<string, unknown>)["target"];
  return typeof target === "string" && target !== "" ? target : null;
}

/** Undo the repairs `selection` names; nothing is written with `dryRun`. */
export function undoRepairs(
  store: StoreHandle,
  selection: UndoSelection,
  options: { readonly dryRun?: boolean; readonly agent: string; readonly configPath?: string },
): UndoReport {
  if (selection.run === undefined && selection.rule === undefined) {
    throw new UndoSelectionError("name the run (--run) or the rule (--rule) to undo");
  }
  const records: StoreRecord[] = [];
  const partitionOf = new Map<string, StorePartition>();
  /** The topic of each repair record of the `topics` stream. */
  const topicOf = new Map<string, string>();
  for (const partition of [...store.partitions].toSorted()) {
    for (const stream of ["events", "settings", "topics"] as const) {
      for (const r of readStreamRecords(store.root, partition, { stream }, { keep }).records) {
        records.push(r);
        partitionOf.set(r.id, partition);
        if (stream === "topics" && r.topic !== null) topicOf.set(r.id, r.topic);
      }
    }
  }
  records.sort(compareRecords);
  const undos = foldRepairUndos(records);
  // The (rule, target) pairs the selection names: by run, rule or target.
  const chosen = new Set<string>();
  /** The pairs the selection names by a record's own provenance, not only by what it copied. */
  const chosenOwn = new Set<string>();
  for (const record of records) {
    const repair = repairOf(record);
    const target = targetOf(record);
    if (repair === null || target === null || undos.voided.has(record.id)) continue;
    if (selection.target !== undefined && target !== selection.target) continue;
    const moved = movedRepairOf(record);
    const own = selects(selection, repair);
    if (!own && (moved === null || !selects(selection, moved))) continue;
    chosen.add(repairKey(repair.rule, target));
    if (own) chosenOwn.add(repairKey(repair.rule, target));
  }
  // The pairs of the copies whose originals are voided with a chosen pair.
  for (const record of records) {
    const repair = repairOf(record);
    const target = targetOf(record);
    if (repair === null || target === null || undos.voided.has(record.id)) continue;
    const moved = movedRepairOf(record);
    if (moved !== null && chosenOwn.has(moved.pair)) chosen.add(repairKey(repair.rule, target));
  }
  // Every live repair record of a chosen pair, whatever run or machine
  // wrote it: two machines that repaired one target before they saw each
  // other's record wrote one deterministic key, and an undo of either run
  // takes back both.
  const groups = new Map<string, UndoneTarget>();
  for (const record of records) {
    const repair = repairOf(record);
    const target = targetOf(record);
    if (repair === null || target === null || undos.voided.has(record.id)) continue;
    const key = repairKey(repair.rule, target);
    if (!chosen.has(key)) continue;
    // A pair named only through what its copies came from loses only those
    // copies: a copy of another repair of the same target stands. A copy
    // whose original's pair is voided whole goes with it, whichever run of
    // that pair the selection named.
    if (!chosenOwn.has(key)) {
      const moved = movedRepairOf(record);
      if (moved === null || !(selects(selection, moved) || chosenOwn.has(moved.pair))) continue;
    }
    const held = groups.get(key);
    groups.set(key, {
      rule: repair.rule,
      target,
      partition:
        held?.partition === "private" || partitionOf.get(record.id) === "private"
          ? "private"
          : "shared",
      voids: [...(held?.voids ?? []), record.id],
    });
  }
  const targets = [...groups.values()];
  if (options.dryRun === true || targets.length === 0) {
    return { targets, wrote: 0, dry: options.dryRun === true };
  }
  assertStoreNativeWrite(
    options.configPath !== undefined ? { configPath: options.configPath } : {},
  );
  // One write per partition: an operation never mixes shared and private.
  for (const partition of ["shared", "private"] as const) {
    const part = targets.filter((t) => t.partition === partition);
    if (part.length === 0) continue;
    const placed = (): Pick<DualWriteRecord, "private" | "located"> =>
      partition === "private"
        ? { private: true }
        : { located: { partition: "shared" as StorePartition, content: true } };
    storeWrite(
      () =>
        // A repair record of a topic is voided where the topic fold reads
        // it: the owner's topic undo, which the topics stream carries. The
        // streams are committed one after the other, in the order their
        // records come here, so every topic undo comes before the repair
        // undo that completes the undo: an undo cut off between the two
        // leaves the repair undo unwritten, and a retry selects the same
        // records again, instead of a completed undo whose topic repair
        // still stands.
        [
          ...part.flatMap((t): DualWriteRecord[] =>
            t.voids
              .filter((id) => topicOf.has(id))
              .map((id): DualWriteRecord => ({
                stream: "topics",
                kind: TOPIC_UNDO_KIND,
                topic: topicOf.get(id)!,
                agent: options.agent,
                body: { authority: "human", record: id },
                ...placed(),
              })),
          ),
          ...part.map((t): DualWriteRecord => ({
            stream: "events",
            kind: REPAIR_UNDO_KIND,
            agent: options.agent,
            body: {
              authority: "human",
              rule: t.rule,
              target: t.target,
              voids: [...t.voids],
              ...(selection.run !== undefined ? { run: selection.run } : {}),
            },
            ...placed(),
          })),
        ],
      { store, ...(options.configPath !== undefined ? { configPath: options.configPath } : {}) },
    );
  }
  return { targets, wrote: targets.length, dry: false };
}
