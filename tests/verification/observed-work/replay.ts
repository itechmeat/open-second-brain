/**
 * Replay of the kept observed work traces against the real rule, the real
 * board and the real device record (`verification/observed-work/mapping.md`,
 * "Conformance"). After every step the variables the code shows are compared
 * with the state of the trace.
 */
import { firstDifference, type Json, type Trace } from "../rule-lifecycle/trace-tool.ts";
import { ConformanceSession, type Observed } from "./conformance.ts";
import { SCHEDULES } from "./schedules.ts";

/** The variables of the model a replay compares. */
export const MAPPED = ["cards", "piece"] as const;

/** What the adapter sets itself: the person, the session, git and the host. */
export const ENVIRONMENT = [
  "len",
  "turn",
  "startAt",
  "typed",
  "editAt",
  "workedAt",
  "mark",
  "dirty",
  "landed",
] as const;

/** The model's own: what one worker holds, and what the invariants, the witnesses and the export read. */
export const UNMAPPED = ["held", "misjudged", "close", "move", "heldBack", "idx"] as const;

interface ModelCard {
  readonly turn: number;
  readonly col: string;
  readonly last: string;
  readonly parked: number;
}

/** A state of the model in the form the adapter observes the code in. */
export function expectedOf(vars: Readonly<Record<string, Json>>, seen: Observed): Observed {
  const slots = Object.values(vars["cards"] as unknown as Record<string, ModelCard>);
  return {
    cards: slots
      .filter(({ turn }) => turn !== 0)
      .map(({ turn, col, last, parked }, index) => ({
        turn,
        col,
        last,
        // The device record keeps it for the piece of work it holds, and it says
        // nothing any more once another hand moved the card.
        parked:
          last === "hand" || seen.cards[index]?.parked === null
            ? (seen.cards[index]?.parked ?? null)
            : parked,
      })),
    piece: vars["piece"] as unknown as Observed["piece"],
  };
}

/** The value at a path `firstDifference` names, such as `.cards[0].col`. */
function at(value: unknown, path: string): string {
  const found = path
    .split(/[.[\]]/)
    .filter((key) => key !== "")
    .reduce<unknown>((inner, key) => (inner as Record<string, unknown> | null)?.[key], value);
  return JSON.stringify(found) ?? "absent";
}

/** The first difference between the trace and the code, naming its state; empty when they agree. */
export async function replayTrace(trace: Trace): Promise<string[]> {
  const schedule = SCHEDULES.find((s) => s.name === trace.schedule);
  if (schedule === undefined) return [`trace ${trace.schedule}: no schedule of that name`];
  if (trace.states.length !== schedule.steps.length + 1) {
    return [
      `trace ${trace.schedule}: ${trace.states.length} states for ${schedule.steps.length} steps`,
    ];
  }
  const session = new ConformanceSession();
  try {
    for (const [index, state] of trace.states.entries()) {
      const where = `trace ${trace.schedule}, state ${index} (${state.action})`;
      if (index > 0) {
        const step = schedule.steps[index - 1]!;
        if (state.action !== step.act) return [`${where}: scheduled ${step.act}`];
        try {
          // oxlint-disable-next-line no-await-in-loop -- one step after the other
          await session.step(step);
        } catch (error) {
          return [`${where}: ${error instanceof Error ? error.message : String(error)}`];
        }
      }
      const seen = session.observe();
      const expected = expectedOf(state.vars as Record<string, Json>, seen);
      const difference = firstDifference(expected as unknown as Json, seen as unknown as Json);
      if (difference !== null) {
        return [
          `${where}: ${difference} expected ${at(expected, difference)}, got ${at(seen, difference)}`,
        ];
      }
    }
    return [];
  } finally {
    await session.cleanup();
  }
}
