/**
 * Repair rule `leaked-test-samples`: records a test run wrote into a real
 * store are quarantined, never deleted.
 *
 * A test file run without the suite's preload once wrote into the
 * configured store of a developer machine: two sample decisions, their
 * review obligations, five design notes and a tension, with their log
 * events (the Decisions research of change about-me). They showed on
 * `decisions.md` and the history week, and the obligations would have
 * become cards on the task board. The write-time guard that stops the
 * source ships with this rule (`store/test-isolation.ts`: an append from a
 * process whose entry is a test file without the preload's mark is
 * refused).
 *
 * The signature is exact: a record matches only when all of these hold
 * for one entry of {@link FIXTURE_SAMPLES}:
 *
 *  1. its writer is the fixture's agent name: the envelope `agent`, or the
 *     `agent` the record's body names (a log event's payload, a lane
 *     entry's fields);
 *  2. a time its body states (a log event's `timestamp`, a lane entry's
 *     `created_at` or `detected_at`) is exactly the fixture's clock, to the
 *     millisecond;
 *  3. its own clock (`hlc`) is more than a day after that time.
 *
 * Why no real record can match: a real write states the time of its own
 * moment, which its `hlc` records too (the clock's send rule), so its
 * stated time is never a day older than its clock; a stated time equal to
 * a fixed instant to the millisecond, a day or more before the record was
 * written, is a clock a caller passed in, which only a test does; and the
 * product never names an agent after a test fixture (agent names come
 * from the machine config or the host). Imported legacy records keep
 * their old time but carry their writer's real name.
 *
 * What it does: one `content-quarantine` record per target with product
 * authority, in the target's partition: `record:<id>` for a log event,
 * `lane:<lane>/<entry>` for a lane entry (the decision page, the review
 * obligation, the design note, the tension). The view and the task board
 * honour the quarantine; nothing is tombstoned, and an undo by the owner
 * brings each one back. A sample whose current lane record carries the
 * owner's authority is left as it is and named as a proposal.
 */

import { parseHlc } from "../../store-engine/index.ts";
import { LOG_EVENT_KIND } from "../../store/constants.ts";
import type { StoreRecord } from "../../store-engine/index.ts";
import {
  foldLaneEntries,
  LANE_ENTRY_KIND,
  LANE_ENTRY_REMOVE_KIND,
  laneEntryKey,
} from "../../store/lane-records.ts";
import {
  CONTENT_QUARANTINE_KIND,
  foldQuarantine,
  laneTarget,
  PRODUCT_AUTHORITY,
  recordTarget,
  REPAIR_UNDO_KIND,
} from "../../store/repair-records.ts";
import type { PlannedRecord, RepairRule, Violation, WorkItem } from "../types.ts";

export const LEAKED_TEST_SAMPLES_RULE = "leaked-test-samples";

/** A test fixture's writer and the fixed clock it passed in. */
export interface FixtureSample {
  readonly agent: string;
  readonly clock: string;
}

/**
 * The fixtures measured in a real store. One entry per fixture; a new
 * leak adds its entry (and the rule gets a new id, since its logic
 * changes).
 */
export const FIXTURE_SAMPLES: ReadonlyArray<FixtureSample> = Object.freeze([
  // `tests/core/brain/design-note.test.ts`: agent `tester`, clock below.
  { agent: "tester", clock: "2026-08-22T10:00:00.000Z" },
]);

const DAY_MS = 86_400_000;

function obj(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** The writers a record names: its envelope agent and the agent its body names. */
function writersOf(record: StoreRecord): string[] {
  const out = [record.agent];
  if (record.kind === LOG_EVENT_KIND) {
    const agent = str(obj(record.body["body"])?.["agent"]);
    if (agent !== null) out.push(agent);
  } else {
    const agent = str(obj(record.body["fields"])?.["agent"]);
    if (agent !== null) out.push(agent);
  }
  return out;
}

/** The times a record's body states, epoch ms. */
function statedTimes(record: StoreRecord): number[] {
  const raw: unknown[] =
    record.kind === LOG_EVENT_KIND
      ? [record.body["timestamp"]]
      : [obj(record.body["fields"])?.["created_at"], obj(record.body["fields"])?.["detected_at"]];
  return raw
    .map((v) => (typeof v === "string" ? Date.parse(v) : Number.NaN))
    .filter((ms) => Number.isFinite(ms));
}

/** Whether `record` carries the signature of a fixture's sample. */
export function isLeakedTestSample(record: StoreRecord): boolean {
  if (record.kind !== LOG_EVENT_KIND && record.kind !== LANE_ENTRY_KIND) return false;
  const hlc = parseHlc(record.hlc);
  if (hlc === null) return false;
  const written = hlc.physical;
  const writers = writersOf(record);
  const times = statedTimes(record);
  return FIXTURE_SAMPLES.some((sample) => {
    const clock = Date.parse(sample.clock);
    return writers.includes(sample.agent) && times.includes(clock) && written - clock > DAY_MS;
  });
}

/** The quarantine target of a sample. */
function targetOf(record: StoreRecord): string | null {
  if (record.kind === LOG_EVENT_KIND) return recordTarget(record.id);
  const lane = str(record.body["lane"]);
  const entry = str(record.body["entry"]);
  return lane !== null && entry !== null ? laneTarget(lane, entry) : null;
}

export const leakedTestSamplesRule: RepairRule = {
  id: LEAKED_TEST_SAMPLES_RULE,
  since: "2.6.3",
  scope: "both-stores",
  kind: "mechanical-hiding",
  cost: "background",
  writes: { kinds: [CONTENT_QUARANTINE_KIND], local: [] },
  after: [],
  reads: [
    {
      stream: "events",
      kinds: [LANE_ENTRY_KIND, LANE_ENTRY_REMOVE_KIND, CONTENT_QUARANTINE_KIND, REPAIR_UNDO_KIND],
    },
    // Only the log events with a sample's signature: a log of years holds far more.
    { stream: "log", kinds: [LOG_EVENT_KIND], keep: isLeakedTestSample },
  ],
  olderReaders:
    "content-quarantine is a kind an older release does not know: it keeps the record and leaves " +
    "its body alone, so it still shows the samples and is never misled",
  summary: "Records a test run wrote into a real store are hidden from the view and the board",
  detect(state) {
    const store = state.store;
    if (store === null) return [];
    const quarantine = foldQuarantine(store.records);
    // The lane fold's winner of each entry decides whether it is gone (its
    // tombstone wins: nothing to hide) and whether the owner holds it.
    const lanes = foldLaneEntries(
      store.records.filter((r) => r.kind === LANE_ENTRY_KIND || r.kind === LANE_ENTRY_REMOVE_KIND),
    ).entries;
    const byId = new Map(store.records.map((r) => [r.id, r] as const));
    const laneState = (record: StoreRecord) => {
      if (record.kind !== LANE_ENTRY_KIND) return null;
      const lane = str(record.body["lane"]);
      const entry = str(record.body["entry"]);
      return lane === null || entry === null
        ? null
        : (lanes.get(laneEntryKey(lane, entry)) ?? null);
    };
    const seen = new Set<string>();
    const out: Violation[] = [];
    for (const record of store.records) {
      if (!isLeakedTestSample(record)) continue;
      const target = targetOf(record);
      if (target === null || seen.has(target)) continue;
      seen.add(target);
      if (store.exempt(LEAKED_TEST_SAMPLES_RULE, target)) continue;
      // Quarantined already, or released by the owner: nothing to do.
      const state0 = quarantine.get(target);
      if (state0 !== undefined && (state0.quarantined || state0.authority === "human")) continue;
      const lane = laneState(record);
      if (lane?.removed === true) continue;
      const winner = lane === null ? undefined : byId.get(lane.winner);
      out.push({
        target,
        partition: store.privateIds.has((winner ?? record).id) ? "private" : "shared",
        detail: { ownerHolds: winner?.body["authority"] === "human" },
      });
    }
    return out;
  },
  plan(violations) {
    const records: PlannedRecord[] = [];
    const work: WorkItem[] = [];
    for (const v of violations) {
      if (v.detail["ownerHolds"] === true) {
        work.push({
          target: v.target,
          who: "owner",
          why: "carries a test sample's signature but its current version is the owner's",
        });
        continue;
      }
      records.push({
        target: v.target,
        partition: v.partition ?? "shared",
        stream: "events",
        kind: CONTENT_QUARANTINE_KIND,
        body: {
          authority: PRODUCT_AUTHORITY,
          target: v.target,
          quarantined: true,
          reason: "test-sample",
        },
      });
    }
    return { records, moves: [], work };
  },
};
