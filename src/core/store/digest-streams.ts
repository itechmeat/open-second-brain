/**
 * The streams of one partition and one shard's place in a state digest
 * cut, apart from the digest itself: the switch facts and the newest
 * records ask which streams a partition carries without reaching the
 * digest that publishes them.
 */

import { readdirSync } from "node:fs";
import { join } from "node:path";

import { LEDGER_STREAM, STORE_STREAMS, type StoreStream } from "../store-engine/index.ts";
import { LEDGER_NAME_RE } from "./store-paths.ts";
import type { StreamRef } from "../store-engine/index.ts";

/** One shard in a state digest cut: its record count, newest stamp and pending bodies. */
export interface CutEntry {
  readonly shard: string;
  readonly count: number;
  readonly last: string;
  readonly pending: number;
}

/** The ledger names below one partition root, sorted. */
function ledgerNames(partitionRoot: string): string[] {
  try {
    return readdirSync(join(partitionRoot, LEDGER_STREAM), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && LEDGER_NAME_RE.test(entry.name))
      .map((entry) => entry.name)
      .toSorted();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/** Every stream of a partition, one ref per ledger for `ledgers`, in stream order. */
export function streamRefs(partitionRoot: string): Array<StreamRef & { stream: StoreStream }> {
  const refs: Array<StreamRef & { stream: StoreStream }> = [];
  for (const stream of STORE_STREAMS) {
    if (stream === LEDGER_STREAM) {
      for (const ledger of ledgerNames(partitionRoot)) refs.push({ stream, ledger });
    } else {
      refs.push({ stream });
    }
  }
  return refs;
}
