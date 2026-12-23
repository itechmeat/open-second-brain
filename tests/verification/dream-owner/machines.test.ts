/**
 * The row files of the dream owner repeat the same machine, ordinary model
 * and control around their own domain and fold. Read with the row's names
 * and its control rule replaced by placeholders, the copies are the same
 * text, and each control weakens exactly the rule `invariants.md` names.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { DreamRow } from "./schedules.ts";

const DIR = join(import.meta.dir, "..", "..", "..", "verification", "dream-owner");
const ROWS: ReadonlyArray<{ row: DreamRow; definition: string; witness: string }> = [
  { row: "convergence", definition: "convergence", witness: "convergenceUnreached" },
  { row: "gate", definition: "localGateSound", witness: "localGateUnreached" },
  { row: "quiescence", definition: "quiescentAgreement", witness: "quiescentUnreached" },
  { row: "handover", definition: "handoverContinuity", witness: "handoverUnreached" },
  { row: "arrival", definition: "convergenceArrival", witness: "arrivalUnreached" },
];
/** The second invariant of the hand-over row, with modules of its own over the same machine. */
const RELEASE = {
  row: "handover",
  definition: "releaseSound",
  model: "handoverReleaseModel",
  control: "handoverReleaseControl",
} as const;
const ROW_PLACEHOLDER = "ROW";
const INV_PLACEHOLDER = "INV";
const WITNESS_PLACEHOLDER = "WITNESS";
const RULE_PLACEHOLDER = "RULE";
const NO_RULE = "NO_RULE";

const rowText = (row: DreamRow): string =>
  readFileSync(join(DIR, "rows", `${row}.qnt`), "utf8").replaceAll("\r\n", "\n");

function moduleText(text: string, name: string): string {
  const start = text.indexOf(`module ${name} {`);
  if (start < 0) throw new Error(`no module ${name}`);
  const end = text.indexOf("\n}\n", start);
  if (end < 0) throw new Error(`module ${name} is not closed`);
  return text.slice(start, end + 2);
}

function normalized(text: string, spec: (typeof ROWS)[number], rule: string | null = null): string {
  let out = text
    .replaceAll(`${spec.row}Machine`, `${ROW_PLACEHOLDER}Machine`)
    .replaceAll(`${spec.row}Model`, `${ROW_PLACEHOLDER}Model`)
    .replaceAll(`${spec.row}Control`, `${ROW_PLACEHOLDER}Control`)
    .replaceAll(`module ${spec.row} `, `module ${ROW_PLACEHOLDER} `)
    .replaceAll(`${spec.row}Row`, `${ROW_PLACEHOLDER}Row`)
    .replaceAll(`from "./${spec.row}"`, `from "./${ROW_PLACEHOLDER}"`)
    .replaceAll(spec.witness, WITNESS_PLACEHOLDER)
    .replaceAll(spec.definition, INV_PLACEHOLDER);
  if (rule !== null) out = out.replace(`rule = ${rule},`, `rule = ${RULE_PLACEHOLDER},`);
  return out;
}

function controlRules(): Map<string, string> {
  const text = readFileSync(join(DIR, "invariants.md"), "utf8");
  const rules = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split("|").map((cell) => cell.trim());
    const definition = /^`(\w+)`$/.exec(cells[1] ?? "")?.[1];
    const rule = /^`(\w+)`$/.exec(cells[5] ?? "")?.[1];
    if (definition !== undefined && rule !== undefined) rules.set(definition, rule);
  }
  return rules;
}

const ruleOf = (text: string): string | null => /\brule = (\w+),/.exec(text)?.[1] ?? null;

const machineOf = (row: DreamRow): string =>
  normalized(
    moduleText(rowText(row), `${row}Machine`),
    ROWS.find((r) => r.row === row)!,
  );
const modelOf = (row: DreamRow): string => {
  const spec = ROWS.find((r) => r.row === row)!;
  return normalized(moduleText(rowText(row), `${row}Model`), spec);
};
const controlOf = (row: DreamRow, rule: string): string => {
  const spec = ROWS.find((r) => r.row === row)!;
  return normalized(moduleText(rowText(row), `${row}Control`), spec, rule);
};

describe("the row files of the dream owner", () => {
  const first = ROWS[0]!;

  test("every row repeats the same machine, model and control around its own fold", () => {
    const rules = controlRules();
    expect([...rules.keys()]).toEqual([...ROWS.map((spec) => spec.definition), RELEASE.definition]);
    expect(
      readdirSync(join(DIR, "rows"))
        .filter((name) => name.endsWith(".qnt"))
        .toSorted(),
    ).toEqual(ROWS.map((spec) => `${spec.row}.qnt`).toSorted());
    for (const spec of ROWS) {
      const rule = rules.get(spec.definition);
      expect([spec.row, rule]).toEqual([spec.row, expect.any(String)]);
      expect([spec.row, ruleOf(moduleText(rowText(spec.row), `${spec.row}Model`))]).toEqual([
        spec.row,
        NO_RULE,
      ]);
      expect([spec.row, ruleOf(moduleText(rowText(spec.row), `${spec.row}Control`))]).toEqual([
        spec.row,
        rule!,
      ]);
      expect([spec.row, machineOf(spec.row)]).toEqual([spec.row, machineOf(first.row)]);
      expect([spec.row, modelOf(spec.row)]).toEqual([spec.row, modelOf(first.row)]);
      expect([spec.row, controlOf(spec.row, rule!)]).toEqual([
        spec.row,
        controlOf(first.row, rules.get(first.definition)!),
      ]);
    }
    expect(machineOf(first.row)).toContain("val res = apply(choice, st,");
  });

  test("the second invariant of the hand-over row reads its machine with one rule weakened", () => {
    const text = rowText(RELEASE.row);
    const model = moduleText(text, RELEASE.model);
    const control = moduleText(text, RELEASE.control);
    expect(ruleOf(model)).toBe(NO_RULE);
    expect(ruleOf(control)).toBe(controlRules().get(RELEASE.definition)!);
    const invariant = `val ${RELEASE.definition} = `;
    const definitionOf = (module: string): string | undefined =>
      module.split("\n").find((line) => line.includes(invariant));
    expect(definitionOf(model)).toEqual(expect.any(String));
    expect(definitionOf(control)).toBe(definitionOf(model)!);
    for (const module of [model, control])
      expect(module).toContain(`import ${RELEASE.row}Machine(`);
  });

  test("a machine that differs in one line is told apart", () => {
    const machine = moduleText(rowText(first.row), `${first.row}Machine`);
    const changed = machine.replace("idx' = if (guided) idx + 1 else idx", "idx' = idx + 1");
    expect(changed).not.toBe(machine);
    expect(normalized(changed, first)).not.toEqual(machineOf(first.row));
  });
});
