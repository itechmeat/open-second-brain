/**
 * The kept traces of the capture outbox model. Each named schedule runs
 * through the guided instance of the model on the TypeScript simulator,
 * which downloads nothing. A run must have exactly one state per step plus
 * the initial one and must follow the scheduled action and choices.
 */
import { cpSync } from "node:fs";
import { join } from "node:path";

import {
  ACTION_TAKEN,
  NONDET_PICKS,
  TRACE_VERSION,
  TraceError,
  makeTraceTool,
  pick,
  runCli,
  stateVars,
  type Json,
  type Trace,
  type TraceState,
} from "../rule-lifecycle/trace-tool.ts";
import { MAX_TRACE_STEPS, NONE, SCHEDULES, type Schedule } from "./schedules.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
export const PROTOCOL_DIR = join(REPO_ROOT, "verification", "capture-outbox");
export const KEPT_DIR = join(PROTOCOL_DIR, "traces");
const MODEL_FILE = "model.qnt";

const quoted = (value: string): string => JSON.stringify(value);

/** The guided instance of the machine for one schedule, under `rule`. */
export function guidedModule(schedule: Schedule, rule = "NO_RULE"): string {
  const steps = schedule.steps
    .map((s) => `{ act: ${quoted(s.act)}, who: ${quoted(s.who)}, event: ${quoted(s.event)} }`)
    .join(", ");
  return [
    `module guided {`,
    `  import outbox.* from "./model"`,
    `  import machine(rule = ${rule}, STARTS = INITIAL_STATES, guided = true, INITIAL = ${quoted(schedule.initial)}, SCHEDULE = [${steps}]).* from "./model"`,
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
    if (s.steps.length > MAX_TRACE_STEPS)
      refusals.push(
        `the schedule ${s.name} has ${s.steps.length} steps, beyond the limit ${MAX_TRACE_STEPS}`,
      );
  }
  return refusals;
}

function expectedPicks(step: Schedule["steps"][number]): Record<string, string> {
  const expected: Record<string, string> = {};
  if (step.who !== NONE) expected["h"] = step.who;
  if (step.event !== NONE) expected["e"] = step.event;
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
    if (taken !== action) {
      throw new TraceError(`${where(index)}: took ${String(taken)}, scheduled ${action}`);
    }
    const expected = step === null ? { picked: schedule.initial } : expectedPicks(step);
    for (const [name, value] of Object.entries(expected)) {
      const actual = pick(picks, name);
      if (actual !== value) {
        throw new TraceError(
          `${where(index)}: chose ${name} ${String(actual)}, scheduled ${value}`,
        );
      }
    }
    const decodedPicks: Record<string, Json> = {};
    for (const key of Object.keys(picks).toSorted()) decodedPicks[key] = pick(picks, key);
    return { action, picks: decodedPicks, vars: stateVars(state) };
  });
  return {
    version: TRACE_VERSION,
    schedule: schedule.name,
    initial: schedule.initial,
    maxSteps: MAX_TRACE_STEPS,
    steps: schedule.steps.map((s) => s.act),
    states: out,
  };
}

const tool = makeTraceTool<Schedule>({
  protocolDir: PROTOCOL_DIR,
  keptDir: KEPT_DIR,
  workPrefix: "o2b-capture-outbox-traces-",
  schedules: SCHEDULES,
  guidedModule: (schedule) => guidedModule(schedule),
  inventoryRefusals,
  traceOfRun,
  copyModel: (modelDir, cwd) => {
    cpSync(join(modelDir, MODEL_FILE), join(cwd, MODEL_FILE));
  },
});

export const exportSchedule = tool.exportSchedule;
export const exportTraces = tool.exportTraces;
export const runTraces = tool.runTraces;

// The script accepts "--check" beside --out <dir> through the shared tool.
if (import.meta.main) await runCli(tool);
