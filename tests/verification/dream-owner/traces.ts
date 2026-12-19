/**
 * The kept traces of the dream owner rows. Each named schedule runs
 * through the guided instance of its row machine on the TypeScript
 * simulator, which downloads nothing.
 */
import { cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { SCHEDULES, type Schedule } from "./schedules.ts";
import {
  ACTION_TAKEN,
  NONDET_PICKS,
  TraceError,
  makeTraceTool,
  pick,
  stateVars,
  type Json,
  type Trace,
  type TraceState,
} from "../rule-lifecycle/trace-tool.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
export const PROTOCOL_DIR = join(REPO_ROOT, "verification", "dream-owner");
export const KEPT_DIR = join(PROTOCOL_DIR, "traces");

const quoted = (value: string): string => JSON.stringify(value);

export function guidedModule(schedule: Schedule): string {
  const steps = schedule.steps
    .map((s) => `{ act: ${quoted(s.act)}, who: ${s.who}, a: ${s.a}, b: ${s.b}, c: ${s.c} }`)
    .join(", ");
  return [
    `module guided {`,
    `  import dream_records.* from "./records"`,
    `  import ${schedule.row}Machine(rule = NO_RULE, guided = true, INITIAL = ${quoted(schedule.initial)}, SCHEDULE = [${steps}]).* from "./rows/${schedule.row}"`,
    "}",
    "",
  ].join("\n");
}

export function inventoryRefusals(schedules: ReadonlyArray<Schedule>): string[] {
  const refusals: string[] = [];
  const seen = new Set<string>();
  for (const s of schedules) {
    if (seen.has(s.name)) refusals.push(`the schedule ${s.name} is listed twice`);
    seen.add(s.name);
    if (s.steps.length === 0) refusals.push(`the schedule ${s.name} has no step`);
    if (s.steps.length > s.maxSteps)
      refusals.push(
        `the schedule ${s.name} has ${s.steps.length} steps, beyond the bound ${s.maxSteps}`,
      );
  }
  return refusals;
}

function expectedPicks(step: Schedule["steps"][number]): Record<string, Json> {
  const expected: Record<string, Json> = {};
  const withA =
    step.act === "write" ||
    step.act === "release" ||
    step.act === "setUnreadable" ||
    step.act === "deliverReplay" ||
    step.act === "deliverShard" ||
    step.act === "runWindow" ||
    step.act === "setLock" ||
    step.act === "deliver";
  if (step.act !== "init") expected["who"] = step.who;
  if (withA) expected["a"] = step.a;
  if (step.act === "deliver") expected["b"] = step.b;
  return expected;
}

export function traceOfRun(schedule: Schedule, itfText: string): Trace {
  const where = (index: number) => `trace ${schedule.name}, state ${index}`;
  const itf = JSON.parse(itfText) as { states?: Array<Record<string, unknown>> };
  const states = itf.states ?? [];
  const wanted = schedule.steps.length + 1;
  if (states.length !== wanted) {
    throw new TraceError(
      `trace ${schedule.name}: the guided run has ${states.length} states, expected ${wanted}`,
    );
  }
  const out: TraceState[] = states.map((state, index) => {
    const picks = (state[NONDET_PICKS] ?? {}) as Record<string, unknown>;
    const taken = state[ACTION_TAKEN];
    const step = index === 0 ? null : schedule.steps[index - 1]!;
    const action = step === null ? "init" : step.act;
    if (taken !== action)
      throw new TraceError(`${where(index)}: took ${String(taken)}, scheduled ${action}`);
    if (step === null) {
      if (pick(picks, "picked") !== schedule.initial) {
        throw new TraceError(
          `${where(index)}: started with another variant than ${schedule.initial}`,
        );
      }
    } else {
      for (const [name, wantedValue] of Object.entries(expectedPicks(step))) {
        const actual = pick(picks, name);
        if (actual !== wantedValue) {
          throw new TraceError(
            `${where(index)}: chose ${name} ${String(actual)}, scheduled ${String(wantedValue)}`,
          );
        }
      }
    }
    const decodedPicks: Record<string, Json> = {};
    for (const key of Object.keys(picks).toSorted()) decodedPicks[key] = pick(picks, key);
    return { action, picks: decodedPicks, vars: stateVars(state) };
  });
  return {
    version: 1,
    schedule: schedule.name,
    row: schedule.row,
    initial: schedule.initial,
    maxSteps: schedule.maxSteps,
    steps: schedule.steps.map((s) => s.act),
    states: out,
  };
}

const tool = makeTraceTool<Schedule>({
  protocolDir: PROTOCOL_DIR,
  keptDir: KEPT_DIR,
  workPrefix: "o2b-dream-owner-traces-",
  schedules: SCHEDULES,
  guidedModule,
  inventoryRefusals,
  traceOfRun,
  copyModel: (modelDir, cwd, schedule) => {
    cpSync(join(modelDir, "records.qnt"), join(cwd, "records.qnt"));
    mkdirSync(join(cwd, "rows"), { recursive: true });
    cpSync(join(modelDir, "rows", `${schedule.row}.qnt`), join(cwd, "rows", `${schedule.row}.qnt`));
  },
});

export const exportSchedule = tool.exportSchedule;
export const exportTraces = tool.exportTraces;
export const runTraces = tool.runTraces;

// The script accepts "--check" beside --out <dir> through the shared tool.
if (import.meta.main) {
  const { code, lines } = await tool.runTraces(process.argv.slice(2));
  for (const line of lines) (code === 0 ? console.log : console.error)(line);
  process.exit(code);
}
