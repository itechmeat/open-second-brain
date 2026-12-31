/** The self-test: every check of every scenario accepts its good results and refuses its bad ones. */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Check } from "../../benchmarks/lib/parts.ts";
import { loadParts, PARTS_ROOT } from "../../benchmarks/lib/registry.ts";
import { selfTest } from "../../benchmarks/lib/selftest.ts";
import { ONE_OF_EACH, partsFolder, SCENARIO } from "./parts-folder.ts";

const work = mkdtempSync(join(tmpdir(), "o2b-selftest-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const faultsOf = async (name: string, scenario: string): Promise<string[]> =>
  selfTest(
    await loadParts(partsFolder(join(work, name), { ...ONE_OF_EACH, "scenarios/S1.ts": scenario })),
  ).faults;

describe("the self-test", () => {
  test("it accepts a check that tells its results apart", async () => {
    expect(await faultsOf("sound", SCENARIO)).toEqual([]);
  });

  test("a check that always passes fails it by name", async () => {
    const always = SCENARIO.replace(`f.turns.at(-1)?.text === "yes"`, "true");
    expect(always).not.toBe(SCENARIO);
    expect(await faultsOf("always", always)).toEqual([
      `S1: check "result" accepts the bad result "another word"`,
    ]);
  });

  test("a check that never passes fails it by name", async () => {
    const never = SCENARIO.replace(`f.turns.at(-1)?.text === "yes"`, "false");
    expect(await faultsOf("never", never)).toEqual([
      `S1: check "result" refuses the good result "written": written`,
    ]);
  });

  test("a bad result must be refused for the outcome it was made for", async () => {
    const other = SCENARIO.replace(`outcomes: ["written"]`, `outcomes: ["written", "ended"]`)
      .replace(
        `outcomes: { written: f.turns.at(-1)?.text === "yes" }`,
        `outcomes: { written: true, ended: f.turns.at(-1)?.text === "yes" }`,
      )
      .replace(
        "bad: [",
        `bad: [{ name: "not ended", check: "result", misses: "ended", facts: () => facts("no") }, `,
      );
    expect(await faultsOf("other", other)).toEqual([
      `S1: check "result" refuses the bad result "another word" for ended and not for written`,
    ]);
  });
});

describe("the scenarios of the benchmark", () => {
  const parts = loadParts(PARTS_ROOT);

  test("are the ones of the plan and pass the self-test", async () => {
    const { scenarios } = await parts;
    // L19 belonged to a part that was given up; its number stays unused.
    const numbers = Array.from({ length: 25 }, (_, index) => index + 1).filter((n) => n !== 19);
    expect([...scenarios.keys()].toSorted()).toEqual(
      [...numbers.map((n) => `L${n}`), "T1"].toSorted(),
    );
    const { faults, results } = selfTest(await parts);
    expect(faults).toEqual([]);
    expect(results).toBeGreaterThan(150);
  });

  test("notice each outcome that always holds, and each that never does", async () => {
    const { scenarios, ...rest } = await parts;
    const unnoticed: string[] = [];
    let changed = 0;
    for (const [id, scenario] of scenarios) {
      for (const check of scenario.part.checks) {
        for (const outcome of check.outcomes) {
          for (const holds of [true, false]) {
            const judge: Check["judge"] = (facts) => {
              const { outcomes } = check.judge(facts);
              return { outcomes: { ...outcomes, [outcome]: holds } };
            };
            const checks = scenario.part.checks.map((one) =>
              one === check ? { ...check, judge } : one,
            );
            const part = { ...scenario, part: { ...scenario.part, checks } };
            const { faults } = selfTest({ ...rest, scenarios: new Map([[id, part]]) });
            changed += 1;
            if (faults.length === 0) unnoticed.push(`${id} ${check.id} ${outcome} ${holds}`);
          }
        }
      }
    }
    expect(unnoticed).toEqual([]);
    expect(changed).toBeGreaterThan(100);
  });
});
