/**
 * Replay of kept store migration traces against the real code. Every action
 * of a trace drives the adapter with its recorded choice, and the observation
 * after every step is compared with the trace state. `action` and `choice`
 * are the step's recording; every compared variable is the adapter's
 * observation of the temporary machine.
 */
import { firstDifference, type Json, type Trace } from "./trace-files.ts";
import type { TraceScenario } from "./adapter.ts";

export function valueAt(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const part of path.match(/\.[^.[]+|\[\d+\]/g) ?? []) {
    if (current === null || typeof current !== "object") return undefined;
    const key = part.startsWith(".") ? part.slice(1) : Number(part.slice(1, -1));
    current = (current as Record<string | number, unknown>)[key];
  }
  return current;
}

const INIT_ACTION = "init";

const shown = (value: unknown): string => (value === undefined ? "absent" : JSON.stringify(value));

function expectedOf(trace: Trace, index: number): Record<string, Json> {
  const state = trace.states[index]!;
  const expected: Record<string, Json> = {};
  for (const name of Object.keys(state.vars)) expected[name] = state.vars[name]!;
  return expected;
}

/** Every difference between the trace and the observed code, naming the first differing state. */
export function replayTrace(trace: Trace, scenario: TraceScenario): string[] {
  const problems: string[] = [];
  const expectedStates = trace.steps.length + 1;
  if (trace.states.length !== expectedStates) {
    return [
      `trace ${trace.schedule}: has ${trace.states.length} states, expected ${expectedStates} (one initial state and one state per step)`,
    ];
  }
  const initial = trace.states[0]!;
  if (initial.action !== INIT_ACTION || initial.choice !== trace.initial) {
    return [
      `trace ${trace.schedule}, state 0: recorded ${initial.action} ${initial.choice}, but the trace starts at ${INIT_ACTION} ${trace.initial}`,
    ];
  }
  for (let i = 0; i < trace.steps.length; i += 1) {
    const step = trace.steps[i]!;
    const state = trace.states[i + 1]!;
    if (state.action !== step.act || state.choice !== step.choice) {
      return [
        `trace ${trace.schedule}, state ${i + 1}: recorded ${state.action} ${state.choice}, but step ${i} is ${step.act} ${step.choice}`,
      ];
    }
  }
  const check = (index: number, actual: Readonly<Record<string, Json>>): boolean => {
    const expected = expectedOf(trace, index);
    const diff = firstDifference(expected, actual);
    if (diff === null) return true;
    const state = trace.states[index]!;
    problems.push(
      `trace ${trace.schedule}, state ${index} (${state.action} ${state.choice}): ${diff} expected ${shown(valueAt(expected, diff))}, got ${shown(valueAt(actual, diff))}`,
    );
    return false;
  };
  if (!check(0, { state: scenario.initial as Record<string, Json> })) return problems;
  for (let i = 0; i < trace.steps.length; i += 1) {
    const step = trace.steps[i]!;
    scenario.step(step.act, step.choice);
    if (!check(i + 1, { state: scenario.observe() as Record<string, Json> })) break;
  }
  return problems;
}
