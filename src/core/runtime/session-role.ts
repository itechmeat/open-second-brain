/**
 * The role a launcher declares for a session it starts. A child session
 * works for the session that started it: it gets the rules, reports to that
 * session and records nothing for the owner. The product never guesses the
 * role: every session that does not declare it is a main session.
 */
import { callerEnv } from "./connection-context.ts";

/** The variable a launcher sets for a session that works for another one. */
export const SESSION_ROLE_ENV = "OPEN_SECOND_BRAIN_SESSION_ROLE";

const CHILD_ROLE = "child";

/** Whether the session of the caller, or the one of `env`, is a declared child. */
export function isChildSession(
  env: Readonly<Record<string, string | undefined>> = callerEnv(),
): boolean {
  return env[SESSION_ROLE_ENV] === CHILD_ROLE;
}

/**
 * What a session that works for another one is told of its report. It names
 * no board: a text that forbids a tool also teaches it.
 */
export const REPORTING_LINE =
  "You work for the session that started you. Put outcomes, findings and questions for the owner " +
  "into your report; the session that reads it tells the owner.";
