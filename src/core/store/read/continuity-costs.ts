/**
 * What the continuity records of one kind cost since an instant, read from
 * the memory of verified prefixes and the bytes appended since
 * (`../prefix-yield.ts`, design D6.4 of the change lighter-faster-context):
 * the daily limit of the paid model calls, without parsing the history of
 * the ledger for every process that asks.
 *
 * The memory holds rows, not a sum: a record present in both partitions
 * counts once (`ledger-rows.ts`), whichever shard holds it. It begins at the
 * instant the question was last read from the shard for; a question about an
 * earlier one reads the shard whole.
 */

import { compareRecords, type StoreRecord } from "../../store-engine/index.ts";
import { LEDGER_ROW_KIND } from "../constants.ts";
import { DUAL_WRITE_LEDGERS } from "../dual-write-records.ts";
import { readPrefixYields, type YieldQuestion } from "../prefix-yield.ts";
import { LedgerUnreadableError } from "./ledger-rows.ts";
import { protectionStoreUnavailable } from "./protection-store.ts";
import { readSource, type ReadContext } from "./read-context.ts";

/** One row with a cost: its record id and clock, its instant and what it cost. */
type CostRow = readonly [id: string, hlc: string, at: string, usd: number];

interface Costs {
  /** Rows before this instant were not kept. */
  readonly from: string;
  readonly rows: ReadonlyArray<CostRow>;
}

/** The payload field a record of a paid call states its cost in, in US dollars. */
const COST_FIELD = "cost_usd";

/** What {@link readContinuityCosts} looks for. */
export interface ContinuityCostQuery {
  /** The `kind` of the records. */
  readonly kind: string;
  /** Records whose `createdAt` is this instant or later. */
  readonly since: string;
}

function isCostRow(raw: unknown): raw is CostRow {
  return (
    Array.isArray(raw) &&
    raw.length === 4 &&
    raw.slice(0, 3).every((part) => typeof part === "string") &&
    typeof raw[3] === "number"
  );
}

/** The cost of a ledger record, or `null` when it is none the query asks for. */
function costRow(record: StoreRecord, { kind, since }: ContinuityCostQuery): CostRow | null {
  if (record.kind !== LEDGER_ROW_KIND) return null;
  const row = record.body["row"] as
    | { id?: unknown; kind?: unknown; createdAt?: unknown; sourceRefs?: unknown; payload?: unknown }
    | null
    | undefined;
  if (typeof row !== "object" || row === null || row.kind !== kind) return null;
  // The fields every reader of the continuity rows relies on.
  const { id, createdAt, sourceRefs, payload } = row;
  if (typeof id !== "string" || typeof createdAt !== "string" || !Array.isArray(sourceRefs)) {
    return null;
  }
  if (createdAt < since || typeof payload !== "object" || payload === null) return null;
  const usd = (payload as Record<string, unknown>)[COST_FIELD];
  return typeof usd === "number" && Number.isFinite(usd) && usd > 0
    ? [record.id, record.hlc, createdAt, usd]
    : null;
}

function costQuestion(query: ContinuityCostQuery): YieldQuestion<Costs> {
  return {
    name: `costs-${query.kind.replaceAll("_", "-")}`,
    version: 1,
    collect: (kept) => {
      const rows = (kept?.rows ?? []).filter(([, , at]) => at >= query.since);
      return {
        add: ({ record, bodyState }) => {
          const row = bodyState === "pending" ? null : costRow(record, query);
          if (row !== null) rows.push(row);
        },
        done: () => ({ from: query.since, rows }),
      };
    },
    parse: (raw) => {
      const { from, rows } = (raw ?? {}) as { from?: unknown; rows?: unknown };
      return typeof from === "string" &&
        from <= query.since &&
        Array.isArray(rows) &&
        rows.every(isCostRow)
        ? { from, rows }
        : null;
    },
  };
}

/**
 * The costs of the continuity records that `query` asks for, each record
 * once, in the order a full reading of the ledger meets them (by instant,
 * then in fold order), so their sum is the same to the last digit. `null`
 * on a machine that is not on the store, whose reader of the log's own
 * files answers as before. Throws {@link LedgerUnreadableError} when the
 * store or a shard of the ledger cannot be opened, or a shard this machine
 * read before is gone: what was spent is then unknown, never nothing. A
 * damaged line inside a shard is passed over, as in every reading of a
 * ledger.
 */
export function readContinuityCosts(
  query: ContinuityCostQuery,
  context: ReadContext = {},
): ReadonlyArray<number> | null {
  const name = DUAL_WRITE_LEDGERS.continuity;
  const source = readSource(context);
  if (source.kind === "legacy") return null;
  if (source.store === null) {
    if (protectionStoreUnavailable(context.configPath) !== null) {
      throw new LedgerUnreadableError(name, ["the store"]);
    }
    return [];
  }
  const { shards, unreadable, missing } = readPrefixYields(
    source.store,
    { stream: "ledgers", ledger: name },
    costQuestion(query),
  );
  const unknown = [...unreadable, ...missing()];
  if (unknown.length > 0) throw new LedgerUnreadableError(name, unknown);
  const found = new Map<string, { at: string; usd: number; place: StoreRecord }>();
  // The partitions come in the order a reading of the ledger takes them.
  for (const { shard, yielded } of shards) {
    for (const [id, hlc, at, usd] of yielded.rows) {
      if (at < query.since || found.has(id)) continue;
      // What the fold order compares of a record, and nothing else of it.
      found.set(id, { at, usd, place: { id, hlc, device: shard.device } as StoreRecord });
    }
  }
  return [...found.values()]
    .toSorted((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : compareRecords(a.place, b.place)))
    .map(({ usd }) => usd);
}
