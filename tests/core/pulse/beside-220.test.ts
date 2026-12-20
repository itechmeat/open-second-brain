import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * An updated machine beside a machine still on 2.2.0 (design D12; spec
 * `pulse-board` "Updated machines write no 2.2.0 record kind", spec
 * `pulse-page` "A 2.2.0 writer is noticed on the page"; scenario A14).
 *
 * A store written by 2.2.0 on two machines; one machine updates and
 * raises, answers, closes, edits, withdraws, reopens and archives 2.2.0
 * items, writes work lines, declares a checkpoint and renames its
 * project's letters. Every record it writes is of a kind 2.2.0 does not
 * know, also when it acts on a 2.2.0 item: an answer, a close and an
 * archive of a 2.2.0 item are a `pulse-transition` and a `pulse-archive-2`
 * naming the item's `ref`. The machine still on 2.2.0, folding with a
 * frozen copy of the 2.2.0 fold (`fixtures/fold-220/`), reads every new
 * kind as unknown: it rejects nothing, renumbers nothing and overwrites
 * nothing. What it writes afterwards shows on the updated machine as 2.2.0
 * items and lines, and the updated machine's page carries a notice line
 * while a 2.2.0 record is the newest on it.
 */
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";

import { sessionKey } from "../../../src/core/delivery/agent-context/session-identity.ts";
import {
  PULSE_MOVE_KIND,
  PULSE_OUTSIDE_ID,
  PULSE_RECORD_KINDS,
  PULSE_TRANSITION_KIND,
  PULSE_V2_RECORD_KINDS,
} from "../../../src/core/pulse/constants.ts";
import { foldPulse, readPulseRecords } from "../../../src/core/pulse/fold.ts";
import { buildRecord } from "../../../src/core/store/envelope.ts";
import {
  pulseSessionEnd,
  pulseWrite,
  type PulseCaller,
  type PulseWriteAnswer,
  type PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { renderPulsePage } from "../../../src/core/view/pulse-page.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { foldPulse as fold220 } from "./fixtures/fold-220/fold.ts";
import {
  deliver,
  foldOn,
  itemOf,
  machines,
  putRecords,
  recordsOn,
  snapshotOn,
  type Machine,
} from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import {
  checkpointRec,
  closeRec,
  itemRec,
  linesRec,
  projectRec,
  ref,
  slotRec,
} from "./fixtures/records.ts";
import { boardStore } from "./fixtures/board-store.ts";
import { on } from "./fixtures/store-on.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);

const ALPHA = repoProject("alpha");
const agent: PulseCaller = {
  project: ALPHA,
  agent: "agent-1",
  session: sessionKey("updated-session"),
  authority: "agent",
};
const owner: PulseCaller = { project: null, session: null, authority: "human" };

/** The 2.2.0 notice line of the updated machine's page. */
const NOTICE = "A machine still on version 2.2.0 writes this board";

const stores: TestStore[] = [];
let clock = T0;
/** Move the clock on, so every step orders after the one before it. */
function tick(ms: number = MINUTE): number {
  clock += ms;
  setSystemTime(new Date(clock));
  return clock;
}
beforeEach(() => {
  clock = T0;
  setSystemTime(new Date(T0));
});
afterEach(() => {
  setSystemTime();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

/** What two 2.2.0 machines wrote: dev-b numbered four items of group alpha and wrote its lines. */
function history(): StoreRecord[] {
  const claim = ref(T0);
  const item = (n: number, summary: string, extra: Record<string, unknown> = {}) =>
    itemRec({
      ref: ref(T0 + n * MINUTE),
      claim,
      n,
      at: T0 + n * MINUTE,
      device: "dev-b",
      project: "alpha",
      summary,
      ...extra,
    });
  return [
    slotRec({ ref: claim, at: T0, device: "dev-b" }),
    item(1, "Old question"),
    item(2, "Old notice", { kind: "notice" }),
    item(3, "Old action", { kind: "action", waiting: "blocked" }),
    item(4, "Old approval", { kind: "approval", waiting: "blocked" }),
    linesRec({ at: T0 + 5 * MINUTE, device: "dev-b", project: "alpha", now: "2.2.0 work" }),
  ];
}

function ok(answer: PulseWriteAnswer): Extract<PulseWriteAnswer, { status: "ok" }> {
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer;
}

/** A write on machine `m` at the next minute. */
function write(m: Machine, caller: PulseCaller, input: PulseWriteInput) {
  tick();
  return ok(
    on(m.root, m.device, () =>
      pulseWrite(
        { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
        withChangeText(input),
      ),
    ),
  );
}

/** The 2.2.0 history of the current test, made once by {@link setup}. */
let old: StoreRecord[] = [];

/** Two machines holding the 2.2.0 history; `a` is the one that updates. */
function setup(): [Machine, Machine] {
  const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
  old = history();
  putRecords(b, old);
  deliver(b, a);
  tick(10 * MINUTE);
  return [a, b];
}

/** Every change the updated machine makes, on 2.2.0 items and its own. */
function updatedWrites(a: Machine): void {
  write(a, agent, {
    lines: { now: "Updated work" },
    changes: [{ action: "raise", kind: "notice", summary: "New notice" }],
  });
  write(a, owner, { changes: [{ action: "answer", number: "1", text: "Use the second one" }] });
  // Item 2 is a notice, which only the owner ends (change pulse-notices).
  write(a, owner, { changes: [{ action: "close", number: "2", answer: "Read" }] });
  write(a, agent, { changes: [{ action: "edit", number: "3", summary: "Old action, edited" }] });
  write(a, owner, { changes: [{ action: "withdraw", number: "3" }] });
  write(a, owner, { changes: [{ action: "reopen", number: "3", reason: "Needed after all" }] });
  write(a, agent, { changes: [{ action: "close", number: "4", checkpoint: "release 3" }] });
  write(a, owner, { changes: [{ action: "checkpoint", label: "release 3", project: "alpha" }] });
  // Eight days on, the next board write appends the archive of the notice closed above.
  tick(8 * DAY);
  write(a, agent, { lines: { now: "Later work" } });
  write(a, owner, { changes: [{ action: "rename", from: "al", letters: "ap" }] });
  tick();
  on(a.root, a.device, () =>
    pulseSessionEnd({
      view: PULSE_VIEW_OPERATIONS,
      caller: agent,
      configPath: defaultConfigPath(),
    }),
  );
}

/** What the 2.2.0 fold shows of the 2.2.0 items: the board a machine still on 2.2.0 keeps. */
const shown220 = (records: ReadonlyArray<StoreRecord>) => {
  const f = fold220(records, { now: clock });
  return {
    rejected: f.rejected,
    items: [...f.items.values()].map((i) => [
      i.number,
      i.displaced,
      i.state,
      i.round,
      i.fields,
      i.project,
      i.archived,
      i.answers.map((x) => x.text),
    ]),
    lines: [...f.groups.values()].map((g) => [g.project, g.lines]),
  };
};

/** Each record's kind, with its op for a transition. */
const kindsAndOps = (records: ReadonlyArray<StoreRecord>): string[] =>
  records.map((r) =>
    r.kind === PULSE_TRANSITION_KIND ? `${r.kind}:${String(r.body["op"])}` : r.kind,
  );

describe("an updated machine writes no 2.2.0 record kind (A14)", () => {
  test("every change, on its own items and on 2.2.0 items, is of a kind 2.2.0 does not know", () => {
    const [a] = setup();
    updatedWrites(a);
    const written = recordsOn(a).filter((r) => r.device === "dev-a");
    const kinds = new Set(written.map((r) => r.kind));
    for (const kind of kinds) {
      expect(PULSE_V2_RECORD_KINDS as ReadonlyArray<string>).toContain(kind);
      expect(PULSE_RECORD_KINDS as ReadonlyArray<string>).not.toContain(kind);
    }
    expect(new Set(kindsAndOps(written))).toEqual(
      new Set([
        "pulse-project",
        "pulse-adopt",
        "pulse-lines-session",
        "pulse-raise",
        "pulse-transition:answered",
        "pulse-transition:closed",
        "pulse-transition:edited",
        "pulse-transition:withdrawn",
        "pulse-transition:reopened",
        "pulse-checkpoint-declared",
        "pulse-archive-2",
        "pulse-rename",
        "pulse-session-end",
      ]),
    );
  });

  test("an answer, a close and an archive of a 2.2.0 item name the item's ref", () => {
    const [a] = setup();
    updatedWrites(a);
    const items = old.filter((r) => r.kind === "pulse-item");
    const refOf = (n: number) => items.find((r) => r.body["n"] === n)!.body["ref"];
    const written = recordsOn(a).filter((r) => r.device === "dev-a");
    const transition = (op: string) =>
      written.find((r) => r.kind === PULSE_TRANSITION_KIND && r.body["op"] === op)!;
    expect(transition("answered").body).toMatchObject({
      item: refOf(1),
      answer: "Use the second one",
      authority: "human",
    });
    expect(transition("closed").body).toMatchObject({ item: refOf(2), answer: "Read" });
    const archives = written.filter((r) => r.kind === "pulse-archive-2");
    expect(archives.map((r) => [r.body["item"], r.body["reason"]]).toSorted()).toEqual(
      [
        [refOf(2), "retention"],
        [refOf(4), "checkpoint"],
      ].toSorted(),
    );
  });

  test("the updated machine folds what it wrote onto the 2.2.0 items", () => {
    const [a] = setup();
    updatedWrites(a);
    const f = foldOn(a, clock);
    expect(f.rejected).toEqual([]);
    const one = itemOf(f, "Old question");
    expect([one.number, one.state, one.project]).toEqual(["1", "answered", "alpha"]);
    expect(one.answers.map((x) => [x.text, x.authority])).toEqual([
      ["Use the second one", "human"],
    ]);
    expect([itemOf(f, "Old notice").state, itemOf(f, "Old notice").archived]).toEqual([
      "done",
      true,
    ]);
    const three = itemOf(f, "Old action, edited");
    expect([three.state, three.round]).toEqual(["open", 2]);
    expect(itemOf(f, "Old approval").archived).toBe(true);
    expect(itemOf(f, "New notice").number).toBe("ap1");
  });

  test("the machine still on 2.2.0 rejects nothing, renumbers nothing and overwrites nothing", () => {
    const [a, b] = setup();
    const before = shown220(recordsOn(b));
    updatedWrites(a);
    deliver(a, b);
    expect(recordsOn(b).some((r) => r.device === "dev-a")).toBe(true);
    const after = shown220(recordsOn(b));
    expect(after.rejected).toEqual([]);
    expect(after).toEqual(before);
  });
});

/** A 2.2.0 item and 2.2.0 lines dev-b writes now, after the updated machine's writes. */
function laterOn220(b: Machine): void {
  // dev-b numbers on under the slot it claimed before the update.
  const claim = old.find((r) => r.kind === "pulse-slot")!.body["ref"] as string;
  putRecords(b, [
    itemRec({
      ref: ref(tick()),
      claim,
      n: 5,
      at: clock,
      device: "dev-b",
      project: "alpha",
      summary: "Raised on 2.2.0 later",
    }),
    linesRec({ at: tick(), device: "dev-b", project: "alpha", now: "Still on 2.2.0" }),
  ]);
}

describe("what a 2.2.0 machine writes after the update", () => {
  test("shows on the updated machine as 2.2.0 items and lines, with the notice line", () => {
    const [a, b] = setup();
    updatedWrites(a);
    deliver(a, b);
    laterOn220(b);
    deliver(b, a);
    const page = renderPulsePage(snapshotOn(a, clock));
    const line = page.split("\n").find((l) => l.endsWith(": Raised on 2.2.0 later"));
    expect(line).toStartWith("=5 ");
    expect(page).toContain("- now: Still on 2.2.0");
    expect(page).toContain(NOTICE);
    expect(page.split("\n").filter((l) => l.includes(NOTICE))).toHaveLength(1);
  });

  test("the notice line stays through a write of an updated machine and goes seven days after the 2.2.0 machine's newest record", () => {
    const [a, b] = setup();
    updatedWrites(a);
    laterOn220(b);
    const newest220 = clock;
    deliver(b, a);
    expect(renderPulsePage(snapshotOn(a, clock))).toContain(NOTICE);
    write(a, agent, { lines: { now: "Back on the updated machine" } });
    on(a.root, a.device, () =>
      pulseSessionEnd({
        view: PULSE_VIEW_OPERATIONS,
        caller: agent,
        configPath: defaultConfigPath(),
      }),
    );
    expect(renderPulsePage(snapshotOn(a, clock))).toContain(NOTICE);
    expect(renderPulsePage(snapshotOn(a, newest220 + 7 * DAY - MINUTE))).toContain(NOTICE);
    expect(renderPulsePage(snapshotOn(a, newest220 + 7 * DAY + MINUTE))).not.toContain(NOTICE);
  });

  test("the notice ends at the very instant the snapshot schedules as its next change", () => {
    // A project record of an updated machine, then a 2.2.0 checkpoint of
    // dev-b: nothing else of the board changes in time.
    const board = boardStore("o2b-pulse-notice-end-");
    try {
      const last = T0 + 2 * MINUTE;
      board.put([
        projectRec({ key: "alpha", id: ref(T0 + MINUTE), letters: "al", at: T0 + MINUTE }),
        checkpointRec({ label: "release 3", at: last, device: "dev-b" }),
      ]);
      const end = last + 7 * DAY;
      const before = board.refresh(end - 1).snapshot;
      expect([before.notice, before.next_change_at]).toEqual([true, new Date(end).toISOString()]);
      // The refresh at the scheduled instant rebuilds and shows no notice.
      expect(board.refresh(end).snapshot.notice).toBe(false);
      expect(board.refresh(end + 1).snapshot.notice).toBe(false);
    } finally {
      board.cleanup();
    }
  });

  test("a rejected record of a device changes no compatibility notice", () => {
    const board = boardStore("o2b-pulse-notice-reject-");
    const foldOfBoard = (now: number) => foldPulse(readPulseRecords(board.handle).records, { now });
    try {
      board.put([
        projectRec({ key: "alpha", id: ref(T0 + MINUTE), letters: "al", at: T0 + MINUTE }),
        // The newest record of dev-b is a 2.2.0 one: its page carries the notice.
        checkpointRec({ label: "release 3", at: T0 + 2 * MINUTE, device: "dev-b" }),
      ]);
      expect(foldOfBoard(T0 + 3 * MINUTE).notice).toBe(true);
      // A move only the owner's verb may write, written with an agent
      // authority, is rejected: it is no 2.2.0 write of dev-b, and the
      // notice the board shows stays as it was.
      board.put([
        buildRecord({
          hlc: { physical: T0 + 4 * MINUTE, counter: 0 },
          device: "dev-b",
          agent: "sneaky",
          kind: PULSE_MOVE_KIND,
          body: {
            item: ref(T0),
            project_id: PULSE_OUTSIDE_ID,
            claim: { n: 2 },
            authority: "agent",
          },
        }),
      ]);
      const fold = foldOfBoard(T0 + 5 * MINUTE);
      expect(fold.notice).toBe(true);
      expect(fold.rejected).toEqual([
        { id: expect.any(String), kind: "pulse-move", reason: "authority is invalid" },
      ]);
      // The same for a 2.2.0 record a 2.3.0 machine's device wrote and the
      // fold refused: on a board with no 2.2.0 writer it makes no notice.
      const clean = boardStore("o2b-pulse-notice-reject-clean-");
      try {
        clean.put([
          projectRec({ key: "alpha", id: ref(T0 + MINUTE), letters: "al", at: T0 + MINUTE }),
          closeRec({
            item: ref(T0),
            ref: ref(T0 + 6 * MINUTE),
            at: T0 + 6 * MINUTE,
            device: "dev-a",
          }),
        ]);
        const after = foldPulse(readPulseRecords(clean.handle).records, {
          now: T0 + 7 * MINUTE,
        });
        expect(after.notice).toBe(false);
        expect(after.rejected.some((r) => r.kind === "pulse-state")).toBe(true);
      } finally {
        clean.cleanup();
      }
    } finally {
      board.cleanup();
    }
  });

  test("a board 2.2.0 alone wrote carries no notice line", () => {
    const [a] = setup();
    expect(renderPulsePage(snapshotOn(a, clock))).not.toContain(NOTICE);
  });
});
