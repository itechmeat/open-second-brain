/**
 * Test helper: board record bodies and placed board records built in
 * memory (task-board WP1). Every body here is valid unless a test
 * overrides a field; records are verified store records of the `board`
 * stream placed in the `private` partition, as the writer of WP2 places
 * them.
 */
import type { StorePartition } from "../../../../src/core/store-engine/index.ts";
import type { RecordBody, StoreRecord } from "../../../../src/core/store-engine/index.ts";
import { rec, seededRandom, seededUlid } from "../../store/fixtures/fold-records.ts";

/** A fixed clock: 2026-11-02 12:00 UTC. */
export const T0 = Date.UTC(2026, 10, 2, 12, 0, 0);
export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

const ids = seededRandom(4242);

/** A fresh, reproducible ULID at `ms`. */
export function ulidAt(ms: number): string {
  return seededUlid(ids, ms);
}

/** One verified, checked evidence quote from a user turn. */
export function evidenceEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    quote: "please renew the house policy",
    session: "s-1",
    turn: 3,
    role: "user",
    span: { start: 0, end: 29 },
    lineage_root: "s-1",
    checked: true,
    generated: false,
    ...overrides,
  };
}

/** A valid `card-create` body of an agent's next step in To do. */
export function createBody(card: string, overrides: Record<string, unknown> = {}): RecordBody {
  return {
    authority: "agent",
    card,
    title: "Renew the house policy",
    column: "todo",
    origin: "next-step",
    source: "session:s-1",
    evidence: [evidenceEntry()],
    debtor: "user",
    ...overrides,
  };
}

/** Options of one placed board record. */
export interface BoardRecordSpec {
  readonly at: number;
  readonly kind: string;
  readonly body: RecordBody;
  readonly agent?: string;
  readonly device?: string;
  readonly id?: string;
  readonly topic?: string | null;
}

/** A verified store record of the `board` stream. */
export function boardRecord(spec: BoardRecordSpec): StoreRecord {
  return rec({
    physical: spec.at,
    kind: spec.kind,
    body: spec.body,
    agent: spec.agent ?? "agent-1",
    device: spec.device ?? "dev-a",
    id: spec.id ?? ulidAt(spec.at),
    topic: spec.topic ?? null,
  });
}

/** A record and the partition it was read from. */
export interface PlacedBoardRecord {
  readonly record: StoreRecord;
  readonly partition: StorePartition;
}

/** Place records in the `private` partition, as every board record is (design L1). */
export function placed(records: ReadonlyArray<StoreRecord>): PlacedBoardRecord[] {
  return records.map((record) => ({ record, partition: "private" as const }));
}

/** One placed record of `kind` at `T0 + minutes`, by `agent`. */
export function at(
  minutes: number,
  kind: string,
  body: RecordBody,
  agent = "agent-1",
  device = "dev-a",
): StoreRecord {
  return boardRecord({ at: T0 + minutes * MINUTE, kind, body, agent, device });
}

/** The ids of records, for a `seen` list. */
export function idsOf(...records: ReadonlyArray<StoreRecord>): string[] {
  return records.map((record) => record.id);
}
