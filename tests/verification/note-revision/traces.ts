/**
 * The kept traces of the note revision model. Each named schedule runs through
 * the guided instance of the model on the TypeScript simulator, which
 * downloads nothing. A run must have exactly one state per step plus the
 * initial one and must follow the scheduled action and its choices.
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
import { MAX_STEPS, SCHEDULES, type Schedule, type Step } from "./schedules.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
export const PROTOCOL_DIR = join(REPO_ROOT, "verification", "note-revision");
export const KEPT_DIR = join(PROTOCOL_DIR, "traces");

/** The choices of a step, under the names the model gives them. */
function choicesOf(step: Step): Readonly<Record<string, Json>> {
  if (step.act === "save") return { text: step.text };
  if (step.act === "call") return { w: step.who, names: step.names };
  return { w: step.who };
}

/** One step as a record of the model; a field its action does not choose has a filler. */
function stepRecord(step: Step): string {
  const { w = 0, text = "none", names = false } = choicesOf(step);
  return `{ act: ${JSON.stringify(step.act)}, who: ${String(w)}, text: ${JSON.stringify(text)}, names: ${String(names)} }`;
}

export function guidedModule(schedule: Schedule): string {
  const steps = schedule.steps.map(stepRecord).join(", ");
  return [
    `module guided {`,
    `  import noteRevision.* from "./model"`,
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
    const step = index === 0 ? null : schedule.steps[index - 1]!;
    const action = step?.act ?? "init";
    const taken = state[ACTION_TAKEN];
    if (taken !== action) {
      throw new TraceError(`${where}: took ${String(taken)}, scheduled ${action}`);
    }
    const raw = (state[NONDET_PICKS] ?? {}) as Record<string, unknown>;
    const picks: Record<string, Json> = {};
    for (const [name, value] of Object.entries(step === null ? {} : choicesOf(step))) {
      const chosen = pick(raw, name);
      if (chosen !== value) {
        throw new TraceError(
          `${where}: chose ${name} ${String(chosen)}, scheduled ${String(value)}`,
        );
      }
      picks[name] = chosen;
    }
    return { action, picks, vars: stateVars(state) };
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
  workPrefix: "o2b-note-revision-traces-",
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
