/**
 * The kept traces of the folder forget model. Each named schedule runs through
 * the guided instance of the model on the TypeScript simulator, which
 * downloads nothing. A run must have exactly one state per step plus the
 * initial one and must follow the scheduled action.
 */
import { cpSync } from "node:fs";
import { join } from "node:path";

import { MAX_STEPS, SCHEDULES, type Schedule } from "./schedules.ts";
import {
  ACTION_TAKEN,
  NONDET_PICKS,
  TRACE_VERSION,
  TraceError,
  makeTraceTool,
  runCli,
  stateVars,
  type Trace,
  type TraceState,
} from "../rule-lifecycle/trace-tool.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
export const PROTOCOL_DIR = join(REPO_ROOT, "verification", "source-purge");
export const KEPT_DIR = join(PROTOCOL_DIR, "traces");

export function guidedModule(schedule: Schedule): string {
  const steps = schedule.steps.map((s) => `{ act: ${JSON.stringify(s.act)} }`).join(", ");
  return [
    `module guided {`,
    `  import folderPurge.* from "./model"`,
    `  import machine(rule = NO_RULE, guided = true, SCHEDULE = [${steps}]).* from "./model"`,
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
    if (s.steps.length > MAX_STEPS)
      refusals.push(
        `the schedule ${s.name} has ${s.steps.length} steps, beyond the bound ${MAX_STEPS}`,
      );
  }
  return refusals;
}

export function traceOfRun(schedule: Schedule, itfText: string): Trace {
  const itf = JSON.parse(itfText) as { states?: Array<Record<string, unknown>> };
  const states = itf.states ?? [];
  const wanted = schedule.steps.length + 1;
  if (states.length !== wanted) {
    throw new TraceError(
      `trace ${schedule.name}: the guided run has ${states.length} states, expected ${wanted}`,
    );
  }
  const out: TraceState[] = states.map((state, index) => {
    const where = `trace ${schedule.name}, state ${index}`;
    const action = index === 0 ? "init" : schedule.steps[index - 1]!.act;
    const taken = state[ACTION_TAKEN];
    if (taken !== action) {
      throw new TraceError(`${where}: took ${String(taken)}, scheduled ${action}`);
    }
    const picks = Object.keys((state[NONDET_PICKS] ?? {}) as Record<string, unknown>);
    if (picks.length > 0) throw new TraceError(`${where}: the model made a choice: ${picks}`);
    return { action, picks: {}, vars: stateVars(state) };
  });
  return {
    version: TRACE_VERSION,
    schedule: schedule.name,
    initial: schedule.initial,
    maxSteps: MAX_STEPS,
    steps: schedule.steps.map((s) => s.act),
    states: out,
  };
}

const tool = makeTraceTool<Schedule>({
  protocolDir: PROTOCOL_DIR,
  keptDir: KEPT_DIR,
  workPrefix: "o2b-source-purge-traces-",
  schedules: SCHEDULES,
  guidedModule,
  inventoryRefusals,
  traceOfRun,
  copyModel: (modelDir, cwd) => {
    cpSync(join(modelDir, "model.qnt"), join(cwd, "model.qnt"));
  },
});

export const exportSchedule = tool.exportSchedule;
export const exportTraces = tool.exportTraces;
export const runTraces = tool.runTraces;

// The script accepts "--check" beside --out <dir> through the shared tool.
if (import.meta.main) await runCli(tool);
