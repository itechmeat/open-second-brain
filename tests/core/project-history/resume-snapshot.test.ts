/**
 * The last session of a project that left neither a handoff nor a digest
 * (change session-start-context, design D5): shown by its newest events as
 * they were recorded, and never beyond what is known of it.
 */
import { describe, expect, test } from "bun:test";

import { openProjectHistory, type ResumeFacts } from "../../../src/core/project-history/index.ts";
import { before, ended, note, resumeFacts, resumeRecord } from "../../helpers/resume-facts.ts";

const { resumeBlock } = await openProjectHistory().resume();
/** A stamp of the length the log holds. */
const STAMP = "0123456789abcdef".repeat(2);
const TEN = Array.from({ length: 10 }, (_, i) => note(70 - i, `step ${i}`));

const blockOf = (over: Partial<ResumeFacts>): string => resumeBlock(resumeFacts(over)) ?? "";
const shownSteps = (block: string): string[] => block.match(/step \d+/g) ?? [];

describe("a session that left nothing", () => {
  test("only what is shown is asked whether it may be told, and what may not leaves its place to an earlier one", () => {
    const asked: string[] = [];
    const block = blockOf({
      events: Array.from({ length: 200 }, (_, i) => note(400 - i, `step ${i}`)),
      tells: ({ text }) => {
        asked.push(text!);
        return text !== "step 198";
      },
    });
    expect(block).toContain("step 194");
    expect(block).toContain("step 199");
    expect(block).not.toContain("step 198");
    expect(new Set(asked).size).toBe(6);
  });

  test("is shown by its newest five events, oldest first, with when it was last seen and that no end is recorded", () => {
    const block = blockOf({ events: TEN });
    expect(shownSteps(block)).toEqual(["step 5", "step 6", "step 7", "step 8", "step 9"]);
    expect(block).toContain(
      "Last session: agent-a, last seen 2026-06-10 10:59 UTC, no end recorded; it may still be running.",
    );
    expect(block).toContain("- 2026-06-10 10:59 note: step 9");
  });

  test("with a handoff of that session the handoff is shown and no snapshot", () => {
    const block = blockOf({
      events: TEN,
      records: [resumeRecord({ at: before(65), request: "Finish the gate" })],
    });
    expect(block).toContain("Finish the gate");
    expect(shownSteps(block)).toEqual([]);
    expect(block).not.toContain("last seen");
  });

  test("only the newest of two sessions is shown", () => {
    const events = TEN.flatMap((event, i) => [
      { ...event, sessions: ["session-b"], text: `other ${i}` },
      event,
    ]);
    const block = blockOf({ events });
    expect(shownSteps(block)).toHaveLength(5);
    expect(block).not.toContain("other");
  });

  test("an older session's handoff gives way to the newer session that left none", () => {
    const block = blockOf({
      events: TEN,
      records: [resumeRecord({ session: "session-b", at: before(300), request: "Old work" })],
    });
    expect(shownSteps(block)).toHaveLength(5);
    expect(block).not.toContain("Old work");
  });

  test("a record written after the session's last event is the newer work", () => {
    const block = blockOf({
      events: TEN,
      records: [resumeRecord({ session: "session-b", at: before(40), request: "Newer work" })],
    });
    expect(block).toContain("Newer work");
    expect(shownSteps(block)).toEqual([]);
  });

  test("a line is at most 160 characters and holds one line of text", () => {
    const block = blockOf({ events: [note(60, `long\n${"word ".repeat(200)}`)] });
    const lines = block.split("\n").filter((line) => line.startsWith("- "));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.length).toBeLessThanOrEqual(160);
  });
});

describe("a snapshot claims no more than is known", () => {
  const LATE = [note(35, "early"), note(5, "just now")];

  test("a session without a recorded end is shown after 30 minutes of silence, one with an end at once", () => {
    expect(blockOf({ events: LATE })).toBe("");
    expect(blockOf({ events: [note(35, "early"), note(31, "a while ago")] })).toContain(
      "a while ago",
    );
    const over = blockOf({ events: [...LATE, ended(4, "session-a")] });
    expect(over).toContain("Last session: agent-a, ended 2026-06-10 11:56 UTC.");
    expect(over).toContain("just now");
  });

  test("an end that still waits to be written down counts as the end", () => {
    const events = [note(35, "early", STAMP), note(5, "just now", STAMP)];
    const waitingEnds = [{ session: STAMP.slice(0, 16), at: before(4) }];
    const block = blockOf({ events, waitingEnds });
    expect(block).toContain("Last session: agent-a, ended 2026-06-10 11:56 UTC.");
    expect(block).toContain("just now");
    // As with an end in the log, a record from before it is older work.
    const older = resumeRecord({ session: "session-b", at: before(4.5), request: "Old work" });
    expect(blockOf({ events, waitingEnds, records: [older] })).not.toContain("Old work");
  });

  test("a waiting end of another session, or from before the last event, ends nothing", () => {
    const events = [note(35, "early", STAMP), note(5, "just now", STAMP)];
    const other = { session: "f".repeat(16), at: before(4) };
    const earlier = { session: STAMP.slice(0, 16), at: before(6) };
    expect(blockOf({ events, waitingEnds: [earlier, other] })).toBe("");
  });

  test("a session that went on after an end is not over", () => {
    expect(blockOf({ events: [ended(20, "session-a"), ...LATE] })).toBe("");
  });

  test("an end that carries the launcher's name and the host's id joins both the notes and the digest", () => {
    const events = [...LATE, ended(4, "session-a", "host-id")];
    expect(blockOf({ events })).toContain("just now");
    const block = blockOf({
      events,
      records: [resumeRecord({ session: "host-id", at: before(4), request: "Finish the gate" })],
    });
    expect(block).toContain("Finish the gate");
    expect(block).not.toContain("just now");
  });

  test("records that were not read from before the session began, or not at all, allow no snapshot", () => {
    expect(blockOf({ events: TEN, recordsSince: before(70) })).toContain("step 9");
    expect(blockOf({ events: TEN, recordsSince: before(69) })).toBe("");
    expect(blockOf({ events: TEN, recordsSince: null })).toBe("");
  });

  test("the starting session, another project and lines of no session are never shown", () => {
    expect(blockOf({ events: TEN, self: ["session-a"] })).toBe("");
    expect(blockOf({ events: TEN.map((e) => ({ ...e, project: "app-two" })) })).toBe("");
    expect(blockOf({ events: TEN.map((e) => ({ ...e, project: null })) })).toBe("");
    expect(blockOf({ events: TEN.map((e) => ({ ...e, sessions: [] })) })).toBe("");
  });

  test("events older than 30 days do not count", () => {
    const month = 30 * 24 * 60;
    const at = (minutes: number): string =>
      blockOf({ events: [note(minutes, "old")], recordsSince: "2026-01-01T00:00:00Z" });
    expect(at(month - 1)).toContain("old");
    expect(at(month + 1)).toBe("");
  });

  test("a private record of the session is not shown, and no snapshot stands in for it", () => {
    const block = blockOf({
      events: TEN,
      records: [resumeRecord({ at: before(60), private: true, request: "Secret work" })],
    });
    expect(block).toBe("");
  });
});
