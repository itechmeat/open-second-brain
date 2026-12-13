/**
 * The verdict of a scheduled run, which the audit can never change.
 *
 * A scheduled run on main exists to prove the complete suite. It fails for
 * every `full-suite` result except success, a missing or skipped job
 * included, whatever the audit found or whether it ran at all.
 */

export interface ScheduledVerdict {
  readonly pass: boolean;
  readonly message: string;
}

/** Whether the workflow passes, given its event and the `full-suite` job result. */
export function scheduledVerdict(event: string, fullSuite: string | undefined): ScheduledVerdict {
  if (event !== "schedule") return { pass: true, message: "not a scheduled run" };
  const result = fullSuite === undefined || fullSuite === "" ? "missing" : fullSuite;
  if (result === "success") return { pass: true, message: "the complete suite passed" };
  return { pass: false, message: `the complete result is ${result}` };
}

/** Whether the audit runs: only on a scheduled run whose complete result is missing or unsuccessful. */
export function shouldAudit(event: string, fullSuite: string | undefined): boolean {
  return !scheduledVerdict(event, fullSuite).pass;
}
