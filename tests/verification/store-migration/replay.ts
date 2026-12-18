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
  for (let i = 1; i < trace.states.length; i += 1) {
    const state = trace.states[i]!;
    scenario.step(state.action, state.choice);
    if (!check(i, { state: scenario.observe() as Record<string, Json> })) break;
  }
  return problems;
}
