/**
 * The kept traces of the secret custody model. Each named schedule runs
 * through the guided instance of the model on the TypeScript simulator,
 * which downloads nothing. A run must have exactly one state per step
 * plus the initial one and must follow the scheduled action and choices.
 */
import { cpSync } from "node:fs";
import { join } from "node:path";

import {
  MAX_STEPS,
  claimedAccessOf,
  rawKindOf,
  SCHEDULES,
  wantedAccessOf,
  type Schedule,
} from "./schedules.ts";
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

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
export const PROTOCOL_DIR = join(REPO_ROOT, "verification", "secret-custody");
export const KEPT_DIR = join(PROTOCOL_DIR, "traces");

const quoted = (value: string): string => JSON.stringify(value);

export function guidedModule(schedule: Schedule): string {
  const steps = schedule.steps
    .map(
      (s) =>
        `{ act: ${quoted(s.act)}, who: ${quoted(s.who)}, vault: ${quoted(s.vault)}, key: ${quoted(s.key)}, n: ${s.n} }`,
    )
    .join(", ");
  return [
    `module guided {`,
    `  import custody.* from "./model"`,
    `  import machine(rule = NO_RULE, guided = true, INITIAL = ${quoted(schedule.initial)}, SCHEDULE = [${steps}]).* from "./model"`,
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

function expectedPicks(step: Schedule["steps"][number]): Record<string, string | number> {
  const expected: Record<string, string | number> = {};
  if (step.who !== "-") expected["c"] = step.who;
  if (step.vault !== "-") expected["v"] = step.vault;
  if (step.act === "requestInvoke") {
    expected["a"] = step.key;
    expected["r"] = rawKindOf(step.n);
  }
  if (step.act === "limit") {
    expected["a"] = step.key;
    expected["e"] = step.n;
  }
  if (step.act === "requestAuth") {
    expected["k"] = step.key;
    expected["w"] = wantedAccessOf(step.n);
    expected["q"] = claimedAccessOf(step.n);
  }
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
            `${where(index)}: chose ${name} ${String(actual)}, scheduled ${wantedValue}`,
          );
        }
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
    maxSteps: MAX_STEPS,
    steps: schedule.steps.map((s) => s.act),
    states: out,
  };
}

const tool = makeTraceTool<Schedule>({
  protocolDir: PROTOCOL_DIR,
  keptDir: KEPT_DIR,
  workPrefix: "o2b-secret-custody-traces-",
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
