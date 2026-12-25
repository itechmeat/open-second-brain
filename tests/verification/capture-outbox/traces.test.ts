/**
 * The kept traces of the capture outbox are the ones the current model
 * derives. The traces that reach the initial states end in them, and each
 * run that refuted a rule of the design breaks its invariant under that rule
 * and not under the repaired one.
 */
import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readTraces, type Json, type Trace } from "../rule-lifecycle/trace-tool.ts";
import { UNMAPPED } from "./replay.ts";
import { REACHES, REFUTED, SCHEDULES, type Schedule } from "./schedules.ts";
import { guidedModule, KEPT_DIR, PROTOCOL_DIR, runTraces } from "./traces.ts";

const QUINT = join(
  PROTOCOL_DIR,
  "..",
  "..",
  "node_modules",
  "@informalsystems",
  "quint",
  "dist",
  "src",
  "cli.js",
);
const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;
const kept = readTraces(KEPT_DIR);

async function inScratch<T>(use: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "o2b-capture-outbox-traces-"));
  try {
    return await use(dir);
  } finally {
    rmSync(dir, REMOVE_TREE);
  }
}

/** Run one schedule under `rule` and say whether `invariant` broke on it, and after how many steps. */
function brokenAt(dir: string, schedule: Schedule, rule: string, invariant: string): number | null {
  cpSync(join(PROTOCOL_DIR, "model.qnt"), join(dir, "model.qnt"));
  writeFileSync(join(dir, "guided.qnt"), guidedModule(schedule, rule));
  const out = join(dir, `${rule}.itf.json`);
  const ran = Bun.spawnSync(
    [
      process.execPath,
      QUINT,
      "run",
      "--backend=typescript",
      "--max-samples=1",
      `--max-steps=${schedule.steps.length}`,
      "--main=guided",
      `--invariant=${invariant}`,
      `--out-itf=${out}`,
      join(dir, "guided.qnt"),
    ],
    { cwd: dir },
  );
  const text = `${ran.stdout.toString()}${ran.stderr.toString()}`;
  if (text.includes("[ok] No violation found") && ran.exitCode === 0) return null;
  if (!text.includes("[violation]") || !existsSync(out)) throw new Error(text);
  return (JSON.parse(readFileSync(out, "utf8")) as { states: unknown[] }).states.length - 1;
}

const stateOf = (trace: Trace, index: number): Record<string, Json> =>
  trace.states.at(index)!.vars as Record<string, Json>;

describe("the kept capture outbox traces", () => {
  test("are what the current model derives", async () => {
    const { code, lines } = await runTraces(["--check"]);
    expect([code, lines]).toEqual([0, [expect.stringContaining("traces agree")]]);
    expect([...kept.keys()].toSorted()).toEqual(SCHEDULES.map((s) => s.name).toSorted());
  }, 300_000);

  test("lead from fresh to every other initial state", () => {
    const model = readFileSync(join(PROTOCOL_DIR, "model.qnt"), "utf8");
    const states = /INITIAL_STATES = Set\(([^)]*)\)/.exec(model)![1]!;
    expect([...states.matchAll(/"(\w+)"/g)].map(([, name]) => name)).toEqual([
      "fresh",
      ...Object.keys(REACHES),
    ]);
    for (const [initial, name] of Object.entries(REACHES)) {
      const reaching = kept.get(name)!;
      expect(reaching.initial).toBe("fresh");
      const starting = [...kept.values()].find((trace) => trace.initial === initial)!;
      const [reached, start] = [stateOf(reaching, -1), stateOf(starting, 0)];
      for (const key of Object.keys(start)) {
        const own = key.startsWith("#") || key === "idx" || key === "act";
        if (!own) expect([initial, key, reached[key]]).toEqual([initial, key, start[key]!]);
      }
    }
    expect([...UNMAPPED]).toContain("idx");
  });

  for (const [name, { rule, breaks, led }] of Object.entries(REFUTED)) {
    test(`${name} breaks ${breaks} under ${rule} alone`, async () => {
      const trace = SCHEDULES.find((s) => s.name === name)!;
      const schedule = led ?? trace;
      await inScratch((dir) => {
        expect(brokenAt(dir, schedule, rule, breaks)).toBeGreaterThan(0);
        expect(brokenAt(dir, schedule, "NO_RULE", breaks)).toBeNull();
      });
    }, 60_000);
  }
});
