/**
 * Work lines per project and session (design D11; spec `pulse-board`
 * "Work lines are kept per project and session", "The board has work
 * lines and items per group"; scenario A12).
 *
 * A write that carries lines replaces the writing session's block only.
 * One live session looks as one unlabelled block; two or more are blocks
 * labelled with the agent's name, with a short session tag when two names
 * match. A block leaves the board when its session ends or four hours
 * after the session's last board write, and comes back with its next
 * write; at most three blocks are shown, most recently active first, then
 * a count of the rest. Lines written by 2.2.0 are one unlabelled block of
 * their project until a session of it writes lines or four hours pass. A
 * host that gives no session identity has its lines refused, its items
 * accepted. No machine is part of a block's key.
 */
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sessionKey } from "../../../src/core/delivery/agent-context/session-identity.ts";
import { PULSE_LINES_SESSION_KIND } from "../../../src/core/pulse/constants.ts";
import { type PulseCaller, type PulseWriteAnswer } from "../../../src/core/pulse/handler.ts";
import {
  pulseSnapshotPath,
  readPulseSnapshot,
  refreshPulse,
} from "../../../src/core/pulse/snapshot.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { VIEW_PULSE_PAGE } from "../../../src/core/view/constants.ts";
import { refreshPulsePage } from "../../../src/core/view/pulse-page.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import {
  deliver,
  machines,
  putRecords,
  recordsOfKind,
  snapshotOn,
  writeOn as writeOnRaw,
  type Machine,
} from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { adoptRec, linesRec, sessionEndRec } from "./fixtures/records.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import type { PulseWriteInput } from "../../../src/core/pulse/handler.ts";
import { PULSE_PAGE_PORTS } from "../../helpers/view-ports.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";
import { renderPulsePage } from "../../helpers/pulse-page.ts";

/** A write on `m` whose changes of an item carry the fixture's change text (design D15). */
const writeOn = (m: Machine, caller: PulseCaller, input: PulseWriteInput): PulseWriteAnswer =>
  writeOnRaw(m, caller, withChangeText(input));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);
const mkTemp = tempDirs();

const ALPHA = repoProject("alpha");
/** A session of `agent` in `project`, its stamp made from `id` as the host's session id. */
const sessionIn = (
  project: PulseCaller["project"],
  id: string,
  agent = "agent-1",
): PulseCaller => ({
  project,
  agent,
  session: sessionKey(id),
  authority: "agent",
});

const stores: TestStore[] = [];
let clock = T0;
let m: Machine;
/** Move the clock on, so every step orders after the one before it. */
function tick(ms: number = MINUTE): number {
  clock += ms;
  setSystemTime(new Date(clock));
  return clock;
}
beforeEach(() => {
  clock = T0;
  setSystemTime(new Date(T0));
  [m] = machines(stores, "dev-a") as [Machine];
});
afterEach(() => {
  setSystemTime();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

function ok(answer: PulseWriteAnswer): Extract<PulseWriteAnswer, { status: "ok" }> {
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer;
}

/** Write `now` as the work line of `caller`'s session, one minute after the last step. */
function lines(caller: PulseCaller, now: string, on: Machine = m) {
  const answer = ok(writeOn(on, caller, { lines: { now } }));
  tick();
  return answer;
}

const page = (on: Machine = m, now: number = clock): string => renderPulsePage(snapshotOn(on, now));

/** The lines of the page's work line blocks: every line from the first `- ` after the items. */
const workLines = (text: string): string[] =>
  text.split("\n").filter((l) => /^\s*- /.test(l) || / more sessions?$/.test(l));

describe("blocks per session (A12)", () => {
  test("one live session is one unlabelled block, as before", () => {
    lines(sessionIn(ALPHA, "one"), "Writing the fold");
    expect(workLines(page())).toEqual(["- now: Writing the fold"]);
  });

  test("two sessions of one project are both shown, each labelled with its agent", () => {
    lines(sessionIn(ALPHA, "one", "agent-1"), "Writing the fold");
    lines(sessionIn(ALPHA, "two", "agent-2"), "Reviewing the page");
    // Most recently active first.
    expect(workLines(page())).toEqual([
      "- agent-2:",
      "  - now: Reviewing the page",
      "- agent-1:",
      "  - now: Writing the fold",
    ]);
  });

  test("a write replaces its own session's block only", () => {
    lines(sessionIn(ALPHA, "one", "agent-1"), "First line");
    lines(sessionIn(ALPHA, "two", "agent-2"), "Other line");
    const answer = lines(sessionIn(ALPHA, "one", "agent-1"), "Second line");
    expect(answer.lines).toBe("recorded");
    expect(answer.board.lines.now).toBe("Second line");
    expect(workLines(page())).toEqual([
      "- agent-1:",
      "  - now: Second line",
      "- agent-2:",
      "  - now: Other line",
    ]);
  });

  test("two sessions of one agent name carry the session tag", () => {
    lines(sessionIn(ALPHA, "one"), "First session");
    lines(sessionIn(ALPHA, "two"), "Second session");
    const one = sessionKey("one").slice(0, 6);
    const two = sessionKey("two").slice(0, 6);
    expect(workLines(page())).toEqual([
      `- agent-1 (${two}):`,
      "  - now: Second session",
      `- agent-1 (${one}):`,
      "  - now: First session",
    ]);
  });

  test("the same outside projects: two sessions in plain folders", () => {
    lines(sessionIn("outside", "one", "agent-1"), "Updating the packages");
    lines(sessionIn("outside", "two", "agent-2"), "Sorting the notes");
    const text = page();
    const outside = text.slice(text.indexOf("## Outside projects"));
    expect(workLines(outside)).toEqual([
      "- agent-2:",
      "  - now: Sorting the notes",
      "- agent-1:",
      "  - now: Updating the packages",
    ]);
  });

  test("five live sessions: three blocks, the most recently active, then 2 more sessions", () => {
    for (const n of [1, 2, 3, 4, 5]) lines(sessionIn(ALPHA, `s${n}`, `agent-${n}`), `Line ${n}`);
    expect(workLines(page())).toEqual([
      "- agent-5:",
      "  - now: Line 5",
      "- agent-4:",
      "  - now: Line 4",
      "- agent-3:",
      "  - now: Line 3",
      "2 more sessions",
    ]);
  });

  test("no machine is part of a block's key: one session's lines from two machines are one block", () => {
    const [b] = machines(stores, "dev-b") as [Machine];
    lines(sessionIn(ALPHA, "one"), "From the first machine");
    deliver(m, b);
    lines(sessionIn(ALPHA, "one"), "From the second machine", b);
    deliver(b, m);
    expect(workLines(page())).toEqual(["- now: From the second machine"]);
  });
});

describe("when a block leaves and comes back", () => {
  test("a session's end takes its block off, the other stays (A12)", () => {
    lines(sessionIn(ALPHA, "one", "agent-1"), "Ending soon");
    lines(sessionIn(ALPHA, "two", "agent-2"), "Staying");
    const projectId = recordsOfKind(m, PULSE_LINES_SESSION_KIND)[0]!.body["project_id"] as string;
    putRecords(m, [
      sessionEndRec({
        at: tick(),
        project_id: projectId,
        session: sessionKey("one"),
        agent: "agent-1",
      }),
    ]);
    expect(workLines(page())).toEqual(["- now: Staying"]);
  });

  test("a second end record changes nothing", () => {
    lines(sessionIn(ALPHA, "one", "agent-1"), "Ending soon");
    lines(sessionIn(ALPHA, "two", "agent-2"), "Staying");
    const projectId = recordsOfKind(m, PULSE_LINES_SESSION_KIND)[0]!.body["project_id"] as string;
    const end = (at: number) =>
      sessionEndRec({ at, project_id: projectId, session: sessionKey("one"), agent: "agent-1" });
    putRecords(m, [end(tick())]);
    const once = page();
    putRecords(m, [end(tick())]);
    expect(page()).toBe(once);
  });

  test("four hours of silence take the block off with no record, and its next write brings it back", () => {
    const one = sessionIn(ALPHA, "one");
    lines(one, "Working");
    const wrote = clock - MINUTE;
    const count = recordsOfKind(m, PULSE_LINES_SESSION_KIND).length;
    expect(workLines(page(m, wrote + 4 * HOUR - 1))).toEqual(["- now: Working"]);
    // The boundary is the board's next change in time.
    expect(snapshotOn(m, wrote + HOUR).next_change_at).toBe(
      new Date(wrote + 4 * HOUR).toISOString(),
    );
    expect(workLines(page(m, wrote + 4 * HOUR))).toEqual([]);
    expect(recordsOfKind(m, PULSE_LINES_SESSION_KIND)).toHaveLength(count);
    // The session's next board write, a raise, brings the block back.
    tick(5 * HOUR);
    ok(writeOn(m, one, { changes: [{ action: "raise", kind: "notice", summary: "Still here" }] }));
    expect(workLines(page())).toEqual(["- now: Working"]);
  });

  test("a checkpoint the session declared is its board write: the block stays four hours after it", () => {
    const one = sessionIn(ALPHA, "one");
    // T0: lines, and an item closed until the checkpoint "milestone".
    lines(one, "Working");
    const raised = ok(
      writeOn(m, one, {
        changes: [{ action: "raise", kind: "question", summary: "Until then", waiting: "blocked" }],
      }),
    );
    ok(
      writeOn(m, one, {
        changes: [{ action: "close", number: raised.results[0]!.token!, checkpoint: "milestone" }],
      }),
    );
    // T+3h: the same session declares the checkpoint.
    tick(3 * HOUR);
    expect(
      ok(writeOn(m, one, { changes: [{ action: "checkpoint", label: "milestone" }] })).results[0]!
        .outcome,
    ).toBe("recorded");
    const declared = clock;
    // T+4h: one hour after the declaration the block is still shown.
    expect(workLines(page(m, declared + HOUR))).toEqual(["- now: Working"]);
    expect(workLines(page(m, declared + 4 * HOUR))).toEqual([]);
  });

  test("a compacted session keeps its block: its next write replaces the lines in place", () => {
    const one = sessionIn(ALPHA, "one");
    lines(one, "Before the compaction");
    // A compaction keeps the session's identity, and no end record is written.
    lines(one, "After the compaction");
    expect(workLines(page())).toEqual(["- now: After the compaction"]);
  });
});

/**
 * The view writer of `m`: its page written now from the snapshot on disk,
 * then the page file it holds after a refresh at `now`.
 */
function viewWriter(): (now?: number) => string {
  const view = mkTemp("o2b-pulse-lines-view-");
  const store = openStore({ root: m.root, device: m.device });
  refreshPulsePage(
    store,
    {
      viewWriter: true,
      current: () => readPulseSnapshot(store),
      viewTarget: view,
    },
    PULSE_PAGE_PORTS,
  );
  return (now = clock) => {
    refreshPulse(store, {
      view: PULSE_VIEW_OPERATIONS,
      now: () => now,
      viewWriter: true,
      viewTarget: view,
    });
    return readFileSync(join(view, VIEW_PULSE_PAGE), "utf8");
  };
}
const projectIdOf = (): string =>
  recordsOfKind(m, PULSE_LINES_SESSION_KIND)[0]!.body["project_id"] as string;

describe("the view writer's page follows every change of the blocks it shows (D10, D11)", () => {
  test("a session's end, with no other board change, takes its block off the page", () => {
    lines(sessionIn(ALPHA, "one", "agent-1"), "Ending soon");
    lines(sessionIn(ALPHA, "two", "agent-2"), "Staying");
    const view = viewWriter();
    expect(workLines(view())).toContain("  - now: Ending soon");
    putRecords(m, [
      sessionEndRec({
        at: tick(),
        project_id: projectIdOf(),
        session: sessionKey("one"),
        agent: "agent-1",
      }),
    ]);
    expect(workLines(view())).toEqual(["- now: Staying"]);
  });

  test("four hours of silence, with no record at all, take the block off the page", () => {
    lines(sessionIn(ALPHA, "one"), "Working");
    const wrote = clock - MINUTE;
    const view = viewWriter();
    expect(workLines(view(wrote + HOUR))).toEqual(["- now: Working"]);
    expect(workLines(view(wrote + 4 * HOUR))).toEqual([]);
  });

  test("the end of a hidden session changes the count of more sessions on the page", () => {
    for (const n of [1, 2, 3, 4, 5]) lines(sessionIn(ALPHA, `s${n}`, `agent-${n}`), `Line ${n}`);
    const view = viewWriter();
    expect(workLines(view()).at(-1)).toBe("2 more sessions");
    putRecords(m, [
      sessionEndRec({
        at: tick(),
        project_id: projectIdOf(),
        session: sessionKey("s1"),
        agent: "agent-1",
      }),
    ]);
    expect(workLines(view()).at(-1)).toBe("1 more session");
  });
});

describe("the outcome of a write's lines", () => {
  test("lines equal to the session's own block answer already_recorded and write nothing", () => {
    const one = sessionIn(ALPHA, "one", "agent-1");
    lines(one, "Same line");
    const count = recordsOfKind(m, PULSE_LINES_SESSION_KIND).length;
    expect(lines(one, "Same line").lines).toBe("already_recorded");
    expect(recordsOfKind(m, PULSE_LINES_SESSION_KIND)).toHaveLength(count);
    // Another session's block is its own: the same line is recorded for it.
    expect(lines(sessionIn(ALPHA, "two", "agent-2"), "Same line").lines).toBe("recorded");
  });

  test("a host with no session identity: lines refused naming session, items accepted", () => {
    const none: PulseCaller = {
      project: ALPHA,
      agent: "agent-1",
      session: null,
      authority: "agent",
    };
    const refused = writeOn(m, none, { lines: { now: "No identity" } });
    expect(refused.status).toBe("refused");
    if (refused.status === "refused") {
      expect(refused.reason).toBe("invalid");
      expect(refused.refusals[0]!.field).toBe("session");
    }
    ok(writeOn(m, none, { changes: [{ action: "raise", kind: "notice", summary: "Accepted" }] }));
    expect(recordsOfKind(m, PULSE_LINES_SESSION_KIND)).toEqual([]);
  });
});

describe("work lines written by 2.2.0", () => {
  test("are one unlabelled block until a session of the project writes lines", () => {
    lines(sessionIn(ALPHA, "zero"), "A project of its own");
    putRecords(m, [linesRec({ at: tick(), project: "alpha", now: "Written by 2.2.0" })]);
    tick();
    // The 2.2.0 block is newer than the session's: both are shown, the 2.2.0 one unlabelled.
    expect(workLines(page())).toEqual([
      "- now: Written by 2.2.0",
      "- agent-1:",
      "  - now: A project of its own",
    ]);
    lines(sessionIn(ALPHA, "zero"), "A newer line");
    expect(workLines(page())).toEqual(["- now: A newer line"]);
  });

  test("several old groups adopted into outside projects are one unlabelled block, the newest", () => {
    // 2.2.0 wrote lines under four plain folders; updated writes adopted all four.
    const keys = ["notes", "scratch", "drafts", "tmp"];
    putRecords(
      m,
      keys.map((key) => linesRec({ at: tick(), project: key, now: `Lines of ${key}` })),
    );
    putRecords(
      m,
      keys.map((key) => adoptRec({ at: tick(), device: "dev-b", old_key: key, outside: true })),
    );
    tick();
    expect(workLines(page())).toEqual(["- now: Lines of tmp"]);
    const outside = snapshotOn(m).groups.find((g) => g.id === "outside")!;
    expect(outside.sessions.map((b) => [b.session, b.label])).toEqual([[null, null]]);
    expect(outside.more_sessions).toBe(0);
  });

  test("several old groups of one project are one block, and more sessions counts sessions only", () => {
    for (const n of [1, 2, 3, 4]) lines(sessionIn(ALPHA, `s${n}`, `agent-${n}`), `Line ${n}`);
    const projectId = recordsOfKind(m, PULSE_LINES_SESSION_KIND)[0]!.body["project_id"] as string;
    // Then 2.2.0 wrote lines under the project's own key and under an old key adopted into it.
    putRecords(m, [
      linesRec({ at: tick(), project: "alpha-old", now: "Older 2.2.0 lines" }),
      linesRec({ at: tick(), project: "alpha", now: "Newer 2.2.0 lines" }),
      adoptRec({ at: tick(), device: "dev-b", old_key: "alpha-old", project_id: projectId }),
    ]);
    tick();
    expect(workLines(page())).toEqual([
      "- now: Newer 2.2.0 lines",
      "- agent-4:",
      "  - now: Line 4",
      "- agent-3:",
      "  - now: Line 3",
      "2 more sessions",
    ]);
  });

  test("leave the page four hours after the newest of them", () => {
    const at = tick();
    putRecords(m, [linesRec({ at, project: "alpha", now: "Written by 2.2.0" })]);
    expect(workLines(page(m, at + 4 * HOUR - 1))).toEqual(["- now: Written by 2.2.0"]);
    expect(workLines(page(m, at + 4 * HOUR))).toEqual([]);
  });
});

describe("the snapshot", () => {
  test("is of schema 2 and keeps the blocks with their sessions, labels and tags", () => {
    lines(sessionIn(ALPHA, "one", "agent-1"), "First");
    lines(sessionIn(ALPHA, "two", "agent-2"), "Second");
    snapshotOn(m, clock);
    const file = JSON.parse(
      readFileSync(pulseSnapshotPath(openStore({ root: m.root, device: m.device })), "utf8"),
    );
    expect(file.schema).toBe(2);
    const group = file.groups.find((g: { project: string }) => g.project === "alpha");
    expect(
      group.sessions.map((s: Record<string, unknown>) => [
        s["label"],
        s["tag"],
        s["session"],
        (s["lines"] as { now: string }).now,
      ]),
    ).toEqual([
      ["agent-2", null, sessionKey("two"), "Second"],
      ["agent-1", null, sessionKey("one"), "First"],
    ]);
    expect(group.more_sessions).toBe(0);
  });
});
