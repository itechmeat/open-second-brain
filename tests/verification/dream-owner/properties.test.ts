/**
 * The parts of the dream owner's generated histories taken together: each
 * situation the invariants speak of is reached by enough of them to mean
 * something, and every part has the file that runs it.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { filesOf, PROPERTIES, type PropertyKind } from "./property-parts.ts";

/** How many generated histories have to reach a situation. */
const REACHED = 10;
/** The histories and the situations of each property; fewer is a weaker check. */
const LEAST: Readonly<Record<PropertyKind, readonly [histories: number, situations: number]>> = {
  owner: [48, 15],
  handover: [40, 4],
};
const KINDS = Object.keys(PROPERTIES) as PropertyKind[];

describe("the parts of the dream owner properties", () => {
  test.each(KINDS)("the %s histories reach every situation often enough", (kind) => {
    const { histories, parts, reached } = PROPERTIES[kind];
    const counts = Object.entries(reached);
    expect([histories * parts, counts.length]).toEqual([...LEAST[kind]]);
    for (const [situation, byPart] of counts) {
      expect([situation, byPart.length]).toEqual([situation, parts]);
      const sum = byPart.reduce((total, count) => total + count, 0);
      expect(sum, situation).toBeGreaterThanOrEqual(REACHED);
    }
  });

  test("every part has the file that runs it", () => {
    const present = readdirSync(import.meta.dir).filter((name) => name.startsWith("properties-"));
    expect(present.toSorted()).toEqual(KINDS.flatMap(filesOf).toSorted());
    for (const kind of KINDS) {
      for (const [index, file] of filesOf(kind).entries()) {
        const text = readFileSync(join(import.meta.dir, file), "utf8");
        expect(text).toContain(`\npropertyTests("${kind}", ${index + 1});\n`);
      }
    }
  });
});
