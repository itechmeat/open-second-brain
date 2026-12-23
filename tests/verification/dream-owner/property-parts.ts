/**
 * The generated histories of the dream owner, cut into parts so that no
 * test runs for long on a slow disk: every record a history writes is
 * synced. Each part has a test of its own, two parts to a file
 * (`properties-<kind>-<number>.test.ts`), and has to reach each situation
 * in exactly the number of histories recorded here. The seeds are fixed, so
 * the sum over the parts, which `properties.test.ts` holds to its least
 * number, is the sum over what ran.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { handoverHistory, ownerHistory, type Counters, type Situation } from "./histories.ts";

const OWNER_STEPS = 26;
const PARTS_PER_FILE = 2;
const LIMIT_MS = 180_000;

export type PropertyKind = "owner" | "handover";

interface Property {
  readonly title: string;
  /** How many histories one part runs. */
  readonly histories: number;
  readonly parts: number;
  readonly run: (seed: number, counters: Counters) => ReadonlyArray<unknown>;
  /** By situation and part, how many histories reach it. */
  readonly reached: Readonly<Partial<Record<Situation, ReadonlyArray<number>>>>;
}

export const PROPERTIES: Readonly<Record<PropertyKind, Property>> = {
  owner: {
    title: "generated owner histories agree with the model at every step and settle on one owner",
    histories: 4,
    parts: 12,
    run: (seed, counters) => ownerHistory(seed, OWNER_STEPS, counters),
    reached: {
      "one set received in two orders": [2, 2, 3, 3, 1, 4, 3, 2, 3, 1, 4, 2],
      "a repeated record": [1, 2, 1, 3, 2, 2, 2, 3, 3, 3, 2, 1],
      "first look after an own claim": [3, 3, 2, 2, 4, 3, 3, 2, 2, 2, 2, 3],
      "second look after an own claim": [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3],
      "gate after a forced claim": [2, 2, 1, 3, 1, 2, 1, 0, 0, 1, 2, 3],
      "gate after a request without an owner": [2, 1, 1, 1, 1, 1, 2, 1, 2, 1, 1, 1],
      "gate after a named release": [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      "gate of an unbound brain": [1, 1, 0, 2, 2, 1, 1, 1, 2, 2, 1, 1],
      "gate over unreadable records": [2, 3, 3, 4, 1, 3, 2, 2, 2, 3, 3, 1],
      "fold changed before the recheck": [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2],
      "a superseded request": [1, 2, 3, 3, 1, 1, 2, 2, 3, 1, 2, 2],
      "a relinquishment with a request pending": [1, 1, 1, 2, 2, 2, 1, 2, 2, 1, 1, 1],
      "a forced take with a request pending": [0, 1, 1, 2, 1, 0, 1, 0, 0, 2, 4, 0],
      "a request ordered after the release": [2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 1, 1],
      "a look that finds the lock held": [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 1],
    },
  },
  handover: {
    title: "generated hand-overs run no window before what the release names has arrived",
    histories: 5,
    parts: 8,
    run: handoverHistory,
    reached: {
      "coverage missing": [3, 3, 4, 2, 4, 2, 3, 4],
      "admission missing": [1, 1, 1, 1, 2, 2, 1, 2],
      "offset short": [3, 3, 4, 2, 4, 2, 3, 4],
      "a forced take behind the newest coverage": [2, 2, 1, 3, 1, 3, 2, 1],
    },
  },
};

/** The files that run the parts of a property, by name. */
export const filesOf = (kind: PropertyKind): string[] =>
  Array.from(
    { length: PROPERTIES[kind].parts / PARTS_PER_FILE },
    (_, index) => `properties-${kind}-${index + 1}.test.ts`,
  );

/** The tests of one file: its number, counted from 1, names the parts it runs. */
export function propertyTests(kind: PropertyKind, file: number): void {
  const { title, histories, run, reached } = PROPERTIES[kind];
  setDefaultTimeout(LIMIT_MS);
  describe("dream owner properties", () => {
    for (let part = (file - 1) * PARTS_PER_FILE; part < file * PARTS_PER_FILE; part += 1) {
      const first = part * histories + 1;
      test(`${title}, ${first} to ${first + histories - 1}`, () => {
        const total: Counters = new Map();
        for (let seed = first; seed < first + histories; seed += 1) {
          // Counters of its own: a situation counts once for a history.
          const own: Counters = new Map();
          expect(run(seed, own)).toEqual([]);
          for (const situation of own.keys()) total.set(situation, (total.get(situation) ?? 0) + 1);
        }
        const situations = Object.keys(reached) as Situation[];
        const seen = situations.map((name) => [name, total.get(name) ?? 0]);
        expect(seen).toEqual(situations.map((name) => [name, reached[name]![part]!]));
      });
    }
  });
}
