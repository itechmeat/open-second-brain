/**
 * The last session of a project that left neither a handoff nor a digest
 * (design D5), shown by its newest events as the log holds them. Nothing is
 * inferred: a session without a recorded end may still be running, and it is
 * shown only after it was silent for a while and described by when it was
 * last seen.
 */

import type { ResumeEvent, ResumeFacts } from "./facts.ts";
import { clip, clipSaid, minuteOf, recent } from "./line.ts";

/** How long a session without a recorded end must have been silent to be shown. */
export const RESUME_SILENCE_MS = 30 * 60_000;

const EVENTS_SHOWN = 5;
const LINE_MAX_CHARS = 160;
const AGENT_MAX_CHARS = 60;

/** A session as the block shows it. */
export interface SessionSnapshot {
  readonly head: string;
  readonly lines: ReadonlyArray<string>;
}

/**
 * The snapshot, or `null` when the newest session left a record, may still be
 * working, or cannot be judged. `newestRecordAt` is the time of the newest
 * record the block could show: a session that was over before it is not the
 * newest work.
 */
export function sessionSnapshot(
  facts: Pick<
    ResumeFacts,
    "project" | "self" | "now" | "records" | "recordsSince" | "events" | "waitingEnds" | "tells"
  >,
  newestRecordAt: string | null,
): SessionSnapshot | null {
  const { project, self, now } = facts;
  const events = facts.events.filter(
    (event) => recent(event.at, now) && !event.sessions.some((stamp) => self.includes(stamp)),
  );
  const says = (event: ResumeEvent): boolean =>
    event.project === project.key &&
    event.text !== null &&
    event.sessions.length > 0 &&
    facts.tells(event);
  const newest = events.findLast(says);
  if (newest === undefined) return null;

  // Every event that names the session, by either of its two names.
  const names = new Set(newest.sessions);
  for (const event of events) {
    if (event.sessions.some((stamp) => names.has(stamp))) {
      for (const stamp of event.sessions) names.add(stamp);
    }
  }
  const own = events.filter((event) => event.sessions.some((stamp) => names.has(stamp)));
  const first = own[0]!;
  const last = own.at(-1)!;
  // An end that was taken and not yet written down is an end all the same,
  // unless the log holds something later: the session was resumed.
  const waiting = last.ends
    ? undefined
    : facts.waitingEnds.findLast(
        (end) =>
          Date.parse(end.at) >= Date.parse(last.at) &&
          [...names].some((stamp) => stamp.startsWith(end.session)),
      );
  const ended = last.ends || waiting !== undefined;
  const lastAt = waiting?.at ?? last.at;

  if (newestRecordAt !== null && Date.parse(newestRecordAt) > Date.parse(lastAt)) return null;
  if (facts.records.some((record) => record.session !== null && names.has(record.session))) {
    return null;
  }
  if (facts.recordsSince === null || Date.parse(facts.recordsSince) > Date.parse(first.at)) {
    return null;
  }
  if (!ended && now.getTime() - Date.parse(lastAt) < RESUME_SILENCE_MS) return null;

  const told: ResumeEvent[] = [];
  for (const event of own.toReversed()) {
    if (told.length < EVENTS_SHOWN && says(event)) told.unshift(event);
  }
  const agent = newest.agent === null ? "" : `${clip(newest.agent, AGENT_MAX_CHARS)}, `;
  const at = `${minuteOf(lastAt)} UTC`;
  return {
    head: ended
      ? `Last session: ${agent}ended ${at}.`
      : `Last session: ${agent}last seen ${at}, no end recorded; it may still be running.`,
    lines: told.map((event) => {
      const head = `- ${minuteOf(event.at)} ${event.kind}: `;
      return `${head}${clipSaid(event.text ?? "", LINE_MAX_CHARS - head.length)}`;
    }),
  };
}
