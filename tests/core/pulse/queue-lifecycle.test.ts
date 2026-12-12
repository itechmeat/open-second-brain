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

/** A lifecycle op of an item: the ops a queue holds for one item. */
type LifeOp =
  | "raised"
  | "edited"
  | "answered"
  | "closed"
  | "withdrawn"
  | "reopened"
  | "archived"
  | "moved"
  | "renumbered";

/** Where an item stands in its walk: not raised yet, a state, or archived. */
type LifeState = "none" | "open" | "answered" | "done" | "withdrawn" | "archived";

/**
 * The ops an item in each place can take next. A move and a renumber
 * keep the state (an item closed and kept can be moved; a renumber of an
 * item that is over is left out of a queue); an archived item can only
 * come back, by a reopen (the owner's move refuses an archived item).
 */
const NEXT: Readonly<Record<LifeState, ReadonlyArray<LifeOp>>> = {
  none: ["raised"],
  open: ["edited", "answered", "closed", "withdrawn", "moved", "renumbered"],
  answered: ["edited", "answered", "closed", "withdrawn", "moved", "renumbered"],
  done: ["reopened", "archived", "moved", "renumbered"],
  withdrawn: ["reopened", "archived", "moved", "renumbered"],
  archived: ["reopened"],
};

const ENDED: ReadonlySet<string> = new Set(["done", "withdrawn"]);

/** The state an op leaves an item in, from `state`: an edit, a move, a renumber and an archive keep it. */
function stateAfter(op: LifeOp, state: PulseState): PulseState {
  switch (op) {
    case "raised":
    case "reopened":
      return "open";
    case "answered":
      return "answered";
    case "closed":
      return "done";
    case "withdrawn":
      return "withdrawn";
    case "edited":
    case "moved":
    case "renumbered":
    case "archived":
      return state;
  }
}

/** Where an item stands after `op`. */
const placeAfter = (op: LifeOp, state: PulseState): LifeState =>
  op === "archived" ? "archived" : stateAfter(op, state);

/**
 * The changes of one item a compacted queue sends, when the item is not
 * left out whole: every change but an archive (the board's housekeeping)
 * and a renumber of the item while it is over.
 */
const sendable = (changes: ReadonlyArray<PulseItemChange>): PulseItemChange[] =>
  changes.filter((c) => c.op !== "archived" && !(c.op === "renumbered" && ENDED.has(c.state)));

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
    // Back from the archive: live again, every change goes but the archive.
    [
      ["raised", "closed", "archived", "reopened"],
      ["raised", "closed", "reopened"],
    ],
    // A move or a renumber keeps the state: the item's last state decides.
    [["raised", "closed", "moved"], []],
    [["raised", "renumbered", "closed"], []],
    [
      ["raised", "closed", "reopened", "moved"],
      ["raised", "closed", "reopened", "moved"],
    ],
    [
      ["raised", "moved", "renumbered", "answered"],
      ["raised", "moved", "renumbered", "answered"],
    ],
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

  test("an item not raised inside the queue keeps its ending changes, and loses its archive and the renumber of it while over", () => {
    const changes = lifecycle("item-1", ["edited", "closed", "renumbered", "archived"]);
    const out = compact(changes);
    expect(out.changes.changes).toEqual(changes.slice(0, 2));
    expect(out.line).toBe(
      "compacted the queue before sending it: 1 of renumbers of closed or withdrawn items left out; " +
        "1 of archives the board's housekeeping made left out",
    );
  });

  test("a queue of nothing but archives sends nothing, and the log counts them", () => {
    const changes = Array.from({ length: 41 }, (_, i) =>
      change(`item-${i}`, "archived", i % 2 === 0 ? "done" : "withdrawn"),
    );
    const out = compact(changes);
    expect(out.changes.changes).toEqual([]);
    expect(out.line).toBe(
      "compacted the queue before sending it: 41 of archives the board's housekeeping made left out",
    );
  });
});

describe("the queue's coalescing over random lifecycles (property)", () => {
  const ASK_BEARING: ReadonlySet<string> = new Set(["raised", "edited", "answered", "reopened"]);

  test("an item's changes are all gone exactly when it was raised inside and ends ended; otherwise every change goes but its housekeeping", () => {
    const rng = seededRandom(20261211);
    const seen = new Set<string>();
    let returns = 0;
    for (let run = 0; run < 600; run++) {
      // Three items, each a random walk through its lifecycle; some begin
      // inside the queue with their raise, others were raised before it,
      // from a random place (an archived one included).
      const walks = ["item-a", "item-b", "item-c"].map((item) => {
        const raisedInside = rng() < 0.6;
        const startPlace: LifeState = raisedInside
          ? "none"
          : pick(rng, ["open", "answered", "done", "withdrawn", "archived"] as const);
        const start: PulseState =
          startPlace === "archived"
            ? pick(rng, ["done", "withdrawn"] as const)
            : startPlace === "none"
              ? "open"
              : startPlace;
        let place = startPlace;
        let state = start;
        const ops: LifeOp[] = [];
        const length = 1 + Math.floor(rng() * 7);
        for (let i = 0; i < length; i++) {
          const op: LifeOp = pick(rng, NEXT[place]);
          ops.push(op);
          seen.add(op);
          if (place === "archived" && op === "reopened") returns += 1;
          place = placeAfter(op, state);
          state = stateAfter(op, state);
        }
        return {
          item,
          raisedInside,
          start,
          ops,
          ended: place === "archived" || ENDED.has(state),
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
        const mine = queued.filter((c) => c.item === w.item);
        const out = sent.filter((c) => c.item === w.item);
        const label = `${w.raisedInside ? "raised inside" : "raised before"}: ${w.ops.join(" ")}`;
        if (w.raisedInside && w.ended) {
          expect(out, label).toEqual([]);
          continue;
        }
        // Every change goes, in queue order, but an archive and a renumber while over.
        expect(out, label).toEqual(sendable(mine));
        if (!w.ended) {
          // Live at the end: its last ask-bearing change is among them.
          const ask = mine.findLast((c) => ASK_BEARING.has(c.op));
          if (ask !== undefined) expect(out, label).toContainEqual(ask);
        }
      }
    }
    // The generator reached every op, and the return from the archive.
    expect(returns).toBeGreaterThan(0);
    expect([...seen].toSorted()).toEqual(
      [
        "answered",
        "archived",
        "closed",
        "edited",
        "moved",
        "raised",
        "renumbered",
        "reopened",
        "withdrawn",
      ].toSorted(),
    );
  });
});
