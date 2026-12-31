/**
 * What the sessions of a work folder may have cost, in US dollars.
 *
 * A session is counted before it starts, at its ceiling, and by its
 * charge once the host named one. Whatever happens in between, a crash of
 * the runner included, the ceiling stays counted. These amounts stand in
 * this file of the work folder and in no result.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

type Entry =
  | { readonly reserved: number; readonly id: number; readonly session: string }
  | { readonly charged: number; readonly id: number };

export interface Ledger {
  /** Every charge, and every reservation that has none. */
  counted(): number;
  /** Counts a session at `usd` and returns the id its charge is told with. */
  reserve(session: string, usd: number): number;
  charge(id: number, usd: number): void;
}

const rounded = (usd: number): number => Math.round(usd * 1e6) / 1e6;

export function openLedger(work: string): Ledger {
  const file = join(work, "ledger.jsonl");
  const amounts = new Map<number, number>();
  if (existsSync(file)) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (line === "") continue;
      const entry = JSON.parse(line) as Entry;
      amounts.set(entry.id, "reserved" in entry ? entry.reserved : entry.charged);
    }
  }
  const write = (entry: Entry): void => appendFileSync(file, `${JSON.stringify(entry)}\n`);
  return {
    counted: () => rounded([...amounts.values()].reduce((sum, usd) => sum + usd, 0)),
    reserve(session, usd) {
      const id = amounts.size + 1;
      write({ reserved: usd, id, session });
      amounts.set(id, usd);
      return id;
    },
    charge(id, usd) {
      write({ charged: usd, id });
      amounts.set(id, usd);
    },
  };
}
