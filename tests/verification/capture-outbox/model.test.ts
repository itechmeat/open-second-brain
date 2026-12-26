/**
 * The files of the capture outbox model agree with each other: every control is
 * the one machine with the rule `invariants.md` names, `guided` is used in
 * its three forms only, the bounds of `decisions.md` are those of
 * `checks.json`, and every quoted trace and rule exists.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { guidedProblems } from "./guided.ts";
import { REACHES, REFUTED, SCHEDULES } from "./schedules.ts";
import { PROTOCOL_DIR } from "./traces.ts";

const read = (name: string): string =>
  readFileSync(join(PROTOCOL_DIR, name), "utf8").replaceAll("\r\n", "\n");

interface Check {
  readonly id: string;
  readonly kind: "invariant" | "control" | "witness";
  readonly main: string;
  readonly name: string;
  readonly maxSteps: number;
  readonly guards?: string;
}

const checks = (JSON.parse(read("checks.json")) as { checks: Check[] }).checks;
const invariants = checks.filter((check) => check.kind === "invariant");

/** The rows of the tables of a document whose first cell matches, without their code marks. */
const rowsOf = (name: string, first: RegExp): string[][] =>
  read(name)
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim().replaceAll("`", "")),
    )
    .filter((cells) => first.test(cells[0]!));

describe("the capture outbox model", () => {
  test("every control is the machine with the one rule and the one initial state its row names", () => {
    const rows = rowsOf("invariants.md", /Control$/);
    const controls = checks.filter((check) => check.kind === "control");
    expect(controls.map(({ main, guards }) => [main, guards]).toSorted()).toEqual(
      rows.map(([main, , , breaks]) => [main, breaks]).toSorted(),
    );
    const starts = ["fresh", ...Object.keys(REACHES)];
    expect(rows.filter(([, , from]) => !starts.includes(from!))).toEqual([]);
    const modules = rows.map(([main, rule, from]) =>
      [
        `module ${main} {`,
        '  import outbox.* from "./model"',
        `  import machine(rule = ${rule}, STARTS = Set("${from}"), guided = false, INITIAL = "", SCHEDULE = []).*`,
        "}",
      ].join("\n"),
    );
    expect(read("controls.qnt").trim().split("\n\n").toSorted()).toEqual(modules.toSorted());
    expect(read("model.qnt")).toContain(
      'import machine(rule = NO_RULE, STARTS = INITIAL_STATES, guided = false, INITIAL = "", SCHEDULE = []).*',
    );
  });

  test("every invariant has a control and a witness, the witnesses its row names", () => {
    const rows = rowsOf(
      "invariants.md",
      new RegExp(`^(${invariants.map((c) => c.name).join("|")})$`),
    );
    expect(rows.map((cells) => cells[0])).toEqual(invariants.map((check) => check.name));
    for (const [name, , , witnesses] of rows) {
      const guarding = checks.filter((check) => check.guards === name);
      expect(guarding.some((check) => check.kind === "control")).toBe(true);
      expect(guarding.filter((c) => c.kind === "witness").map((c) => c.name)).toEqual(
        witnesses!.split(", "),
      );
    }
  });

  test("every check runs at the bound of its invariant in the table", () => {
    const names = new RegExp(`^(${invariants.map((c) => c.id).join("|")})$`);
    const bounds = new Map(rowsOf("decisions.md", names).map(([id, steps]) => [id, Number(steps)]));
    expect([...bounds.keys()]).toEqual(invariants.map((check) => check.id));
    for (const check of checks) {
      expect([check.id, check.maxSteps]).toEqual([check.id, bounds.get(check.guards ?? check.id)!]);
    }
  });

  test("guided is used in its three forms only", () => {
    for (const file of ["model.qnt", "controls.qnt"]) {
      expect(guidedProblems(file, read(file))).toEqual([]);
    }
    const narrowed = read("model.qnt").replace(
      "nondet e = EVENTS.filter(c => not(guided) or c == SCHEDULE[idx].event).oneOf()",
      "nondet e = EVENTS.filter(c => not(guided) or c == RESUME).oneOf()",
    );
    expect(guidedProblems("model.qnt", narrowed)).toHaveLength(1);
  });

  test("decisions.md names every trace that refuted a rule, and kept traces only", () => {
    const names = SCHEDULES.map((schedule) => schedule.name);
    for (const name of Object.keys(REFUTED)) {
      expect(names).toContain(name);
      expect(read("decisions.md")).toContain(`\`${name}\``);
    }
    // The rows of the fault patches name what a property reports, not a trace.
    const text = read("decisions.md").replace(/^.*\.patch`.*$/gm, "");
    const quoted = [...text.matchAll(/`([a-z]+(?:-[a-z]+)+)`/g)].map(([, name]) => name!);
    const traces = quoted.filter((name) => name !== "capture-own-words");
    expect(traces.length).toBeGreaterThan(0);
    expect(traces.filter((name) => !names.includes(name))).toEqual([]);
  });
});
