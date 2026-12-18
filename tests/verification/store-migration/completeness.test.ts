/**
 * Completeness of the store migration protocol folder: 36 checks in
 * `checks.json`, one row file per invariant with its model, control and
 * witness, the bounds repeated in `decisions.md`, the twelve properties
 * and their sources in `invariants.md`, one fault and one kept trace per
 * row, and the source packet and mapping present.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { BOUNDS, SCHEDULES, SM_ROWS } from "./schedules.ts";
import { KEPT_DIR, readTraces, STORE_MIGRATION_DIR } from "./trace-files.ts";

interface Listed {
  readonly id: string;
  readonly kind: string;
  readonly file: string;
  readonly main: string;
  readonly name: string;
  readonly maxSteps: number;
  readonly guards?: string;
}

const checks = (
  JSON.parse(readFileSync(join(STORE_MIGRATION_DIR, "checks.json"), "utf8")) as {
    checks: Listed[];
  }
).checks;

describe("the store migration protocol folder", () => {
  test("holds the layout files of rule 12", () => {
    for (const file of [
      "source-packet.md",
      "invariants.md",
      "decisions.md",
      "checks.json",
      "mapping.md",
    ]) {
      expect(existsSync(join(STORE_MIGRATION_DIR, file))).toBe(true);
    }
    expect(existsSync(join(STORE_MIGRATION_DIR, "rows"))).toBe(true);
    expect(existsSync(join(STORE_MIGRATION_DIR, "faults"))).toBe(true);
    expect(existsSync(KEPT_DIR)).toBe(true);
  });

  test("lists 36 checks with the expected ids, modules and bounds", () => {
    expect(checks).toHaveLength(36);
    expect(checks.map((c) => c.id).toSorted()).toEqual(
      SM_ROWS.flatMap((row) => [row, `${row}-control`, `${row}-witness`]).toSorted(),
    );
    for (const row of SM_ROWS) {
      const file = `rows/${row}.qnt`;
      const invariant = checks.find((c) => c.id === row)!;
      const control = checks.find((c) => c.id === `${row}-control`)!;
      const witness = checks.find((c) => c.id === `${row}-witness`)!;
      expect({ ...invariant }).toMatchObject({
        kind: "invariant",
        file,
        main: `${row}Model`,
        name: row,
        maxSteps: BOUNDS[row],
      });
      expect(invariant.guards).toBeUndefined();
      expect({ ...control }).toMatchObject({
        kind: "control",
        file,
        main: `${row}Control`,
        name: row,
        maxSteps: BOUNDS[row],
        guards: row,
      });
      expect({ ...witness }).toMatchObject({
        kind: "witness",
        file,
        main: `${row}Model`,
        name: `${row}Unreached`,
        maxSteps: BOUNDS[row],
        guards: row,
      });
      const text = readFileSync(join(STORE_MIGRATION_DIR, file), "utf8");
      for (const moduleName of [`${row}Row`, `${row}Machine`, `${row}Model`, `${row}Control`]) {
        expect(text).toContain(`module ${moduleName} {`);
      }
    }
  });

  test("has a source packet, invariants with statuses, bounds, faults and traces for every row", () => {
    const packet = readFileSync(join(STORE_MIGRATION_DIR, "source-packet.md"), "utf8");
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
      expect(packet).toContain(`## S${n}.`);
    }
    const invariants = readFileSync(join(STORE_MIGRATION_DIR, "invariants.md"), "utf8");
    const decisions = readFileSync(join(STORE_MIGRATION_DIR, "decisions.md"), "utf8");
    const mapping = readFileSync(join(STORE_MIGRATION_DIR, "mapping.md"), "utf8");
    const kept = readTraces(KEPT_DIR);
    expect(kept.size).toBe(SM_ROWS.length);
    for (const schedule of SCHEDULES) {
      expect(kept.has(schedule.name)).toBe(true);
      const row = schedule.row;
      expect(invariants).toContain(`\`${row}\``);
      expect(invariants).toContain(`faults/${row}.patch`);
      expect(existsSync(join(STORE_MIGRATION_DIR, "faults", `${row}.patch`))).toBe(true);
      expect(decisions).toMatch(new RegExp(`\\| \`${row}\` \\| [0-9]+ steps \\|`));
      expect(mapping).toContain(row);
    }
  });
});
