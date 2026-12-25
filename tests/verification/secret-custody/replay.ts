/**
 * Replay of the kept secret custody traces against the real module at its
 * door (`verification/secret-custody/mapping.md`, "Conformance"). Every step
 * of a trace drives the conformance adapter with its scheduled action and
 * choices, and after every step the mapped variables the code shows are
 * compared with the trace state. A field is left out of one comparison only
 * where the model holds a state the code has no counterpart for, as the
 * mapping lists: the token fields of a vault whose rotation is half written,
 * and the stored vector of a vault whose stored name is absent.
 */
import type { Json, Trace } from "../rule-lifecycle/trace-tool.ts";
import { firstDifference } from "../rule-lifecycle/trace-tool.ts";
import { ConformanceSession, type SessionOptions } from "./conformance.ts";
import { SCHEDULES } from "./schedules.ts";

/** The variables a replay compares; the rest are the model's own bookkeeping. */
export const MAPPED = [
  "clock",
  "keyForm",
  "entries",
  "allowArgv",
  "held",
  "tokenStatus",
  "tokenCurrent",
  "tokenPrev",
  "hasPrev",
  "prevDeadline",
  "tokenAccess",
  "tokenEnd",
  "observations",
  "seq",
] as const;

/** Model-only variables: the split-write marker, the rotation instant and the writer lock holder. */
export const UNMAPPED = ["pending", "rotateAt", "lockHolder"] as const;

/**
 * Kept traces that pass through a state no run of the code reaches, so they
 * are rederived and checked on the model but not replayed: a crash between the
 * two halves of a rotation, which the code writes in one atomic replacement.
 */
export const MODEL_ONLY: Readonly<Record<string, string>> = {
  "credential-rotate-crash":
    "a crash between rotate and commitRotate leaves a half-published rotation the atomic write of the code never shows",
};

const TOKEN_FIELDS = ["tokenCurrent", "tokenPrev", "hasPrev", "prevDeadline"] as const;

type Vars = Record<string, Json>;

/** `vars` reduced to the compared fields, the model state deciding what has no counterpart. */
export function comparable(vars: Vars, model: Vars): Vars {
  const out: Vars = {};
  for (const name of MAPPED) out[name] = structuredClone(vars[name] ?? null) as Json;
  const pending = (model["pending"] ?? {}) as Record<string, string>;
  const entries = (model["entries"] ?? {}) as Record<string, boolean>;
  for (const [vault, marker] of Object.entries(pending)) {
    if (marker !== "rotate") continue;
    for (const field of TOKEN_FIELDS) delete (out[field] as Record<string, Json>)[vault];
  }
  for (const [vault, present] of Object.entries(entries)) {
    if (!present) delete (out["allowArgv"] as Record<string, Json>)[vault];
  }
  for (const o of out["observations"] as Array<Record<string, Json>>) {
    if (o["op"] === "invoke" && o["entryPresent"] === false) delete o["storedArgv"];
  }
  return out;
}

/** The value at a path `firstDifference` names, such as `.held.c1[0]`. */
function at(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const part of path.match(/\.[^.[]+|\[\d+\]/g) ?? []) {
    if (current === null || typeof current !== "object") return undefined;
    const key = part.startsWith(".") ? part.slice(1) : Number(part.slice(1, -1));
    current = (current as Record<string | number, unknown>)[key];
  }
  return current;
}

const shown = (value: unknown): string => (value === undefined ? "absent" : JSON.stringify(value));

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
    for (let index = 0; index < trace.states.length; index += 1) {
      const state = trace.states[index]!;
      if (index > 0) {
        const step = schedule.steps[index - 1]!;
        if (state.action !== step.act) {
          return [
            `trace ${trace.schedule}, state ${index}: recorded ${state.action}, scheduled ${step.act}`,
          ];
        }
        await session.step(step);
      }
      const model = state.vars as Vars;
      const expected = comparable(model, model);
      const actual = comparable(await session.observe(), model);
      const diff = firstDifference(expected, actual);
      if (diff !== null) {
        return [
          `trace ${trace.schedule}, state ${index} (${state.action}): ${diff} expected ${shown(at(expected, diff))}, got ${shown(at(actual, diff))}`,
        ];
      }
    }
    return [];
  } finally {
    await session.cleanup();
  }
}
