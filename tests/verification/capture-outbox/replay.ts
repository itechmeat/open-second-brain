/**
 * Replay of the kept capture outbox traces against the real outbox and the real
 * look into the lifecycle log (`verification/capture-outbox/mapping.md`,
 * "Conformance"). After every step the variables the code shows are compared
 * with the state of the trace.
 */
import { firstDifference, type Json, type Trace } from "../rule-lifecycle/trace-tool.ts";
import { ConformanceSession, type Observed, type SessionOptions } from "./conformance.ts";
import { EVENTS, HANDS, SCHEDULES } from "./schedules.ts";

/** The variables of the model a replay compares. */
export const MAPPED = [
  "place",
  "attempts",
  "open",
  "facts",
  "lines",
  "pulseEnded",
  "gapsPromoted",
  "worker",
  "child",
] as const;

/** The model's own: what the invariants and the witnesses read, and the trace export. */
export const UNMAPPED = [
  "crashes",
  "refusals",
  "found",
  "seconds",
  "omitted",
  "endedRunning",
  "idx",
  "act",
] as const;

type Vars = Readonly<Record<string, Json>>;

/** A state of the model in the form the adapter observes the code in. */
export function expectedOf(vars: Vars, seen: Observed): Observed {
  const at = <T>(name: string, event: string): T =>
    (vars[name] as Record<string, unknown>)[event] as T;
  const hand = (name: string) =>
    vars[name] as unknown as Observed["hands"]["worker"] & { readonly locks: boolean };
  const perEvent = <T>(read: (event: string) => T) =>
    Object.fromEntries(EVENTS.map((event) => [event, read(event)])) as Record<
      (typeof EVENTS)[number],
      T
    >;
  const placed = (place: string) => EVENTS.filter((event) => at<string>("place", event) === place);
  const waiting = placed("waiting");
  const started = [...waiting, ...placed("parked")].includes("resume");
  return {
    entries: perEvent((event) => {
      const place = at<string>("place", event);
      return {
        place,
        attempts: place === "left" || place === "parked" ? null : at<number>("attempts", event),
        lines: at<number>("lines", event),
        pulse: at<boolean>("pulseEnded", event),
        gaps: at<boolean>("gapsPromoted", event),
      };
    }),
    facts: perEvent((event) => at<boolean>("facts", event)),
    open: vars["open"] as boolean,
    hands: Object.fromEntries(
      HANDS.map((name) => {
        const { pc, event, refused, second } = hand(name);
        return [name, { pc, event, refused, second }];
      }),
    ) as Observed["hands"],
    listing: {
      waiting: waiting.length,
      parked: placed("parked").length,
      // A start that waits or was set aside is later than every end but that of its own run.
      ends: waiting.filter((event) => event === "end2" || (event !== "resume" && !started)),
    },
    // The lock changes hands between a worker and its child in no step of the model.
    holder: seen.holder === null ? null : (HANDS.find((name) => hand(name).locks) ?? "none"),
  };
}

/** The value at a path `firstDifference` names, such as `.entries.end.lines` or `.listing.ends[0]`. */
function at(value: unknown, path: string): string {
  const keys = path.match(/[^.[\]]+/g) ?? [];
  const found = keys.reduce<unknown>(
    (inner, key) => (inner as Record<string, unknown> | null)?.[key],
    value,
  );
  return JSON.stringify(found) ?? "absent";
}

/** The first difference between the trace and the code, naming its state; empty when they agree. */
export async function replayTrace(trace: Trace, options: SessionOptions = {}): Promise<string[]> {
  const schedule = SCHEDULES.find((s) => s.name === trace.schedule);
  if (schedule === undefined) return [`trace ${trace.schedule}: no schedule of that name`];
  if (trace.states.length !== schedule.steps.length + 1) {
    return [
      `trace ${trace.schedule}: ${trace.states.length} states for ${schedule.steps.length} steps`,
    ];
  }
  const session = await ConformanceSession.create(trace.initial, options);
  try {
    for (const [index, state] of trace.states.entries()) {
      const where = `trace ${trace.schedule}, state ${index} (${state.action})`;
      if (index > 0) {
        const step = schedule.steps[index - 1]!;
        if (state.action !== step.act) return [`${where}: scheduled ${step.act}`];
        try {
          // oxlint-disable-next-line no-await-in-loop -- one step after the other
          const other = await session.step(step);
          if (other !== null) return [`${where}: ${other}`];
        } catch (error) {
          return [`${where}: ${error instanceof Error ? error.message : String(error)}`];
        }
      }
      const seen = session.observe();
      const expected = expectedOf(state.vars as Vars, seen);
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
