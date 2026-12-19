/**
 * Each row file of the store migration model repeats the same bounded
 * machine, ordinary model and control around its own mechanism
 * (`verification/store-migration/decisions.md`, "Model layout"). Read with
 * the row's name, spec name and control rule replaced by placeholders, every
 * copy is the same text, and each control weakens exactly the rule
 * `invariants.md` names for its row.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { SM_ROWS, type StoreMigrationRow } from "./schedules.ts";
import { STORE_MIGRATION_DIR } from "./trace-files.ts";

const ROW_PLACEHOLDER = "ROW";
const SPEC_PLACEHOLDER = "SPEC";
const RULE_PLACEHOLDER = "RULE";
const NO_RULE = "NO_RULE";

const rowText = (row: StoreMigrationRow): string =>
  readFileSync(join(STORE_MIGRATION_DIR, "rows", `${row}.qnt`), "utf8").replaceAll("\r\n", "\n");

/** The text of module `name` in `text`, from its header to its closing brace at column zero. */
function moduleText(text: string, name: string): string {
  const start = text.indexOf(`module ${name} {`);
  if (start < 0) throw new Error(`no module ${name}`);
  const end = text.indexOf("\n}\n", start);
  if (end < 0) throw new Error(`module ${name} is not closed`);
  return text.slice(start, end + 2);
}

/** The name of a row's spec constant: `gateHeld` gives `GATE_HELD`. */
const specName = (row: StoreMigrationRow): string =>
  row.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase();

/** `text` with the row's names replaced by placeholders, and the instance's rule too when asked. */
function normalized(text: string, row: StoreMigrationRow, rule: string | null = null): string {
  let out = text.replaceAll(row, ROW_PLACEHOLDER).replaceAll(specName(row), SPEC_PLACEHOLDER);
  if (rule !== null) out = out.replace(`rule = ${rule},`, `rule = ${RULE_PLACEHOLDER},`);
  return out;
}

/** The control rule of each row, as the table of `invariants.md` names it. */
function controlRules(): Map<string, string> {
  const text = readFileSync(join(STORE_MIGRATION_DIR, "invariants.md"), "utf8");
  const rules = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split("|").map((cell) => cell.trim());
    const row = /^`(\w+)`$/.exec(cells[1] ?? "")?.[1];
    const rule = /^`(\w+)`$/.exec(cells[5] ?? "")?.[1];
    if (row !== undefined && rule !== undefined) rules.set(row, rule);
  }
  return rules;
}

const headerOf = (row: StoreMigrationRow): string =>
  normalized(rowText(row).split("\nmodule ")[0]!, row);
const machineOf = (row: StoreMigrationRow): string =>
  normalized(moduleText(rowText(row), `${row}Machine`), row);
const modelOf = (row: StoreMigrationRow): string => moduleText(rowText(row), `${row}Model`);
const controlOf = (row: StoreMigrationRow): string => moduleText(rowText(row), `${row}Control`);

/** The rule a module instantiates its row's machine with. */
const ruleOf = (text: string): string | null => /\brule = (\w+),/.exec(text)?.[1] ?? null;

describe("the row files of the store migration model", () => {
  const [first, ...others] = SM_ROWS;

  test("every row repeats the same file header and machine around its own mechanism", () => {
    for (const row of others) {
      expect([row, headerOf(row)]).toEqual([row, headerOf(first!)]);
      expect([row, machineOf(row)]).toEqual([row, machineOf(first!)]);
    }
    expect(machineOf(first!)).toContain(`${ROW_PLACEHOLDER}Init(`);
    expect(machineOf(first!)).toContain(`${ROW_PLACEHOLDER}Step(`);
  });

  test("every ordinary model takes no rule and every control the one its row names", () => {
    const rules = controlRules();
    expect([...rules.keys()]).toEqual([...SM_ROWS]);
    for (const row of SM_ROWS) {
      expect([row, ruleOf(modelOf(row))]).toEqual([row, NO_RULE]);
      expect([row, ruleOf(controlOf(row))]).toEqual([row, rules.get(row)!]);
      expect([row, normalized(modelOf(row), row)]).toEqual([
        row,
        normalized(modelOf(first!), first!),
      ]);
      expect([row, normalized(controlOf(row), row, rules.get(row)!)]).toEqual([
        row,
        normalized(controlOf(first!), first!, rules.get(first!)!),
      ]);
    }
  });

  test("a machine that differs from the others in one line is told apart", () => {
    const machine = moduleText(rowText(first!), `${first}Machine`);
    const changed = machine.replace("idx' = if (guided) idx + 1 else idx", "idx' = idx + 1");
    expect(changed).not.toBe(machine);
    expect(normalized(changed, first!)).not.toEqual(
      normalized(moduleText(rowText(others[0]!), `${others[0]!}Machine`), others[0]!),
    );
  });
});
