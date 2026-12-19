/**
 * The custody controls reuse the one machine defined in `model.qnt`. Read
 * with the module name and the control rule replaced by placeholders, the
 * model and every control are the same text, and each control weakens
 * exactly the rule `invariants.md` names.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(import.meta.dir, "..", "..", "..", "verification", "secret-custody");
const MODULE_PLACEHOLDER = "MODULE";
const RULE_PLACEHOLDER = "RULE";
const NO_RULE = "NO_RULE";

function moduleText(text: string, name: string): string {
  const start = text.indexOf(`module ${name} {`);
  if (start < 0) throw new Error(`no module ${name}`);
  const end = text.indexOf("\n}\n", start);
  if (end < 0) throw new Error(`module ${name} is not closed`);
  return text.slice(start, end + 2);
}

function normalized(text: string, name: string, rule: string): string {
  return text
    .replace(`module ${name} {`, `module ${MODULE_PLACEHOLDER} {`)
    .replace(`rule = ${rule},`, `rule = ${RULE_PLACEHOLDER},`);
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

describe("the secret custody model and controls", () => {
  const model = readFileSync(join(DIR, "model.qnt"), "utf8").replaceAll("\r\n", "\n");
  const controls = readFileSync(join(DIR, "controls.qnt"), "utf8").replaceAll("\r\n", "\n");
  const checks = JSON.parse(readFileSync(join(DIR, "checks.json"), "utf8")) as {
    checks: Array<{ id: string; kind: string; file: string; main: string; name: string }>;
  };

  test("one machine module holds the model and every control reuses it apart from the rule", () => {
    const rules = controlRules();
    const invariants = checks.checks.filter((check) => check.kind === "invariant");
    expect(invariants.map((c) => c.name).toSorted()).toEqual([...rules.keys()].toSorted());
    expect(model.match(/module machine \{/g)?.length).toBe(1);
    const modelModule = moduleText(model, "model");
    expect(normalized(modelModule, "model", NO_RULE)).toContain(
      'import machine(rule = RULE, guided = false, INITIAL = "", SCHEDULE = []).*',
    );
    const controlNames = checks.checks
      .filter((check) => check.kind === "control")
      .map((check) => check.main)
      .toSorted();
    const modules = [...controls.matchAll(/module (\w+) \{/g)].map((match) => match[1]!);
    expect(modules.toSorted()).toEqual(controlNames);
    for (const control of checks.checks.filter((entry) => entry.kind === "control")) {
      const invariant = invariants.find(
        (entry) => entry.id === control.id.replace(/-control$/, ""),
      );
      expect(invariant).toBeDefined();
      const rule = rules.get(invariant!.name)!;
      const text = moduleText(controls, control.main);
      expect(ruleOf(text)).toBe(rule);
      expect(normalized(text, control.main, rule)).toEqual(
        normalized(modelModule, "model", NO_RULE),
      );
      expect(text).toContain('from "./model"');
    }
  });

  test("a control that differs from the model in one line is told apart", () => {
    const modelModule = moduleText(model, "model");
    const control = moduleText(controls, "invocationControl");
    const changed = control.replace("guided = false", "guided = true");
    expect(changed).not.toBe(control);
    expect(normalized(control, "invocationControl", "SKIP_INVOCATION_GUARD")).toEqual(
      normalized(modelModule, "model", NO_RULE),
    );
    expect(normalized(changed, "invocationControl", "SKIP_INVOCATION_GUARD")).not.toEqual(
      normalized(modelModule, "model", NO_RULE),
    );
  });
});
