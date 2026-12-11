/**
 * The queue's coalescing goes by each item's last state in the queue
 * (change pulse-causal-scope; spec `pulse-trigger` "A queue is compacted
 * to its causes before it is sent").
 *
 * An item raised inside the queue and ended at its end is sent as
 * nothing; an item that a later reopen brought back is live, and its
 * changes go, the reopen that carries the ask among them. Pinned on the
 * sequences the review named and as a property over seeded random
 * lifecycles of several items interleaved in one queue: the queue is empty
 * for an item exactly when the item was raised inside it and ends it
 * ended; an item live at the end keeps every change, its last ask-bearing
 * one included.
 */
import { describe, expect, test } from "bun:test";

import { compactQueue } from "../../../src/core/pulse/causal-scope.ts";
import type {
  PulseChangeOp,
  PulseChanges,
  PulseItemChange,
} from "../../../src/core/pulse/types.ts";
import { pick, seededRandom } from "../store/fixtures/fold-records.ts";

const T = Date.UTC(2026, 10, 2, 9, 0, 0);

/** The state of an item as a change carries it. */
type PulseState = PulseItemChange["state"];

/** A lifecycle op of an item, and the state it leaves the item in. */
type LifeOp = "raised" | "edited" | "answered" | "closed" | "withdrawn" | "reopened" | "archived";

/** The ops an item in `state` can take next; an archived item takes none. */
/** Where an item stands in its walk: not raised yet, a state, or archived. */
type LifeState = "none" | "open" | "answered" | "done" | "withdrawn" | "archived";

const NEXT: Readonly<Record<LifeState, ReadonlyArray<LifeOp>>> = {
  none: ["raised"],
  open: ["edited", "answered", "closed", "withdrawn"],
  answered: ["edited", "answered", "closed", "withdrawn"],
  done: ["reopened", "archived"],
  withdrawn: ["reopened", "archived"],
  archived: [],
};

/** The state an op leaves an item in, from `state`. */
function stateAfter(op: LifeOp, state: PulseState): PulseState {
  switch (op) {
    case "raised":
    case "edited":
    case "reopened":
      return "open";
    case "answered":
      return "answered";
    case "closed":
      return "done";
    case "withdrawn":
      return "withdrawn";
    case "archived":
      return state;
  }
}

let serial = 0;

/** One queued change of `item`, its op and the state it left; spoken by its writer. */
function change(item: string, op: PulseChangeOp, state: PulseState): PulseItemChange {
  serial += 1;
  const silent = op === "archived" || op === "renumbered";
  return {
    op,
    token: `al${item.slice(-1)}`,
    previous_token: null,
    item,
    kind: "question",
    project: "alpha",
    project_name: null,
    project_spoken_name: "alpha",
    actor: "agent",
    summary: `Item ${item}?`,
    waiting: "blocked",
    state,
    origin: "local",
    at: new Date(T + serial * 1000).toISOString(),
    id: `REC${String(serial).padStart(23, "0")}`,
    text: `The agent's words for ${op}.`,
    spoken_text: null,
    spoken: silent ? null : `The agent's words for ${op}.`,
    sentence_key: null,
    sentence_values: null,
    spoken_summary: null,
    language: null,
    details: null,
    changed: null,
    answer: null,
    reason: null,
  };
}

/** The changes of `item` that take it from no item through `ops`. */
function lifecycle(item: string, ops: ReadonlyArray<LifeOp>, from: PulseState = "open") {
  let state = from;
  return ops.map((op) => {
    state = stateAfter(op, state);
    return change(item, op, state);
  });
}

const queue = (changes: ReadonlyArray<PulseItemChange>): PulseChanges => ({
  changes: [...changes],
  line_changes: [],
  project_changes: [],
});

const compact = (changes: ReadonlyArray<PulseItemChange>) =>
  compactQueue(queue(changes), null, { spokenOf: (p) => p });

describe("an item's last state in the queue decides whether its changes go", () => {
  test.each([
    [["raised", "closed"], []],
    [["raised", "withdrawn"], []],
    [["raised", "closed", "archived"], []],
    [
      ["raised", "closed", "reopened"],
      ["raised", "closed", "reopened"],
    ],
    [["raised", "closed", "reopened", "closed"], []],
    [
      ["raised", "answered", "closed", "reopened"],
      ["raised", "answered", "closed", "reopened"],
    ],
    [
      ["raised", "withdrawn", "reopened", "edited"],
      ["raised", "withdrawn", "reopened", "edited"],
    ],
    [["raised", "closed", "reopened", "withdrawn", "archived"], []],
  ] as const)("%j is sent as %j", (ops, sent) => {
    const changes = lifecycle("item-1", ops);
    const out = compact(changes);
    expect(out.changes.changes.map((c) => c.op)).toEqual([...sent]);
  });

  test("a reopen before sending is delivered with its ask, and the log names no item left out", () => {
    const changes = lifecycle("item-1", ["raised", "closed", "reopened"]);
    const out = compact(changes);
    expect(out.changes.changes.at(-1)).toEqual(changes.at(-1));
    expect(out.changes.changes.at(-1)?.spoken).toBe("The agent's words for reopened.");
    expect(out.line).toBeNull();
  });

  test("an item not raised inside the queue keeps its ending changes", () => {
    const changes = lifecycle("item-1", ["edited", "closed", "reopened", "closed"]);
    expect(compact(changes).changes.changes).toEqual(changes);
  });
});

describe("the queue's coalescing over random lifecycles (property)", () => {
  const ASK_BEARING: ReadonlySet<string> = new Set(["raised", "edited", "answered", "reopened"]);

  test("an item's changes are all gone exactly when it was raised inside and ends ended", () => {
    const rng = seededRandom(20261211);
    for (let run = 0; run < 400; run++) {
      // Three items, each a random walk through its lifecycle; some begin
      // inside the queue with their raise, others were raised before it.
      const walks = ["item-a", "item-b", "item-c"].map((item) => {
        const raisedInside = rng() < 0.6;
        const start: PulseState = pick(rng, ["open", "answered", "done", "withdrawn"] as const);
        let state: LifeState = raisedInside ? "none" : start;
        const ops: LifeOp[] = [];
        const length = 1 + Math.floor(rng() * 6);
        for (let i = 0; i < length; i++) {
          const choices: ReadonlyArray<LifeOp> = NEXT[state];
          if (choices.length === 0) break;
          const op: LifeOp = pick(rng, choices);
          ops.push(op);
          state =
            op === "archived"
              ? "archived"
              : stateAfter(op, state === "none" ? "open" : (state as PulseState));
        }
        return {
          item,
          raisedInside,
          start,
          ops,
          ended: ["done", "withdrawn", "archived"].includes(state),
        };
      });
      // Interleave the three walks, each in its own order.
      const pending = walks.map((w) => ({ w, next: 0, state: w.start }));
      const queued: PulseItemChange[] = [];
      while (pending.some((p) => p.next < p.w.ops.length)) {
        const p = pick(
          rng,
          pending.filter((x) => x.next < x.w.ops.length),
        );
        const op = p.w.ops[p.next]!;
        p.state = stateAfter(op, p.state);
        queued.push(change(p.w.item, op, p.state));
        p.next += 1;
      }
      const sent = compact(queued).changes.changes;
      for (const w of walks) {
        if (w.ops.length === 0) continue;
        const mine = queued.filter((c) => c.item === w.item);
        const out = sent.filter((c) => c.item === w.item);
        const label = `${w.raisedInside ? "raised inside" : "raised before"}: ${w.ops.join(" ")}`;
        expect(out.length === 0, label).toBe(w.raisedInside && w.ended);
        if (!w.ended) {
          // Live at the end: every change goes, the last ask-bearing one included.
          expect(out, label).toEqual(mine);
          const ask = mine.findLast((c) => ASK_BEARING.has(c.op));
          if (ask !== undefined) expect(out, label).toContainEqual(ask);
        }
      }
    }
  });
});
