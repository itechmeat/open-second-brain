/**
 * The files of the observed work model agree with each other: every control is
 * the one machine with the rule `invariants.md` names, `guided` is used in
 * its three forms only, the bounds of `decisions.md` are those of
 * `checks.json`, and every trace and patch the documents name exists.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { guidedProblems } from "./guided.ts";
import { inventoryRefusals, PROTOCOL_DIR } from "./traces.ts";
import { INVARIANTS, WRONG_RESULTS } from "./properties.ts";
import { SCHEDULES } from "./schedules.ts";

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

describe("the observed work model", () => {
  test("every control is the machine with the one rule its row names", () => {
    const rows = rowsOf("invariants.md", /Control$/);
    const controls = checks.filter((check) => check.kind === "control");
    expect(controls.map(({ main, guards }) => [main, guards]).toSorted()).toEqual(
      rows.map(([main, , breaks]) => [main, breaks]).toSorted(),
    );
    const modules = rows.map(([main, rule]) =>
      [
        `module ${main} {`,
        '  import observed.* from "./model"',
        `  import machine(rule = ${rule}, guided = false, SCHEDULE = [], MISJUDGED = 1).*`,
        "}",
      ].join("\n"),
    );
    const written = read("controls.qnt").replaceAll(/^\/\/.*\n/gm, "");
    expect(written.trim().split(/\n\n+/).toSorted()).toEqual(modules.toSorted());
    expect(read("model.qnt")).toContain(
      "import machine(rule = NO_RULE, guided = false, SCHEDULE = [], MISJUDGED = 1).*",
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
      "nondet at = SLOTS.filter(c => not(guided) or c == SCHEDULE[idx].a).oneOf()",
      "nondet at = SLOTS.filter(c => not(guided) or c == 1).oneOf()",
    );
    expect(guidedProblems("model.qnt", narrowed)).toHaveLength(1);
  });

  test("the documents name kept traces only, and the schedules can be exported", () => {
    const names = new Set(SCHEDULES.map((schedule) => schedule.name));
    const controls = new Set(checks.map((check) => check.main));
    const quoted = [
      ...read("decisions.md").matchAll(/`([a-z]+(?:-[a-z]+)+|[a-z][A-Za-z]*Control)`/g),
    ]
      .map(([, name]) => name!)
      .filter((name) => name !== "board-observed-work");
    expect(quoted.length).toBeGreaterThan(5);
    for (const name of quoted)
      expect([name, names.has(name) || controls.has(name)]).toEqual([name, true]);
    expect(inventoryRefusals(SCHEDULES)).toEqual([]);
  });

  test("the table of faults names every patch and its wrong result", () => {
    const rows = rowsOf("mapping.md", /\.patch$/).map(([patch, , wrong]) => [patch, wrong]);
    expect(rows).toEqual(
      INVARIANTS.map((invariant) => [`${invariant}.patch`, WRONG_RESULTS[invariant]]),
    );
  });
});
