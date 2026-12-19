/**
 * The row files of the rule lifecycle repeat the same machine, ordinary
 * model and control around their own fold. Read with the row's names
 * replaced by placeholders, the three copies are the same text, and each
 * control weakens exactly the rule `invariants.md` names for its row. The
 * bounds table of `decisions.md` matches `checks.json`.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { MAX_STEPS, RULE_ROWS, type RuleRow } from "./schedules.ts";

const DIR = join(import.meta.dir, "..", "..", "..", "verification", "rule-lifecycle");
const ROW_PLACEHOLDER = "ROW";
const RULE_PLACEHOLDER = "RULE";

const rowText = (row: RuleRow): string =>
  readFileSync(join(DIR, "rows", `${row}.qnt`), "utf8").replaceAll("\r\n", "\n");

function moduleText(text: string, name: string): string {
  const start = text.indexOf(`module ${name} {`);
  if (start < 0) throw new Error(`no module ${name}`);
  const end = text.indexOf("\n}\n", start);
  if (end < 0) throw new Error(`module ${name} is not closed`);
  return text.slice(start, end + 2);
}

function normalized(text: string, row: RuleRow, rule: string | null = null): string {
  let out = text.replaceAll(row, ROW_PLACEHOLDER);
  if (rule !== null) out = out.replace(`rule = ${rule},`, `rule = ${RULE_PLACEHOLDER},`);
  return out;
}

/** The control rule of each row, as the table of `invariants.md` names it. */
function controlRules(): Map<string, string> {
  const text = readFileSync(join(DIR, "invariants.md"), "utf8");
  const rules = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split("|").map((cell) => cell.trim());
    const row = /^`(\w+)`$/.exec(cells[1] ?? "")?.[1];
    const rule = /^`(\w+)`$/.exec(cells[5] ?? "")?.[1];
    if (row !== undefined && rule !== undefined) rules.set(row, rule);
  }
  return rules;
}

const ruleOf = (text: string): string | null => /\brule = (\w+),/.exec(text)?.[1] ?? null;

const machineOf = (row: RuleRow): string =>
  normalized(moduleText(rowText(row), `${row}Machine`), row);
const modelOf = (row: RuleRow): string => normalized(moduleText(rowText(row), `${row}Model`), row);
const controlOf = (row: RuleRow, rule: string): string =>
  normalized(moduleText(rowText(row), `${row}Control`), row, rule);

function checksByInvariant(): Map<string, number> {
  const list = JSON.parse(readFileSync(join(DIR, "checks.json"), "utf8")) as {
    checks: Array<{ id: string; kind: string; maxSteps: number }>;
  };
  const steps = new Map<string, number>();
  for (const check of list.checks) {
    if (check.kind === "invariant") steps.set(check.id, check.maxSteps);
  }
  return steps;
}

function boundsTable(): Map<string, number> {
  const text = readFileSync(join(DIR, "decisions.md"), "utf8");
  const bounds = new Map<string, number>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").map((cell) => cell.trim());
    const id = cells[1] ?? "";
    if (!(RULE_ROWS as ReadonlyArray<string>).includes(id)) continue;
    const value = Number(cells[6]);
    if (Number.isInteger(value)) bounds.set(id, value);
  }
  return bounds;
}

describe("the row files of the rule lifecycle", () => {
  const first = RULE_ROWS[0];

  test("every row repeats the same machine, model and control around its own fold", () => {
    const rules = controlRules();
    expect([...rules.keys()]).toEqual([...RULE_ROWS]);
    for (const row of RULE_ROWS) {
      const rule = rules.get(row)!;
      expect([row, ruleOf(moduleText(rowText(row), `${row}Control`))]).toEqual([row, rule]);
      expect([row, modelOf(row)]).toEqual([row, modelOf(first)]);
      expect([row, controlOf(row, rule)]).toEqual([row, controlOf(first, rules.get(first)!)]);
      expect([row, machineOf(row)]).toEqual([row, machineOf(first)]);
      expect(machineOf(row)).toContain("action step = any { deliver }");
    }
  });

  test("a machine that differs in one line is told apart", () => {
    const machine = moduleText(rowText(first), `${first}Machine`);
    const changed = machine.replace("idx' = if (guided) idx + 1 else idx", "idx' = idx + 1");
    expect(changed).not.toBe(machine);
    expect(normalized(changed, first)).not.toEqual(machineOf(first));
  });

  test("the bounds table of decisions.md matches checks.json and the schedules", () => {
    const checks = checksByInvariant();
    const bounds = boundsTable();
    expect([...checks.keys()]).toEqual([...RULE_ROWS]);
    expect([...bounds.keys()]).toEqual([...RULE_ROWS]);
    for (const row of RULE_ROWS) {
      expect([row, checks.get(row), MAX_STEPS[row], bounds.get(row)]).toEqual([
        row,
        MAX_STEPS[row],
        MAX_STEPS[row],
        checks.get(row),
      ]);
    }
  });
});
