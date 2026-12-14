import type { DiagnosticSignal } from "./signal.ts";
import { REPAIR_AND_DOCTOR_SIGNALS } from "./table-repair-and-doctor.ts";
import { EXIT_SIGNALS } from "./table-exits.ts";
import { STATE_SIGNALS } from "./table-states.ts";

/**
 * Registry: the single home for every issue class this wave surfaces and
 * its next-command hint. Doctor codes, fixer codes, and the O3 snapshot
 * source codes all resolve here so a hint is defined exactly once.
 *
 * no-dead-ends (task 5) widened the population from "issue" to "state a
 * caller can be left in": a verb that succeeded and printed nothing
 * forward is the same defect from the caller's side, and giving those
 * states a code here is what stops the command being retyped inside an
 * `ok()` string. Nothing iterates this map expecting only faults; every
 * consumer resolves by code.
 */
export const DIAGNOSTIC_SIGNALS: ReadonlyMap<string, DiagnosticSignal> = new Map(
  [...REPAIR_AND_DOCTOR_SIGNALS, ...STATE_SIGNALS, ...EXIT_SIGNALS].map((s) => [
    s.code,
    Object.freeze(s),
  ]),
);

/**
 * Resolve a signal by code, LENIENTLY. An unregistered code does not
 * resolve: this function fabricates a generic `o2b brain doctor` signal
 * whose `issueClass` is the raw code. That value is invented here, it is
 * not a registry entry, and it does not mean the code is known.
 *
 * Kept for its two existing consumers (the O3 operator snapshot and the
 * repair planner's unfixable aggregation), whose output shape predates
 * this release. New consumers MUST use `resolveNextStep` in
 * `next-step.ts`, which returns an explicit absent result instead of a
 * guessed command.
 */
export function resolveSignal(code: string): DiagnosticSignal {
  const known = DIAGNOSTIC_SIGNALS.get(code);
  if (known) return known;
  return Object.freeze({
    code,
    issueClass: code,
    nextCommand: "o2b brain doctor",
    autoRepairable: false,
  });
}
