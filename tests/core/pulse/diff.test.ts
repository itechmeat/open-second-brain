/**
 * The recent changes each item of the snapshot carries (design D15; spec
 * `pulse-board` "Every item carries its ten newest changes"; scenario
 * A22): one entry per record that changes the item, with the record's
 * id, time, op and text; the ten newest in record order, newest last;
 * nothing for a renumber the fold ignores, a rename it rejects or a
 * write of work lines; nothing on the Markdown page; the same entries
 * with the same ids on the other machine after the simulated syncer.
 */
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";

import { PULSE_DIFF_MAX } from "../../../src/core/pulse/constants.ts";
import { recordMs } from "../../../src/core/pulse/fold.ts";
import { PULSE_STRINGS } from "../../../src/core/pulse/i18n.ts";
import type { PulseWriteInput } from "../../../src/core/pulse/handler.ts";
import { refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { renderPulsePage } from "../../../src/core/view/pulse-page.ts";
import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { CHANGE_TEXT, LINES_CHANGE_TEXT, SPOKEN_TEXT } from "./fixtures/change-text.ts";
import {
  deliver,
  foldOn,
  machines,
  putRecords,
  recordsOfKind,
  snapshotOn,
  writeOn,
  type Machine,
} from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import {
  answerRec,
  at,
  closeRec,
  editRec,
  itemRec,
  ref,
  reopenRec,
  slotRec,
} from "./fixtures/records.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

const MINUTE = 60_000;
const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);

let clock = T0;
/** Move the clock on, so every step orders after the one before it. */
function tick(ms: number = MINUTE): number {
  clock += ms;
  setSystemTime(new Date(clock));
  return clock;
}

const stores: TestStore[] = [];
beforeEach(() => {
  clock = T0;
  setSystemTime(new Date(T0));
});
afterEach(() => {
  setSystemTime();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const ALPHA = repoProject("alpha");
const agent = {
  project: ALPHA,
  agent: "agent-1",
  session: "diff-session",
  authority: "agent",
} as const;
const owner = { project: null, session: null, authority: "human" } as const;

/**
 * `input` with every change of an item carrying `text` unless it names one,
 * and its work lines the fixture's sentence unless they name one.
 */
const fill = (input: PulseWriteInput, text: string): PulseWriteInput => {
  const withLines: PulseWriteInput =
    input.lines === undefined || input.lines.change_text !== undefined
      ? input
      : { ...input, lines: { ...input.lines, change_text: LINES_CHANGE_TEXT } };
  if (input.changes === undefined) return withLines;
  return {
    ...withLines,
    changes: input.changes.map((c) =>
      c["change_text"] === undefined && c.action !== "rename" && c.action !== "checkpoint"
        ? { ...c, change_text: text }
        : c,
    ),
  };
};

/** A write on `m` as `caller`, every change of an item carrying `text` unless it names one. */
const write = (
  m: Machine,
  caller: typeof agent | typeof owner,
  input: PulseWriteInput,
  text = CHANGE_TEXT,
) => writeOn(m, caller, fill(input, text));

/** Raise one question on `m` and return its token. */
function raise(m: Machine, summary: string): string {
  const answer = write(m, agent, {
    changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }],
  });
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.token!;
}

const atOf = (record: StoreRecord): string => new Date(recordMs(record)).toISOString();

/** The recent changes of the item raised with `summary` on `m`, as the snapshot holds them. */
function diffOn(m: Machine, summary: string) {
  for (const group of snapshotOn(m, clock).groups) {
    const item = group.items.find((i) => i.summary === summary);
    if (item !== undefined) return item.diff;
  }
  throw new Error(`no item ${summary} on the board of ${m.device}`);
}

/** An edit of `token` with the deadline `day` and the text `text`. */
const edit = (token: string, day: string, text: string): PulseWriteInput => ({
  changes: [{ action: "edit", number: token, deadline: day, change_text: text }],
});

describe("an item's recent changes", () => {
  test("after one edit the item holds the raise and the edit, each with its record's id, time, op and text", () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    const token = raise(a, "Which database?");
    tick();
    write(a, agent, edit(token, "2026-12-04", "Deadline moved to Friday so the review fits"));
    const [raiseRecord] = recordsOfKind(a, "pulse-raise");
    const [editRecord] = recordsOfKind(a, "pulse-transition");
    expect(diffOn(a, "Which database?")).toEqual([
      {
        id: raiseRecord!.id,
        at: atOf(raiseRecord!),
        op: "raised",
        text: CHANGE_TEXT,
        spoken_text: SPOKEN_TEXT,
        language: null,
        authority: "agent",
        fixed: false,
        via: null,
        answer: null,
        reason: null,
        sentence_key: null,
        sentence_values: null,
      },
      {
        id: editRecord!.id,
        at: atOf(editRecord!),
        op: "edited",
        text: "Deadline moved to Friday so the review fits",
        spoken_text: SPOKEN_TEXT,
        language: null,
        authority: "agent",
        fixed: false,
        via: null,
        answer: null,
        reason: null,
        sentence_key: null,
        sentence_values: null,
      },
    ]);
    // A read of the item by the handler shows nothing of the list: it is the JSON's alone.
    expect(JSON.stringify(snapshotOn(a, clock).counts)).not.toContain("Deadline");
  });

  test("twelve edits later the item holds the ten newest in record order, newest last", () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    const token = raise(a, "Which database?");
    for (const n of Array.from({ length: 12 }, (_, i) => i + 1)) {
      tick();
      write(
        a,
        agent,
        edit(token, `2026-12-${String(n).padStart(2, "0")}`, `Edit ${n} of the deadline.`),
      );
    }
    const all = recordsOfKind(a, "pulse-transition");
    expect(all).toHaveLength(12);
    const diff = diffOn(a, "Which database?");
    expect(diff).toHaveLength(PULSE_DIFF_MAX);
    expect(diff.map((e) => e.id)).toEqual(all.slice(-PULSE_DIFF_MAX).map((r) => r.id));
    expect(diff.map((e) => e.text)).toEqual(
      Array.from({ length: PULSE_DIFF_MAX }, (_, i) => `Edit ${i + 3} of the deadline.`),
    );
    expect(diff.at(-1)).toEqual({
      id: all.at(-1)!.id,
      at: atOf(all.at(-1)!),
      op: "edited",
      text: "Edit 12 of the deadline.",
      spoken_text: SPOKEN_TEXT,
      language: null,
      authority: "agent",
      fixed: false,
      via: null,
      answer: null,
      reason: null,
      sentence_key: null,
      sentence_values: null,
    });
    expect(diff.at(0)).toEqual({
      id: all[2]!.id,
      at: atOf(all[2]!),
      op: "edited",
      text: "Edit 3 of the deadline.",
      spoken_text: SPOKEN_TEXT,
      language: null,
      authority: "agent",
      fixed: false,
      via: null,
      answer: null,
      reason: null,
      sentence_key: null,
      sentence_values: null,
    });
  });

  test("an ignored renumber and a rejected rename add no entry; work lines add none", () => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    raise(a, "on a");
    tick();
    // The other machine raises before it sees the first: both claim the same number.
    raiseOn(b);
    tick();
    deliver(a, b);
    deliver(b, a);
    // Both machines write before either sees the other's renumber: two renumbers of one displacement.
    write(a, agent, { lines: { now: "work on a" } });
    tick();
    write(b, agent, { lines: { now: "work on b" } });
    tick();
    deliver(a, b);
    deliver(b, a);
    const renumbers = [
      ...new Map(
        [...recordsOfKind(a, "pulse-renumber"), ...recordsOfKind(b, "pulse-renumber")].map((r) => [
          r.id,
          r,
        ]),
      ).values(),
    ];
    expect(renumbers).toHaveLength(2);
    const fold = foldOn(a, clock);
    expect(fold.rejected.filter((r) => r.kind === "pulse-renumber")).toHaveLength(1);
    const ignored = fold.rejected.find((r) => r.kind === "pulse-renumber")!;
    const diff = diffOn(a, "on b");
    expect(diff.map((e) => e.op)).toEqual(["raised", "renumbered"]);
    expect(diff.map((e) => e.id)).not.toContain(ignored.id);
    expect(diff[1]).toMatchObject({
      text: "Given a new number after two machines raised at once.",
    });
    // Work lines of the session changed twice: nothing of them is on any item.
    expect(diffOn(a, "on a").map((e) => e.op)).toEqual(["raised"]);
    // Two renames of one project on two machines: the first in record order holds, the other is rejected.
    raise(a, "renamed too");
    deliver(a, b);
    write(a, owner, { changes: [{ action: "rename", from: "al", letters: "ax" }] });
    tick();
    write(b, owner, { changes: [{ action: "rename", from: "al", letters: "ay" }] });
    tick();
    deliver(a, b);
    deliver(b, a);
    const losing = recordsOfKind(b, "pulse-rename").find((r) => r.device === b.device)!;
    const holding = recordsOfKind(a, "pulse-rename").find((r) => r.device === a.device)!;
    expect(foldOn(a, clock).rejected.map((r) => r.id)).toContain(losing.id);
    const renamed = diffOn(a, "on a").filter((e) => e.op === "renamed");
    expect(renamed).toHaveLength(1);
    expect(renamed[0]!.id).toBe(holding.id);
  });

  test("the Markdown page shows no entry", () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    const token = raise(a, "Which database?");
    tick();
    write(a, agent, edit(token, "2026-12-04", "Deadline moved to Friday so the review fits"));
    const snapshot = snapshotOn(a, clock);
    const page = renderPulsePage(snapshot);
    expect(page).toContain("Which database?");
    expect(page).not.toContain("Deadline moved to Friday");
    expect(page).not.toContain(CHANGE_TEXT);
    expect(page).not.toContain("Edited");
  });

  test("a change an earlier version made carries a neutral sentence, in each language", () => {
    // 2.2.0 records of either authority carry no change text: an edit, a
    // close by an agent, a reopen, an owner's answer and a withdrawal.
    const [a] = machines(stores, "dev-a") as [Machine];
    const claim = ref(at(0));
    const item = ref(at(1));
    const close = ref(at(3));
    const records = [
      slotRec({ ref: claim, at: at(0), device: "dev-b" }),
      itemRec({ ref: item, claim, n: 1, at: at(1), device: "dev-b", summary: "Old question" }),
      editRec({ item, at: at(2), device: "dev-b", fields: { deadline: "2026-12-04" } }),
      closeRec({ item, ref: close, at: at(3), device: "dev-b", answer: "done" }),
      reopenRec({ item, closes: close, at: at(4), device: "dev-b", authority: "human" }),
      answerRec({ item, text: "use B", at: at(5), device: "dev-b" }),
      closeRec({
        item,
        ref: ref(at(6)),
        round: 2,
        at: at(6),
        device: "dev-b",
        state: "withdrawn",
        authority: "human",
      }),
    ];
    putRecords(a, records);
    clock = at(10);
    setSystemTime(new Date(clock));
    const entries = diffOn(a, "Old question");
    expect(entries.map((e) => [e.op, e.text])).toEqual([
      ["raised", "Raised by an earlier version."],
      ["edited", "Edited by an earlier version."],
      ["closed", "Closed by an earlier version."],
      ["reopened", "Reopened by an earlier version."],
      ["answered", "Answered by an earlier version."],
      ["withdrawn", "Withdrawn by an earlier version."],
    ]);
    expect(entries.map((e) => e.id)).toEqual(records.slice(1).map((r) => r.id));
    expect(entries.some((e) => e.text.includes("terminal"))).toBe(false);
    expect(
      Object.values(PULSE_STRINGS.earlierChangeSentence).some((t) => t.includes("owner")),
    ).toBe(false);
  });

  test("after a sync the other machine's snapshot holds the same entries with the same ids", () => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    const token = raise(a, "Which database?");
    tick();
    write(a, agent, edit(token, "2026-12-04", "Deadline moved to Friday so the review fits"));
    tick();
    write(a, agent, { changes: [{ action: "close", number: token, answer: "use B" }] });
    tick();
    expect(snapshotOn(b, clock).groups.flatMap((g) => g.items.map((i) => i.summary))).not.toContain(
      "Which database?",
    );
    deliver(a, b);
    const onB = diffOn(b, "Which database?");
    expect(onB).toEqual(diffOn(a, "Which database?"));
    expect(onB.map((e) => e.op)).toEqual(["raised", "edited", "closed"]);
    const [raiseRecord] = recordsOfKind(a, "pulse-raise");
    const [editRecord, closeRecord] = recordsOfKind(a, "pulse-transition");
    expect(onB.map((e) => e.id)).toEqual([raiseRecord!.id, editRecord!.id, closeRecord!.id]);
  });
});

/** The changes a refresh of `m` reports now against its snapshot on disk (the command's payload). */
const changesOn = (m: Machine) =>
  refreshPulse(openStore({ root: m.root, device: m.device }), {
    view: PULSE_VIEW_OPERATIONS,
    now: () => clock,
  }).changes;

describe("the change a rebuild reports for an item (design D15)", () => {
  test("an item synced with its raise and ten edits is one change with its newest entry's op, id, time and text", () => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    // The first snapshot of a is a baseline of an empty board.
    expect(changesOn(a).changes).toEqual([]);
    const token = raise(b, "Which database?");
    for (const n of Array.from({ length: PULSE_DIFF_MAX }, (_, i) => i + 1)) {
      tick();
      write(
        b,
        agent,
        edit(token, `2026-12-${String(n).padStart(2, "0")}`, `Edit ${n} of the deadline.`),
      );
    }
    tick();
    deliver(b, a);
    const last = recordsOfKind(b, "pulse-transition").at(-1)!;
    expect(changesOn(a).changes).toEqual([
      expect.objectContaining({
        op: "edited",
        token,
        previous_token: null,
        origin: "sync",
        id: last.id,
        at: atOf(last),
        text: `Edit ${PULSE_DIFF_MAX} of the deadline.`,
      }),
    ]);
  });

  test("an item that comes back after its retention with a later answer is one answered change with the answer's id, time and text", () => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    const token = raise(a, "Which database?");
    tick();
    deliver(a, b);
    expect(diffOn(b, "Which database?").map((e) => e.op)).toEqual(["raised"]);
    write(a, agent, { changes: [{ action: "close", number: token, answer: "use A" }] });
    tick(8 * 24 * 60 * MINUTE);
    // The retention ran out: the item left the board of a, which is the
    // board's housekeeping and no change (change pulse-causal-scope).
    expect(changesOn(a).changes.map((c) => c.op)).toEqual([]);
    // The other machine missed the close: the owner answers there.
    const answered = writeOn(b, owner, {
      changes: [{ action: "answer", number: token, text: "use B" }],
    });
    expect(answered.status).toBe("ok");
    tick();
    deliver(b, a);
    const answer = recordsOfKind(b, "pulse-transition").find((r) => r.body["op"] === "answered")!;
    expect(changesOn(a).changes).toEqual([
      expect.objectContaining({
        op: "answered",
        token,
        state: "answered",
        origin: "sync",
        id: answer.id,
        at: atOf(answer),
        text: answer.body["text"],
      }),
    ]);
  });

  test("a renumber and a rename between two rebuilds are the renumber's change of its item and the rename's one project change (change pulse-causal-scope)", () => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    raise(a, "on a");
    tick();
    // The other machine raises before it sees the first: both claim al1.
    raiseOn(b);
    tick();
    deliver(a, b);
    deliver(b, a);
    expect(changesOn(b).changes.map((c) => [c.op, c.token])).toEqual([["raised", "al1"]]);
    // The first machine renumbers the displaced item, then the owner renames the letters.
    write(a, agent, { lines: { now: "work on a" } });
    tick();
    expect(
      writeOn(a, owner, { changes: [{ action: "rename", from: "al", letters: "ax" }] }).status,
    ).toBe("ok");
    tick();
    deliver(a, b);
    const [renumber] = recordsOfKind(a, "pulse-renumber");
    const [rename] = recordsOfKind(a, "pulse-rename");
    const made = changesOn(b);
    // The renumber is a change of its own item, from its token before both
    // records to the one the page shows now; the rename is its project's.
    expect(made.changes.map((c) => [c.summary, c.op, c.token, c.previous_token, c.id])).toEqual([
      ["on b", "renumbered", "ax2", "al1", renumber!.id],
    ]);
    expect(made.project_changes.map((c) => [c.op, c.previous_letters, c.letters, c.id])).toEqual([
      ["letters_changed", "al", "ax", rename!.id],
    ]);
  });

  test("a change's origin is the device of the record whose id it carries", () => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    raise(a, "on a");
    tick();
    raiseOn(b);
    tick();
    deliver(a, b);
    deliver(b, a);
    changesOn(b);
    // The other machine renumbers this machine's displaced item.
    write(a, agent, { lines: { now: "work on a" } });
    tick();
    deliver(a, b);
    const [renumber] = recordsOfKind(a, "pulse-renumber");
    expect(changesOn(b).changes.filter((c) => c.summary === "on b")).toEqual([
      expect.objectContaining({ op: "renumbered", id: renumber!.id, origin: "sync" }),
    ]);
  });
});

/** Raise one notice on `m` with the change text of the fixture. */
function raiseOn(m: Machine): string {
  const answer = write(m, agent, {
    changes: [{ action: "raise", kind: "notice", summary: "on b" }],
  });
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.token!;
}
