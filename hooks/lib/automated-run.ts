/**
 * Whether a hook runs inside an automated run: the one rule the session
 * start's watch service start (`pulse-watch-start.ts`) and the end-of-turn
 * ask check (`pulse-ask-check.ts`) share. An automated run has no person
 * in it, so nothing that waits for one is started or asked there.
 */

/** Whether `CI` names an automated run: set to anything but an empty or false value. */
export function automatedRun(env: Readonly<Record<string, string | undefined>>): boolean {
  const raw = env["CI"]?.trim().toLowerCase();
  return raw !== undefined && raw !== "" && raw !== "false" && raw !== "0" && raw !== "no";
}
