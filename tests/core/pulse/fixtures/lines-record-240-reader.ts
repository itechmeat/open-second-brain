/**
 * FROZEN COPY of the 2.4.0 release (change pulse-spoken-text, design D3
 * "Upgrade"): the check `pulseV2BodyRejection` of 2.4.0 runs on a
 * `pulse-lines-session` record, kept for the test that a machine still on
 * 2.4.0 takes a record 2.5.0 wrote, whose body holds `text`. It is the
 * `case` of that kind with the helpers it names (`firstBad`,
 * `linesRejection` and their predicates), as the released file has them;
 * only the name under which the check is exported and the constants
 * copied in below differ from the released file. The constants are
 * copies, not imports of today's: a later release that changes one must
 * not change what this reader of 2.4.0 accepts. Never change it.
 */

import { isUlid } from "../../../../src/core/store-engine/index.ts";

type Body = Readonly<Record<string, unknown>>;

// The constants of `src/core/pulse/constants.ts` as release 2.4.0 shipped them.
const PULSE_LINES_MAX = 3;
const PULSE_OUTSIDE_ID = "outside";
const PULSE_AUTHORITIES: ReadonlyArray<string> = ["human", "agent"];

const text = (value: unknown): boolean => typeof value === "string" && value !== "";
const textOrNull = (value: unknown): boolean => value === null || text(value);
const projectIdOrOutside = (value: unknown): boolean => value === PULSE_OUTSIDE_ID || isUlid(value);
const oneOf = (list: ReadonlyArray<string>, value: unknown): boolean =>
  typeof value === "string" && list.includes(value);

/** `agent` or `human`: the authority every new kind carries. */
const anyAuthority = (value: unknown): boolean => oneOf(PULSE_AUTHORITIES, value);

function firstBad(
  body: Body,
  fields: Readonly<Record<string, (v: unknown) => boolean>>,
): string | null {
  for (const [field, valid] of Object.entries(fields)) {
    if (!(field in body)) return `${field} is missing`;
    if (!valid(body[field])) return `${field} is invalid`;
  }
  return null;
}

function linesRejection(body: Body): string | null {
  for (const part of ["recent", "next"] as const) {
    const list = body[part];
    if (!Array.isArray(list) || list.length > PULSE_LINES_MAX || !list.every(text)) {
      return `${part} must be a list of at most ${PULSE_LINES_MAX} lines`;
    }
  }
  return null;
}

/** The check of 2.4.0 on a `pulse-lines-session` record: why it is refused, or `null`. */
export function linesSessionRejection240(body: Body): string | null {
  return (
    firstBad(body, {
      project_id: projectIdOrOutside,
      session: text,
      now: textOrNull,
      recent: () => true,
      next: () => true,
      authority: anyAuthority,
    }) ?? linesRejection(body)
  );
}
