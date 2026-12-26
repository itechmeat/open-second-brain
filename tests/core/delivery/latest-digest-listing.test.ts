/**
 * The search for the newest dream digest that changed something, on a
 * brain of day files (change session-start-context, design D8): it walks
 * back day by day, lists `Brain/log/` once however many days it walks,
 * and finds the newest digest whatever device wrote its day.
 */
import * as fc from "fast-check";
import * as fs from "node:fs";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { pendingDreamDigest } from "../../../src/core/delivery/digest-brief.ts";
import { checkProperty } from "../../helpers/check-property.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** One day file of one device: a digest that changed something, one that did not, or none. */
interface Day {
  /** Days since the first day. */
  readonly day: number;
  readonly device: "dev-a" | "dev-b";
  readonly digest: "changed" | "unchanged" | "none";
}

const dateOf = (day: number): string =>
  new Date(Date.UTC(2026, 0, 1 + day)).toISOString().slice(0, 10);
const runOf = (d: Day): string => `dream-${dateOf(d.day)}-${d.device}`;

function writeDay(vault: string, d: Day): void {
  const at = `${dateOf(d.day)}T1${d.device === "dev-a" ? 0 : 1}:00:00Z`;
  const rows: object[] = [
    { ts: at, kind: "note", payload: { agent: "tester", text: "an ordinary line" } },
  ];
  if (d.digest !== "none") {
    rows.push({
      ts: at,
      kind: "dream",
      payload: {
        run_id: runOf(d),
        ...(d.digest === "changed" ? { new_unconfirmed: [`rule of ${runOf(d)}`] } : {}),
      },
    });
    // The journal of a finished run: the walk skips a run it cannot find one for.
    const runs = join(vault, "Brain", "log", "dream-runs");
    mkdirSync(runs, { recursive: true });
    writeFileSync(join(runs, `${runOf(d)}.jsonl`), '{"phase":"finalized"}\n');
  }
  const file = join(vault, "Brain", "log", `${dateOf(d.day)}.${d.device}.jsonl`);
  writeFileSync(file, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
}

function vaultOf(days: ReadonlyArray<Day>): string {
  const root = mkdtempSync(join(tmpdir(), "o2b-digest-listing-"));
  roots.push(root);
  mkdirSync(join(root, "Brain", "log"), { recursive: true });
  for (const d of days) writeDay(root, d);
  return root;
}

/** The run a walk over every day has to find: the newest digest that changed something. */
function newestChanged(days: ReadonlyArray<Day>): string | null {
  const changed = days
    .filter((d) => d.digest === "changed")
    .toSorted((a, b) => a.day - b.day || a.device.localeCompare(b.device));
  const last = changed.at(-1);
  return last === undefined ? null : runOf(last);
}

const found = (vault: string): string | null => pendingDreamDigest(vault)?.key ?? null;

/** What `run` returns, and how often `Brain/log/` is listed while it runs. */
function listingsDuring<T>(vault: string, run: () => T): { listings: number; result: T } {
  const log = join(vault, "Brain", "log");
  const real = fs.readdirSync;
  let listings = 0;
  const spy = spyOn(fs, "readdirSync").mockImplementation(((
    ...args: Parameters<typeof fs.readdirSync>
  ) => {
    if (String(args[0]) === log) listings += 1;
    return real(...args);
  }) as typeof fs.readdirSync);
  try {
    const result = run();
    return { listings, result };
  } finally {
    spy.mockRestore();
  }
}

const days = fc.uniqueArray(
  fc.record({
    day: fc.integer({ min: 0, max: 40 }),
    device: fc.constantFrom<Day["device"]>("dev-a", "dev-b"),
    digest: fc.constantFrom<Day["digest"]>("changed", "unchanged", "none"),
  }),
  { selector: (d) => `${d.day} ${d.device}`, maxLength: 12 },
);

/**
 * The law over one search: `before` is on disk when the first start
 * searches, `after` arrives from another device before the second one.
 */
const law = (search: (vault: string) => string | null) =>
  fc.property(days, fc.integer({ min: 0, max: 12 }), (all, cut) => {
    const before = all.slice(0, cut);
    const vault = vaultOf(before);
    if (search(vault) !== newestChanged(before)) return false;
    for (const d of all.slice(cut)) writeDay(vault, d);
    return search(vault) === newestChanged(all);
  });

describe("the newest dream digest on a brain of day files", () => {
  test("finds what a fresh listing finds", async () => {
    const run = await checkProperty(law(found), { numRuns: 60 });
    expect(run.counterexample).toBeNull();
  });

  test("the law catches a bound at the newest day already seen", async () => {
    const seen = new Map<string, { newest: string; found: string | null }>();
    const bounded = (vault: string): string | null => {
      const names = fs.readdirSync(join(vault, "Brain", "log")).toSorted();
      const newest = names.at(-1)?.slice(0, 10) ?? "";
      const last = seen.get(vault);
      if (last !== undefined && newest <= last.newest) return last.found;
      const answer = found(vault);
      seen.set(vault, { newest, found: answer });
      return answer;
    };
    const run = await checkProperty(law(bounded), { numRuns: 200 });
    expect(run.failed).toBe(true);
  });

  test("lists the folder once", () => {
    for (const count of [3, 60]) {
      const quiet = Array.from({ length: count }, (_, day): Day => ({
        day,
        device: "dev-a",
        digest: day === 0 ? "changed" : "unchanged",
      }));
      const vault = vaultOf(quiet);
      const { listings, result: key } = listingsDuring(vault, () => found(vault));
      expect({ count, key, listings }).toEqual({ count, key: runOf(quiet[0]!), listings: 1 });
    }
  });
});
