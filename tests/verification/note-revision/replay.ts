/**
 * Replay of the kept note revision traces with two writer processes
 * (`verification/note-revision/mapping.md`). After every action the mapped
 * variables are read from the note, the lock folder and the writers and
 * compared with the state of the trace.
 */
import { firstDifference, type Json, type Trace } from "../rule-lifecycle/trace-tool.ts";
import { drive, type Machine, type Observation, type WriterSeen } from "./driver.ts";
import { SCHEDULES, WRITERS } from "./schedules.ts";

/** The variables a replay compares; of `writers` the fields below. */
export const MAPPED = ["page", "holder", "writers"] as const;
/** The bookkeeping of the guided export and the record of the last action. */
export const UNMAPPED = ["idx", "last"] as const;

export const MAPPED_FIELDS = [
  "phase",
  "known",
  "names",
  "result",
  "wrote",
  "atKnown",
  "afterOther",
  "saved",
  "lost",
] as const;
/** The text a write expects at its last comparison stays inside the call. */
export const UNMAPPED_FIELDS = ["before"] as const;

/** The refusals of a write whose page is not as it has to be. */
const REFUSALS: ReadonlySet<string> = new Set(["checksum_mismatch", "target_changed"]);

type Fields = Readonly<Record<string, unknown>>;

/**
 * The model knows the result when the page is compared or replaced, a caller
 * when the write answers. Before that it is left out on both sides, and
 * `wrote` tells what the write did to the page.
 */
function expectedFields(writer: Fields): Fields {
  const fields = Object.fromEntries(MAPPED_FIELDS.map((name) => [name, writer[name] ?? null]));
  return writer["phase"] === "done" ? fields : { ...fields, result: null };
}

function seenFields(seen: WriterSeen): Fields {
  const { phase, known, names, wrote, afterOther, saved, lost, answer, atLast } = seen;
  const result = answer !== null && REFUSALS.has(answer) ? "refused" : answer;
  const atKnown = atLast !== null && atLast === known;
  return { phase, known, names, result, wrote, atKnown, afterOther, saved, lost };
}

function expectedState(vars: Readonly<Record<string, Json>>): Fields {
  const writers = vars["writers"] as Readonly<Record<string, Fields>>;
  return {
    page: vars["page"],
    holder: vars["holder"],
    writers: Object.fromEntries(WRITERS.map((who) => [who, expectedFields(writers[who]!)])),
  };
}

const seenState = (seen: Observation): Fields => ({
  page: seen.page,
  holder: seen.holder,
  writers: Object.fromEntries(WRITERS.map((who) => [who, seenFields(seen.writers[who])])),
});

/** The value at the dotted `path` of a state, as text. */
function valueAt(state: Fields, path: string): string {
  let value: unknown = state;
  for (const key of path.split(".")) value = (value as Fields | null)?.[key];
  return JSON.stringify(value);
}

/** The differences between the trace and the writers, naming the state; empty when they agree. */
export async function replayTrace(machine: Machine, trace: Trace): Promise<string[]> {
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
      problems.push(`${where}: the writers did ${action}`);
      return;
    }
    const expected = expectedState(state.vars as Record<string, Json>);
    const actual = seenState(seen);
    const path = firstDifference(expected, actual)?.replace(/^\./, "");
    if (path === undefined) return;
    problems.push(
      `${where}: ${path} expected ${valueAt(expected, path)}, got ${valueAt(actual, path)}`,
    );
  };
  try {
    await drive(machine, schedule.steps, {
      onStart: (seen) => compare("init", seen),
      onStep: (step, seen) => compare(step.act, seen),
    });
  } catch (error) {
    // The differences found so far name the state the writers left the trace at.
    if (problems.length === 0) throw error;
    problems.push(`trace ${trace.schedule}: then the run stopped: ${(error as Error).message}`);
  }
  return problems;
}
