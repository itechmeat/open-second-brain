/**
 * Replay of the kept folder forget traces against the preview and the
 * confirmation (`verification/source-purge/mapping.md`). After every action the
 * mapped variables are read from the device and compared with the state of the
 * trace.
 */
import { firstDifference, type Json, type Trace } from "../rule-lifecycle/trace-tool.ts";
import { drive, type Observation } from "./driver.ts";
import { SCHEDULES } from "./schedules.ts";

/** The variables a replay compares. */
export const MAPPED = [
  "entries",
  "arrived",
  "others",
  "removed",
  "shown",
  "confirmed",
  "wiped",
  "phase",
  "up",
] as const satisfies ReadonlyArray<keyof Observation>;

/** What the device does not tell, the model's own history and the index of the guided export. */
export const UNMAPPED = ["plan", "stopped", "idx", "act"] as const;

const mapped = (vars: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(MAPPED.map((name) => [name, vars[name] ?? null]));

/** The differences between the trace and the device, naming the state; empty when they agree. */
export async function replayTrace(trace: Trace): Promise<string[]> {
  const schedule = SCHEDULES.find((s) => s.name === trace.schedule);
  if (schedule === undefined) return [`trace ${trace.schedule}: no schedule of that name`];
  if (trace.states.length !== schedule.steps.length + 1) {
    return [`trace ${trace.schedule}: ${trace.states.length} states, not one for each step`];
  }
  const problems: string[] = [];
  let index = 0;
  const compare = (action: string, seen: Observation): void => {
    const state = trace.states[index]!;
    const where = `trace ${trace.schedule}, state ${index} (${state.action})`;
    index += 1;
    if (state.action !== action) {
      problems.push(`${where}: the device did ${action}`);
      return;
    }
    const expected = mapped(state.vars as Record<string, Json>);
    const actual = mapped({ ...seen });
    const diff = firstDifference(expected, actual);
    if (diff === null) return;
    const name = diff.replace(/^\./, "").split(".")[0]!;
    problems.push(
      `${where}: ${name} expected ${JSON.stringify(expected[name])}, got ${JSON.stringify(actual[name])}`,
    );
  };
  try {
    await drive(schedule.steps, {
      onStart: (seen) => compare("init", seen),
      onStep: (step, seen) => compare(step.act, seen),
    });
  } catch (error) {
    // The differences found so far name the state the device left the trace at.
    if (problems.length === 0) throw error;
    problems.push(`trace ${trace.schedule}: then the device stopped: ${(error as Error).message}`);
  }
  if (problems.length === 0 && index !== trace.states.length) {
    problems.push(`trace ${trace.schedule}: the device stopped after ${index} states`);
  }
  return problems;
}
